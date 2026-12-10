import { setTimeout as sleep } from 'node:timers/promises';
import { Store } from '../../lib/store.js';
import { catalogKeys } from '../../lib/data-sync-routes.js';
import { args, integer, repeat, saveReport } from './support.js';
import { withFixture } from './fixture-database.js';

const options = args();
const samples = integer(options.samples, 20, 3, 100);
const warmups = integer(options.warmups, 3, 0, 10);
const stockKeys = ['materials', 'inventory', 'inventoryCycle'];
const projected = 'SELECT (SELECT jsonb_object_agg(key, data->key) FROM unnest($1::text[]) AS key) AS data FROM app_state WHERE id = $2';
const singleOrder = "SELECT entry FROM app_state, jsonb_array_elements(data->'orders') AS orders(entry) WHERE id = 'main' AND entry->>'id' = $1 LIMIT 1";
const fullState = "SELECT data FROM app_state WHERE id = 'main'";
const statistics = "SELECT pg_database_size(current_database()) AS database_bytes, pg_total_relation_size('app_state') AS relation_bytes, pg_indexes_size('app_state') AS index_bytes, pg_total_relation_size(reltoastrelid) AS toast_bytes, pg_column_size(data) AS stored_jsonb_bytes, octet_length(data::text) AS logical_json_bytes FROM app_state JOIN pg_class ON oid = 'app_state'::regclass WHERE app_state.id = 'main'";

async function controlledLock(pool) {
  const holder = await pool.connect();
  const waiter = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
    await waiter.query('BEGIN');
    await waiter.query("SET LOCAL lock_timeout = '3s'");
    const pid = (await waiter.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const started = performance.now();
    const pending = waiter.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
    // Keep the rejection handled while the observer polls; the awaited result
    // below still reports a timeout as an error.
    pending.catch(() => {});
    let observedAt;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const { rows: [row] } = await pool.query('SELECT cardinality(pg_blocking_pids($1)) AS blockers', [pid]);
      if (row.blockers > 0) { observedAt = performance.now(); break; }
      await sleep(5);
    }
    await sleep(40);
    const releaseRequested = performance.now();
    await holder.query('COMMIT');
    await pending;
    return { elapsedMs: performance.now() - started, observedWaitLowerBoundMs: observedAt === undefined ? null : releaseRequested - observedAt };
  } finally {
    await Promise.allSettled([holder.query('ROLLBACK'), waiter.query('ROLLBACK')]);
    holder.release(); waiter.release();
  }
}

const result = await withFixture(options, async (url, data) => {
  const store = new Store(url);
  const pool = store.pool;
  try {
    const { rows: [sizes] } = await pool.query(statistics);
    const queries = [
      ['full-state-query', fullState, [], () => pool.query(fullState)],
      ['full-store-read', fullState, [], () => store.read()],
      ['orders-section', projected, [['orders'], 'main'], () => store.readRevisionSnapshot(['orders'])],
      ['catalog-sections', projected, [catalogKeys, 'main'], () => store.readRevisionSnapshot(catalogKeys, { hydrate: true })],
      ['inventory-sections', projected, [stockKeys, 'main'], () => store.readRevisionSnapshot(stockKeys)],
      ...(data.oldestId ? [['single-order-projection', singleOrder, [data.oldestId], () => store.readProjectOrder(data.oldestId)]] : [])
    ];
    const measurements = [];
    for (const [name, sql, params, perform] of queries) {
      const timing = await repeat(samples, warmups, async () => {
        const start = performance.now();
        await perform();
        return { elapsedMs: performance.now() - start };
      });
      const explained = await pool.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, params);
      const plan = explained.rows[0]['QUERY PLAN'][0];
      const compact = node => ({
        node: node['Node Type'], index: node['Index Name'], rows: node['Actual Rows'], loops: node['Actual Loops'],
        removed: node['Rows Removed by Filter'], sharedHits: node['Shared Hit Blocks'], reads: node['Shared Read Blocks'],
        tempReads: node['Temp Read Blocks'], tempWrites: node['Temp Written Blocks'],
        children: node.Plans?.map(compact)
      });
      // Serialize in a separate diagnostic query to avoid changing timed read cost.
      const payload = await pool.query("SELECT COALESCE(SUM(octet_length(row_to_json(payload)::text)),0)::text AS bytes FROM (" + sql + ") payload", params);
      measurements.push({ name, ...timing, logicalResultBytes: +payload.rows[0].bytes,
        explain: { planningMs: plan['Planning Time'], executionMs: plan['Execution Time'], plan: compact(plan.Plan) } });
    }
    if (options.lock === 'yes') measurements.push({ name: 'controlled-app-state-lock',
      ...await repeat(samples, 1, () => controlledLock(pool)) });
    return { dataset: data.config, counts: data.counts, postgres: data.postgres, sizes, samples, warmups,
      network: 'local database TCP', concurrency: 1, cache: 'warm buffers', measurements };
  } finally { await pool.end(); }
});
await saveReport('database', options, result);
