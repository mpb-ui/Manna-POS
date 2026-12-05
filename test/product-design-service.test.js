import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const databaseUrl = process.env.TEST_PRODUCT_DESIGN_DATABASE_URL;
const posCatalog = '/api/data-refresh?view=pos&section=catalog';
const masterCatalog = '/api/data-refresh?view=master&section=catalog';
const orderUrl = '/api/orders';
const checkUrl = '/api/orders/check';
const designA = { fileServiceId: 'DESIGN_A', fileServiceQuantity: 2, fileServiceNote: 'Dua opsi logo' };

test('ketersediaan jasa design tersimpan, mengikuti revisi, dan draft lama perlu ditinjau', { timeout: 45000 }, async t => {
  const base = await startStockTestServer(t, { databaseUrl });
  const owner = await stockTestLogin(base);
  const pin = String(randomInt(100_000, 1_000_000));
  await owner.ok('/api/users', 'POST', { name: 'Fixture Kasir', username: 'qa-design-service', role: 'CASHIER', pin });
  const cashier = await stockTestLogin(base, 'qa-design-service', pin);
  const { data: legacy } = await owner.ok(masterCatalog);
  const legacyProduct = id => legacy.allProducts.find(product => product.id === id);
  const template = legacyProduct('spanduk-template');
  assert.equal(legacyProduct('display-x-banner').designServiceEnabled, true);
  assert.equal(legacyProduct('poster-albatros').designServiceEnabled, true);
  assert.equal(template.designServiceEnabled, false);
  assert.equal(legacy.allProducts.find(product => product.retailAtK).designServiceEnabled, false);
  const shirts = legacy.allProducts.filter(product => product.dtfShirt);
  assert.ok(shirts.some(product => /Lengan Panjang/.test(product.name)));
  assert.ok(shirts.every(product => !product.designServiceEnabled));
  const oldPaper = legacy.allProducts.find(product => product.a3Kind === 'paper' && product.a3Side === '1S' && /AP120/.test(product.name));
  assert.equal(oldPaper.designServiceEnabled, true);

  const create = (name, fields = {}) => owner.ok('/api/products', 'POST', {
    sku: 'QA-DESIGN-' + name.replace(/\W+/g, '-'), name, category: 'Merchandise', saleUnit: 'pcs',
    price: 40000, active: true, machineIds: ['mach-mug'], productEditorVersion: 1, ...fields
  });
  const mug = await create('Mug Custom', { minimumEnabled: true, minimumQuantity: 3 });
  assert.equal(mug.designServiceEnabled, true);
  const mugReady = { productId: mug.id, quantity: 3, fileServiceId: 'READY' };
  const mugDesign = { ...mugReady, ...designA };
  const scan = await create('Scan A4/F4', { category: 'Print A3+', machineIds: ['mach-canon-copy'], saleUnit: 'lbr', price: 1000, designServiceEnabled: false });
  assert.equal(scan.designServiceEnabled, false);
  const retail = await create('Akrilik Barang Dagangan Uji Design', {
    category: 'Akrilik', productKind: 'MERCHANDISE', machineIds: [], designServiceEnabled: true
  });
  assert.equal(retail.designServiceEnabled, false);
  const setAvailability = (product, designServiceEnabled) => owner.ok('/api/products/' + product.id, 'PUT', { ...product, designServiceEnabled });
  assert.equal((await setAvailability(retail, true)).designServiceEnabled, false);
  assert.equal((await cashier.request('/api/products/' + mug.id, 'PUT', { ...mug, designServiceEnabled: false })).status, 403);
  assert.equal((await owner.request('/api/products/' + mug.id, 'PUT', { ...mug, designServiceEnabled: 'false' })).status, 400);

  const quote = async input => (await cashier.ok(checkUrl, 'POST', { items: [input], includeItems: true })).items[0];
  const perProduct = await quote({ productId: oldPaper.id, quantity: 3, fileServiceId: 'DESIGN_B', fileServiceQuantityPerProduct: 2, fileServiceQuantity: 999 });
  assert.equal(perProduct.fileService.quantityPerProduct, 2);
  assert.equal(perProduct.fileServiceTotal, 210000);
  const manual = await quote(mugDesign);
  assert.equal(manual.fileServiceTotal, 50000);
  assert.equal(manual.subtotal, 170000);
  assert.equal(manual.fileService.note, designA.fileServiceNote);
  const noCharge = await quote({ productId: scan.id, quantity: 1, fileServiceId: 'READY', fileServicePrice: 25000, fileServiceQuantity: 3 });
  assert.equal(noCharge.subtotal, 1000);
  assert.equal(noCharge.fileServiceTotal, 0);

  const payload = (items, confirmed = false) => ({
    customerName: 'FIXTURE-DESIGN-SERVICE', phone: 'fixture-design-service-contact', confirmed, items
  });
  const order = (items, confirmed) => cashier.ok(orderUrl, 'POST', payload(items, confirmed));
  const history = order => '/api/order-history/' + order.id;
  const payment = order => [`${orderUrl}/${order.id}/payments`, 'POST', { amount: order.total, method: 'TUNAI' }];
  const draft = await order([mugDesign]);
  const confirmedWaiting = await order([mugDesign], true);
  const issued = await cashier.ok(...payment(await order([mugDesign])));
  assert.equal(issued.items[0].status, 'ANTRIAN_DESAIN');
  const layoutWithDesignAvailable = await cashier.ok(...payment(await order([mugReady])));
  assert.equal(layoutWithDesignAvailable.items[0].status, 'DESAIN');
  const originalDraft = await owner.ok(history(draft));
  const originalIssued = await owner.ok(history(issued));
  const inventory = async () => (await owner.ok('/api/stock-balances')).inventory;
  const stockBefore = await inventory();
  const before = await cashier.ok(posCatalog);
  const disabled = await setAvailability(mug, false);
  assert.equal(disabled.designServiceEnabled, false);
  const after = await cashier.ok(posCatalog);
  assert.deepEqual(after.data.products.find(product => product.id === mug.id), { ...before.data.products.find(product => product.id === mug.id), designServiceEnabled: false });
  assert.deepEqual(after.revision.counters, { ...before.revision.counters, products: before.revision.counters.products + 1 });
  assert.deepEqual(await inventory(), stockBefore);
  assert.deepEqual(await owner.ok(history(issued)), originalIssued);

  const blocked = async (...request) => {
    const { status, body } = await cashier.request(...request);
    assert.equal(status, 409, JSON.stringify(body));
    assert.equal(body.code, 'STALE_PRODUCT_CONFIGURATION');
    assert.match(body.error, /Jasa design .* sudah tidak tersedia/);
  };
  await blocked(checkUrl, 'POST', { items: [mugDesign] });
  await blocked(orderUrl, 'POST', payload([mugDesign]));
  await blocked(orderUrl, 'POST', payload([{ productId: retail.id, quantity: 1, ...designA }]));
  for (const shirt of shirts.filter(product => product.active !== false)) {
    await blocked(checkUrl, 'POST', { items: [{ productId: shirt.id, ...designA }] });
  }
  const draftDesign = { ...mugDesign, itemId: draft.items[0].itemId };
  const reviewed = await cashier.ok(checkUrl, 'POST', { items: [mugReady, draftDesign], editingOrderId: draft.id, review: true, includeCatalog: true });
  assert.equal(reviewed.invalid.length, 1);
  assert.equal(reviewed.invalid[0].index, 1);
  assert.match(reviewed.invalid[0].reason, /Mug Custom/);
  assert.equal(reviewed.catalog.products.find(product => product.id === mug.id).designServiceEnabled, false);
  const draftUrl = orderUrl + '/' + draft.id;
  await blocked(draftUrl, 'PUT', { ...payload([draftDesign]), cartGuard: true });
  await blocked(draftUrl, 'PUT', payload([{ productId: mug.id, quantity: 3, itemId: draft.items[0].itemId }]));
  await blocked(...payment(draft));
  assert.deepEqual(await owner.ok(history(draft)), originalDraft);

  const corrected = await cashier.ok(draftUrl, 'PUT', payload([{ ...mugReady, itemId: draft.items[0].itemId }]));
  assert.equal(corrected.items[0].itemId, draft.items[0].itemId);
  assert.equal(corrected.total, 120000);
  assert.equal((await cashier.ok(...payment(corrected))).items[0].status, 'DESAIN');
  const previousInvoice = await cashier.ok(...payment(confirmedWaiting));
  assert.equal(previousInvoice.items[0].status, 'ANTRIAN_DESAIN');
  assert.deepEqual(previousInvoice.items[0].fileService, confirmedWaiting.items[0].fileService);

  const templateInput = { productId: template.id, width: 1.5, length: 1, quantity: 1, templateDesign: 'SB-01' };
  const banner = await cashier.ok(...payment(await order([templateInput])));
  assert.equal(banner.items[0].status, 'ANTRIAN_DESAIN');
  assert.equal(banner.items[0].fileServiceTotal, 0);
  assert.equal(banner.items[0].templateDesignTotal, 35000);
  const jobs = (await owner.ok('/api/projects/sync')).orders;
  assert.equal(jobs.find(row => row.id === banner.id).items[0].status, 'ANTRIAN_DESAIN');
  assert.equal(jobs.find(row => row.id === corrected.id).items[0].status, 'DESAIN');

  const { designServiceEnabled, ...legacyPayload } = disabled;
  assert.equal(designServiceEnabled, false);
  const updated = await owner.ok('/api/products/' + mug.id, 'PUT', {
    ...legacyPayload, category: 'Display & Banner', price: 41000, active: false
  });
  assert.equal(updated.designServiceEnabled, false);
  assert.equal((await cashier.ok(posCatalog)).data.products.some(product => product.id === mug.id), false);
  const { designServiceEnabled: _availability, ...activePayload } = updated;
  await owner.ok('/api/products/' + mug.id, 'PUT', { ...activePayload, active: true });
  assert.equal((await cashier.ok(posCatalog)).data.products.find(product => product.id === mug.id).designServiceEnabled, false);
  if (databaseUrl) {
    const restarted = await stockTestLogin(await startStockTestServer(t, { databaseUrl }));
    const persisted = (await restarted.ok(masterCatalog)).data.allProducts.find(product => product.id === mug.id);
    assert.equal(persisted.designServiceEnabled, false);
    assert.equal(persisted.price, 41000);
    assert.equal(persisted.category, 'Display & Banner');
    assert.deepEqual(await restarted.ok(history(issued)), originalIssued);
  }
});
