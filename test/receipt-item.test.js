import assert from 'node:assert/strict';
import test from 'node:test';
import { receiptItemData, RECEIPT_LAYOUT } from '../public/receipt-item.js';
import { invoiceReceiptHtml, workOrderHtml } from '../public/thermal-documents.js';
import { paymentReceipts } from '../public/order-history.js';
import { printDocumentData } from '../lib/print-document.js';
import { mixedThermalOrder } from './helpers/thermal-receipt-fixture.js';

const amount = value => Number(value.replace(/\./g, '').replace(',', '.'));
const base = { productName: 'Cetak Uji', priceBasis: 'unit', quantity: 2, unitName: 'lbr', baseTotal: 12_000, subtotal: 12_000 };

test('browser dan Helper baru memproyeksikan tujuh item, breakdown, dan grand total yang sama', () => {
  const order = mixedThermalOrder();
  const original = structuredClone(order);
  const items = order.items.map(receiptItemData);
  const modern = printDocumentData(order, 'invoice', null, [], RECEIPT_LAYOUT);
  assert.equal(modern.schemaVersion, 1);
  assert.equal(modern.receiptLayout, 2);
  assert.deepEqual(modern.items.map(({ price, ...item }) => item), items);
  const old = printDocumentData(order, 'invoice');
  assert.equal(old.receiptLayout, undefined);
  assert.equal(old.items[0].price.replace(/\s/g, ''), 'Rp135.000');
  assert.deepEqual(modern.rows, old.rows);
  assert.deepEqual(items.map(item => [item.unitPrice, item.quantity, item.productSubtotal, item.itemTotal]), [
    ['11.000', '10 lbr', '110.000', '135.000'], ['180.000', '2 lbr', '360.000', '386.000'],
    ['17.000', '5 lbr', '85.000', ''], ['40.000', '3 pcs', '120.000', ''], ['85.000', '2 pcs', '170.000', ''],
    ['5.000', '10 pcs', '50.000', ''], ['150.000', '2 unit', '300.000', '']
  ]);
  assert.deepEqual(items[1].additionalCharges.map(({ name, calculation, subtotal }) => [name, calculation, subtotal]), [
    ['Mata Ayam', '500 × 12 titik', '6.000'], ['Seaming Lem', '2.500 × 8 m', '20.000']
  ]);
  assert.deepEqual(items[0].details, ['+ Laminating A3']);
  assert.deepEqual(items[1].details, ['Ukuran: 300 × 200 cm', '+ Potong Pas Gambar']);
  assert.deepEqual(items[2].details, ['+ Kisscut']);
  assert.deepEqual(items[6].details, []);
  for (const [i, item] of items.entries()) {
    const actual = amount(item.productSubtotal) + item.additionalCharges.reduce((sum, charge) => sum + amount(charge.subtotal), 0);
    assert.equal(actual, order.items[i].subtotal);
  }
  const html = invoiceReceiptHtml(order);
  for (const label of ['HARGA', 'JUMLAH', 'SUBTOTAL']) assert.equal(html.match(new RegExp(`>${label}<`, 'g')).length, 1);
  assert.doesNotMatch(html, /Total item|thermal-item-total|386\.000/);
  assert.equal(html.match(/class="thermal-rule"/g).length, 5);
  assert.doesNotMatch(html, /thermal-rule dashed/);
  assert.equal(html.match(/Mata Ayam/g).length, 1);
  assert.equal(html.match(/Catatan: /g).length, 1);
  assert.match(html, /1\.246\.000/);
  assert.match(html, /1\.200\.000/);
  assert.doesNotMatch(html, /52 pcs|5 × 5 cm|Jarak 3 mm|Lebihan|3,2 m|HARGA\/SAT/);
  const work = workOrderHtml(order);
  assert.match(work, /52 pcs\/lembar/);
  assert.match(work, /Lebihan 5 cm/);
  assert.doesNotMatch(work, /HARGA|Rp|Grand Total/);
  assert.deepEqual(order, original);
});

test('subtotal dan biaya tambahan nota DP tetap menjumlah ke Rp1.250.000', () => {
  const order = mixedThermalOrder();
  order.items = [{
    productName: 'Print A3+ AP260', priceBasis: 'unit', quantity: 48, unitName: 'lbr',
    baseTotal: 864_000, subtotal: 864_000,
    finishing: [{ name: 'Laminating A3', quantitySource: 'product' }]
  }, order.items[1]];
  order.total = order.grossTotal = 1_250_000;
  delete order.invoiceDiscount;
  order.paidAmount = 500_000;
  order.payments = [{
    id: 'uji-dp', type: 'PAYMENT', method: 'TUNAI', amount: 500_000,
    paidAfter: 500_000, balanceAfter: 750_000, orderTotal: order.total
  }];
  const [payment] = paymentReceipts(order);
  const movement = structuredClone(order);
  const output = printDocumentData(order, 'payment', payment.id, [], RECEIPT_LAYOUT);
  const components = output.items.flatMap(item => [item.productSubtotal, ...item.additionalCharges.map(charge => charge.subtotal)]);
  assert.deepEqual(components, ['864.000', '360.000', '6.000', '20.000']);
  const grand = output.rows.find(row => row.style === 'grand');
  assert.equal(components.reduce((total, value) => total + amount(value), 0), order.total);
  assert.equal(grand.value.replace(/\s/g, ''), 'Rp1.250.000');
  assert.equal(output.items[1].itemTotal, '386.000');
  assert.equal(output.status, 'Belum Lunas');
  const html = invoiceReceiptHtml(order, payment);
  assert.match(html, /<strong>Belum Lunas<\/strong>/);
  assert.match(html, /750\.000/);
  assert.doesNotMatch(html, /Total item|386\.000/);
  assert.deepEqual(order, movement);
});

