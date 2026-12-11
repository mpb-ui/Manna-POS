import assert from 'node:assert/strict';
import test from 'node:test';
import { PosSnapshotCache, selectPosState } from '../lib/pos-state.js';
import { splitA3Categories } from '../lib/a3-presentation.js';
import { LEGACY_DTF_SHIRT_ID } from '../public/dtf-variants.js';
import { stockReadiness } from '../lib/order-assistance.js';

const material = { materialId: 'paper', sku: 'PAPER', productName: 'Kertas', quantity: 20 };
const source = { materialId: 'paper', units: 2 };
const cart = { items: [{ materials: [source] }] };

test('POS snapshots honor persisted A3 scopes and still normalize an unsplit catalogue', () => {
  const paper = 'Print A3+', sticker = 'Sticker A3+', id = 'fin-a3-sticker-kisscut';
  const state = {
    catalogOptions: { categories: [paper, sticker], categoryKeys: { [paper]: 'print-a3', [sticker]: 'sticker-a3' } },
    products: [{ id: 'sticker-fixture', category: sticker, a3Kind: 'sticker', finishingIds: [id] }],
    finishings: [{ id, categories: [paper] }],
    orders: []
  };
  for (const [version, expected] of [[1, paper], [0, sticker]]) {
    const full = structuredClone({ ...state, a3CategorySplitVersion: version });
    for (const view of ['bootstrap', 'quote']) {
      const projected = selectPosState(full, view);
      assert.equal(projected.a3CategorySplitVersion, version);
      const hydratedFull = structuredClone(full);
      splitA3Categories(hydratedFull);
      splitA3Categories(projected);
      assert.deepEqual(projected.finishings, hydratedFull.finishings);
      assert.deepEqual(projected.finishings[0].categories, [expected]);
    }
  }
});

test('projected cart keeps edit context and every eligible reservation, including closed legacy DTF', () => {
  const order = (id, fields) => ({ id, status: 'CETAK', paymentConfirmed: true, items: [{ materials: [source] }], ...fields });
  const orders = [
    order('printing'),
    order('draft', { status: 'MENUNGGU_PEMBAYARAN', paymentConfirmed: false }),
    order('picked-up', { status: 'DIAMBIL' }),
    order('legacy-shirt', { status: 'DIAMBIL', items: [{ productId: LEGACY_DTF_SHIRT_ID, materials: [source] }] }),
    order('paid-shirt', { status: 'SELESAI', items: [{ dtfPackageId: 'test-pack', materials: [source] }] }),
    order('cancelled-legacy', { cancelledAt: '2026-12-01' }),
    order('committed-invoice', { stockCommitted: true }),
    order('committed-line', { items: [{ stockCommitted: true, materials: [source] }] })
  ];
  const state = { orders, inventory: [material], payments: ['unneeded'], depositLedger: ['unneeded'] };
  const quote = selectPosState(state, 'quote');
  assert.deepEqual(quote.orders.map(row => row.id), ['printing', 'legacy-shirt', 'paid-shirt', 'cancelled-legacy', 'committed-line']);
  assert.deepEqual(stockReadiness(quote, cart), stockReadiness(state, cart));
  assert.equal(stockReadiness(quote, cart).rows[0].reserved, 6);
  assert.ok(!Object.hasOwn(quote, 'payments') && !Object.hasOwn(quote, 'depositLedger'));
  const edit = selectPosState(state, 'quote', 'picked-up');
  assert.deepEqual(edit.orders.find(row => row.id === 'picked-up'), orders[2]);
  assert.deepEqual(stockReadiness(edit, cart, { excludeOrderId: 'printing' }), stockReadiness(state, cart, { excludeOrderId: 'printing' }));
  assert.deepEqual(selectPosState(state, 'catalog', 'picked-up').orders, [orders[2]]);
  assert.ok(!Object.hasOwn(selectPosState(state, 'catalog'), 'orders'));
});

test('POS cache coalesces cold reads and keeps overlapping requests on their observed database versions', async () => {
  const cache = new PosSnapshotCache();
  let version = 'first', reads = 0, release, started;
  const startedReading = new Promise(resolve => { started = resolve; });
  const waitForRelease = new Promise(resolve => { release = resolve; });
  const load = async () => {
    const observed = version;
    reads += 1;
    if (observed === 'first') {
      started();
      await waitForRelease;
    }
    return { version: observed, data: { price: observed === 'first' ? 4 : 7 } };
  };
  const read = () => cache.read('quote', async () => version, load);
  const first = read();
  await startedReading;
  const concurrent = read();
  await Promise.resolve();
  version = 'second';
  const afterCommit = read();
  release();
  assert.equal((await first).data.price, 4);
  assert.equal((await concurrent).data.price, 4);
  const latest = await afterCommit;
  assert.equal(latest.data.price, 7);
  latest.data.price = 1;
  assert.equal((await read()).data.price, 7);
  assert.equal(reads, 2);
});

test('POS cache retries failed fills and skips retention for large projections', async () => {
  const cache = new PosSnapshotCache();
  const readVersion = async () => 'versi';
  await assert.rejects(cache.read('bootstrap', readVersion, async () => { throw new Error('failed read'); }), /failed read/);
  let requests = 0;
  const load = async () => {
    requests += 1;
    return { version: 'versi', data: { large: 'x'.repeat(2 * 1024 * 1024) } };
  };
  await cache.read('bootstrap', readVersion, load);
  await cache.read('bootstrap', readVersion, load);
  assert.equal(requests, 2);
});
