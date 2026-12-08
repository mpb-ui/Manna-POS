import test from 'node:test';
import assert from 'node:assert/strict';
import { printDocumentData } from '../lib/print-document.js';
import { workOrderData, workOrderHtml } from '../public/thermal-documents.js';
import { earlyDeadline, lateDeadline, mixedWorkOrder } from './helpers/work-order-fixture.js';

test('SPK browser dan Helper menampilkan produksi lengkap dari invoice campuran tanpa nominal atau barang dagangan', () => {
  const order = mixedWorkOrder();
  const snapshot = structuredClone(order);
  const view = workOrderData(order);
  assert.equal(view.items.length, 8);
  assert.equal(view.items[0].name, 'Print A3+ AP150');
  assert.ok(view.items.some(item => item.name === 'Mug Custom'));
  assert.deepEqual(printDocumentData(order, 'work-order'), { schemaVersion: 1, kind: 'work-order', ...view });
  assert.deepEqual(printDocumentData(order, 'work-order', undefined, [], 2), printDocumentData(order, 'work-order'));
  assert.equal(view.date, '6 Des 2026, 10:30');
  assert.equal(view.deadline, 'Lihat per item');
  assert.deepEqual(view.items.slice(0, 4).map(item => item.details.at(-1)), [
    'Deadline: 7 Des 2026, 10:00', 'Deadline: 7 Des 2026, 14:00', 'Deadline: 7 Des 2026, 14:00', 'Deadline: —'
  ]);
  assert.deepEqual(view.items[0].details.slice(0, 3), ['Cetak 1 Sisi', '+ Laminating A3 × 10 lembar', '+ Potong Pas Gambar × 10']);
  assert.equal(view.items[4].details.includes('Ukuran: 60 × 160 cm'), false);
  assert.ok(view.items[4].details.includes('PVC'));
  assert.equal(view.items[5].quantity, '2 lbr');
  assert.equal(view.items[7].quantity, '1.000 lbr');
  assert.deepEqual(view.items[7].details, ['Cream', 'Deadline: 7 Des 2026, 10:00']);
  assert.equal(view.items[2].note, '');
  assert.equal(view.items[0].note, order.items[0].productionNote);

  const html = workOrderHtml(order);
  for (const detail of ['Ukuran gambar: 300 × 200 cm', 'Lebihan 5 cm/sisi', 'Ukuran akhir: 310 × 210 cm',
    '+ Mata Ayam × 12 titik', '+ Seaming Lem × 8 m (Lem sisi atas)', 'Penempatan cetak: 80 × 120 cm · Roll 1,05 m (105 cm)',
    'Objek: 5 × 5 cm', '52 pcs/lembar', 'Jarak 3 mm', 'Paket Depan Belakang', 'Putih · XL × 3 pcs', '1.000 lbr']) {
    assert.ok(html.includes(detail), detail);
  }
  assert.equal((html.match(/<div class="thermal-work-note">/g) || []).length, 2);
  assert.match(html, /<strong>Deadline<\/strong><strong>:<\/strong><strong>Lihat per item<\/strong>/);
  assert.match(html, /<strong>Catatan:<\/strong><div class="thermal-note">Jangan potong tepi putih\.\nSimpan di meja finishing\.<\/div>/);
  for (const content of [html, JSON.stringify(view)]) {
    assert.doesNotMatch(content, /Akrilik A4 Portrait|Map Plastik A4|Grand Total|Rp|subtotal|unitPrice|Bayar|Total objek/);
  }
  assert.deepEqual(order, snapshot);
});

test('deadlines distinguish explicit blanks from inherited dates and compare their stored instants', () => {
  const order = mixedWorkOrder();
  const one = { ...order.items[0], deadline: earlyDeadline };
  const equivalent = { ...order.items[1], deadline: '2026-12-07T10:00:00+08:00' };
  const shared = workOrderData({ ...order, deadline: lateDeadline, items: [one, equivalent] });
  assert.equal(shared.deadline, '7 Des 2026, 10:00');
  assert.ok(shared.items.every(item => item.details.every(detail => !detail.startsWith('Deadline:'))));

  const none = { ...order, items: [{ ...one, deadline: null, productionNote: '  \n ' }] };
  const single = workOrderData(none);
  assert.equal(single.deadline, '—');
  assert.equal(single.items.length, 1);
  assert.doesNotMatch(workOrderHtml(none), /thermal-work-note|Lihat per item/);
  const legacy = { ...one };
  delete legacy.deadline;
  assert.equal(workOrderData({ ...order, items: [legacy] }).deadline, '7 Des 2026, 10:00');
});

test('SPK mempertahankan jumlah objek legacy, catatan panjang, dan instruksi template dari snapshot', () => {
  const order = mixedWorkOrder();
  const legacy = { ...order.items[2], templateDesign: 'Bunga Flores', productionNote: 'Baris pertama.\n\nBaris kedua tetap ada.',
    sheetCalculation: { shape: 'rectangle', widthCm: 5, lengthCm: 5, requestedQuantity: 260, capacity: 52,
      profile: { name: 'Sticker', gapMm: 3 }, cuttingMode: 'kisscut', areaWidthCm: 29, areaLengthCm: 45 },
    finishing: [{ name: 'Mata Ayam', rule: 'point', quantitySource: 'manual', units: 1, note: 'Di sisi kiri' }]
  };
  const data = workOrderData({ ...order, items: [legacy] }).items[0];
  assert.equal(data.note, legacy.productionNote);
  assert.equal(data.details.filter(line => line.includes('Bunga Flores')).length, 1);
  for (const value of ['Objek: 5 × 5 cm', 'Total objek: 260 pcs', '52 pcs/lembar', '+ Mata Ayam × 1 titik (Di sisi kiri)',
    'Design Template Bunga Flores']) assert.ok(data.details.includes(value), value);
});
