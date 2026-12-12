import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { Store } from '../lib/store.js';
import { requestContext } from '../lib/request-context.js';
import { BackupManager, checksum } from '../lib/backups.js';
import { changedDataGroups, newDataRevisions, revisionMetadata } from '../lib/data-revisions.js';
import { calculateOrder, discountedPrice } from '../lib/domain.js';
import { shirtAvailability } from '../lib/dtf-stock.js';
import { stockReadiness, workflowSnapshot } from '../lib/order-assistance.js';
import { closedPosStatuses } from '../lib/pos-state.js';
import { LEGACY_DTF_SHIRT_ID } from '../public/dtf-variants.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

test('classify product prices, variants, promotions and material sources independently', () => {
  const product = { id: 'sample', price: 1000, discount: { enabled: false }, materialVariants: [{ id: 'cream', price: 1100 }] };
  const before = new Map([['products', JSON.stringify([product])]]);
  assert.deepEqual(changedDataGroups(before, { products: [{ ...product, price: 1200 }] }).groups, ['pricing']);
  assert.deepEqual(changedDataGroups(before, { products: [{ ...product, materialVariants: [{ id: 'cream', price: 1300 }] }] }).groups, ['pricing']);
  assert.deepEqual(changedDataGroups(before, { products: [{ ...product, materialSources: [{ materialId: 'paper' }] }] }).groups, ['production']);
  assert.deepEqual(changedDataGroups(before, { products: [{ ...product, discount: { enabled: true } }] }).groups, ['promotions']);
  assert.deepEqual(changedDataGroups(before, { products: [{ ...product, updatedAt: new Date().toISOString() }] }).groups, []);
  const promo = { ...product, discount: { enabled: true, startsAt: '2026-12-03T00:00:00Z', endsAt: '2026-12-04T00:00:00Z' } };
  const meta = newDataRevisions({ products: [promo] });
  const beforeStart = revisionMetadata(meta, ['promotions'], 'test-build', Date.parse('2026-12-02T23:59:59Z'));
  const afterEnd = revisionMetadata(meta, ['promotions'], 'test-build', Date.parse('2026-12-04T00:00:01Z'));
  assert.equal(beforeStart.promoPhase, 0);
  assert.equal(afterEnd.promoPhase, 2);
  assert.equal(beforeStart.counters.promotions, afterEnd.counters.promotions);
});

async function scopedDatabase(t) {
  const pool = new pg.Pool(databaseConfig(process.env.TEST_SECURITY_DATABASE_URL));
  const schema = 'data_revision_' + randomBytes(8).toString('hex');
  await pool.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => { try { await pool.query(`DROP SCHEMA ${schema} CASCADE`); } finally { await pool.end(); } });
  const url = new URL(process.env.TEST_SECURITY_DATABASE_URL);
  url.searchParams.set('options', '-csearch_path=' + schema);
  return url.toString();
}

