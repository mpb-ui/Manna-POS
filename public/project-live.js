export const PROJECT_CONFLICT_MESSAGE = 'Pekerjaan ini telah diperbarui oleh pengguna lain.';
const FALLBACK_MS = 60_000;
const HEARTBEAT_TIMEOUT_MS = 55_000;
const MAX_PENDING_DELTAS = 256;

export function applyProjectDeltas(board, deltas) {
  let addedOrder = false;
  for (const delta of deltas) {
    if (delta.pics) board.pics = delta.pics;
    for (const change of delta.changes) {
      if (change.removed) {
        board.orders.delete(change.id);
        continue;
      }
      const old = board.orders.get(change.id);
      if (!old) addedOrder = true;
      const items = new Map(old?.items.map(item => [item.itemId, item]));
      for (const id of change.removedItems || []) items.delete(id);
      for (const item of change.items || []) items.set(item.itemId, item);
      board.orders.set(change.id, { ...old, ...change.order, items: [...items.values()] });
    }
  }
  // The invoice list is newest first, including when a draft enters production.
  if (addedOrder) board.orders = new Map([...board.orders].sort(([, a], [, b]) =>
    (b.createdAt || '').localeCompare(a.createdAt || '')));
}

export function createProjectLive({ readSnapshot, onSnapshot, onDeltas, onStatus, onAccessLost, onMinute, onNotification, onNotificationsReady }) {
  let mounted = false, connection, request, retry, fallback, minute, frame, showFallback;
  let epoch, revision = -1, failures = 0, status, lastSeen = 0, fallbackReady = false;
  let pending = [];
  const online = () => navigator.onLine !== false;

  function indicator(next) {
    if (status !== next) onStatus(status = next);
  }

  function flush() {
    frame = undefined;
    if (!connection?.live || !pending.length) return;
    const changes = pending.filter(delta => delta.revision > revision);
    pending = [];
    if (changes.length) {
      revision = changes.at(-1).revision;
      onDeltas(changes);
    }
  }
  function cancelRead() {
    request?.controller.abort();
    request = undefined;
  }
  function closeConnection() {
    if (request?.stream) cancelRead();
    if (connection) {
      clearTimeout(connection.watchdog);
      connection.source.close();
      connection = undefined;
    }
    cancelAnimationFrame(frame);
    frame = undefined;
    pending = [];
  }

  async function synchronize(stream = null) {
    if (!mounted || !online() || request) return;
    const controller = new AbortController();
    const current = { controller, stream };
    request = current;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const snapshot = await readSnapshot(controller.signal);
      if (request !== current || !mounted || (stream && connection !== stream)) return;
      if (stream && snapshot.epoch !== stream.epoch) throw new Error('Server changed during synchronization');
      if (snapshot.epoch !== epoch || snapshot.revision >= revision) {
        epoch = snapshot.epoch;
        revision = snapshot.revision;
        onSnapshot(snapshot);
      }
      if (stream) {
        stream.live = true;
        failures = 0;
        clearTimeout(fallback);
        clearTimeout(showFallback);
        fallback = showFallback = undefined;
        fallbackReady = false;
        flush();
        indicator('live');
      } else {
        fallbackReady = true;
        if (failures > 1 && !showFallback) indicator('fallback');
      }
    } catch (error) {
      if (request !== current || !mounted) return;
      if (error.status === 401 || error.status === 403) {
        stop();
        onAccessLost(error);
      } else if (stream) {
        lost(stream);
      } else if (!showFallback && failures > 1) {
        fallbackReady = false;
        indicator('offline');
      }
    } finally {
      clearTimeout(timeout);
      if (request === current) request = undefined;
    }
  }

  function scheduleFallback() {
    if (fallback || !mounted || !online() || connection?.live) return;
    fallback = setTimeout(async () => {
      fallback = undefined;
      if (connection?.live || !online() || !mounted) return;
      await synchronize();
      scheduleFallback();
    }, FALLBACK_MS);
  }

  function lost(stream) {
    if (!mounted || (stream && stream !== connection)) return;
    closeConnection();
    if (!online()) return goOffline();
    failures += 1;
    if (failures === 1) {
      indicator('reconnecting');
      void synchronize();
      showFallback = setTimeout(() => {
        showFallback = undefined;
        if (!connection?.live) indicator(fallbackReady ? 'fallback' : 'offline');
      }, 5_000);
    }
    scheduleFallback();
    clearTimeout(retry);
    const delay = Math.min(30_000, 500 * 2 ** Math.min(6, failures - 1));
    retry = setTimeout(connect, delay * (0.75 + Math.random() * 0.5));
  }

  function connect() {
    clearTimeout(retry);
    if (!mounted || !online() || connection) return;
    if (typeof EventSource !== 'function') {
      lost();
      return;
    }
    const source = new EventSource('/api/projects/events');
    const stream = { source, live: false, epoch: null, sequence: 0, receivedRevision: -1 };
    connection = stream;
    const isCurrent = () => mounted && connection === stream;
    const seen = (wait = HEARTBEAT_TIMEOUT_MS) => {
      lastSeen = Date.now();
      clearTimeout(stream.watchdog);
      stream.watchdog = setTimeout(() => lost(stream), wait);
    };
    seen(10_000);
    source.addEventListener('project.ready', event => {
      if (!isCurrent() || stream.epoch) return;
      let greeting;
      try { greeting = JSON.parse(event.data); } catch { return lost(stream); }
      if (!greeting.epoch || !Number.isSafeInteger(greeting.revision)) return lost(stream);
      stream.epoch = greeting.epoch;
      stream.receivedRevision = greeting.revision;
      seen();
      onNotificationsReady?.();
      cancelRead();
      void synchronize(stream);
    });
    source.addEventListener('project.changed', event => {
      if (!isCurrent()) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return lost(stream); }
      const { delta, sequence } = message;
      if (!Number.isSafeInteger(sequence) || !stream.epoch || delta?.epoch !== stream.epoch) return lost(stream);
      if (sequence <= stream.sequence) return;
      if (sequence !== stream.sequence + 1 || !Number.isSafeInteger(delta.revision)) return lost(stream);
      stream.sequence = sequence;
      seen();
      if (delta.revision <= stream.receivedRevision) return;
      stream.receivedRevision = delta.revision;
      pending.push(delta);
      if (pending.length > MAX_PENDING_DELTAS) return lost(stream);
      if (stream.live && frame === undefined) frame = requestAnimationFrame(flush);
    });
    source.addEventListener('project.heartbeat', () => { if (isCurrent()) seen(); });
    source.addEventListener('cancellation.ready', () => { if (isCurrent()) onNotificationsReady?.(); });
    source.addEventListener('cancellation.changed', event => { if (isCurrent()) onNotification?.(event); });
    source.addEventListener('project.resync', () => lost(stream));
    source.onerror = () => lost(stream);
    scheduleFallback();
  }

  function goOffline() {
    closeConnection();
    cancelRead();
    clearTimeout(retry);
    clearTimeout(fallback);
    clearTimeout(showFallback);
    fallback = showFallback = undefined;
    failures = 0;
    fallbackReady = false;
    indicator('offline');
  }

  function goOnline() {
    failures = 0;
    indicator('reconnecting');
    connect();
  }

  function wake() {
    if (document.visibilityState !== 'visible') return;
    onMinute();
    if (!online()) return goOffline();
    if (connection && Date.now() - lastSeen >= HEARTBEAT_TIMEOUT_MS) lost(connection);
    if (!connection) connect();
  }

  function start() {
    if (mounted) return;
    mounted = true;
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('pageshow', wake);
    window.addEventListener('pagehide', goOffline);
    document.addEventListener('visibilitychange', wake);
    minute = setInterval(onMinute, 30_000);
    if (online()) goOnline(); else goOffline();
  }

  function stop() {
    if (!mounted) return;
    mounted = false;
    window.removeEventListener('online', goOnline);
    window.removeEventListener('offline', goOffline);
    window.removeEventListener('pageshow', wake);
    window.removeEventListener('pagehide', goOffline);
    document.removeEventListener('visibilitychange', wake);
    goOffline();
    clearInterval(minute);
    epoch = undefined;
    revision = -1;
    status = undefined;
  }

  return { start, stop, reconcile: () => !connection?.live && synchronize() };
}
