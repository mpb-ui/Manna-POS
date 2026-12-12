import { inSplitSnapshot } from './split-storage.js';

export const splitEventChannel = 'manna_split_committed';

// LISTEN only schedules a fresh read. The transaction sends identifiers for
// the affected views, and PostgreSQL delivers them after successful commit.
export function splitRealtime(store, projectEvents) {
  const pending = new Set();
  let listener, refreshTask, retry, closing = false;
  let sessionVersion = 0;

  function refresh(view) {
    if (closing) return;
    if (view === 'all' || view === 'projects') pending.add('projects');
    if (view === 'all' || view === 'sessions') pending.add('sessions');
    refreshTask ??= (async () => {
      while (pending.size && !closing) {
        const views = new Set(pending);
        pending.clear();
        const snapshot = await inSplitSnapshot(store.pool, async client => {
          const projects = views.has('projects') ? await store.readProjectState(client) : null;
          const sessions = views.has('sessions')
            ? (await client.query("SELECT data->'sessions' AS sessions FROM pos_security WHERE id = 'main'")).rows[0].sessions
            : null;
          return { projects, sessions };
        });
        if (snapshot.projects) projectEvents.commit(snapshot.projects);
        if (snapshot.sessions) projectEvents.sessionsCommitted(snapshot.sessions, ++sessionVersion);
      }
    })().finally(() => { refreshTask = undefined; });
    return refreshTask;
  }

  function scheduleRetry(task) {
    if (closing || retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      task().catch(error => {
        console.error('Split synchronization:', error.code || 'DB_CONNECTION_LOST');
        scheduleRetry(task);
      });
    }, 1000);
    retry.unref();
  }

  async function committed(view) {
    try { await refresh(view); }
    catch (error) {
      console.error('Split synchronization:', error.code || 'DB_CONNECTION_LOST');
      scheduleRetry(() => listener ? refresh('all') : start());
    }
  }

  async function start() {
    const client = await store.pool.connect();
    const failed = () => {
      if (listener !== client) return;
      listener = undefined;
      client.release(true);
      scheduleRetry(start);
    };
    listener = client;
    client.on('error', failed);
    client.on('notification', notice => void committed(notice.payload));
    try {
      await client.query('LISTEN ' + splitEventChannel);
      await refresh('all');
    } catch (error) {
      failed();
      throw error;
    }
  }

  async function stop() {
    closing = true;
    clearTimeout(retry);
    const client = listener;
    listener = undefined;
    if (client) client.release(true);
    await refreshTask?.catch(() => {});
  }
  return { start, committed, stop };
}