for (const engine of ['memory', 'postgres']) {
  test(`checkout protects quoted prices, revision metadata is scoped, and Master Data conflicts keep the original write (${engine})`, {
    skip: engine === 'postgres' && !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
  }, async t => {
    const url = engine === 'postgres' ? await scopedDatabase(t) : '';
    const base = await startStockTestServer(t, { databaseUrl: url });
    const owner = await stockTestLogin(base);
    const operator = await owner.ok('/api/users', 'POST', {
      name: 'Kasir Revisi', username: 'cashier-revision', pin: '5678', role: 'CASHIER', briefingProfile: 'none'
    });
    const cashier = await stockTestLogin(base, operator.username, '5678');
    assert.equal((await fetch(base + '/api/data-revisions')).status, 401);
    const baseline = await cashier.ok('/api/data-revisions?view=pos');
    assert.ok(baseline.generation);
    assert.ok(!Object.hasOwn(baseline.counters, 'permissions') && !Object.hasOwn(baseline.counters, 'orders'));
    assert.deepEqual((await cashier.ok('/api/data-revisions?view=projects')).counters, {});
    assert.deepEqual(Object.keys((await cashier.ok('/api/data-revisions?view=master')).counters), ['customers']);
    assert.equal((await cashier.request('/api/data-refresh?view=master&section=catalog')).status, 403);

    const master = await owner.ok('/api/bootstrap?view=master');
    const product = await owner.ok('/api/products', 'POST', {
      productEditorVersion: 1, sku: 'QA-REVISION', name: 'Cetak QA Revisi', category: 'Print A3+', saleUnit: 'lbr',
      price: 10_000, active: true, machineIds: [master.machines[0].id], finishingIds: [], materialSources: []
    });
    const line = { productId: product.id, quantity: 10 };
    const quote = async (session = cashier) => (await session.ok('/api/orders/check', 'POST', { items: [line], includeItems: true, includeRevision: true })).items[0];
    const otherBase = engine === 'postgres' ? await startStockTestServer(t, { databaseUrl: url }) : base;
    const other = await stockTestLogin(otherBase, operator.username, '5678');
    const order = async (item, requestId) => cashier.request('/api/orders', 'POST', {
      customerName: 'Pelanggan Uji Revisi', phone: '081234570091', requestId, cartGuard: true,
      items: [{ ...line, previewTotal: item.subtotal, unitPrice: item.unitPrice, reviewKey: item.reviewKey }]
    });
    const old = await quote();
    assert.equal(old.subtotal, 100_000);
    assert.deepEqual(await quote(other), old);
    const cashierPos = await other.ok('/api/bootstrap?view=pos');
    assert.deepEqual(cashierPos.currentUser, (await other.ok('/api/session')).user);
    const ownerPos = await owner.ok('/api/bootstrap?view=pos');
    assert.equal(Object.hasOwn(cashierPos.products.find(row => row.id === product.id), 'baseCost'), false);
    assert.equal(Object.hasOwn(ownerPos.products.find(row => row.id === product.id), 'baseCost'), true);
    const saved = await order(old, 'revision-old-invoice');
    assert.equal(saved.status, 201);
    const history = '/api/order-history/' + saved.body.id;
    assert.deepEqual((await cashier.ok(history)).items, saved.body.items);
    const draft = await cashier.ok(history + '?includeRevision=true');
    assert.ok(draft.items[0].reviewKey);
    const edited = await cashier.ok('/api/orders/' + draft.id, 'PUT', {
      customerName: draft.customerName, phone: draft.phone, cartGuard: true,
      items: [{ ...line, itemId: draft.items[0].itemId, reviewKey: draft.items[0].reviewKey, unitPrice: 10_000, previewTotal: 100_000 }]
    });
    assert.equal(edited.total, 100_000);
    const shown = await cashier.ok('/api/data-revisions?view=pos');
    const update = async (price, extra = {}) => owner.ok('/api/products/' + product.id, 'PUT', {
      ...product, price, finishingIds: [], materialSources: [], ...extra
    });
    const [, ...concurrentQuotes] = await Promise.all([update(12_000), quote(), quote(other)]);
    assert.ok(concurrentQuotes.every(item => [100_000, 120_000].includes(item.subtotal)));
    assert.equal((await quote()).subtotal, 120_000);
    assert.equal((await quote(other)).subtotal, 120_000);
    assert.equal((await other.ok('/api/bootstrap?view=pos')).products.find(row => row.id === product.id).price, 12_000);
    const newMeta = await cashier.ok('/api/data-revisions?view=pos');
    assert.ok(newMeta.counters.pricing > shown.counters.pricing);
    assert.equal(newMeta.counters.orders, undefined);
    const again = await update(12_000);
    assert.equal(again.price, 12_000);
    assert.deepEqual((await cashier.ok('/api/data-revisions?view=pos')).counters, newMeta.counters);

    const previousMaster = await owner.ok('/api/data-refresh?view=master&section=catalog');
    const version = previousMaster.data.recordVersions['products/' + product.id];
    assert.ok(version);
    await update(13_000);
    const conflict = await fetch(base + '/api/products/' + product.id, {
      method: 'PUT',
      headers: { cookie: owner.cookie, 'content-type': 'application/json', 'x-manna-record-version': version,
        'x-manna-csrf': (await owner.ok('/api/session')).csrfToken },
      body: JSON.stringify({ ...product, price: 14_000 })
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, 'STALE_MASTER_DATA');
    const latest = await quote();
    assert.equal(latest.subtotal, 130_000);
    const stale = await order(old, 'revision-stale-checkout');
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'PRICE_CHANGED');
    assert.equal((await cashier.ok('/api/order-history')).orders.length, 1);
    const current = await order(latest, 'revision-fresh-checkout');
    assert.equal(current.status, 201);
    assert.equal(current.body.total, 130_000);
    const payment = await cashier.ok('/api/orders/' + saved.body.id + '/payments', 'POST', { amount: 100_000, method: 'TUNAI', requestId: 'revision-old-pay' });
    assert.equal(payment.total, 100_000);
    assert.equal(payment.paidAmount, 100_000);
    await owner.ok('/api/customers/' + payment.customerId + '/deposit', 'POST', { kind: 'OPENING', amount: 20_000, note: 'Saldo uji', requestId: 'revision-deposit' });
    const balance = await cashier.ok('/api/customers/' + payment.customerId + '/balance?includeRevision=true');
    assert.equal(balance.customer.depositBalance, 20_000);
    const directory = await cashier.ok('/api/customers?includeRevision=true');
    const currentRevision = await cashier.ok('/api/data-revisions?view=pos');
    assert.deepEqual(balance.revision.counters, { customers: currentRevision.counters.customers });
    assert.deepEqual(directory.revision, balance.revision);

    await update(13_000, { active: false });
    const invalid = await cashier.ok('/api/orders/check', 'POST', { items: [line], review: true, includeCatalog: true });
    assert.equal(invalid.invalid[0].index, 0);
    assert.match(invalid.invalid[0].reason, /tidak ditemukan|tidak tersedia/);
    assert.equal(invalid.items.length, 0);

    if (engine === 'postgres') {
      const store = new Store(url);
      t.after(() => store.pool.end());
      await store.init();
      const before = await store.readRevisionSnapshot(['products']);
      await assert.rejects(store.mutate(state => {
        state.products.find(item => item.id === product.id).price = 1;
        throw Error('Uji rollback');
      }), /Uji rollback/);
      const after = await store.readRevisionSnapshot(['products']);
      assert.deepEqual(after, before);

      assert.deepEqual(await other.ok('/api/data-revisions?view=pos'), await cashier.ok('/api/data-revisions?view=pos'));
    }
    await owner.ok('/api/users/' + operator.id, 'PUT', { ...operator, permissions: ['orders.view'] });
    assert.equal((await cashier.request('/api/data-revisions?view=pos')).status, 401);
    assert.equal((await other.request('/api/bootstrap?view=pos')).status, 401);
    assert.equal((await cashier.request('/api/orders/check', 'POST', { items: [line] })).status, 401);
    const restricted = await stockTestLogin(base, operator.username, '5678');
    assert.equal((await restricted.request('/api/orders/check', 'POST', { items: [line] })).status, 403);
  });
}

