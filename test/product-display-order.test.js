import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { editableVersion } from '../lib/data-revisions.js';
import { migratePaperDisplayOrder, retainProductDisplayOrder, saveProductDisplayOrder } from '../lib/product-display-order.js';
import {
  duplicateProductIds, manualProductOrderCategories, productCatalogMode, productDisplayOrder,
  PRODUCT_DISPLAY_ORDER_VERSION_KEY, sortProductsByDisplayOrder
} from '../public/product-display-order.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const orderUrl = '/api/products/display-order';
const masterUrl = '/api/data-refresh?view=master&section=catalog';
const headers = version => ({ headers: { 'X-Manna-Record-Version': version } });
const version = data => data.recordVersions[PRODUCT_DISPLAY_ORDER_VERSION_KEY];
const effectiveOrder = data => productDisplayOrder(data.allProducts, data.catalogOptions, data.productDisplayOrder);

test('urutan produk memakai mode katalog dan mempertahankan setiap record legacy', () => {
  const catalogOptions = {
    categories: ['Barang Kantor', 'Display & Banner', 'Cetak Kertas', 'LF Baru', 'Cetak Sticker'],
    categoryKeys: { 'Barang Kantor': 'atk', 'Display & Banner': 'display-banner', 'Cetak Kertas': 'produk-kertas', 'LF Baru': 'cat-qa', 'Cetak Sticker': 'sticker-a3' }
  };
  assert.deepEqual(manualProductOrderCategories(catalogOptions).map(({ id, mode }) => [id, mode]), [
    ['display-banner', 'cards'], ['produk-kertas', 'cards'], ['cat-qa', 'cards'], ['sticker-a3', 'a3']
  ]);
  for (const id of ['atk', 'akrilik', 'stempel']) assert.equal(productCatalogMode(id, 'Label yang diubah'), 'list');
  assert.equal(productCatalogMode('print-a3', 'Label yang diubah'), 'a3');
  const products = [
    { id: 'one', sku: 'ID-1', category: 'Display & Banner' },
    { id: 'two', sku: 'ID-2A', category: 'Display & Banner' },
    { id: 'three', sku: 'ID-3', category: 'Display & Banner', active: false },
    { id: 'two', sku: 'ID-2B', category: 'LF Baru' },
    { id: 'two', sku: 'ID-2C', category: 'Display & Banner' },
    { id: 'four', sku: 'ID-4', category: 'Display & Banner', deletedAt: '2026-01-01' }
  ];
  assert.deepEqual([...duplicateProductIds(products)], ['two']);
  const rows = products.filter(row => row.category === 'Display & Banner' && !row.deletedAt);
  const original = [...rows];
  assert.strictEqual(sortProductsByDisplayOrder(rows), rows);
  assert.deepEqual(sortProductsByDisplayOrder(rows, ['two', 'missing']).map(row => row.sku), ['ID-2A', 'ID-2C', 'ID-1', 'ID-3']);
  assert.deepEqual(rows, original);
  const state = { products, catalogOptions, productDisplayOrder: {} };
  assert.throws(() => saveProductDisplayOrder(state, { 'display-banner': ['two', 'one', 'three', 'two'] }), { code: 'DUPLICATE_PRODUCT_ID' });
  assert.throws(() => saveProductDisplayOrder(state, { 'cat-qa': ['two'] }), { code: 'DUPLICATE_PRODUCT_ID' });
  assert.deepEqual(state.productDisplayOrder, {});
  assert.equal(products.length, 6);
});

