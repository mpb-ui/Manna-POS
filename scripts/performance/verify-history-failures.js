import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { args, databaseTarget, guardIsolated } from './support.js';
import { withFixture } from './fixture-database.js';
import { experimentPool, insertRows, logicalState, rowFor } from './history/database.js';
import { prepare } from './history/run.js';
import { verifyReferences } from './history/archive.js';
import { Repository } from './history/repository.js';
import { operations } from './history/workload.js';

const shell = promisify(execFile);

function lostAcknowledgement(pool) {
  return {
    async connect() {
      const client = await pool.connect();
      const originalQuery = client.query;
      const originalRelease = client.release;
      client.query = async function (sql, ...args) {
        const value = await originalQuery.call(this, sql, ...args);
        if (sql === 'COMMIT') throw Object.assign(new Error('Injected lost client acknowledgement'), { code: 'ECONNRESET' });
        return value;
      };
      client.release = function (...args) {
        client.query = originalQuery;
        client.release = originalRelease;
        return originalRelease.apply(this, args);
      };
      return client;
    }
  };
}

async function terminateAt(databaseUrl, fixture, boundary, slot) {
  const child = fork(fileURLToPath(import.meta.url), ['--child', boundary], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { PATH: process.env.PATH, MANNA_PERF_ISOLATED: '1', PERF_DATABASE_URL: process.env.PERF_DATABASE_URL,
      MANNA_HISTORY_DATABASE: new URL(databaseUrl).pathname.slice(1), MANNA_HISTORY_INPUT: JSON.stringify({ fixture, slot }) }
  });
  const stopped = once(child, 'exit');
  try {
    const [phase] = await once(child, 'message', { signal: AbortSignal.timeout(20000) });
    assert.equal(phase, boundary);
  } finally {
    child.kill('SIGKILL');
    const [, signal] = await stopped;
    assert.equal(signal, 'SIGKILL');
  }
}

async function child(boundary) {
  if (!process.send || !['before-commit', 'after-commit'].includes(boundary)) throw new Error('Use the synthetic failure rehearsal');
  const url = databaseTarget();
  url.pathname = '/' + process.env.MANNA_HISTORY_DATABASE;
  const { fixture, slot } = JSON.parse(process.env.MANNA_HISTORY_INPUT);
  const pool = experimentPool(url.href);
  const work = operations(new Repository(pool, 'B'), fixture);
  const waitForTermination = () => new Promise(() => process.send(boundary));
  await work.payment(slot, { beforeCommit: boundary === 'before-commit' ? waitForTermination : undefined });
  if (boundary === 'after-commit') await waitForTermination();
}

async function databaseRestart(url) {
  const id = process.env.MANNA_HISTORY_TEST_CONTAINER;
  if (!/^[a-f0-9]{64}$/.test(id ?? '')) throw new Error('The Actions synthetic PostgreSQL service ID is required');
  const image = await shell('docker', ['inspect', '--format', '{{.Config.Image}}', id]);
  assert.equal(image.stdout.trim(), 'postgres:18');
  await shell('docker', ['restart', id]);
  const pool = experimentPool(url, 1);
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const { rows: [row] } = await pool.query('SELECT current_database() AS name');
        assert.equal('/' + row.name, new URL(url).pathname);
        return;
      } catch (error) {
        if (attempt === 19 || !['57P03', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)) throw error;
        await wait(250);
      }
    }
  } finally { await pool.end(); }
}

async function comparableWriteReplay(layout) {
  return withFixture({ orders: 1000, jobs: 64, seed: 90127 }, async (url, base) => {
    const pool = experimentPool(url);
    try {
      const scope = await prepare(pool, layout);
      const work = operations(new Repository(pool, layout), { ...scope, config: base.config });
      const counters = async () => (await pool.query("SELECT counters FROM app_data_revisions WHERE id='main'")).rows[0].counters;
      const initial = await counters();
      const started = Date.now();
      const sequence = ['create', 'edit', 'payment', 'deposit', 'refund', 'stock', 'pic', 'status'];
      for (const [slot, kind] of sequence.entries()) await work[kind](200 + slot);
      await work.payment(202);
      const state = await logicalState(pool, layout);
      const current = await counters();
      const revisionDelta = Object.fromEntries(Object.entries(current).map(([key, count]) => [key, count - initial[key]]));
      const selected = new Set([scope.paymentOrderId, 'history-lab:order:200', 'perf-order-10', 'perf-order-15', 'perf-order-16']);
      const orders = state.orders.filter(order => selected.has(order.id));
      const payments = orders.flatMap(order => order.payments.filter(row => row.requestId?.startsWith('history-lab:')));
      const receipts = state.cashReceipts.filter(row => row.actorId === 'perf-user-00');
      const ledger = state.depositLedger.filter(row => row.actorId === 'perf-user-00');
      const movements = state.stockMovements.filter(row => row.requestId?.startsWith('history-lab:'));
      const customerOperations = state.customerOperations.filter(row => row.requestId.startsWith('history-lab:'));
      const newIds = new Map();
      for (const [group, records] of Object.entries({ payments, receipts, ledger, movements })) {
        for (const [index, row] of records.entries()) {
          newIds.set(row.id, `${group}.${index}`);
          if (row.transactionId && !newIds.has(row.transactionId)) newIds.set(row.transactionId, `transaction.${group}.${index}`);
          if (group !== 'movements') {
            const time = Date.parse(row.createdAt);
            assert.ok(time >= started && time <= Date.now());
            row.createdAt = 'write-runtime-timestamp';
          }
        }
      }
      function normalizeLinks(value) {
        if (Array.isArray(value)) return value.map(normalizeLinks);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeLinks(item)]));
        return newIds.get(value) ?? value;
      }
      return normalizeLinks({ orders, receipts, ledger, movements, customerOperations, revisionDelta,
        nextOrderNumber: state.nextOrderNumber, inventory: state.inventory.find(row => row.sku === scope.stockSku) });
    } finally { await pool.end(); }
  });
}