test('PostgreSQL POS projections preserve full-read quotes, active orders, edit snapshots and current stock', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
}, async t => {
  const url = await scopedDatabase(t);
  const writer = new Store(url);
  const reader = new Store(url);
  t.after(async () => { await Promise.all([writer.pool.end(), reader.pool.end()]); });
  await writer.init();
  const productId = await writer.mutate(state => {
    const product = state.products.find(row => row.id === 'fl-280-glossy');
    const shirt = state.products.find(row => row.id === LEGACY_DTF_SHIRT_ID);
    const { materialId } = shirt.dtfStockVariants[0];
    state.inventory.find(row => row.materialId === materialId).quantity = 20;
    const line = { productId: shirt.id, quantity: 2, materials: [{ materialId, units: 2 }] };
    const order = (id, status, item) => ({
      id, code: 'QA-' + id, status, paymentConfirmed: true, stockCommitted: false,
      items: [item], payments: [{ amount: 10_000 }], timeline: []
    });
    state.orders.push(order('active-dtf', 'DESAIN', line), order('legacy-dtf', 'DIAMBIL', line),
      order('archived-banner', 'DIAMBIL', { productId: product.id, quantity: 1 }));
    product.discount = { enabled: true, type: 'percent', value: 10,
      startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-01T23:59:59.999Z' };
    return shirt.id;
  });

  const full = await writer.read();
  const bootstrap = (await reader.readPosSnapshot('bootstrap')).data;
  assert.deepEqual(bootstrap.products, full.products);
  assert.deepEqual(bootstrap.orders.filter(row => !closedPosStatuses.includes(row.status)),
    full.orders.filter(row => !closedPosStatuses.includes(row.status)));
  assert.deepEqual(shirtAvailability(bootstrap), shirtAvailability(full));
  const { data: quote } = await reader.readPosSnapshot('quote');
  assert.deepEqual(quote.orders.map(row => row.id), ['active-dtf', 'legacy-dtf']);
  assert.ok(quote.orders.every(row => !Object.hasOwn(row, 'payments')));
  const editing = (await reader.readPosSnapshot('quote', { orderId: 'archived-banner' })).data;
  assert.deepEqual(editing.orders.find(row => row.id === 'archived-banner'), full.orders.find(row => row.id === 'archived-banner'));
  const line = { productId: 'fl-280-glossy', quantity: 2, imageWidthCm: 200, imageLengthCm: 100,
    finishing: [{ id: 'fin-out-eyelet', units: 4 }] };
  const calculate = state => calculateOrder(state.products, [line], state.catalogOptions.sheetCalculatorProfiles);
  assert.deepEqual(calculate(quote), calculate(full));
  const basket = { items: workflowSnapshot(calculate(quote).items, quote.products) };
  assert.deepEqual(stockReadiness(quote, basket), stockReadiness(full, basket));

  const before = await reader.readPosSnapshot('catalog');
  const banner = before.data.products.find(row => row.id === line.productId);
  const promoAt = when => discountedPrice(banner, 100, new Date(when));
  assert.equal(promoAt('2026-11-30T23:59:59.999Z'), 100);
  assert.equal(promoAt('2026-12-01T00:00:00.000Z'), 90);
  assert.equal(promoAt('2026-12-02T00:00:00.000Z'), 100);

  const changedStock = await writer.mutate(state => {
    const product = state.products.find(row => row.id === line.productId);
    product.baseCost = Number(product.baseCost || 0) + 1000;
    const shirt = state.products.find(row => row.id === productId);
    const row = state.inventory.find(row => row.materialId === shirt.dtfStockVariants[0].materialId);
    row.quantity = 30;
    return { materialId: row.materialId, baseCost: product.baseCost };
  });
  const after = await reader.readPosSnapshot('catalog');
  assert.equal(after.meta.counters.pricing, before.meta.counters.pricing);
  assert.equal(after.data.products.find(row => row.id === line.productId).baseCost, changedStock.baseCost);
  const fresh = (await reader.readPosSnapshot('bootstrap')).data;
  assert.equal(shirtAvailability(fresh).find(row => row.materialId === changedStock.materialId).available, 26);
});