test('migrasi Produk Kertas menggabungkan urutan setiap tab tanpa menulis ulang produk atau histori', () => {
  const category = 'Cetak Kertas';
  const paper = 'cat-uji-kertas';
  const state = {
    catalogOptions: { categories: [category, 'Display & Banner'], categoryKeys: { [category]: paper }, paperProductCategoryId: paper },
    products: [
      { id: 'b1', name: 'Brosur Lipat', paperProductTab: 'brosur' },
      { id: 'k1', name: 'Kartu Nama AP260' },
      { id: 'v1', name: 'Voucher' },
      { id: 'k2', name: 'Kartu Nama AP150', active: false },
      { id: 'k3', name: 'Kartu Nama Hapus', deletedAt: '2026-01-01' },
      { id: 'n1', name: '[RIM] Buku Nota NCR' },
      { id: 'mf', name: 'Map Folder A4' },
      { id: 'u1', name: 'Brosur tanpa tab', paperProductTab: 'unassigned' },
      { id: 'tc', name: 'Tent Card AP310' },
      { id: 'b2', name: 'Brosur RIM' },
      { id: 'b2', name: 'Brosur ID Ganda' }
    ].map(row => ({ category, ...row })),
    orders: [{ id: 'historic', items: [{ productId: 'k1', category: 'Produk Kertas', paperProductTab: 'kartu-nama' }] }],
    productDisplayOrder: { [paper + '/kartu-nama']: ['k2', 'k3', 'k1', 'hilang'],
      [paper + '/brosur']: ['b2', 'b1', 'b2'], 'display-banner': ['baris-lain'] }
  };
  const before = structuredClone(state);
  assert.equal(migratePaperDisplayOrder(state), true);
  assert.deepEqual(state.productDisplayOrder, {
    [paper]: ['k2', 'k1', 'b2', 'b1', 'n1', 'tc', 'mf', 'v1', 'u1'], 'display-banner': ['baris-lain']
  });
  assert.deepEqual(state.products, before.products);
  assert.deepEqual(state.orders, before.orders);
  state.productDisplayOrder[paper].reverse();
  const manuallyOrdered = structuredClone(state);
  assert.equal(migratePaperDisplayOrder(state), false);
  assert.deepEqual(state, manuallyOrdered);
});

test('perubahan produk belum mengaktifkan urutan manual A3 dan simpan pertama mengganti versi', () => {
  const state = {
    catalogOptions: { categories: ['Cetak A3'], categoryKeys: { 'Cetak A3': 'print-a3' } },
    products: [{ id: 'z', category: 'Cetak A3' }],
    productDisplayOrder: {}
  };
  retainProductDisplayOrder(state, () => state.products.push({ id: 'a', category: 'Cetak A3' }));
  assert.deepEqual(state.productDisplayOrder, {});
  const record = { collection: 'products', id: 'display-order' };
  const before = editableVersion(state, record);
  saveProductDisplayOrder(state, { 'print-a3': ['z', 'a'] });
  assert.notEqual(editableVersion(state, record), before);
  retainProductDisplayOrder(state, () => state.products.push({ id: 'b', category: 'Cetak A3' }));
  assert.deepEqual(state.productDisplayOrder, { 'print-a3': ['z', 'a', 'b'] });
});

