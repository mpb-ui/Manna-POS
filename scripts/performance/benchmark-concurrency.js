import assert from 'node:assert/strict';
import pg from 'pg';
import { setTimeout as sleep } from 'node:timers/promises';
import { basket } from './generate-fixtures.js';
import { withFixture } from './fixture-database.js';
import { args, integer, login, saveReport, summarize, withServer } from './support.js';

const options = args();
const rounds = integer(options.rounds, 4, 2, 12);
const concurrency = (options.concurrency || '1,3,5,10,20').split(',')
  .map(value => integer(value, 1, 1, 20));
const allWorkers = Math.max(...concurrency);

async function lockSamples(pool, signal) {
  let samples = 0, blockedSamples = 0, maxBlocked = 0, maxClients = 0;
  while (!signal.aborted) {
    const { rows: [row] } = await pool.query("SELECT count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS blocked, count(*)::int AS clients FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()");
    samples += 1;
    if (row.blocked) blockedSamples += 1;
    maxBlocked = Math.max(maxBlocked, row.blocked);
    maxClients = Math.max(maxClients, row.clients);
    await sleep(25, undefined, { signal }).catch(error => { if (error.name !== 'AbortError') throw error; });
  }
  return { samples, blockedSamples, maxBlocked, maxClients };
}

async function ok(client, path, method, body, headers) {
  const response = await client.request(path, method, body, headers);
  assert.equal(response.status >= 200 && response.status < 300, true, 'Setup failed for ' + method + ' (' + response.status + ')');
  return response.data;
}

