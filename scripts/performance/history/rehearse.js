import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { aggregateReport } from '../../../lib/reports.js';
import { checksum, decryptBackup, encryptBackup } from '../../../lib/backups.js';
import { initDataRevisions } from '../../../lib/data-revisions.js';
import { initializePosBarcodes } from '../../../lib/pos-barcode-store.js';
import { printDocumentData } from '../../../lib/print-document.js';
import { basket } from '../generate-fixtures.js';
import { withFixture } from '../fixture-database.js';
import { args, guardIsolated, integer, login, withDatabase, withServer } from '../support.js';
import { captureArchive, restoreArchive, verifyReferences } from './archive.js';
import { copyBatch, cutover, experimentPool, logicalState, requiresOperationalAccess, rollbackLayout, startShadow, transaction } from './database.js';
import { Repository } from './repository.js';
import { operations } from './workload.js';
import { prepare } from './run.js';

guardIsolated();
const options = args();
const orders = integer(options.orders, 1000, 1000, 100000);
const withContracts = options.contracts !== 'off';
const period = { from: '2026-12-01', to: '2026-12-07' };
const owner = { id: 'perf-user-20', name: 'Pemilik Simulasi', role: 'OWNER', reportScope: 'all' };

async function contracts(databaseUrl) {
  return withServer(databaseUrl, { profiling: false }, async ({ origin }) => {
    const owner = await login(origin);
    const printer = await login(origin, 'perf-01');
    const flows = [
      [owner, '/api/bootstrap?view=pos'],
      [owner, '/api/bootstrap?view=master'],
      [owner, '/api/orders/check', 'POST', { items: basket(5) }],
      [owner, '/api/order-history?from=2026-12-01&to=2026-12-07'],
      [owner, '/api/order-history/original-report'],
      [owner, '/api/order-history/original-report/payments/original-report-payment'],
      [owner, '/api/customers'],
      [owner, '/api/customers/perf-customer-0'],
      [owner, '/api/reports?from=2026-12-01&to=2026-12-07'],
      [owner, '/api/projects/sync'],
      [owner, '/api/print-helper'],
      [printer, '/api/orders/check', 'POST', { items: basket(1) }]
    ];
    const responses = [];
    for (const [client, path, method, body] of flows) {
      const response = await client.request(path, method, body);
      const value = response.data;
      assert.equal(response.status, client === printer ? 403 : 200, path);
      if (path.startsWith('/api/bootstrap')) {
        // Each sign-in has a distinct wall-clock timestamp. Keep role, user IDs,
        // revision metadata and all business fields in the comparison.
        for (const user of [value.currentUser, ...value.users]) {
          assert.ok(user.lastLoginAt === null || Number.isFinite(Date.parse(user.lastLoginAt)));
          delete user.lastLoginAt;
        }
      }
      if (path === '/api/projects/sync') {
        assert.equal(typeof value.epoch, 'string');
        delete value.epoch; // New process identity after restart.
        assert.ok(value.user.lastLoginAt === null || Number.isFinite(Date.parse(value.user.lastLoginAt)));
        delete value.user.lastLoginAt;
      }
      responses.push({ path, status: response.status,
        fields: Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)
          .map(([key, field]) => [key, checksum(field)])) });
    }
    for (const entry of responses.slice(0, -1)) {
      assert.equal(entry.status, 200, `${entry.path} must respond successfully`);
    }
    assert.equal(responses.at(-1).status, 403, 'Print role must be denied cart access');
    return responses;
  });
}

async function sameRollback(source, restored, backupDir, key, originalContracts) {
  const pool = experimentPool(restored);
  try {
    const result = await restoreArchive(pool, backupDir, key);
    const readBack = await logicalState(pool, 'B');
    assert.equal(checksum(readBack), checksum(source), 'Restored canonical state differs');
    assert.deepEqual(aggregateReport(readBack, owner, period), aggregateReport(source, owner, period));
    const printable = state => {
      const order = { ...state.orders.find(value => value.id === 'original-report'), printRole: 'OWNER' };
      return ['receipt', 'payment', 'work-order'].map(kind => printDocumentData(order, kind,
        'original-report-payment', state.cashReceipts));
    };
    assert.deepEqual(printable(readBack), printable(source));
    await rollbackLayout(pool);
    assert.equal(checksum(await logicalState(pool, 'A')), checksum(source), 'Rollback discarded split history');
    if (originalContracts) {
      const restoredContracts = await contracts(restored);
      assert.deepEqual(restoredContracts, originalContracts);
      console.log('HISTORY_CONTRACTS ' + JSON.stringify(restoredContracts.map(({ path, status }) => ({ path, status }))));
    }
    return result;
  } finally { await pool.end(); }
}

