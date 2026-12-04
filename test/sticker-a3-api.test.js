import test from 'node:test';
import assert from 'node:assert/strict';
import { STICKER_A3_CALCULATOR } from '../public/sticker-a3-calculator.js';
import { validateSheetProfile } from '../public/sheet-calculator.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

test('snapshot Sticker A3+ diverifikasi server tanpa mengubah harga, finishing, HPP, stok atau pesanan lama', { timeout: 25000 }, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_STICKER_A3_API_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const { products, inventory } = await owner.ok('/api/bootstrap');
  const cutting = await owner.ok('/api/finishings', 'POST', {
    name: 'Potong Uji Lembar', code: 'STQA-POTONG', type: 'CUTTING', price: 5000,
    quantitySource: 'product', rule: 'free', categories: ['Sticker A3+']
  });
  const product = await owner.ok('/api/products', 'POST', {
    sku: 'STQA-001', name: 'Bahan Putih Uji', category: 'Sticker A3+', saleUnit: 'lbr', productEditorVersion: 1,
    sheetCalculatorEnabled: true, minimumEnabled: true, minimumQuantity: 2,
    price: 17500, baseCost: 3500, wholesaleEnabled: true, priceTiers: [{ min: 3, max: null, price: 16000 }],
    machineIds: ['mach-digital'], materialSources: [{ materialId: 'mat-art150', quantity: 1 }], finishingIds: [cutting.id]
  });
  assert.equal(product.a3Kind, 'sticker');
  assert.equal(product.saleUnit, 'lbr');
  const legacy = { mode: 'capacity', widthCm: 5, lengthCm: 5, allowRotation: true };
  const sticker = { ...legacy, calculator: STICKER_A3_CALCULATOR, capacity: 10_000 };
  const line = {
    productId: product.id, quantity: 3, finishing: [{ id: cutting.id, unitsPerProduct: 1 }],
    fileServiceId: 'DESIGN_A', fileServiceQuantityPerProduct: 2
  };
  const check = (items, extra = {}) => owner.ok('/api/orders/check', 'POST', { items, includeItems: true, ...extra });
  const before = await check([{ ...line, sheetCalculation: legacy }]);
  const after = await check([{ ...line, sheetCalculation: sticker }]);
  assert.equal(before.items[0].sheetCalculation.capacity, 40);
  assert.equal(after.items[0].sheetCalculation.capacity, 52);
  assert.equal(after.items[0].sheetCalculation.gapMm, 3);
  const profile = validateSheetProfile(after.items[0].sheetCalculation.profile);
  assert.deepEqual([profile.paperWidthCm, profile.paperLengthCm, profile.gapMm], [32.5, 48.5, 3]);
  assert.deepEqual(after, { ...before, items: [{ ...before.items[0], sheetCalculation: after.items[0].sheetCalculation }] });
  assert.equal(after.items[0].quantity, 3);
  assert.equal(after.items[0].unitPrice, 16000);
  assert.equal(after.items[0].finishingTotal, 15000);
  assert.equal(after.items[0].fileServiceTotal, 150000);
  assert.equal(after.items[0].baseCostTotal, 10500);
  assert.equal(after.items[0].materials[0].units, 3);
  assert.equal(after.total, 213000);
  const belowMinimum = await owner.request('/api/orders/check', 'POST', {
    items: [{ ...line, quantity: 1, sheetCalculation: sticker }]
  });
  assert.equal(belowMinimum.status, 400);
  assert.match(belowMinimum.body.error, /minimum/i);

  const paper = products.find(p => p.a3Kind === 'paper' && p.sheetCalculatorEnabled);
  const roll = products.find(p => p.category === 'LF Sticker' && p.widths?.length);
  for (const input of [{ productId: paper.id }, { productId: roll.id, width: roll.widths[0], length: 1 }]) {
    const response = await owner.request('/api/orders/check', 'POST', {
      items: [{ quantity: 1, ...input, sheetCalculation: sticker }]
    });
    assert.equal(response.status, 400);
    assert.match(response.body.error, /Kalkulator Sticker A3\+ tidak aktif/);
  }
  const unusable = await owner.request('/api/orders/check', 'POST', {
    items: [{ ...line, sheetCalculation: { ...sticker, widthCm: 99 } }]
  });
  assert.equal(unusable.status, 400);
  assert.match(unusable.body.error, /tidak muat/);

  const order = await owner.ok('/api/orders', 'POST', {
    customerName: 'Pelanggan Uji Kalkulator Lama', phone: '081200000081', confirmed: true,
    items: [{ ...line, sheetCalculation: legacy }]
  });
  const historical = await check([{ ...line, itemId: order.items[0].itemId, sheetCalculation: legacy }], { editingOrderId: order.id });
  assert.deepEqual(historical.items[0].sheetCalculation, order.items[0].sheetCalculation);
  const repeat = await owner.ok(`/api/orders/${order.id}/repeat`, 'POST', {});
  assert.equal(repeat.canRepeat, true);
  assert.equal(repeat.items[0].quantity, 3);
  assert.equal(repeat.items[0].sheetCalculation.capacity, 52);
  const reloaded = await owner.ok('/api/bootstrap');
  assert.deepEqual(reloaded.orders.find(item => item.id === order.id).items, order.items);
  assert.deepEqual(reloaded.inventory, inventory);
});
