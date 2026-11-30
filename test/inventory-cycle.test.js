import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { checksum } from '../lib/backups.js';
import { DTF_SHIRT_PRODUCT } from '../lib/dtf-catalog.js';
import { shirtReservations } from '../lib/dtf-stock.js';
import { applyInventoryAction, inventoryCoverage, inventoryPreview, inventoryProtectedFingerprint, openingStockView, recordOpeningStock } from '../lib/inventory-cycle.js';
import { changeScanDraft } from '../lib/inventory-cycle-routes.js';
import { adjustPhysicalStock, commitPhysicalStock } from '../lib/physical-stock.js';
import { Store } from '../lib/store.js';
import { ACTUAL_STOCK_SETUP, inventoryRowKey } from '../public/inventory-cycle.js';

const owner = { id: 'owner-qa', name: 'Owner QA', role: 'OWNER' };
const now = '2026-11-30T07:00:00.000Z';
const backup = async (reference, state) => ({ reference, digest: checksum(state), verified: true });
const action = (state, name, requestId = randomUUID(), at = now, saveBackup = backup) => applyInventoryAction(
  state, name, { requestId, revision: inventoryPreview(state, name, at).revision }, owner, at, saveBackup
);

async function seededStore() {
  const store = new Store();
  await store.init();
  await store.mutate(() => {});
  return store;
}

test('aktivasi dan reset hanya mengganti saldo fisik, melewati normalisasi katalog, dan menjaga histori', async () => {
  const store = await seededStore();
  const raw = store.memory;
  const material = raw.materials.find(row => row.sku === 'KRT-AP150');
  const roll = raw.inventory.find(row => row.stockMethod === 'ROLL' && row.rollWidthCm > 0);
  const retail = raw.inventory.find(row => row.productId);
  for (const [unit, quantity] of [['pcs', 50], ['lembar', 1000], ['pack', 10], ['set', 5]]) {
    const id = `m-${unit}`;
    raw.materials.push({ id, sku: id, name: id, unit, stockUnit: unit, stockMethod: 'UNIT', stock: quantity, cost: 321 });
    raw.inventory.push({ materialId: id, sku: id, unit, stockMethod: 'UNIT', quantity, minStock: 3 });
  }
  roll.quantity = 0;
  raw.products[0].priceTiers = [{ min: 10, max: 25, price: 12341 }];
  raw.products[0].materialVariants = [{ price: 14532, combinations: [{ price: 27325, baseCost: 785 }] }];
  raw.finishings[0].priceTiers = [{ min: 15, max: null, price: 3456 }];
  raw.orders.push({ id: 'historic', code: 'INV-HIST', status: 'DIAMBIL', paymentConfirmed: true, total: 98765,
    stockCommitted: true, items: [{ itemId: 'printed', stockCommitted: true }], payments: [{ id: 'historic-payment', amount: 98765 }] });
  raw.goodsReturns.push({ id: 'historic-return', createdAt: '2026-11-29T07:00:00.000Z' });
  raw.customers.push({ id: 'customer-qa', name: 'Customer QA' });
  raw.stockMovements.push({ id: 'historic-move', sku: material.sku, change: -2, balance: 30 });
  raw.auditLogs = Array.from({ length: 2001 }, (_, id) => ({ id }));
  delete raw.a3CategorySplitVersion; // Other changes in PR #86 must be outside this operation.
  raw.catalogOptions.categoryKeys['Sticker A3+'] = 'cat-preexisting';
  const before = structuredClone(raw);
  const keys = new Set(inventoryCoverage(raw).rows.map(inventoryRowKey));
  const expected = inventoryProtectedFingerprint(before, { keys });
  const startId = randomUUID();
  const activate = await store.mutate(state => action(state, 'activate', startId), { rawInventory: true });
  assert.equal(activate.skuCount, keys.size);
  assert.equal(activate.protectedDataChanges, 0);
  assert.equal(inventoryProtectedFingerprint(store.memory, { keys, newMovements: keys.size, newAudit: 1 }), expected);
  assert.ok(store.memory.inventory.filter(row => keys.has(inventoryRowKey(row))).every(row => row.quantity === 100000));
  assert.equal(store.memory.inventory.find(row => row.sku === retail.sku).quantity, 100000);
  assert.equal(store.memory.inventory.length, before.inventory.length);
  assert.equal(store.memory.products.some(row => row.sku === 'm-set'), false);
  assert.equal(store.memory.materials.find(row => row.id === material.id).cost, material.cost);

  await store.mutate(state => adjustPhysicalStock(state, state.inventory.find(row => row.sku === retail.sku), { change: -5, reason: 'Uji operasional' }, owner.name));
  const replay = await store.mutate(state => action(state, 'activate', startId, '2027-01-12T00:00:00.000Z'), { rawInventory: true });
  assert.equal(replay.replayed, true);
  assert.equal((await store.read()).inventory.find(row => row.sku === retail.sku).quantity, 99995);
  assert.equal(store.memory.stockMovements[0].inventoryPeriod, 'TESTING');
  const beforeReset = await store.readRawInventoryState();
  const resetId = randomUUID();
  const reset = await store.mutate(state => action(state, 'reset', resetId), { rawInventory: true });
  assert.equal(reset.cycle.status, ACTUAL_STOCK_SETUP);
  assert.equal(inventoryProtectedFingerprint(store.memory, { keys, newMovements: keys.size, newAudit: 1 }), inventoryProtectedFingerprint(beforeReset, { keys }));
  assert.ok(store.memory.inventory.filter(row => keys.has(inventoryRowKey(row))).every(row => row.quantity === 0));
  assert.equal(store.memory.stockMovements[0].type, 'TESTING_RESET');
  assert.equal(store.memory.stockMovements[0].inventoryPeriod, 'TRANSITION');
  assert.equal((await store.mutate(state => action(state, 'reset', resetId), { rawInventory: true })).replayed, true);
  assert.ok(inventoryCoverage(store.memory).excluded.length);
});

