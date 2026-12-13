import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { captureSplitBackup, restoreSplitBackup } from '../../../../lib/split-backups.js';
import { basket } from '../../../../scripts/performance/generate-fixtures.js';
import { withRuntimeFixture } from '../../../../scripts/performance/split-fixture.js';
import { args, login, saveReport, withServer } from '../../../../scripts/performance/support.js';

const options = args();

async function check(client, path, method, body, status = 200) {
  const reply = await client.request(path, method, body);
  assert.equal(reply.status, status, path);
  return reply.data;
}

async function profile() {
  const result = {};
  const layouts = {
    legacy: "SELECT entry FROM app_state, jsonb_array_elements(data->'orders') entry WHERE id = 'main' AND entry->>'id' = $1",
    split: "SELECT payload FROM manna_runtime_records WHERE section = 'orders' AND record_id = $1"
  };
  for (const [storage, sql] of Object.entries(layouts)) {
    await withRuntimeFixture({ ...options, storage }, async (connectionString, fixture) => {
      const pool = new pg.Pool({ connectionString, max: 1 });
      try {
        const p = await pool.query('EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ' + sql, [fixture.oldestId]);
        const relations = await pool.query(`SELECT relname,
          pg_table_size(oid) AS "tableBytes", pg_indexes_size(oid) AS "indexBytes"
          FROM pg_class WHERE relname IN ('app_state', 'manna_runtime_records') ORDER BY relname`);
        result[storage] = { postgres: fixture.postgres, dataset: fixture.config, storage: fixture.storage,
          relations: relations.rows,
          plan: p.rows[0]['QUERY PLAN'][0] };
      } finally { await pool.end(); }
    });
  }
  return result;
}

async function recovery() {
  return withRuntimeFixture({ ...options, storage: 'split' }, async (sourceUrl, fixture) => {
    const { paid, stock } = await withServer(sourceUrl, { storage: 'split' }, async ({ origin }) => {
      const owner = await login(origin);
      const { customer } = fixture;
      await check(owner, '/api/customers/' + customer.id + '/deposit', 'POST', {
        kind: 'OPENING', amount: 20000, requestId: 'recover-open-wallet', note: 'Saldo pembuktian restore'
      });
      const draft = await check(owner, '/api/orders', 'POST', {
        customerId: customer.id, customerName: customer.name, phone: customer.phone,
        requestId: 'recover-split-order', confirmed: true, items: basket(1)
      }, 201);
      const paid = await check(owner, '/api/orders/' + draft.id + '/payments', 'POST', {
        customerId: customer.id, method: 'QRIS', depositAmount: 2000, amount: draft.total - 2000,
        requestId: 'recover-split-payment'
      });
      const stock = (await check(owner, '/api/stock-balances')).inventory;
      return { paid, stock };
    });
    const source = new pg.Pool({ connectionString: sourceUrl });
    const id = 'daily:2099-12-31';
    try {
      const began = performance.now();
      const snapshot = await captureSplitBackup(source, id);
      const captureMs = performance.now() - began;
      assert.equal(snapshot.summary.orders, fixture.counts.orders + 1);
      return await withRuntimeFixture({ orders: 0, jobs: 0, storage: 'split', emptyRecoveryTarget: true }, async destinationUrl => {
        const destination = new pg.Pool({ connectionString: destinationUrl });
        let restoreMs, compareDigest;
        try {
          const started = performance.now();
          await restoreSplitBackup(source, destination, id);
          restoreMs = performance.now() - started;
          const recovered = await captureSplitBackup(destination, id);
          assert.deepEqual(recovered.summary, snapshot.summary);
          const digest = async pool => (await pool.query('SELECT digest FROM manna_runtime_backups WHERE id = $1', [id])).rows[0].digest;
          const [original, restored] = await Promise.all([digest(source), digest(destination)]);
          assert.equal(restored, original);
          compareDigest = restored;
        } finally { await destination.end(); }
        await withServer(destinationUrl, { storage: 'split' }, async ({ origin }) => {
          const owner = await login(origin);
          const result = await check(owner, '/api/order-history/' + paid.id);
          assert.equal(result.paidAmount, paid.total);
          assert.deepEqual(result.payments.map(p => p.id), paid.payments.map(p => p.id));
          const { customer } = await check(owner, '/api/customers/' + fixture.customer.id + '/balance');
          assert.equal(customer.depositBalance, 18000);
          const receipts = await check(owner, '/api/orders/' + paid.id + '/cash-receipts');
          assert.equal(receipts.length, 1);
          assert.equal(receipts[0].allocatedAmount, paid.total - 2000);
          assert.deepEqual((await check(owner, '/api/stock-balances')).inventory, stock);
        });
        return { dataset: fixture.config, recordCounts: snapshot.summary, bytes: snapshot.bytes,
          captureMs, restoreMs, actualCheckoutAndSettlement: true, digestMatch: Boolean(compareDigest),
          inventoryMatches: true, cgroupLimitVerified: false };
      });
    } finally { await source.end(); }
  });
}