test('PostgreSQL POS reads preserve persisted A3 settings and normalize an older invoice state', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
}, async t => {
  const db = new Store(await scopedDatabase(t));
  t.after(() => db.pool.end());
  await db.init();
  const modern = await db.read();
  const paper = modern.catalogOptions.categories.find(name => modern.catalogOptions.categoryKeys[name] === 'print-a3');
  const sticker = modern.products.find(product => product.a3Kind === 'sticker');
  const finish = modern.finishings.find(row => row.id === 'fin-a3-sticker-kisscut');
  assert.ok(paper && sticker && finish);
  sticker.finishingIds = [finish.id];
  finish.categories = [paper];
  modern.a3CategorySplitVersion = 1;
  modern.productDisplayOrder = { ...modern.productDisplayOrder, 'sticker-a3': [sticker.id] };
  const input = { productId: 'fl-280-glossy', quantity: 2, imageWidthCm: 200, imageLengthCm: 100,
    finishing: [{ id: 'fin-out-eyelet', units: 4 }] };
  const priced = calculateOrder(modern.products, [input], modern.catalogOptions.sheetCalculatorProfiles);
  const line = workflowSnapshot(priced.items, modern.products)[0];
  modern.orders = [
    { id: 'archive-mp-fixture', code: 'MP-20261207-015', status: 'DIAMBIL', designPic: 'PIC arsip sintetis',
      paymentConfirmed: true, items: [structuredClone(line)] },
    { id: 'active-mp-fixture', code: 'MP-20261207-016', status: 'CETAK', designPic: 'PIC aktif sintetis',
      paymentConfirmed: true, items: [structuredClone(line)] }
  ];
  for (const legacy of [false, true]) {
    const state = structuredClone(modern);
    if (legacy) {
      delete state.a3CategorySplitVersion;
      delete state.invoiceNumberVersion;
      delete state.stockSchemaVersion;
      delete state.pics;
      state.products.find(row => row.id === sticker.id).category = paper;
    }
    // Install a synthetic saved document as-is so startup or a write doesn't
    // pre-normalize the old shape before the projections are exercised.
    await db.pool.query("UPDATE app_state SET data = $1::jsonb, updated_at = NOW() WHERE id = 'main'", [JSON.stringify(state)]);
    const { data: full } = await db.readRevisionSnapshot();
    const { data: bootstrap } = await db.readPosSnapshot('bootstrap');
    assert.deepEqual(bootstrap.finishings.find(row => row.id === finish.id), full.finishings.find(row => row.id === finish.id));
    assert.deepEqual(bootstrap.products.find(row => row.id === sticker.id), full.products.find(row => row.id === sticker.id));
    assert.deepEqual(bootstrap.productDisplayOrder, full.productDisplayOrder);
    assert.deepEqual(bootstrap.orders.filter(row => !closedPosStatuses.includes(row.status)),
      full.orders.filter(row => !closedPosStatuses.includes(row.status)));
    if (legacy) assert.ok(bootstrap.pics.some(pic => pic.name === 'PIC arsip sintetis'));

    const { data: editing } = await db.readPosSnapshot('quote', { orderId: 'archive-mp-fixture' });
    const savedOrder = snapshot => snapshot.orders.find(row => row.id === 'archive-mp-fixture');
    assert.deepEqual(savedOrder(editing).items, savedOrder(full).items);
    assert.equal(savedOrder(editing).code, 'INV-120726-015');
    const price = snapshot => calculateOrder(snapshot.products, [input], snapshot.catalogOptions.sheetCalculatorProfiles, savedOrder(snapshot).items);
    assert.deepEqual(price(editing), price(full));
    assert.deepEqual(stockReadiness(editing, { items: price(editing).items }),
      stockReadiness(full, { items: price(full).items }));
  }
});

test('PostgreSQL startup skips completed normalization and catches a legacy invoice written afterward', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
}, async t => {
  const url = await scopedDatabase(t);
  const store = new Store(url);
  const restarted = new Store(url);
  t.after(async () => { await Promise.all([store.pool.end(), restarted.pool.end()]); });
  await store.init();
  const owner = { id: 'startup-owner', name: 'Owner', role: 'OWNER', username: 'admin', active: true, sessionVersion: 1 };
  await store.initializeStartupOwner(() => owner);

  const statements = [];
  restarted.pool.on('connect', client => {
    const query = client.query.bind(client);
    client.query = (statement, ...args) => {
      if (typeof statement === 'string') statements.push(statement);
      return query(statement, ...args);
    };
  });
  await restarted.init();
  await restarted.initializeStartupOwner(() => assert.fail('Owner already exists'));
  assert.ok(!statements.some(sql => /^SELECT data FROM app_state/.test(sql)), 'completed startup avoids a full-state read');

  const legacy = { id: 'legacy-after-startup', code: 'MP-20261207-0042', items: [], status: 'DIAMBIL', stockCommitted: true };
  await store.pool.query(`
    UPDATE app_state SET data = jsonb_set(data, '{orders}', $1::jsonb) WHERE id = 'main'
  `, [JSON.stringify([legacy])]);
  await restarted.initializeStartupOwner(() => assert.fail('Owner already exists'));
  const persisted = await store.readProjectOrder(legacy.id);
  assert.equal(persisted.code, 'INV-120726-042');
  assert.deepEqual(persisted.invoiceAliases, [legacy.code]);
  assert.equal(persisted.stockCommitted, true);
});

