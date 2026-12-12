import { withFixture } from './fixture-database.js';
import { guardIsolated, args, integer, saveReport } from './support.js';
import { experimentPool, transaction } from './history/database.js';
import { prepare } from './history/run.js';

guardIsolated();
const options = args();
const orders = integer(options.orders, 20000, 1000, 50000);
const operations = [];
for (const layout of ['A', 'B']) {
  await withFixture({ orders, jobs: 64, seed: 90127 }, async databaseUrl => {
    const pool = experimentPool(databaseUrl);
    try {
      const scope = await prepare(pool, layout);
      const sql = layout === 'B' ? `UPDATE perf_history.records SET payload=jsonb_set(payload,'{updatedAt}',to_jsonb($2::text))
        WHERE section='orders' AND invoice=$1` : `
        UPDATE app_state SET data=jsonb_set(data,ARRAY['orders', (
          SELECT (position-1)::text FROM jsonb_array_elements(data->'orders') WITH ORDINALITY AS order_row(entry,position)
          WHERE entry->>'code'=$1 LIMIT 1),'updatedAt'],to_jsonb($2::text)) WHERE id='main'`;
      const rollback = new Error('End of isolated EXPLAIN');
      let plan;
      try {
        await transaction(pool, async client => {
          const result = await client.query(`EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ${sql}`,
            [scope.oldInvoice, '2026-12-07T04:00:01.000Z']);
          [plan] = result.rows[0]['QUERY PLAN'];
          throw rollback;
        }, { timeoutMs: 120000 });
      } catch (error) { if (error !== rollback) throw error; }
      operations.push({ layout, plan, migration: scope.migration });
    } finally { await pool.end(); }
  });
}
const report = await saveReport('historical JSONB write profile', options, { orders, operations });
console.log('HISTORY_WRITE_PROFILE ' + JSON.stringify({ commit: report.commit, orders,
  operations: operations.map(({ layout, plan, migration }) => ({ layout, executionMs: plan['Execution Time'],
    walBytes: plan.Plan['WAL Bytes'], tempReadBlocks: plan.Plan['Temp Read Blocks'],
    tempWrittenBlocks: plan.Plan['Temp Written Blocks'], migration })) }));