async function paymentCost() {
  const reference = '11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd';
  if (!options.reference || execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: options.reference, encoding: 'utf8'
  }).trim() !== reference) throw new Error('Use --reference with the exact Phase 2A.2 checkout.');
  const result = {};
  for (const storage of ['legacy', 'split']) {
    const source = storage === 'legacy' ? options.reference : undefined;
    result[storage] = await withRuntimeFixture({ ...options, storage }, (connectionString, fixture) =>
      withServer(connectionString, { storage, source }, async ({ origin }) => {
        const owner = await login(origin);
        const pool = new pg.Pool({ connectionString, max: 1 });
        const samples = [];
        try {
          for (let index = 0; index < 5; index++) {
            const draft = await check(owner, '/api/orders', 'POST', {
              requestId: 'wal-order-' + index, customerId: fixture.customer.id, customerName: fixture.customer.name,
              phone: fixture.customer.phone, confirmed: true, items: basket(5)
            }, 201);
            const { rows: [{ lsn }] } = await pool.query('SELECT pg_current_wal_insert_lsn() AS lsn');
            const reply = await owner.request('/api/orders/' + draft.id + '/payments', 'POST', {
              requestId: 'wal-payment-' + index, method: 'TUNAI', amount: draft.total
            });
            assert.equal(reply.status, 200);
            assert.equal(reply.data.paidAmount, draft.total);
            const { rows: [{ bytes }] } = await pool.query(
              'SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), $1) AS bytes', [lsn]);
            samples.push({ bytes: Number(bytes), elapsedMs: reply.elapsedMs,
              databaseMs: reply.timing.db_mutation ?? null, lockWaitMs: reply.timing.lock_wait ?? null });
          }
          return { samples, dataset: fixture.config, postgres: fixture.postgres, storage: fixture.storage,
            appCommit: storage === 'legacy' ? reference : execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() };
        } finally { await pool.end(); }
      }));
  }
  return result;
}

async function compatibility() {
  const reference = '737e37de3d43af0f900a921d0a8160cd848422aa';
  if (!options.reference || execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: options.reference, encoding: 'utf8'
  }).trim() !== reference) throw new Error('Use --reference with the recorded legacy release checkout.');
  return withRuntimeFixture({ ...options, storage: 'split' }, async (connectionString, fixture) => {
    const unavailable = () => assert.fail('An incompatible application accepted split storage.');
    await assert.rejects(withServer(connectionString, { storage: 'legacy' }, unavailable), /Storage mode does not match/);
    await assert.rejects(withServer(connectionString, { storage: 'legacy', source: options.reference }, unavailable),
      /split_core_has_no_record_arrays/);
    await withServer(connectionString, { storage: 'split' }, async ({ origin }) => {
      const owner = await login(origin);
      const oldest = await check(owner, '/api/order-history/' + fixture.oldestId);
      assert.equal(oldest.id, fixture.oldestId);
    });
    return { reference, orders: fixture.counts.orders, postgres: fixture.postgres,
      currentDefaultRefused: true, legacyReleaseRefused: true, splitContinuedServing: true };
  });
}

const modes = { profile, recovery, 'payment-cost': paymentCost, compatibility };
if (!Object.hasOwn(modes, options.mode)) throw new Error('Use --mode profile, recovery, payment-cost or compatibility.');
const result = await modes[options.mode]();
await saveReport('phase-2a4-isolated-' + options.mode, options, { result });