test('PostgreSQL PIC edits serialize across instances and preserve history, audit, and order revisions', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
}, async t => {
  const url = await scopedDatabase(t);
  const first = await startStockTestServer(t, { databaseUrl: url });
  const second = await startStockTestServer(t, { databaseUrl: url });
  const store = new Store(url);
  t.after(() => store.pool.end());
  const [ownerA, ownerB] = await Promise.all([stockTestLogin(first), stockTestLogin(second)]);
  const stamp = '2026-12-07T04:00:00.000Z';
  const historic = { id: 'older', code: 'INV-120726-004', items: [], status: 'DIAMBIL', createdAt: stamp, stockCommitted: true, total: 5000 };
  await store.mutate(state => {
    state.orders.push(historic, {
      id: 'pic-race', code: 'INV-120726-005', status: 'DESAIN', designPic: '', createdAt: stamp,
      total: 25000, paidAmount: 25000, paymentConfirmed: true, payments: [{ amount: 25000 }],
      items: [{ itemId: 'target-item', productName: 'Produk uji', quantity: 1, status: 'DESAIN', stockTiming: 'PRODUCTION' }]
    });
  });
  const originalHistoric = await store.readProjectOrder(historic.id);
  const before = await store.readRevisionSnapshot(['activities', 'auditLogs', 'depositLedger', 'inventory']);
  const path = '/api/orders/pic-race/items/target-item/design-pic';
  const results = await Promise.all([
    ownerA.request(path, 'PATCH', { designPic: 'Gema', expectedDesignPic: '' }),
    ownerB.request(path, 'PATCH', { designPic: 'Qori', expectedDesignPic: '' })
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409], JSON.stringify(results));
  assert.equal(results.find(result => result.status === 409).body.code, 'STALE_ITEM_PIC');
  const persisted = await store.readProjectOrder('pic-race');
  assert.equal(persisted.items[0].designPic, results.find(result => result.status === 200).body.items[0].designPic);
  assert.equal(persisted.paidAmount, 25000);
  assert.deepEqual(persisted.payments, [{ amount: 25000 }]);
  const after = await store.readRevisionSnapshot(['activities', 'auditLogs', 'depositLedger', 'inventory']);
  assert.equal(after.meta.counters.orders, before.meta.counters.orders + 1);
  assert.equal(after.meta.counters.inventory, before.meta.counters.inventory);
  assert.equal(after.data.activities[0].orderId, 'pic-race');
  assert.deepEqual(after.data.activities.slice(1), before.data.activities);
  assert.equal(after.data.auditLogs[0].action, 'ORDER_ITEM_PIC');
  assert.deepEqual(after.data.inventory, before.data.inventory);
  assert.deepEqual(after.data.depositLedger, before.data.depositLedger);
  assert.deepEqual(await store.readProjectOrder(historic.id), originalHistoric);
});

test('daily PostgreSQL backup streams the existing checksum and rejects a changed snapshot', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
}, async t => {
  const url = await scopedDatabase(t);
  const store = new Store(url);
  t.after(() => store.pool.end());
  await store.init();
  const extra = {
    '😀': { nested: [null, {}, [], 'line\\n2', 1.2] },
    '\uE000': true,
    exampleRows: Array.from({ length: 150 }, (_, id) => ({ z: id, a: ['é', null] }))
  };
  await store.pool.query("UPDATE app_state SET data = data || $1::jsonb WHERE id = 'main'", [JSON.stringify(extra)]);
  await store.pool.query(`
    INSERT INTO pos_product_barcodes(code, product_id, target_key, kind)
    VALUES ('TEST-CODE', 'synthetic-product', 'plain', 'FACTORY')
  `);
  const fixed = new Date('2026-12-07T04:00:00.000Z');
  const backup = new BackupManager(store, { clock: () => +fixed });
  await backup.init();
  const [first, second] = await Promise.all([backup.capture(), new BackupManager(store, { clock: () => +fixed }).capture()]);
  assert.deepEqual(first.summary, second.summary);
  const id = 'daily:2026-12-07';
  const snapshot = await backup.snapshot(id);
  const { rows: [raw] } = await store.pool.query('SELECT digest FROM pos_daily_backups WHERE id = $1', [id]);
  assert.equal(raw.digest, checksum(snapshot));
  assert.deepEqual(snapshot.exampleRows, extra.exampleRows);
  assert.equal(snapshot.posBarcodeRegistry[0].code, 'TEST-CODE');
  await store.pool.query("UPDATE pos_daily_backups SET data = jsonb_set(data, '{exampleRows,0,z}', '999'::jsonb) WHERE id = $1", [id]);
  await assert.rejects(backup.capture(), /checksum/);
  assert.equal(backup.status.verified, false);
});


test('PostgreSQL Master bootstrap keeps role scope, latest movement invoice links and legacy parity', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 50_000
}, async t => {
  const url = await scopedDatabase(t);
  const base = await startStockTestServer(t, { databaseUrl: url });
  const store = new Store(url);
  t.after(() => store.pool.end());
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Kasir QA', username: 'qa-master-cashier', pin: '5678', role: 'CASHIER' });
  const cashier = await stockTestLogin(base, 'qa-master-cashier', '5678');
  await store.mutate(state => {
    const closed = { id: 'master-history', code: 'INV-010126-080', status: 'DIAMBIL', items: [], stockCommitted: true };
    state.orders.push(closed);
    state.stockMovements = Array.from({ length: 35 }, (_, i) => ({
      id: 'master-move-' + i, sku: state.inventory[0].sku, change: 1, orderCode: closed.code
    }));
    state.auditLogs = Array.from({ length: 120 }, (_, i) => ({ id: 'master-audit-' + i, action: 'TEST' }));
  });
  const projected = await owner.ok('/api/bootstrap?view=master');
  const restricted = await cashier.ok('/api/bootstrap?view=master');
  assert.equal(projected.stockMovementCount, 35);
  assert.equal(projected.stockMovements.length, 15);
  assert.equal(projected.stockMovements[0].orderId, 'master-history');
  assert.equal(projected.auditLogs.length, 100);
  assert.ok(projected.orders.every(row => row.id !== 'master-history'));
  assert.ok(projected.allProducts.length);
  assert.equal(restricted.allProducts.length, 0);
  assert.equal(restricted.stockMovementCount, 0);
  assert.equal(restricted.auditLogs.length, 0);
  assert.ok(restricted.products.every(row => !Object.hasOwn(row, 'baseCost')));
  assert.equal((await store.readMasterSnapshot()).stockMovementCount, 35);

  await store.pool.query("UPDATE app_state SET data = data - 'startupNormalizationVersion' WHERE id = 'main'");
  assert.deepEqual(await owner.ok('/api/bootstrap?view=master'), projected);
  assert.deepEqual(await cashier.ok('/api/bootstrap?view=master'), restricted);
});

