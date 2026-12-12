import pg from 'pg';
import { databaseTarget } from '../support.js';

export const sections = ['orders', 'cashReceipts', 'depositLedger', 'customerOperations',
  'stockMovements', 'activities', 'auditLogs'];
export const appendSections = new Set(['cashReceipts', 'depositLedger', 'customerOperations']);

export function experimentPool(databaseUrl, max = 5) {
  const admin = databaseTarget();
  const target = new URL(databaseUrl);
  if (target.origin !== admin.origin || target.protocol !== admin.protocol || target.host !== admin.host ||
      target.username !== admin.username || target.password !== admin.password ||
      !/^\/manna_perf_[a-f0-9]{18}$/.test(target.pathname) || target.search || target.hash) {
    throw new Error('Historical storage requires a database created by the isolated performance harness.');
  }
  const pool = new pg.Pool({ connectionString: target.href, max, connectionTimeoutMillis: 5000 });
  pool.on('error', error => console.error('Synthetic PostgreSQL connection:', error.code || 'DB_CONNECTION_LOST'));
  return pool;
}

export async function transaction(pool, work, { readOnly = false, timeoutMs = 30000 } = {}) {
  const client = await pool.connect();
  let broken = false;
  const onError = () => { broken = true; };
  client.on('error', onError);
  try {
    await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    await client.query("SELECT set_config('statement_timeout', $1, true)", [String(timeoutMs)]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (!broken) {
      try { await client.query('ROLLBACK'); }
      catch { broken = true; }
    }
    throw error;
  } finally {
    client.removeListener('error', onError);
    client.release(broken);
  }
}

export async function createStorage(client) {
  await client.query(`
    CREATE SCHEMA IF NOT EXISTS perf_history;
    CREATE TABLE IF NOT EXISTS perf_history.migration (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      source_version text NOT NULL, sections text[] NOT NULL,
      cursor_section text NOT NULL DEFAULT '', cursor_position bigint NOT NULL DEFAULT 0,
      layout text NOT NULL CHECK (layout IN ('copying', 'split', 'rolled-back'))
    );
    CREATE TABLE IF NOT EXISTS perf_history.staged (
      section text NOT NULL, position bigint NOT NULL, payload jsonb NOT NULL,
      PRIMARY KEY (section, position)
    );
    CREATE SEQUENCE IF NOT EXISTS perf_history.prepend;
    CREATE TABLE IF NOT EXISTS perf_history.records (
      section text NOT NULL, position bigint NOT NULL, payload jsonb NOT NULL,
      identity text GENERATED ALWAYS AS (COALESCE(payload->>'id', payload->>'requestId')) STORED,
      invoice text GENERATED ALWAYS AS (payload->>'code') STORED,
      customer_id text GENERATED ALWAYS AS (payload->>'customerId') STORED,
      created_at timestamptz,
      operational boolean,
      pos_visible boolean GENERATED ALWAYS AS (NOT COALESCE((payload->>'status') IN ('DIAMBIL','BATAL','CANCELLED','CANCELED'),false)) STORED,
      reserves boolean GENERATED ALWAYS AS (COALESCE(payload->'paymentConfirmed','null') NOT IN ('null','false','0','""') AND
        COALESCE(payload->'stockCommitted','null') IN ('null','false','0','""')) STORED,
      PRIMARY KEY (section, position),
      UNIQUE (section, identity),
      CHECK (section <> 'orders' OR (identity IS NOT NULL AND invoice IS NOT NULL AND created_at IS NOT NULL AND operational IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS perf_history_invoice ON perf_history.records(invoice) WHERE section = 'orders';
    CREATE INDEX IF NOT EXISTS perf_history_customer ON perf_history.records(section, customer_id, created_at DESC, position);
    CREATE INDEX IF NOT EXISTS perf_history_date ON perf_history.records(created_at DESC, position) WHERE section = 'orders';
    CREATE INDEX IF NOT EXISTS perf_history_operational ON perf_history.records(position) WHERE section = 'orders' AND operational;
    CREATE INDEX IF NOT EXISTS perf_history_quote ON perf_history.records(position) WHERE section = 'orders' AND reserves;
    CREATE INDEX IF NOT EXISTS perf_history_visible ON perf_history.records(position) WHERE section = 'orders' AND pos_visible;
    CREATE INDEX IF NOT EXISTS perf_history_status ON perf_history.records((payload->>'status'),position) WHERE section = 'orders';
    CREATE INDEX IF NOT EXISTS perf_history_cancellations ON perf_history.records(position) WHERE section = 'orders' AND payload ? 'cancellationRequests';
  `);
}

// Fail closed on unknown legacy fields. A picked-up order can still be operational.
// This experimental label is independent of existing POS and project visibility.
export function requiresOperationalAccess(order) {
  return order.status !== 'DIAMBIL' || order.paymentConfirmed !== true || order.stockCommitted !== true ||
    !Number.isSafeInteger(order.total) || !Number.isSafeInteger(order.paidAmount) ||
    order.total < 0 || order.paidAmount < order.total ||
    !Array.isArray(order.items) || !Array.isArray(order.payments) ||
    order.payments.some(row => !row || row.type === 'PO' || row.method === 'PO') ||
    (order.cancellationRequests != null && (!Array.isArray(order.cancellationRequests) ||
      order.cancellationRequests.some(row => !['APPROVED', 'REJECTED'].includes(row?.status)))) ||
    order.cancelled === true || order.canceled === true || Boolean(order.cancelledAt || order.canceledAt) ||
    Boolean(order.hold);
}

export function rowFor(section, position, payload) {
  const order = section === 'orders';
  return { section, position, payload, created_at: order ? payload.createdAt : null,
    operational: order ? requiresOperationalAccess(payload) : null };
}

export async function insertRows(client, rows) {
  if (!rows.length) return;
  await client.query(`INSERT INTO perf_history.records(section, position, payload, created_at, operational)
    SELECT section, position, payload, created_at, operational
    FROM jsonb_to_recordset($1::jsonb) AS value(section text, position bigint, payload jsonb,
      created_at timestamptz, operational boolean)`, [JSON.stringify(rows)]);
}

export async function assertLayout(client, expected) {
  const { rows: [row] } = await client.query('SELECT * FROM perf_history.migration WHERE singleton');
  if (row?.layout !== expected) throw new Error('Unexpected synthetic storage layout');
  return row;
}

export async function lockCore(client) {
  const { rows: [row] } = await client.query("SELECT xmin::text || ':' || updated_at::text AS version FROM app_state WHERE id='main' FOR UPDATE");
  if (!row) throw new Error('Synthetic fixture is missing its state row');
  return row.version;
}

export async function startShadow(pool) {
  return transaction(pool, async client => {
    await createStorage(client);
    // Repeatable view of the source. An expiring, synthetic snapshot is staged
    // once in PostgreSQL. App writers are not redirected during backfill.
    const { rows: [row] } = await client.query(`SELECT xmin::text || ':' || updated_at::text AS version,
      ARRAY(SELECT key FROM jsonb_each(data) WHERE key=ANY($1) AND jsonb_typeof(value)='array' ORDER BY key) AS sections,
      EXISTS (SELECT 1 FROM jsonb_each(data) WHERE key=ANY($1) AND jsonb_typeof(value)<>'array') AS invalid
      FROM app_state WHERE id='main' FOR SHARE`, [sections]);
    if (!row || row.invalid || !row.sections.includes('orders')) throw new Error('Unexpected source state');
    await client.query(`INSERT INTO perf_history.migration(source_version, sections, layout) VALUES($1,$2,'copying')`,
      [row.version, row.sections]);
    const staged = await client.query(`INSERT INTO perf_history.staged(section, position, payload)
      SELECT key, ordinal, entry
      FROM app_state, LATERAL jsonb_each(data),
      LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(value)='array' THEN value ELSE '[]'::jsonb END)
        WITH ORDINALITY AS records(entry, ordinal)
      WHERE id='main' AND key=ANY($1)`, [row.sections]);
    return staged.rowCount;
  }, { timeoutMs: 180000 });
}

export async function copyBatch(pool, limit = 256, afterWrite) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1024) throw new Error('Invalid backfill batch size');
  return transaction(pool, async client => {
    const { rows: [progress] } = await client.query('SELECT * FROM perf_history.migration WHERE singleton FOR UPDATE');
    if (progress?.layout !== 'copying') throw new Error('Backfill is closed');
    const { rows } = await client.query(`SELECT section, position, payload FROM perf_history.staged
      WHERE (section, position) > ($1,$2) ORDER BY section, position LIMIT $3`,
    [progress.cursor_section, progress.cursor_position, limit]);
    if (!rows.length) return 0;
    await insertRows(client, rows.map(({ section, position, payload }) => rowFor(section, position, payload)));
    await afterWrite?.();
    const last = rows.at(-1);
    await client.query('UPDATE perf_history.migration SET cursor_section=$1,cursor_position=$2 WHERE singleton',
      [last.section, last.position]);
    return rows.length;
  });
}

