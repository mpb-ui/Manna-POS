import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { editableVersion } from '../lib/data-revisions.js';
import { migratePaperDisplayOrder, retainProductDisplayOrder, saveProductDisplayOrder } from '../lib/product-display-order.js';
import {
  duplicateProductIds, HOME_FEATURED_GROUP, homeFeaturedMember, manualProductOrderCategories, productCatalogMode, productDisplayOrder,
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
    { id: 'two', sku: 'ID-2A', category: 'Display & Banner', featured: true },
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
  assert.throws(() => saveProductDisplayOrder(state, { [HOME_FEATURED_GROUP.id]: ['two'] }), { code: 'DUPLICATE_PRODUCT_ID' });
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

async function withOrderDatabase(t, verify) {
  const url = new URL(process.env.TEST_SECURITY_DATABASE_URL);
  const pool = new pg.Pool(databaseConfig(url.toString()));
  const schema = 'product_order_' + randomUUID().replaceAll('-', '');
  await pool.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-csearch_path=' + schema);
  try { await t.test('mutasi lalu baca dari proses baru', inner => verify(inner, url.toString())); }
  finally { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); await pool.end(); }
}

test('urutan Produk bertahan setelah proses PostgreSQL dimulai ulang', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 60000
}, t => withOrderDatabase(t, verifyOrder));

