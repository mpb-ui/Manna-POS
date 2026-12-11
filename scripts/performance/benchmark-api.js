import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { basket } from './generate-fixtures.js';
import { withFixture } from './fixture-database.js';
import { args, integer, login, repeat, saveReport, withServer } from './support.js';

const options = args();
const mode = options.mode || 'all';
if (!['all', 'cart', 'scale', 'overhead', 'stock-scan'].includes(mode)) throw new Error('Unknown API benchmark mode.');
const samples = integer(options.samples, 20, 3, 100);
const warmups = integer(options.warmups, 3, 0, 10);
const views = ['pos', 'order-history', 'projects', 'stock', 'master', 'reports', 'employees'];
const ranges = {
  day: ['2026-12-07', '2026-12-07'],
  week: ['2026-12-01', '2026-12-07'],
  month: ['2026-12-01', '2026-12-31'],
  year: ['2026-01-01', '2026-12-31'],
  custom: ['2025-05-19', '2026-12-07']
};
const cartBody = count => ({ items: basket(count), includeItems: true, includeRevision: true, validateRetailStock: true });

async function run(api, dataset) {
  const scenarios = [];
  const record = async (name, path, method = 'GET', body, validate) => {
    const result = await repeat(samples, warmups, async () => {
      const sample = await api.request(path, method, body);
      if (sample.status >= 200 && sample.status < 300) validate?.(sample.data);
      return sample;
    });
    scenarios.push({ name, ...result });
  };
  if (mode === 'all') {
    for (const view of views) await record('bootstrap:' + view, '/api/bootstrap?view=' + view);
    await record('refresh:catalog', '/api/data-refresh?view=pos&section=catalog');
    await record('revisions:pos', '/api/data-revisions?view=pos');
    await record('history:page', '/api/order-history?pageSize=25');
    await record('history:date', '/api/order-history?from=2026-12-01&to=2026-12-07');
    for (const [name, query] of [
      ['name', 'q=Pelanggan%20Simulasi'], ['invoice', 'q=INV-120726'],
      ['phone', 'q=080000000001'], ['total', 'q=125000'],
      ['status', 'status=DIAMBIL'], ['second-page', 'page=2']
    ]) await record('history:' + name, '/api/order-history?' + query);
    if (dataset.oldestId) await record('history:detail', '/api/order-history/' + dataset.oldestId);
    await record('stock:balances', '/api/stock-balances');
    await record('stock:movement', '/api/stock-movements?date=2026-12-07&limit=15');
    await record('barcode:lookup', '/api/pos-barcodes/lookup?code=' + dataset.mappings[0].code);
    for (const [name, [from, to]] of Object.entries(ranges)) {
      await record('report:' + name, '/api/reports?from=' + from + '&to=' + to);
    }
  }
  if (mode === 'all' || mode === 'stock-scan') {
    const catalog = await api.request('/api/stock/scan/catalog');
    assert.equal(catalog.status, 200);
    const code = catalog.data.materials.find(row => row.barcode && row.active !== false)?.barcode;
    assert.ok(code, 'Expected a fixture material with a barcode');
    await record('stock-scan:controls', '/api/stock/scan/controls');
    await record('stock-scan:catalog', '/api/stock/scan/catalog');
    await record('stock-scan:lookup', '/api/stock/scan/catalog/' + encodeURIComponent(code));
    await record('stock-scan:history', '/api/stock/scan/history?limit=10');
    if (mode === 'stock-scan') return scenarios;
  }
  if (mode === 'scale') {
    for (const view of ['pos', 'projects', 'stock']) await record('bootstrap:' + view, '/api/bootstrap?view=' + view);
    await record('history:page', '/api/order-history?pageSize=25');
    await record('report:month', '/api/reports?from=2026-12-01&to=2026-12-31');
    await record('refresh:catalog', '/api/data-refresh?view=pos&section=catalog');
  }
  for (const count of mode === 'scale' ? [1, 25, 100] : [1, 5, 10, 25, 50, 100]) {
    await record('cart:quote:' + count, '/api/orders/check', 'POST', cartBody(count), data => {
      assert.equal(data.items.length, count);
      assert.equal(data.total, data.items.reduce((sum, item) => sum + item.subtotal, 0));
    });
  }
  const body = { ...cartBody(25), includeRevision: false, review: true };
  await record('cart:review:catalog-only:25', '/api/orders/check', 'POST', body, data => {
    assert.equal(data.items.length, 25);
    assert.equal(data.invalid.length, 0);
  });
  return scenarios;
}

const result = await withFixture(options, async (url, dataset) => {
  if (mode !== 'overhead') {
    return withServer(url, {}, async server => {
      const api = await login(server.origin);
      const before = await server.runtime();
      const measurements = await run(api, dataset);
      return {
        dataset: dataset.config, counts: dataset.counts, postgres: dataset.postgres, jsonBytes: dataset.jsonBytes,
        samples, warmups, network: 'loopback HTTP', cache: 'warm', concurrency: 1,
        measurements, runtime: { before, after: await server.runtime() }, logs: server.logUsage()
      };
    });
  }
  const repetitions = integer(options.repetitions, 3, 1, 6);
  const workload = cartBody(10);
  let control;
  const measurements = [];
  // Alternate the order so a warmed page cache does not always favor one mode.
  for (let cycle = 0; cycle < repetitions; cycle += 1) {
    const treatments = cycle % 2 ? [1, 0.05, null] : [null, 0.05, 1];
    for (const sample of treatments) {
      const profile = sample !== null;
      const measurement = await withServer(url, { profiling: profile, sample, timing: false }, async server => {
        const api = await login(server.origin);
        const request = () => api.request('/api/orders/check', 'POST', workload);
        const check = await request();
        assert.equal(check.status, 200);
        if (!control) control = check.data;
        assert.ok(isDeepStrictEqual(control, check.data), 'Quote must be identical in every treatment');
        for (let index = 0; index < warmups; index += 1) assert.equal((await request()).status, 200);
        const before = await server.runtime();
        const logsBefore = server.logUsage();
        const timing = await repeat(samples, 0, request);
        const after = await server.runtime();
        const logsAfter = server.logUsage();
        return { cycle, profile, sample, ...timing, before, after, logs: {
          count: logsAfter.count - logsBefore.count, bytes: logsAfter.bytes - logsBefore.bytes
        } };
      });
      measurements.push(measurement);
    }
  }
  return { dataset: dataset.config, counts: dataset.counts, postgres: dataset.postgres, samples, warmups,
    equalQuotes: true, network: 'loopback HTTP', cache: 'warm', concurrency: 1, measurements };
});
await saveReport(mode === 'all' ? 'api' : mode, options, result);
