import assert from 'node:assert/strict';
import pg from 'pg';
import { args, saveReport } from './support.js';
import { withFixture } from './fixture-database.js';
import { PRODUCTION_STATUSES } from '../../public/item-workflow.js';

const options = args();
const result = await withFixture({ ...options, jobs: options.jobs || '64' }, async (url, fixture) => {
  const pool = new pg.Pool({ connectionString: url, max: 1, statement_timeout: 30_000 });
  const client = await pool.connect();
  const summaries = {};
  const board = `
    SELECT COALESCE(jsonb_agg(entry ORDER BY position), '[]'::jsonb) AS data
    FROM app_state CROSS JOIN LATERAL jsonb_array_elements(data->'orders') WITH ORDINALITY AS orders(entry, position)
    WHERE id = 'main' AND (entry ? 'cancellationRequests' OR entry->>'status' = ANY($1::text[])
      OR (entry->>'status' = 'MENUNGGU_PEMBAYARAN' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(entry->'items') AS items(item) WHERE item->>'status' = ANY($1::text[])
      )))
  `;
  const projectedBoard = `
    SELECT jsonb_path_query_array(data->'orders',
      '$[*] ? (exists (@.cancellationRequests) || @.status == $statuses[*]
        || (@.status == "MENUNGGU_PEMBAYARAN" && @.items[*].status == $statuses[*]))',
      jsonb_build_object('statuses', to_jsonb($1::text[]))) AS data
    FROM app_state WHERE id = 'main'
  `;
  const scan = `
    SELECT entry FROM app_state, jsonb_array_elements(data->'orders') AS orders(entry)
    WHERE id = 'main' AND entry->>'id' = $1 LIMIT 1
  `;
  const path = `
    SELECT jsonb_path_query_first(data->'orders', '$[*] ? (@.id == $id)',
      jsonb_build_object('id', $1::text)) AS entry FROM app_state WHERE id = 'main'
  `;
  const replace = `
    UPDATE app_state SET data = jsonb_set(data, ARRAY['orders', '0', 'updatedAt'], '"2099-01-01T00:00:00Z"'::jsonb)
    WHERE id = 'main'
  `;
  try {
    await client.query('BEGIN');
    for (const [label, query, values] of [
      ['project_rows', board, [PRODUCTION_STATUSES]], ['project_jsonpath', projectedBoard, [PRODUCTION_STATUSES]],
      ['order_rows', scan, [fixture.oldestId]], ['order_jsonpath', path, [fixture.oldestId]],
      ['replace_one_field', replace, []]
    ]) {
      const { rows: [row] } = await client.query('EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ' + query, values);
      const [explain] = row['QUERY PLAN'];
      const node = explain.Plan;
      summaries[label] = { ms: explain['Execution Time'], rows: node['Actual Rows'],
        tempReadBlocks: node['Temp Read Blocks'] || 0, tempWrittenBlocks: node['Temp Written Blocks'] || 0,
        sharedReadBlocks: node['Shared Read Blocks'] || 0, sharedHitBlocks: node['Shared Hit Blocks'] || 0,
        walBytes: node['WAL Bytes'] || 0 };
    }
    await client.query('ROLLBACK');
    assert.deepEqual((await client.query(board, [PRODUCTION_STATUSES])).rows, (await client.query(projectedBoard, [PRODUCTION_STATUSES])).rows);
    assert.deepEqual((await client.query(scan, [fixture.oldestId])).rows, (await client.query(path, [fixture.oldestId])).rows);
    return { status: 'Success', counts: fixture.counts, postgres: fixture.postgres, fixture: fixture.storage, summaries };
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
await saveReport('jsonb-profile', options, result);