export async function cutover(pool) {
  return transaction(pool, async client => {
    const version = await lockCore(client);
    const progress = await assertLayout(client, 'copying');
    // A stale shadow never promotes. Real online catch-up is a separate design.
    if (version !== progress.source_version) throw new Error('Source changed after shadow capture');
    const { rows: [row] } = await client.query(`SELECT EXISTS (
      SELECT 1 FROM perf_history.staged s FULL JOIN perf_history.records r USING(section,position)
      WHERE s.payload IS DISTINCT FROM r.payload
    ) AS mismatch`);
    if (row.mismatch) throw new Error('Backfill reconciliation failed');
    await client.query("UPDATE app_state SET data=data-$1::text[],updated_at=NOW() WHERE id='main'", [progress.sections]);
    await client.query("UPDATE perf_history.migration SET layout='split' WHERE singleton");
    await client.query('TRUNCATE perf_history.staged');
    await client.query('ANALYZE perf_history.records');
  }, { timeoutMs: 180000 });
}

const assemble = `(SELECT jsonb_object_agg(name, COALESCE(ordered.payload, '[]'::jsonb))
  FROM perf_history.migration m CROSS JOIN unnest(m.sections) AS name
  LEFT JOIN (SELECT section, jsonb_agg(payload ORDER BY position) AS payload FROM perf_history.records GROUP BY section) ordered
    ON ordered.section=name WHERE m.singleton)`;

export async function logicalState(client, layout) {
  const data = layout === 'B' ? `data || ${assemble}` : 'data';
  return (await client.query(`SELECT ${data} AS data FROM app_state WHERE id='main'`)).rows[0].data;
}

export async function rollbackLayout(pool) {
  return transaction(pool, async client => {
    await client.query('SELECT layout FROM perf_history.migration WHERE singleton FOR UPDATE');
    await lockCore(client);
    await assertLayout(client, 'split');
    await client.query(`UPDATE app_state SET data=data || ${assemble}, updated_at=NOW() WHERE id='main'`);
    await client.query("UPDATE perf_history.migration SET layout='rolled-back' WHERE singleton");
  }, { timeoutMs: 180000 });
}
