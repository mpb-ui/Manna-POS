import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import express from 'express';
import { measurePerformance, performanceMiddleware } from '../lib/performance-profile.js';
import { databaseTarget, sampleStats } from '../scripts/performance/support.js';
import { generateFixtures } from '../scripts/performance/generate-fixtures.js';

const settings = {
  NODE_ENV: 'test', PERFORMANCE_PROFILING: 'true', PERFORMANCE_SAMPLE_RATE: '1',
  PERFORMANCE_SERVER_TIMING: 'true'
};
const privateValue = 'SENSITIVE_VALUE_SAMPLE';
const representation = { value: privateValue, total: 125000, unicode: '×' };

async function appServer(t, env, logs = []) {
  const app = express();
  const profile = performanceMiddleware({ env, log: value => logs.push(value), random: () => 0 });
  if (profile) app.use('/api', profile);
  app.get('/api/orders/:id', async (req, res) => {
    await measurePerformance('db_read', () => sleep(req.query.pause ? 12 : 1));
    if (req.query.pause) measurePerformance('stock', () => {});
    res.json(measurePerformance('pricing', () => representation));
  });
  app.get('/api/no-content', (_req, res) => res.status(204).end());
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('profiling is disabled unless explicitly enabled and preserves the response representation and ETag', async t => {
  const before = await appServer(t, { NODE_ENV: 'test' });
  const logs = [];
  const after = await appServer(t, settings, logs);
  const path = '/api/orders/' + privateValue + '?phone=' + privateValue;
  const a = await fetch(before + path);
  const b = await fetch(after + path);
  assert.equal(a.headers.get('server-timing'), null);
  assert.match(b.headers.get('server-timing'), /db_read;dur=[\d.]+/);
  assert.match(b.headers.get('server-timing'), /serialization;dur=[\d.]+/);
  assert.equal(a.headers.get('etag'), b.headers.get('etag'));
  assert.equal(await a.text(), await b.text());
  assert.equal(logs.length, 1);
  assert.equal(logs[0].route, '/api/orders/:id');
  assert.equal(logs[0].responseBytes, Buffer.byteLength(JSON.stringify(representation)));
  assert.doesNotMatch(JSON.stringify(logs), new RegExp(privateValue));
  assert.equal(logs[0].spansMs.pricing >= 0, true);
});

test('sampling and log budget bound the amount of request instrumentation', async t => {
  const noLogs = [];
  const blocked = await appServer(t, { ...settings, PERFORMANCE_SAMPLE_RATE: '0' }, noLogs);
  const sampledOut = await fetch(blocked + '/api/orders/secret');
  assert.equal(sampledOut.headers.get('server-timing'), null);
  await sampledOut.text();
  assert.deepEqual(noLogs, []);
  const logs = [];
  const bounded = await appServer(t, { ...settings, PERFORMANCE_LOGS_PER_MINUTE: '1' }, logs);
  for (let i = 0; i < 3; i += 1) assert.equal((await fetch(bounded + '/api/no-content')).status, 204);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].responseBytes, 0);
});

test('overlapping measurements are request local and production Server-Timing remains closed', async t => {
  const logs = [];
  const origin = await appServer(t, { ...settings, NODE_ENV: 'production' }, logs);
  const requests = await Promise.all([
    fetch(origin + '/api/orders/slow?pause=yes'), fetch(origin + '/api/orders/fast')
  ]);
  await Promise.all(requests.map(async response => {
    assert.equal(response.headers.get('server-timing'), null);
    assert.deepEqual(await response.json(), representation);
  }));
  assert.equal(logs.length, 2);
  assert.ok(logs[0].spansMs.db_read > 0 && logs[1].spansMs.db_read > 0);
  assert.equal(logs.filter(row => Object.hasOwn(row.spansMs, 'stock')).length, 1);
  assert.ok(logs.every(row => row.route === '/api/orders/:id'));
});

test('benchmark guards require isolated loopback credentials and refuse ambiguous connection options', () => {
  const env = { MANNA_PERF_ISOLATED: '1', PERF_DATABASE_URL: 'postgresql://manna_perf@127.0.0.1:5432/postgres' };
  assert.equal(databaseTarget(env).hostname, '127.0.0.1');
  assert.throws(() => databaseTarget({ ...env, NODE_ENV: 'production' }), /isolated/);
  assert.throws(() => databaseTarget({ ...env, MANNA_PERF_ISOLATED: '' }), /isolated/);
  for (const url of [
    'postgresql://manna_perf@manna-pos.onrender.com:5432/postgres',
    'postgresql://manna_perf@127.0.0.1:5432/production',
    'postgresql://owner@127.0.0.1:5432/postgres',
    'postgresql://manna_perf@127.0.0.1:5432/postgres?host=manna-pos.onrender.com'
  ]) assert.throws(() => databaseTarget({ ...env, PERF_DATABASE_URL: url }), /isolated/);
  assert.deepEqual(sampleStats([3, 5, 2]), { n: 3, min: 2, p50: 3, p95: null, p99: null, max: 5 });
});

test('seed fixes order identities, history, item snapshots and payment distribution independently of runtime clock', async () => {
  const config = { orders: 60, jobs: 4, materials: 100, seed: 184 };
  const a = await generateFixtures(config);
  const b = await generateFixtures(config);
  assert.equal(a.counts.orders, 64);
  assert.equal(a.counts.jobs, 4);
  assert.deepEqual(a, b);
  assert.ok(a.state.orders.some(order => order.payments.some(payment => payment.createdAt > order.createdAt)));
  assert.ok(a.state.orders.some(order => order.items.some(item => item.dtfPackageId)));
  assert.equal(new Set(a.state.orders.map(row => row.id)).size, 64);
});