test('nota dan bukti pembayaran mencetak footer yang sama melalui browser dan kedua layout Helper', () => {
  const footer = 'Harap bawa nota ini saat pengambilan barang.\nBarang yang sudah dibeli tidak dapat ditukar atau dikembalikan.';
  const slogan = 'Print apa saja, di Manna aja!';
  const order = mixedThermalOrder();
  order.payments = [{ id: 'footer-dp', type: 'PAYMENT', method: 'QRIS', amount: 300_000, orderTotal: order.total }];
  order.paidAmount = 300_000;
  const [payment] = paymentReceipts(order);
  for (const [kind, receipt] of [['invoice', null], ['payment', payment]]) {
    const html = invoiceReceiptHtml(order, receipt);
    assert.ok(html.includes(`<footer class="thermal-footer"><p>${footer.replace('\n', '<br>')}</p><strong>${slogan}</strong></footer>`));
    for (const layout of [undefined, RECEIPT_LAYOUT]) {
      const document = printDocumentData(order, kind, receipt?.id, [], layout);
      assert.equal(document.footer, footer);
      assert.equal(document.slogan, slogan);
    }
  }
});

test('harga snapshot menghormati varian, sisi, harga grosir dan diskon, berikut finishing per unit atau ukuran', () => {
  const calculated = receiptItemData({ ...base, productName: 'Art Paper AP150', materialVariantLabel: 'AP150', sizeVariantLabel: 'A3+', subVariantLabel: 'Cetak 2 Sisi',
    choices: [{ optionLabel: 'Cetak 2 Sisi' }], unitPrice: 6_000, originalUnitPrice: 7_000, wholesaleQuantity: 2, discountApplied: true,
    finishing: [{ name: 'Laminating', subtotal: 4_000, quantitySource: 'product' }, { name: 'Lipat', subtotal: 2_000, quantitySource: 'size' }], subtotal: 18_000 });
  assert.equal(calculated.unitPrice, '9.000');
  assert.deepEqual(calculated.details, ['A3+', 'Cetak 2 Sisi', '+ Laminating', '+ Lipat']);
  assert.deepEqual(calculated.additionalCharges, []);
  const measured = receiptItemData({ ...base, productName: 'LF Sticker', priceBasis: 'linear_m', unitName: undefined, saleUnit: 'm lari',
    imageWidthCm: 110, imageLengthCm: 200, unitPrice: 3_000, baseTotal: 12_000, subtotal: 12_000 });
  assert.equal(measured.unitPrice, '6.000');
  assert.equal(measured.quantity, '2 lbr');
  assert.deepEqual(measured.details, ['Ukuran: 110 × 200 cm']);
});

test('tarif finishing manual dan Design Template memakai rate dan jumlah yang tersimpan', () => {
  const item = receiptItemData({ ...base, subtotal: 87_000, templateDesign: 'Ulang Tahun', templateDesignQuantity: 2, templateDesignTotal: 70_000,
    finishing: [{ name: 'Lipatan Khusus', rule: 'free', quantitySource: 'manual', units: 4, unitsPerProduct: 2, unitPrice: 1_250, subtotal: 5_000 }] });
  assert.equal(item.productSubtotal, '12.000');
  assert.deepEqual(item.additionalCharges.map(row => [row.name, row.calculation, row.subtotal]), [
    ['Lipatan Khusus', '1.250 × 4 unit', '5.000'], ['Design Template Ulang Tahun', '35.000 × 2 desain', '70.000']
  ]);
  assert.equal(item.itemTotal, '87.000');
});

test('pecahan, item legacy, dan snapshot yang tidak dapat direkonsiliasi mempertahankan subtotal asli', () => {
  const rounded = receiptItemData({ ...base, quantity: 3, baseTotal: 10_000, subtotal: 10_000 });
  assert.equal(rounded.unitPrice, '≈3.333,3333');
  assert.equal(rounded.productSubtotal, '10.000');
  assert.equal(receiptItemData({ ...base, quantity: 2, baseTotal: 5, subtotal: 5 }).unitPrice, '2,5');
  const legacy = receiptItemData({ ...base, subtotal: 15_750_000, baseTotal: undefined, finishing: [{ name: 'Finishing Lama' }] });
  assert.equal(legacy.unitPrice, '—');
  assert.equal(legacy.productSubtotal, '15.750.000');
  assert.deepEqual(legacy.details, ['+ Finishing Lama']);
  assert.equal(receiptItemData({ ...base, subtotal: 12_001 }).unitPrice, '—');
  assert.equal(receiptItemData({ ...base, quantity: 1000, baseTotal: 500_000, subtotal: 500_000, unitName: 'pcs' }).quantity, '1.000 pcs');
  const dtf = receiptItemData({ ...base, unitName: 'Kaos', baseTotal: 205_000, subtotal: 205_000,
    shirtVariants: [{ color: 'Hitam', size: 'M', quantity: 1 }, { color: 'Putih', size: 'XXL', quantity: 1 }], shirtVariantSubtotals: [95_000, 110_000] });
  assert.equal(dtf.unitPrice, '—');
  assert.equal(dtf.productSubtotal, '205.000');
});