await test('Conservative lifecycle classification', () => {
  const settled = { status: 'DIAMBIL', items: [], payments: [], paymentConfirmed: true,
    stockCommitted: true, total: 50000, paidAmount: 50000 };
  assert.equal(requiresOperationalAccess(settled), false);
  for (const shape of [{ status: 'SELESAI' }, { paidAmount: 49999 }, { payments: [{ type: 'PO' }] },
    { hold: true }, { stockCommitted: false }, { cancellationRequests: [{ status: 'PENDING' }] },
    { cancelledAt: '2026-12-12' }, { items: undefined }, { cancellationRequests: {} }]) {
    assert.equal(requiresOperationalAccess({ ...settled, ...shape }), true);
  }
});

await test('Interrupted backfill resumes; stale shadow fails closed', () => withFixture({ orders: 1000, jobs: 64 }, async (url) => {
  const pool = experimentPool(url);
  try {
    await startShadow(pool);
    assert.equal(await copyBatch(pool, 32), 32);
    await assert.rejects(copyBatch(pool, 32, () => { throw new Error('injected interruption'); }), /injected interruption/);
    assert.equal(Number((await pool.query('SELECT count(*) FROM perf_history.records')).rows[0].count), 32);
    assert.equal(await copyBatch(pool, 32), 32);
    while (await copyBatch(pool, 512)) { /* finish the checkpointed scan */ }
    await pool.query("UPDATE app_state SET data=data || '{\"experimentConcurrentWrite\":true}' WHERE id='main'");
    await assert.rejects(cutover(pool), /Source changed/);
    assert.equal((await logicalState(pool, 'A')).experimentConcurrentWrite, true);
  } finally { await pool.end(); }
}));