test('transisi menangani draft pemindai, reservasi, stok nol yang diperiksa, dan koreksi saldo awal', async () => {
  const store = await seededStore();
  const state = store.memory;
  const shirt = state.inventory.find(row => row.materialId?.startsWith('mat-dtf-')) || state.inventory.find(row => row.stockMethod === 'UNIT' && row.materialId);
  const open = { id: 'DTF-OPEN', status: 'DESAIN', paymentConfirmed: true, stockCommitted: false, items: [
    { itemId: 'pending', status: 'DESAIN', productId: DTF_SHIRT_PRODUCT.id, stockCommitted: false, materials: [{ materialId: shirt.materialId, units: 2 }] },
    { itemId: 'printed', status: 'CETAK', stockCommitted: true, materials: [{ materialId: shirt.materialId, units: 6 }] }
  ] };
  state.orders.push(open);
  await action(state, 'activate');
  const draftId = randomUUID();
  changeScanDraft(state, { id: draftId, sessionId: state.inventoryCycle.id, status: 'TESTING', actor: owner, expiresAt: Date.parse(now) + 1000 }, Date.parse(now));
  assert.match(inventoryPreview(state, 'reset', now).blockers[0], /draft Stock Scan/);
  changeScanDraft(state, { id: draftId, release: true, actor: owner });
  const reservations = shirtReservations(state);
  assert.equal(reservations.get(shirt.materialId), 2);
  await action(state, 'reset');
  assert.deepEqual(shirtReservations(state), reservations);
  assert.equal(open.items[1].stockCommitted, true);
  assert.throws(() => commitPhysicalStock(state, { ...open, items: [{ ...open.items[0], status: 'CETAK' }] }), { code: 'INVENTORY_STOCK_PAUSED' });
  assert.ok(inventoryPreview(state, 'live', now).blockers.some(message => /seluruh SKU/.test(message)));

  const entries = state.inventoryCycle.openingKeys.map(key => ({ key, quantity: 0, version: openingStockView(state, key).version }));
  const submit = (items, extra = {}) => recordOpeningStock(state, items, { actor: owner, requestId: randomUUID(), timestamp: now, source: 'OPENING_MANUAL', ...extra });
  submit(entries);
  assert.equal(state.inventoryCycle.counts[entries[0].key].balance, 0);
  assert.throws(() => submit([{ ...entries[0], version: openingStockView(state, entries[0].key).version }]), { code: 'INVENTORY_OPENING_CHANGED' });
  assert.ok(inventoryPreview(state, 'live', now).blockers.some(message => /memerlukan 2/.test(message)));
  const key = inventoryRowKey(shirt);
  const result = submit([{ key, quantity: 5, version: openingStockView(state, key).version }], { correction: true, note: 'Hitung ulang fisik' });
  assert.equal(result.movements[0].reason, 'Hitung ulang fisik');
  assert.equal(result.movements[0].type, 'OPERATIONAL_OPENING_CORRECTION');
  assert.ok(result.movements[0].reversalOf);
  const live = await action(state, 'live');
  assert.equal(live.cycle.status, 'LIVE');
  open.items[0].status = 'CETAK';
  commitPhysicalStock(state, open);
  assert.equal(shirt.quantity, 3);
  assert.equal(open.items[1].stockCommitted, true);
  assert.ok(inventoryPreview(state, 'activate', now).blockers.some(message => /status persediaan/i.test(message)));
});

test('kegagalan pencadangan dan verifikasi perubahan non-stok membatalkan transaksi', async () => {
  const store = await seededStore();
  const before = await store.readRawInventoryState();
  await assert.rejects(store.mutate(state => action(state, 'activate', undefined, now, async () => { throw Error('backup failed'); }),
    { rawInventory: true }), /backup failed/);
  await assert.rejects(store.mutate(state => action(state, 'activate', undefined, now, async (...args) => {
    state.products[0].price++;
    return backup(...args);
  }), { rawInventory: true }), { code: 'INVENTORY_INTEGRITY' });
  assert.deepEqual(await store.readRawInventoryState(), before);
});