async function verifyOrder(t, databaseUrl = '') {
  const base = await startStockTestServer(t, { databaseUrl });
  const owner = await stockTestLogin(base);
  const secondOwner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji Urutan Produk', username: 'qa-urutan-produk', role: 'CASHIER', pin: '6789' });
  const cashier = await stockTestLogin(base, 'qa-urutan-produk', '6789');
  await owner.ok('/api/categories/products', 'POST', { name: 'Produk Kertas' });
  const { options } = await owner.ok('/api/categories/products', 'POST', { name: 'Produk Uji Kartu' });
  const paper = options.categoryKeys['Produk Kertas'];
  const target = options.categoryKeys['Produk Uji Kartu'];
  const create = (sku, name, category, extra = {}) => owner.ok('/api/products', 'POST', {
    sku, name, category, saleUnit: 'lbr', price: 15000, productEditorVersion: 1, machineIds: ['mach-digital'],
    baseCost: 5500, materialSources: [{ materialId: 'mat-art150', quantity: 1 }],
    wholesaleEnabled: true, priceTiers: [{ min: 3, max: null, price: 12000 }], ...extra
  });
  const a = await create('QA-URUT-1', 'Uji Banner Ramping', 'Display & Banner');
  const b = await create('QA_URUT_1', 'Uji Banner Besar', 'Display & Banner', { active: false });
  assert.notEqual(a.id, b.id);
  const k1 = await create('QA-KERTAS-1', 'Kartu Nama Uji Urut', 'Produk Kertas');
  const k2 = await create('QA-KERTAS-2', 'Kartu Nama Uji Urut Dua', 'Produk Kertas');
  const k3 = await create('QA-KERTAS-3', 'Brosur Uji Urut', 'Produk Kertas');
  const k4 = await create('QA-KERTAS-4', 'Kertas Uji Lepas', 'Produk Kertas', { active: false });
  const c = await create('QA-TUJUAN-1', 'Uji Produk Tujuan', 'Produk Uji Kartu');
  const d = await create('QA-TUJUAN-2', 'Uji Produk Tujuan Dua', 'Produk Uji Kartu');
  const items = [{ productId: a.id, quantity: 3 }];
  const quote = () => owner.ok('/api/orders/check', 'POST', { items, includeItems: true });
  const originalQuote = await quote();
  assert.equal(originalQuote.total, 36000);
  const invoice = await owner.ok('/api/orders', 'POST', {
    customerName: 'Pelanggan Uji Urutan Produk', phone: '081200000089', confirmed: false, items
  });
  const originalBootstrap = await owner.ok('/api/bootstrap');
  const initial = await owner.ok(masterUrl);
  const original = effectiveOrder(initial.data);
  assert.deepEqual(initial.data.productDisplayOrder, {});
  assert.deepEqual(original['display-banner'], initial.data.allProducts.filter(p => p.category === 'Display & Banner').map(p => p.id));
  assert.deepEqual(original[paper], [k1.id, k2.id, k3.id, k4.id]);
  const proposal = {
    'display-banner': [...original['display-banner']].reverse(),
    'lf-poster': [...original['lf-poster']].reverse(),
    'print-a3': [...original['print-a3']].reverse(),
    'sticker-a3': [...original['sticker-a3']].reverse(),
    [paper]: [k3.id, k2.id, k4.id, k1.id]
  };
  const save = (groups, expected = version(initial.data), user = owner) => user.request(orderUrl, 'PUT', { groups }, headers(expected));
  assert.equal((await owner.request(orderUrl, 'PUT', { groups: proposal })).status, 428);
  assert.equal((await save(proposal, version(initial.data), cashier)).status, 403);
  const invalidGroups = [
    null, [], {},
    { ...proposal, 'print-a3': [...original['print-a3'].slice(1), original['sticker-a3'][0]] }, { ...proposal, atk: [] },
    { ...proposal, [`${paper}/kartu-nama`]: [k1.id, k2.id] },
    { ...proposal, [paper]: [k1.id, k2.id, k3.id, k1.id] },
    { ...proposal, [paper]: [k1.id] },
    { ...proposal, [paper]: [k1.id, k2.id, k3.id, 0] }
  ];
  for (const groups of invalidGroups) assert.equal((await save(groups)).status, 422, JSON.stringify(groups));
  assert.deepEqual((await owner.ok(masterUrl)).data.productDisplayOrder, {});

  const alternative = { ...proposal, 'display-banner': [...original['display-banner'].slice(1), original['display-banner'][0]] };
  const attempts = await Promise.all([save(proposal), save(alternative, version(initial.data), secondOwner)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409], JSON.stringify(attempts));
  assert.equal(attempts.find(result => result.status === 409).body.code, 'STALE_MASTER_DATA');
  const winner = attempts.find(result => result.status === 200).body;
  const refreshed = await owner.ok(masterUrl);
  assert.deepEqual(refreshed.data.productDisplayOrder, winner.productDisplayOrder);
  assert.deepEqual(refreshed.data.allProducts, initial.data.allProducts);
  assert.deepEqual(refreshed.data.finishingDisplayOrder, initial.data.finishingDisplayOrder);
  assert.equal(version(refreshed.data), winner.version);
  assert.equal(refreshed.revision.counters.products, initial.revision.counters.products + 1);
  for (const group of ['pricing', 'promotions', 'production', 'finishings', 'inventory']) {
    assert.equal(refreshed.revision.counters[group], initial.revision.counters[group]);
  }
  const pos = await cashier.ok('/api/data-refresh?view=pos&section=catalog');
  assert.deepEqual(pos.data.productDisplayOrder, winner.productDisplayOrder);
  assert.equal(pos.data.products.some(product => product.id === b.id), false);
  const cartReview = await cashier.ok('/api/orders/check', 'POST', { items, review: true, includeCatalog: true });
  assert.deepEqual(cartReview.catalog.productDisplayOrder, winner.productDisplayOrder);
  assert.deepEqual(await quote(), originalQuote);
  const afterBootstrap = await owner.ok('/api/bootstrap');
  assert.deepEqual(afterBootstrap.inventory, originalBootstrap.inventory);
  assert.deepEqual(afterBootstrap.orders.find(order => order.id === invoice.id).items, invoice.items);

  const update = (product, patch, expected) => owner.ok('/api/products/' + product.id, 'PUT', { ...product, ...patch }, expected ? headers(expected) : undefined);
  const edited = await update(a, { name: 'Uji Banner Ramping Edit', sku: 'QA-URUT-1-EDIT', price: 18000 },
    initial.data.recordVersions[`products/${a.id}`]);
  assert.equal(edited.id, a.id);
  const revived = await update(b, { active: true });
  await update(k1, { name: 'Brosur Nama Uji Tanpa Pindah Urutan' });
  const revivedPaper = await update(k4, { name: 'Brosur Kertas Lepas Uji', active: true });
  assert.equal(revivedPaper.paperProductTab, undefined);
  const metadata = await owner.ok(masterUrl);
  assert.deepEqual(metadata.data.productDisplayOrder, winner.productDisplayOrder);
  assert.equal(version(metadata.data), winner.version);
  const revivedIds = (await cashier.ok('/api/data-refresh?view=pos&section=catalog')).data.products.map(product => product.id);
  assert.ok([revived.id, revivedPaper.id].every(id => revivedIds.includes(id)));

  const appended = await create('QA-URUT-3', 'Uji Produk Terakhir', 'Display & Banner');
  assert.deepEqual(effectiveOrder((await owner.ok(masterUrl)).data)['display-banner'], [...winner.productDisplayOrder['display-banner'], appended.id]);
  const appendedPaper = await create('QA-KERTAS-5', 'Kartu Nama Uji Terakhir', 'Produk Kertas');
  await update(edited, { category: 'Produk Uji Kartu' });
  const moved = effectiveOrder((await owner.ok(masterUrl)).data);
  assert.deepEqual(moved[target], [c.id, d.id, a.id]);
  assert.deepEqual(moved[paper], [...proposal[paper], appendedPaper.id]);
  assert.ok(!moved['display-banner'].includes(a.id));
  await owner.ok('/api/products/' + revived.id, 'DELETE');
  const archived = (await owner.ok(masterUrl)).data;
  assert.ok(!Object.values(archived.productDisplayOrder).flat().includes(revived.id));
  assert.ok(!archived.allProducts.some(product => product.id === revived.id));
  await owner.ok('/api/categories/products/' + encodeURIComponent('Produk Uji Kartu'), 'PUT', { name: 'Produk Kartu Uji Berganti Nama' });
  await owner.ok('/api/categories/products/' + encodeURIComponent('Produk Kertas'), 'PUT', { name: 'Cetak Kertas Uji' });
  const final = (await owner.ok(masterUrl)).data;
  assert.deepEqual(effectiveOrder(final)[target], [c.id, d.id, a.id]);
  assert.deepEqual(effectiveOrder(final)[paper], moved[paper]);
  assert.deepEqual((await owner.ok('/api/order-history/' + invoice.id)).items, invoice.items);
  if (databaseUrl) {
    const nextBase = await startStockTestServer(t, { databaseUrl });
    const restarted = await stockTestLogin(nextBase);
    assert.deepEqual((await restarted.ok(masterUrl)).data.productDisplayOrder, final.productDisplayOrder);
    assert.deepEqual((await restarted.ok('/api/order-history/' + invoice.id)).items, invoice.items);
  }
}

test('API urutan produk memvalidasi batch dan menjaga harga, stok, ID serta histori', { timeout: 30000 }, t => verifyOrder(t));

test('urutan Produk bertahan setelah proses PostgreSQL dimulai ulang', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 60000
}, async t => {
  const url = new URL(process.env.TEST_SECURITY_DATABASE_URL);
  const pool = new pg.Pool(databaseConfig(url.toString()));
  const schema = 'product_order_' + randomUUID().replaceAll('-', '');
  await pool.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-csearch_path=' + schema);
  try { await t.test('mutasi lalu baca dari proses baru', inner => verifyOrder(inner, url.toString())); }
  finally { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); await pool.end(); }
});