await test(`Synthetic parity, archive and post-cutover rollback at ${orders}`, () => withFixture({ orders, jobs: 64 }, async (url, fixture) => {
  const pool = experimentPool(url);
  const otherPool = experimentPool(url);
  const tmp = await mkdtemp(join(tmpdir(), 'manna-history-'));
  const key = randomBytes(32);
  try {
    const scope = await prepare(pool, 'A');
    const input = { ...scope, config: fixture.config };
    const sourceRepo = new Repository(pool, 'A');
    const readNames = ['quote', 'bootstrap', 'invoice', 'customer', 'history', 'board', 'report'];
    const readProbe = async repo => {
      const run = operations(repo, input);
      const answers = [];
      for (const name of readNames) answers.push(checksum((await run[name]()).result));
      return answers;
    };
    const originalContracts = withContracts ? await contracts(url) : null;
    const before = await readProbe(sourceRepo);
    const full = await logicalState(pool, 'A');
    await startShadow(pool);
    while (await copyBatch(pool, 512)) { /* continue until reconciled */ }
    await cutover(pool);
    const split = new Repository(pool, 'B');
    assert.equal(checksum(await logicalState(pool, 'B')), checksum(full));
    assert.deepEqual(await readProbe(split), before);
    await verifyReferences(pool);

    const archiveDir = join(tmp, 'good');
    const begin = performance.now();
    const backup = await captureArchive(pool, archiveDir, key);
    backup.ms = performance.now() - begin;
    const startRestore = performance.now();
    const restore = await withDatabase(restored => sameRollback(full, restored, archiveDir, key, originalContracts));
    restore.ms = performance.now() - startRestore;

    if (orders === 1000) {
      for (const scenario of ['missing', 'ciphertext', 'checksum', 'interrupted']) {
        const bad = join(tmp, scenario);
        await cp(archiveDir, bad, { recursive: true });
        const second = join(bad, 'segment-000001.bin');
        if (scenario === 'missing') await rm(second);
        if (scenario === 'ciphertext') {
          const file = await readFile(second);
          file[file.length - 1] ^= 1;
          await writeFile(second, file);
        }
        if (scenario === 'checksum') {
          const manifestPath = join(bad, 'manifest.json');
          const data = JSON.parse(await readFile(manifestPath));
          data.manifest.parts[1].digest = '0'.repeat(64);
          await writeFile(manifestPath, JSON.stringify(data));
        }
        await withDatabase(async restored => {
          const target = experimentPool(restored);
          try {
            await assert.rejects(restoreArchive(target, bad, key, index => {
              if (scenario === 'interrupted' && index === 1) throw new Error('injected restore failure');
            }));
            assert.equal((await target.query("SELECT to_regclass('app_state') AS state")).rows[0].state, null);
          } finally { await target.end(); }
        });
      }
      const partial = join(tmp, 'backup-interrupted');
      await assert.rejects(captureArchive(pool, partial, key, index => {
        if (index === 1) throw new Error('injected backup failure');
      }), /injected backup failure/);
      await assert.rejects(readFile(join(partial, 'manifest.json')), { code: 'ENOENT' });

      const passphrase = 'synthetic-rehearsal-only';
      const legacyImage = { ...full, posBarcodeRegistry: fixture.mappings };
      const v1 = await encryptBackup(legacyImage, passphrase);
      const legacy = await decryptBackup(v1, passphrase);
      assert.equal(legacy.digest, checksum(legacyImage));
      await withDatabase(async restored => {
        const target = experimentPool(restored);
        try {
          const { posBarcodeRegistry, ...state } = legacy.data;
          await transaction(target, async client => {
            await client.query('CREATE TABLE app_state (id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT NOW())');
            await client.query('CREATE TABLE app_state_backups (tag text PRIMARY KEY, data jsonb NOT NULL)');
            await client.query("INSERT INTO app_state(id,data) VALUES ('main',$1)", [JSON.stringify(state)]);
            await initDataRevisions(client, state);
            await initializePosBarcodes(client, posBarcodeRegistry);
          });
          await startShadow(target);
          while (await copyBatch(target, 512)) { /* convert the verified legacy snapshot */ }
          await cutover(target);
          assert.equal(checksum(await logicalState(target, 'B')), checksum(full));
          assert.equal((await target.query('SELECT count(*)::int AS n FROM pos_product_barcodes')).rows[0].n, fixture.mappings.length);
        } finally { await target.end(); }
      });
    }
    const inOne = operations(split, input);
    const inTwo = operations(new Repository(otherPool, 'B'), input);
    const together = await Promise.all([inOne.create(1), inTwo.create(2)]);
    assert.equal(new Set(together.map(op => op.result.code)).size, 2);
    const failedBefore = await split.invoice(full.orders.find(order => order.id === input.paymentOrderId).code);
    await assert.rejects(inOne.payment(3, { beforeCommit: () => { throw new Error('injected transaction rollback'); } }), /injected transaction rollback/);
    assert.equal(await split.operation(pool, 'history-lab:payment:3'), undefined);
    assert.equal((await split.invoice(failedBefore.code)).paidAmount, failedBefore.paidAmount);
    await assert.rejects(inOne.payment(4, { beforeCommit: async client => {
      const { rows: [row] } = await client.query('SELECT pg_backend_pid() AS pid');
      await otherPool.query('SELECT pg_terminate_backend($1)', [row.pid]);
      await client.query('SELECT 1');
    } }));
    assert.equal(await split.operation(pool, 'history-lab:payment:4'), undefined);
    const duplicate = await Promise.all([inOne.payment(5), inTwo.payment(5)]);
    assert.deepEqual(duplicate[0].result, duplicate[1].result);
    await Promise.all([inOne.deposit(6), inTwo.refund(7), inTwo.stock(8), inOne.pic(9)]);
    const replay = await inTwo.payment(5);
    assert.deepEqual(replay.result, duplicate[0].result);
    const checked = await verifyReferences(pool);
    assert.equal(checked.orders, full.orders.length + 2);
    assert.equal(checked.receipts, full.cashReceipts.length + 2);
    assert.equal(checked.ledger, full.depositLedger.length + 2);
    assert.equal(checked.stock, full.stockMovements.length + 1);
    const now = await logicalState(pool, 'B');
    const paid = now.orders.find(order => order.id === input.paymentOrderId);
    assert.equal(paid.paidAmount, failedBefore.paidAmount + 2);
    assert.equal(now.inventory.find(row => row.sku === input.stockSku).quantity,
      full.inventory.find(row => row.sku === input.stockSku).quantity + 1);
    await rollbackLayout(pool);
    assert.equal(checksum(await logicalState(pool, 'A')), checksum(now), 'Post-cutover writes did not survive rollback');
    await assert.rejects(inOne.pic(10), /fenced/);
    console.log('HISTORY_REHEARSAL ' + JSON.stringify({ orders, backup, restore, reconciled: checked, contracts: originalContracts?.length ?? 0 }));
  } finally {
    await pool.end();
    await otherPool.end();
    await rm(tmp, { recursive: true, force: true });
  }
}));
