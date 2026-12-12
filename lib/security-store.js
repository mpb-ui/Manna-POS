import { splitEventChannel } from './split-realtime.js';
import crypto from 'node:crypto';

// Kept separate from the business document: failed logins never lock orders/payments.
export class SecurityStore {
  constructor(pool, { split = false } = {}) { this.pool=pool; this.split = split; this.memory={limits:{},sessions:{}}; this.events=[]; this.queue=Promise.resolve(); }
  async init() {
    if(!this.pool)return;
    await this.pool.query(`CREATE TABLE IF NOT EXISTS pos_security (id TEXT PRIMARY KEY, data JSONB NOT NULL);
      CREATE TABLE IF NOT EXISTS pos_security_events (id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), data JSONB NOT NULL);
      CREATE INDEX IF NOT EXISTS pos_security_events_date ON pos_security_events(created_at DESC)`);
    await this.pool.query("INSERT INTO pos_security(id,data) VALUES ('main',$1::jsonb) ON CONFLICT DO NOTHING",[JSON.stringify(this.memory)]);
  }
  async read() { if(!this.pool)return structuredClone(this.memory); return (await this.pool.query("SELECT data FROM pos_security WHERE id='main'")).rows[0].data; }
  notifySessions(sessions, revision) {
    try { this.onSessionsCommitted?.(sessions, revision); }
    catch (error) { console.error('Project Management sessions:', error); }
  }
  async mutate(fn) {
    if (!this.pool) {
      const next = this.queue.then(async () => {
        const draft = structuredClone(this.memory), value = await fn(draft);
        this.memory = draft;
        this.notifySessions(draft.sessions, this.sessionRevision = (this.sessionRevision || 0) + 1);
        return value;
      });
      this.queue = next.catch(() => {});
      return next;
    }
    const client=await this.pool.connect();
    let value, changed;
    try { await client.query('BEGIN'); const state=(await client.query("SELECT data FROM pos_security WHERE id='main' FOR UPDATE")).rows[0].data;
      const previousSessions = this.split ? JSON.stringify(state.sessions) : null;
      value = await fn(state);
      await client.query("UPDATE pos_security SET data=$1::jsonb WHERE id='main'",[JSON.stringify(state)]);
      const revision = this.sessionRevision = (this.sessionRevision || 0) + 1;
      changed = this.split && previousSessions !== JSON.stringify(state.sessions);
      if (changed) await client.query('SELECT pg_notify($1, $2)', [splitEventChannel, 'sessions']);
      await client.query('COMMIT');
      if (!this.split) this.notifySessions(state.sessions, revision);
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    if (changed) await this.onSplitCommit?.('sessions');
    return value;
  }
  async event(action,details={}) {
    const row={id:crypto.randomUUID(),createdAt:new Date().toISOString(),action,...details};
    if(!this.pool){this.events.unshift(row);this.events=this.events.slice(0,1000);return;}
    await this.pool.query('INSERT INTO pos_security_events(id,data) VALUES ($1,$2::jsonb)',[row.id,JSON.stringify(row)]);
  }
  async recentEvents() { return this.pool?(await this.pool.query('SELECT data FROM pos_security_events ORDER BY created_at DESC LIMIT 100')).rows.map(r=>r.data):this.events.slice(0,100); }
}
