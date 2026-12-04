import assert from 'node:assert/strict';
import test from 'node:test';
import {
  archivedCategory, emptyCategory, invoiceCode, movementDay, nextMovementDay, posterCategory, startStockMovementStage
} from './helpers/stock-movement-fixture.js';
import { stockTestLogin } from './helpers/stock-scan-server.js';

const movementPath = filters => '/api/stock-movements?' + new URLSearchParams(filters);
const databaseUrl = process.env.TEST_SECURITY_DATABASE_URL;
const ids = result => result.movements.map(move => move.id);

for (const database of ['memory', 'postgres']) {
  test(`Mutasi Stok menggabungkan filter sebelum pagination dan mempertahankan histori di ${database}`, {
    skip: database === 'postgres' && !databaseUrl, timeout: 45_000
  }, async t => {
    const base = await startStockMovementStage(t, database === 'postgres' ? databaseUrl : '');
    const owner = await stockTestLogin(base);
    const get = filters => owner.ok(movementPath({ date: movementDay, ...filters }));
    const rawFirst = await get({});
    assert.ok(rawFirst.hasMore);
    assert.deepEqual(rawFirst.materialCategories, (await owner.ok('/api/bootstrap?view=master')).catalogOptions.materialCategories);
    assert.ok(rawFirst.materialCategories.includes(emptyCategory));
    assert.ok(!ids(rawFirst).includes('qa-albatros-16'));

    const filters = { search: 'Qa-aLb-BaRu', category: posterCategory };
    const first = await get(filters);
    assert.equal(first.movements.length, 15);
    assert.equal(first.movements[0].id, 'qa-albatros-first');
    assert.equal(first.movements[1].id, 'qa-albatros-16');
    assert.ok(first.hasMore);
    assert.deepEqual(ids(await get({ ...filters, offset: '15' })), ['qa-albatros-2', 'qa-albatros-1', 'qa-albatros-0']);
    assert.equal((await get({ ...filters, offset: '15' })).hasMore, false);
    assert.deepEqual(ids(await get({ ...filters, date: nextMovementDay })), ['qa-albatros-tomorrow']);
    assert.deepEqual(ids(await get({ ...filters, category: emptyCategory })), []);
    assert.deepEqual(ids(await get({ ...filters, search: 'aLbAtrOS satin' })), ids(first));

    const historical = await get({ category: posterCategory, search: 'Qa-aLb-LaMa', limit: '50' });
    assert.equal(historical.movements.length, 17);
    assert.ok(historical.movements.every(move => move.productName === 'Albatros Lama Uji' && move.sku === 'QA-ALB-LAMA'));
    const removed = await get({ category: 'Kertas', search: 'arsip-lama' });
    assert.deepEqual(ids(removed), ['qa-material-removed']);
    const archived = await get({ category: archivedCategory, search: 'KAOS HItaM' });
    assert.deepEqual(ids(archived), ['qa-order-movement']);
    assert.equal(archived.movements[0].orderCode, invoiceCode);
    assert.ok(archived.movements[0].orderId);
    const legacy = await get({ category: 'Kertas', search: 'AP260', limit: '50' });
    assert.equal(legacy.movements.find(move => move.id === 'qa-sku-legacy')?.unit, 'pcs');
    assert.deepEqual(ids(await get({ search: 'QA-DAGANG' })), ['qa-trade-movement']);
    assert.deepEqual(ids(await get({ category: posterCategory, search: 'QA-DAGANG' })), []);

    await owner.ok('/api/users', 'POST', { name: 'Gudang Uji Mutasi', username: 'gudang-uji-mutasi', role: 'WAREHOUSE', pin: '5678' });
    const warehouse = await stockTestLogin(base, 'gudang-uji-mutasi', '5678');
    const limited = await warehouse.ok(movementPath({ date: movementDay, category: archivedCategory }));
    assert.deepEqual(ids(limited), ['qa-order-movement']);
    assert.equal(limited.movements[0].orderId, undefined);
    assert.equal((await owner.request('/api/stock-movements?search=a&search=b')).status, 400);
    assert.equal((await owner.request('/api/stock-movements?category=a&category=b')).status, 400);

    const material = await owner.ok('/api/materials', 'POST', {
      name: 'Bahan Uji Lama', sku: 'QA-UJI-LAMA', category: 'Kertas', unit: 'pcs', stockMethod: 'UNIT', stock: 20
    });
    const { movement } = await owner.ok('/api/inventory/QA-UJI-LAMA', 'PATCH', {
      change: 1, reason: 'Penyesuaian uji', movementDate: movementDay
    });
    assert.equal(movement.materialId, material.id);
    await owner.ok('/api/materials/' + material.id, 'PUT', {
      ...material, sku: 'QA-UJI-BARU', name: 'Bahan Uji Baru', category: emptyCategory, active: false
    });
    for (const search of ['UJI-BARU', 'bahan uji lama']) {
      const result = await get({ category: emptyCategory, search });
      assert.deepEqual(ids(result), [movement.id]);
      assert.deepEqual(result.movements[0], movement);
    }
    const stock = (await owner.ok('/api/stock-balances')).inventory.find(row => row.materialId === material.id);
    assert.equal(stock.quantity, 21);
  });
}