const result = await withFixture({ ...options, jobs: Math.max(100, Number(options.jobs) || 100) }, async (url, dataset) =>
  withServer(url, {}, async server => {
    const owner = await login(server.origin);
    const workers = [];
    for (let index = 0; index < allWorkers; index += 1) {
      workers.push(await login(server.origin, 'perf-' + String(index).padStart(2, '0')));
    }
    const master = await ok(owner, '/api/bootstrap?view=master', 'GET');
    const basePrice = master.allProducts.find(product => product.id === 'perf-mug').price;
    const jobs = master.orders.flatMap(order => order.items
      .filter(item => item.status === 'CETAK' && item.stockTiming !== 'SALE')
      .map(item => [order.id, item.itemId]));
    const picJobs = master.orders.flatMap(order => order.items
      .filter(item => item.status === 'DESAIN' && item.stockTiming !== 'SALE')
      .map(item => [order.id, item.itemId]));
    const stock = (await ok(owner, '/api/stock-balances', 'GET')).inventory
      .find(row => row.sku.startsWith('PERF-MAT-') && row.stockMethod === 'UNIT');
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    const measurements = [];
    const history = '/api/order-history?pageSize=25&q=Pelanggan%20Simulasi';
    const report = '/api/reports?from=2026-12-01&to=2026-12-31';
    const quote = { items: basket(10), includeItems: true, includeRevision: true, validateRetailStock: true };
    let serial = 0;
    try {
      for (const clients of concurrency) {
        const before = await server.runtime();
        const controller = new AbortController();
        const observation = lockSamples(pool, controller.signal);
        const start = performance.now(), events = [];
        const createIds = [];
        const performed = new Set();
        const mark = async (operation, work) => {
          const then = performance.now();
          try {
            const response = await work(), state = response.status;
            const success = state >= 200 && state < 300;
            events.push({ operation, elapsedMs: response.elapsedMs, status: state,
              responseBytes: response.responseBytes, timing: response.timing });
            if (success && operation === 'draft') createIds.push(response.data.id);
            if (success && operation === 'stock-adjust') performed.add(response.data.movement.id);
            return response;
          } catch (error) {
            events.push({ operation, elapsedMs: performance.now() - then,
              status: error.name === 'TimeoutError' ? 'timeout' : 'error' });
          }
        };
        try {
          await Promise.all(workers.slice(0, clients).map(async (worker, index) => {
            // Use real role checks. Workers interleave activity without touching each other's jobs.
            for (let turn = 0; turn < rounds; turn += 1) {
              if (worker.user.role === 'CASHIER') {
                await mark('cart-quote', () => worker.request('/api/orders/check', 'POST', quote));
                if (turn === 0) {
                  const number = ++serial;
                  await mark('draft', () => worker.request('/api/orders', 'POST', {
                    customerId: dataset.customer.id, customerName: dataset.customer.name, phone: dataset.customer.phone,
                    requestId: 'perf-checkout-' + number, items: basket(1)
                  }));
                  const job = picJobs.shift();
                  if (job) await mark('pic', () => worker.request('/api/orders/' + job[0] + '/items/' + job[1] + '/design-pic',
                    'PATCH', { designPic: 'Operator Simulasi A' }));
                } else await mark('history', () => worker.request(history));
              } else if (worker.user.role === 'PRINT') {
                if (turn === 0 && jobs.length) {
                  const [id, item] = jobs.shift();
                  await mark('project-status', () => worker.request('/api/orders/' + id + '/items/' + item + '/project-status',
                    'PATCH', { expectedStatus: 'CETAK', status: 'FINISHING' }));
                }
                await mark('project-bootstrap', () => worker.request('/api/bootstrap?view=projects'));
                await mark('revisions', () => worker.request('/api/data-revisions?view=projects'));
              } else if (worker.user.role === 'WAREHOUSE') {
                if (turn % 2 === 0) await mark('stock-adjust', () => worker.request('/api/inventory/' + encodeURIComponent(stock.sku),
                  'PATCH', { change: 1, reason: 'Mutasi sintetis', requestId: 'perf-stock-' + clients + '-' + index + '-' + turn }));
                await mark('stock-balances', () => worker.request('/api/stock-balances'));
              } else {
                if (index === 3 && turn === 0) await editMaster(worker);
                await mark('history', () => worker.request(history));
                await mark('report-month', () => worker.request(report));
              }
            }
          }));
        } finally { controller.abort(); }
        const elapsedMs = performance.now() - start;
        const locks = await observation;
        const after = await server.runtime();
        const successful = events.filter(row => row.status >= 200 && row.status < 300);
        const errors = events.filter(row => !successful.includes(row));
        const aggregateErrors = {};
        for (const error of errors) aggregateErrors[error.status] = (aggregateErrors[error.status] || 0) + 1;
        const all = summarize(successful, aggregateErrors);
        const perOperation = [...new Set(events.map(row => row.operation))].map(operation => ({
          operation, ...summarize(successful.filter(row => row.operation === operation),
            Object.fromEntries(Object.entries(aggregateErrors).map(([status]) => [status,
              errors.filter(row => row.operation === operation && String(row.status) === status).length
            ]).filter(([, count]) => count)))
        }));
        const state = (await pool.query("SELECT data->'orders' AS orders, data->'inventory' AS inventory FROM app_state WHERE id = 'main'")).rows[0];
        const created = new Set(state.orders.filter(order => createIds.includes(order.id)).map(order => order.id));
        assert.equal(created.size, createIds.length, 'Lost or duplicate synthetic draft');
        const endingStock = state.inventory.find(row => row.sku === stock.sku).quantity;
        assert.equal(endingStock, stock.quantity + performed.size, 'Lost or duplicate stock mutation');
        stock.quantity = endingStock;
        measurements.push({ clients, requests: events.length, elapsedMs, requestsPerSecond: events.length * 1000 / elapsedMs,
          errorRate: errors.length / events.length, all, perOperation, locks, runtime: { before, after },
          reconciledDrafts: created.size, reconciledStockAdjustments: performed.size });
        async function editMaster(worker) {
          const snapshot = await ok(worker, '/api/bootstrap?view=master', 'GET');
          const mug = snapshot.allProducts.find(product => product.id === 'perf-mug');
          await mark('master-edit', () => worker.request('/api/products/perf-mug', 'PUT',
            { ...mug, productEditorVersion: 1, price: basePrice + clients },
            { 'X-Manna-Record-Version': snapshot.recordVersions['products/perf-mug'] }));
        }
      }
      return { dataset: dataset.config, counts: dataset.counts, postgres: dataset.postgres, rounds,
        network: 'loopback HTTP', cache: 'warm', observerIntervalMs: 25, measurements };
    } finally { await pool.end(); }
  }));
await saveReport('concurrency', options, result);