guardIsolated();
const options = args();
if (options.child) await child(options.child);
else {
  await test('Split storage survives lock conflicts, interrupted workers, acknowledgment loss and database restart', () =>
  withFixture({ orders: 1000, jobs: 64, seed: 90127 }, async (url, base) => {
    const pool = experimentPool(url);
    const impatient = experimentPool(url, 1);
    let blocker;
    try {
      const scope = await prepare(pool, 'B');
      const fixture = { ...scope, config: base.config };
      const repository = new Repository(pool, 'B');
      const work = operations(repository, fixture);
      const { rows: [initial] } = await pool.query("SELECT payload FROM perf_history.records WHERE section='orders' AND identity=$1", [scope.paymentOrderId]);
      const startPaid = initial.payload.paidAmount;

      blocker = await pool.connect();
      await blocker.query('BEGIN');
      await blocker.query("SELECT identity FROM perf_history.records WHERE section='orders' AND identity='perf-order-2' FOR UPDATE");
      await impatient.query("SET lock_timeout='250ms'");
      const waiters = operations(new Repository(impatient, 'B'), fixture);
      await assert.rejects(waiters.pic(1), { code: '55P03' });
      await work.pic(3);
      await blocker.query('ROLLBACK');
      blocker.release();
      blocker = undefined;
      await waiters.pic(1);

      const { rows: [archived] } = await pool.query(`SELECT position,identity,payload FROM perf_history.records
        WHERE section='orders' AND NOT operational ORDER BY position LIMIT 1`);
      await assert.rejects(insertRows(pool, [rowFor('orders', archived.position, archived.payload)]), { code: '23505' });
      function hold(_state, order) {
        order.hold = { reason: 'Simulasi koreksi' };
        return { replacement: true };
      }
      await assert.rejects(repository.change({ orderId: archived.identity, beforeCommit: () => {
        throw new Error('Injected historical transition failure');
      } }, hold), /historical transition failure/);
      assert.equal((await repository.invoice(archived.payload.code)).hold, archived.payload.hold);
      await repository.change({ orderId: archived.identity }, hold);
      assert.equal((await repository.invoice(archived.payload.code)).id, archived.identity);
      assert.equal((await pool.query("SELECT operational FROM perf_history.records WHERE section='orders' AND identity=$1", [archived.identity])).rows[0].operational, true);

      await terminateAt(url, fixture, 'before-commit', 41);
      assert.equal(await repository.operation(pool, 'history-lab:payment:41'), undefined);
      await work.payment(41);
      await terminateAt(url, fixture, 'after-commit', 42);
      const committed = await repository.operation(pool, 'history-lab:payment:42');
      assert.deepEqual((await work.payment(42)).result, committed.result);
      const affected = operations(new Repository(lostAcknowledgement(pool), 'B'), fixture);
      await assert.rejects(affected.payment(43), { code: 'ECONNRESET' });
      const committedAfterLoss = await repository.operation(pool, 'history-lab:payment:43');
      assert.deepEqual((await work.payment(43)).result, committedAfterLoss.result);
      await pool.end();
      await impatient.end();
      if (options.restart === 'on') await databaseRestart(url);
      const again = experimentPool(url);
      try {
        const reopened = new Repository(again, 'B');
        assert.equal((await reopened.invoice(initial.payload.code)).paidAmount, startPaid + 3);
        const result = await verifyReferences(again);
        assert.equal(result.receipts, 5);
        console.log('HISTORY_FAILURE_RECONCILIATION ' + JSON.stringify({ ...result, recoveredPayments: 3,
          restartedPostgres: options.restart === 'on' }));
      } finally { await again.end(); }
    } finally {
      if (blocker) {
        await blocker.query('ROLLBACK');
        blocker.release();
      }
      if (!pool.ended) await pool.end();
      if (!impatient.ended) await impatient.end();
    }
  }));
  await test('Identical synthetic writes reconcile between the single-document control and split storage', async () => {
    const control = await comparableWriteReplay('A');
    const split = await comparableWriteReplay('B');
    assert.deepEqual(split, control);
  });
}