async function verifyHomeOrder(t, databaseUrl = '') {
  const base = await startStockTestServer(t, { databaseUrl });
  const owner = await stockTestLogin(base);
  const otherOwner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji Home', username: 'qa-home', role: 'CASHIER', pin: '5678' });
  const cashier = await stockTestLogin(base, 'qa-home', '5678');
  const { id: home } = HOME_FEATURED_GROUP;
  const read = () => owner.ok(masterUrl);
  const create = (sku, category, extra = {}) => owner.ok('/api/products', 'POST', {
    sku, name: sku, category, price: 15000, saleUnit: 'lbr', productEditorVersion: 1, machineIds: ['mach-digital'],
    baseCost: 4000, materialSources: [{ materialId: 'mat-art150', quantity: 0.375 }], featured: true, ...extra
  });
  const a = await create('QA-HOME-A', 'Display & Banner');
  const hidden = await create('QA-HOME-B', 'Display & Banner');
  const b = await create('QA-HOME-C', 'Print A3+');
  const promo = await create('QA-HOME-D', 'Print A3+', { discount: { enabled: true, type: 'nominal', value: 2000 } });
  const inactive = await create('QA-HOME-E', 'Merchandise', { active: false });
  const unlisted = await create('QA-HOME-F', 'Merchandise', { featured: false });
  const deleted = await create('QA-HOME-G', 'Merchandise', { featured: false });
  const later = await create('QA-HOME-H', 'Merchandise');
  await owner.ok('/api/products/' + deleted.id, 'DELETE');

  const update = (product, fields, client = owner) => client.ok('/api/products/' + product.id, 'PUT', { ...product, ...fields });
  const save = (groups, snapshot, client = owner) => client.request(orderUrl, 'PUT', { groups }, headers(version(snapshot.data)));
  const items = [{ productId: a.id, quantity: 4 }];
  const quote = () => owner.ok('/api/orders/check', 'POST', { items, includeItems: true });
  const beforeQuote = await quote();
  const order = await owner.ok('/api/orders', 'POST', { customerName: 'Pengujian Home', phone: '081200000091', confirmed: false, items });
  const initial = await read();
  assert.equal(initial.data.productDisplayOrder[home], undefined);
  const natural = initial.data.allProducts.filter(homeFeaturedMember).map(product => product.id);
  assert.deepEqual(effectiveOrder(initial.data)[home], natural);

  const a3 = effectiveOrder(initial.data)['print-a3'].toReversed();
  const first = [a.id, hidden.id, b.id, promo.id, inactive.id, ...natural.filter(id => ![a.id, hidden.id, b.id, promo.id, inactive.id].includes(id))];
  const payload = { [home]: first, 'print-a3': a3 };
  assert.equal((await save(payload, initial, cashier)).status, 403);
  assert.equal((await owner.request(orderUrl, 'PUT', { groups: payload })).status, 428);
  for (const replacement of [b.id, deleted.id, unlisted.id, 'unknown', 5]) {
    assert.equal((await save({ ...payload, [home]: [replacement, ...first.slice(1)] }, initial)).status, 422);
  }
  assert.equal((await save({ ...payload, [home]: first.slice(1) }, initial)).status, 422);
  assert.equal((await save({ 'home-unknown': first }, initial)).status, 422);
  assert.deepEqual((await read()).data.productDisplayOrder, initial.data.productDisplayOrder);
  assert.equal((await save(payload, initial)).status, 200);
  const saved = await read();
  assert.deepEqual(saved.data.productDisplayOrder, { ...initial.data.productDisplayOrder, [home]: first, 'print-a3': a3 });
  assert.equal(saved.revision.counters.products, initial.revision.counters.products + 1);
  for (const group of ['pricing', 'promotions', 'production', 'finishings', 'inventory']) {
    assert.equal(saved.revision.counters[group], initial.revision.counters[group]);
  }
  assert.deepEqual(saved.data.allProducts, initial.data.allProducts);
  assert.deepEqual(await quote(), beforeQuote);
  assert.notEqual(version(saved.data), version(initial.data));
  assert.equal(saved.data.recordVersions[`products/${a.id}`], initial.data.recordVersions[`products/${a.id}`]);

  const off = await update(hidden, { featured: false }, otherOwner);
  const reverseVisible = [b.id, a.id, ...first.slice(3)];
  assert.equal((await save({ [home]: reverseVisible }, saved)).body.code, 'STALE_MASTER_DATA');
  const withHidden = await read();
  assert.deepEqual(withHidden.data.productDisplayOrder[home], first);
  const offActive = await update(a, { active: false }, otherOwner);
  // Active status does not change the editable membership. The draft is still valid.
  assert.equal((await save({ [home]: reverseVisible }, withHidden)).status, 200);
  const reordered = [b.id, hidden.id, a.id, ...first.slice(3)];
  const pos = () => cashier.ok('/api/data-refresh?view=pos&section=catalog');
  const filtered = await pos();
  assert.deepEqual(filtered.data.productDisplayOrder[home], reordered.filter(id => ![hidden.id, inactive.id, a.id].includes(id)));
  assert.equal(filtered.data.recordVersions, undefined);

  await update(off, { featured: true });
  await update(offActive, { active: true, name: 'Nama Baru Home', price: 17000, category: 'Merchandise' });
  await update(promo, { discount: { enabled: false } });
  assert.deepEqual((await read()).data.productDisplayOrder[home], reordered);
  await update(unlisted, { featured: true });
  const withNewMember = await read();
  assert.deepEqual(withNewMember.data.productDisplayOrder[home], [...reordered, unlisted.id]);
  const added = await create('QA-HOME-I', 'Display & Banner');
  assert.equal((await save({ [home]: [...reordered, unlisted.id] }, withNewMember)).body.code, 'STALE_MASTER_DATA');
  const withAdded = await read();
  const expected = [...reordered, unlisted.id, added.id];
  assert.deepEqual(effectiveOrder(withAdded.data)[home], expected);

  const [left, right] = await Promise.all([
    save({ [home]: expected.toReversed() }, withAdded),
    save({ [home]: [...expected.slice(1), expected[0]] }, withAdded, otherOwner)
  ]);
  assert.deepEqual([left.status, right.status].sort(), [200, 409]);
  const winner = (left.status === 200 ? left : right).body.productDisplayOrder;
  assert.deepEqual(winner['print-a3'], a3);
  const current = await read();
  assert.equal((await save({ 'print-a3': a3.toReversed() }, current)).status, 200);
  assert.deepEqual((await read()).data.productDisplayOrder[home], winner[home]);

  await owner.ok('/api/products/' + later.id, 'DELETE');
  const final = await read();
  assert.deepEqual(final.data.productDisplayOrder[home], winner[home].filter(id => id !== later.id));
  assert.deepEqual((await owner.ok('/api/order-history/' + order.id)).items, order.items);
  if (databaseUrl) {
    const restarted = await stockTestLogin(await startStockTestServer(t, { databaseUrl }));
    assert.deepEqual((await restarted.ok(masterUrl)).data.productDisplayOrder, final.data.productDisplayOrder);
  }
}

test('API Produk Terlaris validasi membership, konflik, izin dan rekonsiliasi rank Home', { timeout: 30000 }, t => verifyHomeOrder(t));
test('urutan Produk Terlaris bertahan setelah proses PostgreSQL dimulai ulang', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 60000
}, t => withOrderDatabase(t, verifyHomeOrder));
