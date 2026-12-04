import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { groupFinishingDisplay } from '../public/finishing-types.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const orderUrl = '/api/finishings/display-order';
const masterUrl = '/api/data-refresh?view=master&section=catalog';
const headers = version => ({ headers: { 'X-Manna-Record-Version': version } });
const version = catalog => catalog.recordVersions['finishings/display-order'];

test('urutan tampilan memakai ID Master Data dan menjaga salinan nilai produk', () => {
  const master = [
    { id: 'cut-first', type: 'CUTTING', name: 'Potong pertama' },
    { id: 'cut-second', type: 'CUTTING', name: 'Potong kedua' },
    { id: 'cut-last', type: 'CUTTING', name: 'Potong terakhir' }
  ];
  const first = { ...master[0], name: 'Nama pada salinan lama', price: 2500 };
  const second = { ...master[1], price: 1000 };
  const productOptions = [first, second];
  const before = structuredClone(productOptions);
  const [group] = groupFinishingDisplay(productOptions, master, { CUTTING: ['cut-second', 'cut-last', 'cut-first'] });
  assert.deepEqual(group.items, [second, first]);
  assert.strictEqual(group.items[1], first);
  assert.deepEqual(productOptions, before);
});

async function verifyDisplayOrder(t, databaseUrl = '') {
  const base = await startStockTestServer(t, { databaseUrl });
  const owner = await stockTestLogin(base);
  const create = (name, code, type, price) => owner.ok('/api/finishings', 'POST', {
    name, code, type, price, rule: 'free', quantitySource: 'product', categories: ['Print A3+']
  });
  const first = await create('Cutting setengah uji', 'QA-URUT-C1', 'CUTTING', 2500);
  const second = await create('Cutting kecil uji', 'QA-URUT-C2', 'CUTTING', 3500);
  const laminate = await create('Laminating uji urutan', 'QA-URUT-L1', 'LAMINATING', 5000);
  const product = await owner.ok('/api/products', 'POST', {
    name: 'Kertas uji urutan', sku: 'QA-URUT', category: 'Print A3+', saleUnit: 'lbr', price: 10000,
    productEditorVersion: 1, machineIds: ['mach-digital'], finishingIds: [second.id, laminate.id, first.id]
  });
  const line = { productId: product.id, quantity: 2, finishing: [{ id: first.id }, { id: laminate.id }] };
  const invoice = await owner.ok('/api/orders', 'POST', { customerName: 'Uji Urutan', phone: '081200000041', items: [line] });
  const initial = await owner.ok(masterUrl);
  const snapshot = initial.data;
  assert.deepEqual(snapshot.finishingDisplayOrder.CUTTING, snapshot.finishings.filter(row => row.type === 'CUTTING').map(row => row.id));
  const otherCutting = snapshot.finishingDisplayOrder.CUTTING.slice(0, -2);
  const proposed = { ...snapshot.finishingDisplayOrder, CUTTING: [first.id, second.id, ...otherCutting] };
  const alternative = { ...proposed, CUTTING: [second.id, first.id, ...otherCutting] };
  const save = (groups, expected = version(snapshot), actor = owner) => actor.request(orderUrl, 'PUT', { groups }, headers(expected));
  assert.equal((await owner.request(orderUrl, 'PUT', { groups: proposed })).status, 428);
  const invalid = [
    { ...proposed, CUTTING: [first.id, first.id, ...otherCutting] },
    { ...proposed, CUTTING: [first.id, laminate.id, ...otherCutting] },
    { ...proposed, CUTTING: [first.id, 'fin-tidak-ada', ...otherCutting] },
    { ...proposed, CUTTING: proposed.CUTTING.slice(1) },
    { ...proposed, FINISHING: undefined }
  ];
  for (const groups of invalid) assert.equal((await save(groups)).status, 422);
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji Urutan', username: 'kasir-urutan', role: 'CASHIER', pin: '6789' });
  const cashier = await stockTestLogin(base, 'kasir-urutan', '6789');
  assert.equal((await save(proposed, version(snapshot), cashier)).status, 403);

  const attempts = await Promise.all([save(proposed), save(alternative)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409], JSON.stringify(attempts));
  const winner = attempts.find(result => result.status === 200).body;
  assert.equal(attempts.find(result => result.status === 409).body.code, 'STALE_MASTER_DATA');
  const refreshed = await owner.ok(masterUrl);
  assert.deepEqual(refreshed.data.finishingDisplayOrder, winner.finishingDisplayOrder);
  assert.equal(version(refreshed.data), winner.version);
  assert.deepEqual(refreshed.data.finishings, snapshot.finishings);
  assert.deepEqual(refreshed.data.products.find(row => row.id === product.id), snapshot.products.find(row => row.id === product.id));
  assert.equal(refreshed.revision.counters.finishings, initial.revision.counters.finishings + 1);
  for (const group of ['products', 'pricing', 'production']) assert.equal(refreshed.revision.counters[group], initial.revision.counters[group]);
  const pos = await cashier.ok('/api/data-refresh?view=pos&section=catalog');
  assert.deepEqual(pos.data.finishingDisplayOrder, winner.finishingDisplayOrder);
  const review = await cashier.ok('/api/orders/check', 'POST', { items: [line], review: true, includeCatalog: true });
  assert.deepEqual(review.catalog.finishingDisplayOrder, winner.finishingDisplayOrder);
  const quote = await owner.ok('/api/orders/check', 'POST', { items: [line], includeItems: true });
  assert.equal(quote.items[0].subtotal, invoice.items[0].subtotal);
  assert.deepEqual(quote.items[0].finishing, invoice.items[0].finishing);

  const currentCutting = winner.finishingDisplayOrder.CUTTING;
  const created = await create('Cutting baru uji', 'QA-URUT-C3', 'CUTTING', 4000);
  const getOrder = async () => (await owner.ok(masterUrl)).data.finishingDisplayOrder;
  const update = (item, changes) => owner.ok('/api/finishings/' + item.id, 'PUT', { ...item, ...changes });
  assert.deepEqual((await getOrder()).CUTTING, [...currentCutting, created.id]);
  const inactive = await update(first, { active: false, name: 'Cutting diubah uji', price: 4500 });
  assert.deepEqual((await getOrder()).CUTTING, [...currentCutting, created.id]);
  await update(inactive, { active: true });
  assert.deepEqual((await getOrder()).CUTTING, [...currentCutting, created.id]);
  const beforeMove = await getOrder();
  await update(created, { type: 'LAMINATING' });
  const afterMove = await getOrder();
  assert.deepEqual(afterMove.CUTTING, currentCutting);
  assert.deepEqual(afterMove.LAMINATING, [...beforeMove.LAMINATING, created.id]);
  assert.deepEqual((await owner.ok('/api/order-history/' + invoice.id)).items[0].finishing, invoice.items[0].finishing);

  if (databaseUrl) {
    const restarted = await startStockTestServer(t, { databaseUrl });
    const actor = await stockTestLogin(restarted);
    assert.deepEqual((await actor.ok(masterUrl)).data.finishingDisplayOrder, afterMove);
    assert.deepEqual((await actor.ok('/api/order-history/' + invoice.id)).items[0].finishing, invoice.items[0].finishing);
  }
}

test('urutan global atomik, dengan validasi, kontrol versi, serta harga dan histori tetap', t => verifyDisplayOrder(t));

test('urutan global bertahan setelah startup PostgreSQL berikutnya', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 60_000
}, async t => {
  const url = new URL(process.env.TEST_SECURITY_DATABASE_URL);
  const root = new pg.Pool(databaseConfig(url.toString()));
  const schema = 'finish_order_' + randomUUID().replaceAll('-', '');
  await root.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-csearch_path=' + schema);
  t.after(async () => {
    await root.query('DROP SCHEMA ' + schema + ' CASCADE');
    await root.end();
  });
  await verifyDisplayOrder(t, url.toString());
});
