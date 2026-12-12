import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonical } from '../../lib/canonical-json.js';
import { withFixture } from './fixture-database.js';
import { basket } from './generate-fixtures.js';
import { args, integer, login, repeat, saveReport, summarize, withServer } from './support.js';

const options = args();
const samples = integer(options.samples, 20, 20, 100);
const warmups = integer(options.warmups, 3, 1, 10);
const coldSamples = integer(options.cold, 2, 1, 10);
const coordination = options.coordination === 'yes';
const cart = (items, extra = {}) => ({ items, includeItems: true, includeRevision: true, validateRetailStock: true, ...extra });
const single = ['cart:quote:1', '/api/orders/check', 'POST', cart(basket(1))];
const bootstrap = ['bootstrap:pos', '/api/bootstrap?view=pos', 'GET'];
const mixed = ['cart:quote:mixed:5', '/api/orders/check', 'POST', cart(basket(5))];
const review = ['cart:review:5', '/api/orders/check', 'POST', cart(basket(5), { review: true })];
const workloads = [single, bootstrap, mixed, review];
const appVersion = createHash('sha256')
  .update(readFileSync(new URL('../../public/index.html', import.meta.url)))
  .update(readFileSync(new URL('../../public/app.js', import.meta.url))).digest('hex').slice(0, 20);
const itemSubtotals = items => items.reduce((sum, item) => sum + item.subtotal, 0);

function request(session, [, path, method, body]) {
  return session.request(path, method, body);
}

async function success(sample) {
  const response = await sample;
  assert.ok(response.status >= 200 && response.status < 300, 'Benchmark request returned HTTP ' + response.status);
  return response;
}

function signature({ status, data }) {
  if (data.revision) {
    // A browser asset fix changes its version token. Verify that token against
    // the checked-out assets before comparing the remaining response fields.
    assert.equal(data.revision.appVersion, appVersion);
    delete data.revision.appVersion;
    delete data.revision.generation;
  }
  if (data.currentUser) delete data.currentUser.lastLoginAt;
  return createHash('sha256').update(canonical({ status, data })).digest('hex');
}

async function timedBatch(name, count, work) {
  const start = performance.now();
  const report = await repeat(count, 0, work);
  const elapsedMs = performance.now() - start;
  const successful = report.measurements.elapsedMs?.n ?? 0;
  return { name, plannedRequests: count, elapsedMs, requestsPerSecond: count * 1000 / elapsedMs,
    successfulRequestsPerSecond: successful * 1000 / elapsedMs, ...report };
}

async function concurrentSessions(server, api, workload) {
  const cashiers = await Promise.all([api, ...['perf-04', 'perf-08', 'perf-12', 'perf-16'].map(name => login(server.origin, name))]);
  const owner = await login(server.origin);
  const master = (await success(owner.request('/api/bootstrap?view=master'))).data;
  const mug = master.allProducts.find(product => product.id === 'perf-mug');
  const afterPrice = mug.price + 5_000;
  const quoteMug = ['cart:quote:invalidation', '/api/orders/check', 'POST', cart([{ productId: mug.id, quantity: 3 }])];
  for (const cashier of cashiers) {
    const warm = await success(request(cashier, quoteMug));
    assert.equal(warm.data.total, mug.price * 3);
  }
  const [change, ...overlap] = await Promise.all([
    success(owner.request('/api/products/' + mug.id, 'PUT', { ...mug, price: afterPrice, productEditorVersion: 1 },
      { 'X-Manna-Record-Version': master.recordVersions['products/' + mug.id] })),
    ...cashiers.map(cashier => success(request(cashier, quoteMug)))
  ]);
  assert.equal(change.data.price, afterPrice);
  for (const sample of overlap) assert.ok([mug.price * 3, afterPrice * 3].includes(sample.data.total));
  const invalidation = await Promise.all(cashiers.map(cashier => success(request(cashier, quoteMug))));
  for (const sample of invalidation) assert.equal(sample.data.total, afterPrice * 3);
  const coordinationRows = [{ name: 'cart:invalidation:5-sessions', plannedRequests: 5, ...summarize(invalidation) }];

  const start = performance.now();
  const batches = await Promise.all(cashiers.map(async cashier => {
    const results = [];
    for (let index = 0; index < 4; index += 1) {
      results.push(await request(cashier, workload).catch(error => ({ error: error.name })));
    }
    return results;
  }));
  const elapsedMs = performance.now() - start;
  const successful = [], errors = {};
  for (const sample of batches.flat()) {
    if (sample.status >= 200 && sample.status < 300) successful.push(sample);
    else {
      const key = String(sample.status || sample.error);
      errors[key] = (errors[key] || 0) + 1;
    }
  }
  coordinationRows.push({ name: 'cart:mixed:5-sessions', plannedRequests: 20, elapsedMs, requestsPerSecond: 20 * 1000 / elapsedMs,
    successfulRequestsPerSecond: successful.length * 1000 / elapsedMs, ...summarize(successful, errors) });
  return coordinationRows;
}

const result = await withFixture(options, async (url, dataset) => {
  const measurements = [];
  for (const workload of [single, bootstrap]) {
    const [name] = workload;
    const report = await repeat(coldSamples, 0, () => withServer(url, {}, async server =>
      request(await login(server.origin, 'perf-00'), workload)));
    measurements.push({ name: name + ':cold', plannedRequests: coldSamples, ...report });
  }
  const runtime = await withServer(url, {}, async server => {
    const cashier = await login(server.origin, 'perf-00');
    const before = await server.runtime();
    const responseSignatures = {};
    for (const workload of workloads) {
      const [name, , , body] = workload;
      for (let index = 0; index < warmups; index += 1) await success(request(cashier, workload));
      measurements.push(await timedBatch(name + ':warm', samples, async () => {
        const response = await request(cashier, workload);
        if (response.status === 200 && body) {
          assert.equal(response.data.items.length, body.items.length);
          assert.equal(response.data.total, itemSubtotals(response.data.items));
        }
        return response;
      }));
      responseSignatures[name] = signature(await success(request(cashier, workload)));
    }
    const invalid = [
      ['quantity', { productId: 'perf-mug', quantity: 1 }],
      ['dimensions', { productId: 'fl-280-glossy', imageWidthCm: 1000, imageLengthCm: 1000, quantity: 1 }]
    ];
    for (const [name, item] of invalid) {
      const response = await cashier.request('/api/orders/check', 'POST', cart([item]));
      assert.equal(response.status, 400);
      responseSignatures[name] = signature(response);
    }
    if (coordination) measurements.push(...await concurrentSessions(server, cashier, mixed));
    return { before, after: await server.runtime(), responseSignatures };
  });
  return {
    dataset: dataset.config, counts: dataset.counts, postgres: dataset.postgres, jsonBytes: dataset.jsonBytes,
    samples, warmups, coldSamples, coordination, appVersion, network: 'loopback HTTP',
    cache: 'cold after restart and warm after explicit warmups', measurements, ...runtime
  };
});
await saveReport('pos-phase-2a', options, result);