test('PostgreSQL bounded writes preserve atomic checkout, cash replay, stock, cancellation races and history across instances', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 70_000
}, async t => {
  const url = await scopedDatabase(t);
  const lostAck = 'data:text/javascript,' + encodeURIComponent(`
    import pg from ${JSON.stringify(import.meta.resolve('pg'))};
    const query = pg.Client.prototype.query;
    const pending = new WeakSet();
    pg.Client.prototype.query = function (sql, values, ...rest) {
      const result = query.call(this, sql, values, ...rest);
      if (typeof sql === 'string' && sql.includes('UPDATE app_state') &&
          typeof values?.[1] === 'string' && values[1].includes('"requestId":"bounded-lost-ack"')) {
        return result.then(value => { pending.add(this); return value; });
      }
      if (sql === 'ROLLBACK') pending.delete(this);
      if (sql !== 'COMMIT' || !pending.delete(this)) return result;
      return result.then(() => { throw Object.assign(new Error('Simulated lost commit acknowledgement'), { code: 'ECONNRESET' }); });
    };
  `);
  const first = await startStockTestServer(t, { databaseUrl: url, modules: [lostAck] });
  const second = await startStockTestServer(t, { databaseUrl: url });
  const store = new Store(url);
  t.after(() => store.pool.end());
  const owner = await stockTestLogin(first);
  const initial = await owner.ok('/api/bootstrap?view=master');
  const product = await owner.ok('/api/products', 'POST', {
    productEditorVersion: 1, sku: 'QA-BOUNDED', name: 'Cetak QA Bounded', category: 'Print A3+', saleUnit: 'lbr',
    price: 10_000, active: true, machineIds: [initial.machines[0].id], finishingIds: [], materialSources: []
  });
  const master = await owner.ok('/api/bootstrap?view=master');
  assert.ok(master.allProducts.some(row => row.id === product.id));
  const customer = await owner.ok('/api/customers', 'POST', { name: 'Pelanggan QA Bounded', phone: '081200000121', requestId: 'bounded-customer' });
  const historic = { id: 'bounded-historic', code: 'INV-010126-099', status: 'DIAMBIL', items: [], stockCommitted: true };
  await store.mutate(state => {
    state.orders.push(historic);
    state.stockMovements.push({ id: 'bounded-old-move', sku: state.inventory[0].sku, unit: 'pcs', change: 5 });
  });
  // An old decoration on a closed invoice is hydrated on read. Keeping the
  // persisted row verbatim also demonstrates the writes didn't take the full path.
  await store.pool.query("UPDATE app_state SET data = data #- '{orders,0,designPicColor}' WHERE id = 'main'");
  const archived = await store.readProjectOrder(historic.id);
  const [a, b] = await Promise.all([stockTestLogin(first), stockTestLogin(second)]);
  const item = { productId: product.id, width: 1, length: 1, quantity: 1,
    fileServiceId: 'READY', finishing: [] };
  const quote = (await a.ok('/api/orders/check', 'POST', { items: [item], includeItems: true })).items[0];
  const body = {
    customerId: customer.id, customerName: customer.name, phone: customer.phone,
    cartGuard: true, items: [{ ...item, previewTotal: quote.subtotal, unitPrice: quote.unitPrice, reviewKey: quote.reviewKey }]
  };
  const [firstOrder, replay, other] = await Promise.all([
    a.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-create-a' }),
    b.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-create-a' }),
    b.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-create-b' })
  ]);
  assert.equal(firstOrder.id, replay.id);
  assert.notEqual(firstOrder.code, other.code);
  const target = '/api/orders/' + firstOrder.id;
  const transaction = { method: 'TUNAI', amount: firstOrder.total, customerId: customer.id, requestId: 'bounded-payment' };
  const beforeFailure = await store.readRevisionSnapshot(['inventory', 'cashReceipts', 'customerOperations', 'orders', 'depositLedger']);
  await store.pool.query(`
    CREATE FUNCTION fail_payment_revision() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'simulated revision update failure';
    END;
    $$;
    CREATE TRIGGER fail_payment_revision BEFORE UPDATE ON app_data_revisions
      FOR EACH ROW EXECUTE FUNCTION fail_payment_revision()
  `);
  try {
    assert.equal((await a.request(target + '/payments', 'POST', transaction)).status, 503);
    assert.deepEqual(await store.readRevisionSnapshot(['inventory', 'cashReceipts', 'customerOperations', 'orders', 'depositLedger']), beforeFailure);
  } finally {
    await store.pool.query('DROP TRIGGER fail_payment_revision ON app_data_revisions');
  }
  const [paid, duplicate] = await Promise.all([
    a.ok(target + '/payments', 'POST', transaction),
    b.ok(target + '/payments', 'POST', transaction)
  ]);
  assert.equal(paid.paidAmount, firstOrder.total);
  assert.deepEqual(duplicate.payments, paid.payments);
  assert.equal(paid.payments.length, 1);
  assert.equal((await b.request(target, 'PUT', body)).status, 400);

  const material = master.materials.find(row => row.stockMethod === 'UNIT' && !row.stockNeedsCount);
  assert.ok(material);
  const stock = '/api/inventory/' + encodeURIComponent(material.sku);
  const change = { change: 1, reason: 'Uji retry stok', requestId: 'bounded-stock' };
  const writes = await Promise.all([a.ok(stock, 'PATCH', change), b.ok(stock, 'PATCH', change)]);
  assert.equal(writes[0].movement.id, writes[1].movement.id);
  assert.equal(writes.filter(row => row.replayed).length, 1);
  const { data, meta } = await store.readRevisionSnapshot(['cashReceipts', 'customerOperations', 'orders', 'stockMovements', 'depositLedger']);
  assert.equal(data.orders.filter(row => row.id === firstOrder.id).length, 1);
  assert.equal(data.cashReceipts.filter(row => row.orderId === firstOrder.id).length, 1);
  assert.equal(data.cashReceipts.find(row => row.orderId === firstOrder.id).amount, firstOrder.total);
  assert.equal(data.customerOperations.filter(row => row.requestId === 'bounded-payment').length, 1);
  assert.equal(data.stockMovements.filter(row => row.requestId === 'bounded-stock').length, 1);
  assert.equal(data.stockMovements.at(-1).id, 'bounded-old-move');
  assert.deepEqual(data.depositLedger, beforeFailure.data.depositLedger);
  assert.equal(meta.counters.orders, beforeFailure.meta.counters.orders + 1);
  assert.equal(meta.counters.inventory, beforeFailure.meta.counters.inventory + 1);
  assert.deepEqual(await store.readProjectOrder(historic.id), archived);

  const largerItem = { ...item, quantity: 2, itemId: other.items[0].itemId };
  const larger = (await a.ok('/api/orders/check', 'POST', { items: [largerItem], includeItems: true })).items[0];
  const otherUrl = '/api/orders/' + other.id;
  const [edited, payment] = await Promise.all([
    a.request(otherUrl, 'PUT', { ...body, items: [{ ...largerItem, previewTotal: larger.subtotal,
      unitPrice: larger.unitPrice, reviewKey: larger.reviewKey }] }),
    b.request(otherUrl + '/payments', 'POST', { method: 'TUNAI', amount: other.total, requestId: 'bounded-edit-payment-race' })
  ]);
  assert.equal(payment.status, 200);
  assert.ok([200, 400].includes(edited.status));
  const remaining = await store.readProjectOrder(other.id);
  assert.equal(remaining.paidAmount, other.total);
  assert.equal(remaining.total, edited.status === 200 ? larger.subtotal : other.total);
  assert.equal(remaining.payments.length, 1);

  for (const username of ['qa-bounded-a', 'qa-bounded-b']) {
    await owner.ok('/api/users', 'POST', { name: username, username, pin: '5678', role: 'CASHIER', briefingProfile: 'none' });
  }
  const [cashierA, cashierB] = await Promise.all([
    stockTestLogin(first, 'qa-bounded-a', '5678'),
    stockTestLogin(second, 'qa-bounded-b', '5678')
  ]);
  const [cartA, cartB] = await Promise.all([cashierA, cashierB].map(session =>
    session.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-two-cashiers' })));
  assert.notEqual(cartA.id, cartB.id);
  assert.notEqual(cartA.code, cartB.code);
  assert.equal(cartA.createdById, cashierA.user.id);
  assert.equal(cartB.createdById, cashierB.user.id);

  const ackOrder = await a.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-ack-order' });
  const ackUrl = '/api/orders/' + ackOrder.id + '/payments';
  const ackPayment = { method: 'TUNAI', amount: ackOrder.total, customerId: customer.id, requestId: 'bounded-lost-ack' };
  assert.equal((await a.request(ackUrl, 'POST', ackPayment)).status, 503);
  const recovered = await store.readProjectOrder(ackOrder.id);
  assert.equal(recovered.paidAmount, ackOrder.total);
  assert.equal(recovered.payments.length, 1);
  const ackReplay = await b.ok(ackUrl, 'POST', ackPayment);
  assert.deepEqual(ackReplay.payments, recovered.payments);
  assert.equal((await b.ok('/api/orders/' + ackOrder.id + '/cash-receipts')).length, 1);

  const cancelOrder = await a.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-cancel-order' });
  const cancelUrl = '/api/orders/' + cancelOrder.id;
  const [racingPayment, cancellation] = await Promise.all([
    a.request(cancelUrl + '/payments', 'POST', { method: 'TUNAI', amount: cancelOrder.total, requestId: 'bounded-cancel-race-payment' }),
    b.request(cancelUrl + '/cancel', 'POST', { reason: 'Fixture pembatalan serentak', disposition: 'DEPOSIT', requestId: 'bounded-cancel-race' })
  ]);
  const raced = await store.readProjectOrder(cancelOrder.id);
  const receipts = await b.ok(cancelUrl + '/cash-receipts');
  if (cancellation.status === 200) {
    assert.equal(racingPayment.status, 400);
    assert.equal(raced.status, 'BATAL');
    assert.equal(raced.paidAmount, 0);
    assert.equal(receipts.length, 0);
  } else {
    assert.equal(racingPayment.status, 200);
    assert.equal(cancellation.status, 403);
    assert.equal(cancellation.body.code, 'CANCELLATION_REQUEST_REQUIRED');
    assert.equal(raced.paidAmount, cancelOrder.total);
    assert.equal(receipts.length, 1);
  }
  assert.deepEqual((await store.readRevisionSnapshot(['depositLedger'])).data.depositLedger, beforeFailure.data.depositLedger);

  // An optional reference checkout rehearses an application-only rollback
  // using the same isolated schema after the candidate has accepted writes.
  const referenceSource = process.env.TEST_PHASE2A2_ROLLBACK_SOURCE;
  if (referenceSource) {
    const restored = await startStockTestServer(t, { cwd: referenceSource, databaseUrl: url });
    const previous = await stockTestLogin(restored);
    const historical = await previous.ok('/api/order-history/' + ackOrder.id);
    assert.equal(historical.code, ackOrder.code);
    assert.equal(historical.paidAmount, ackOrder.total);
    assert.equal((await previous.ok('/api/orders/' + ackOrder.id + '/cash-receipts')).length, 1);
    const balances = (await previous.ok('/api/stock-balances')).inventory;
    assert.equal(balances.find(row => row.sku === material.sku).quantity, writes[0].stock.quantity);
    const next = await previous.ok('/api/orders', 'POST', { ...body, requestId: 'bounded-rollback-create' });
    assert.ok(![firstOrder.code, other.code, ackOrder.code, cancelOrder.code].includes(next.code));
  }

  const operator = await owner.ok('/api/users', 'POST', { name: 'QA Revoked', username: 'qa-revoked', pin: '5678', role: 'CASHIER' });
  const blocker = await store.pool.connect();
  try {
    await blocker.query('BEGIN');
    await blocker.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
    const attempt = assert.rejects(requestContext.run({ userId: operator.id, version: 1 }, () =>
      store.mutateOperational({ kind: 'catalog' }, () => assert.fail('Revoked actor ran the mutation'))), { status: 401 });
    await blocker.query(`
      UPDATE app_state SET data = jsonb_set(data, '{users}', (
        SELECT jsonb_agg(CASE WHEN entry->>'id' = $1 THEN entry || '{"sessionVersion":2}' ELSE entry END ORDER BY position)
        FROM jsonb_array_elements(data->'users') WITH ORDINALITY AS users(entry, position)
      )) WHERE id = 'main'
    `, [operator.id]);
    await blocker.query('COMMIT');
    await attempt;
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
});

test('PostgreSQL project board projection preserves order visibility and row order for mixed legacy item states', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 30_000
}, async t => {
  const url = await scopedDatabase(t);
  const store = new Store(url);
  t.after(() => store.pool.end());
  await store.init();
  const orders = [
    { id: 'waiting-active-item', status: 'MENUNGGU_PEMBAYARAN', items: [{}, { status: 'CETAK' }] },
    { id: 'held-closed', status: 'DIAMBIL', cancellationRequests: null, items: [] },
    { id: 'missing-legacy-status', items: [{ status: 'LAYOUT' }] },
    { id: 'waiting-no-active-item', status: 'MENUNGGU_PEMBAYARAN', items: [{ status: 'DIAMBIL' }] },
    { id: 'printing', status: 'CETAK', items: [] },
    { id: 'never-eligible', status: ['CETAK'], items: [] }
  ];
  await store.pool.query("UPDATE app_state SET data = jsonb_set(data, '{orders}', $1::jsonb) WHERE id = 'main'", [JSON.stringify(orders)]);
  assert.deepEqual((await store.readProjectState()).orders, [orders[0], orders[1], orders[4]]);
});

test('PostgreSQL operational lock timeout and interrupted transaction leave the invoice sequence intact', {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 30_000
}, async t => {
  const url = await scopedDatabase(t);
  const limited = new URL(url);
  limited.searchParams.set('options', limited.searchParams.get('options') + ' -clock_timeout=250ms');
  const store = new Store(url);
  const waiting = new Store(limited.toString());
  t.after(async () => { await Promise.all([store.pool.end(), waiting.pool.end()]); });
  await store.init();
  await store.initializeStartupOwner(() => ({ id: 'failure-owner', name: 'Owner', role: 'OWNER', active: true }));
  const before = await store.readRevisionSnapshot(['nextOrderNumber', 'cashReceipts', 'depositLedger']);
  const blocker = await store.pool.connect();
  try {
    await blocker.query('BEGIN');
    await blocker.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
    await assert.rejects(waiting.mutateOperational({ kind: 'catalog' }, () => assert.fail('Timed out mutation ran')),
      { code: '55P03' });
    assert.deepEqual(await store.readRevisionSnapshot(['nextOrderNumber', 'cashReceipts', 'depositLedger']), before);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
  await assert.rejects(store.withStateWrite(async client => {
    const { rows: [backend] } = await client.query('SELECT pg_backend_pid() AS pid');
    await client.query("UPDATE app_state SET data = jsonb_set(data, '{nextOrderNumber}', '9999') WHERE id = 'main'");
    // A SELECT on the leased connection receives the disconnect. The test
    // server and database are isolated, and the session owns both connections.
    const interrupted = assert.rejects(client.query('SELECT pg_sleep(5)'));
    const { rows: [result] } = await store.pool.query('SELECT pg_terminate_backend($1) AS stopped', [backend.pid]);
    assert.equal(result.stopped, true);
    await interrupted;
    // A connection loss can occur before the caller learns the result.
    return { result: 'interrupted' };
  }));
  assert.deepEqual(await store.readRevisionSnapshot(['nextOrderNumber', 'cashReceipts', 'depositLedger']), before);
});
