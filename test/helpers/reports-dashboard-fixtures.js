import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { grossUpQuote } from '../../public/order-tax.js';

export const reportFixturePeriod = { from: '2026-12-01', to: '2026-12-07' };
const at = (day, time) => new Date(`2026-12-${day}T${time}:00+08:00`).toISOString();
const labels = {
  paper: ['Print A3+ AP260', 'Print A3+', 'Mesin Digital A3+', 'lbr'],
  banner: ['Cetak Spanduk Outdoor', 'Outdoor', 'Mesin Solvent', 'pcs'],
  retail: ['Map Arsip A4', 'ATK', '', 'pcs']
};

function line(id, number, type, subtotal, options = {}) {
  const [name, category, machine, unit] = labels[type];
  return {
    itemId: `${id}-item-${number}`, productId: `qa-report-${type}`, productName: options.name || name,
    reportCategory: category, reportMachines: machine ? [{ id: type, name: machine }] : [],
    quantity: options.quantity || 1, priceBasis: 'unit', saleUnit: unit, unitName: unit, subtotal,
    baseTotal: subtotal, baseCostTotal: Math.trunc(subtotal / 4), status: 'SELESAI',
    displaySize: options.details || `${options.quantity || 1} ${unit}`, finishing: [], stockCommitted: true
  };
}

function transaction(id, number, customerName, date, items, options = {}) {
  const grossTotal = items.reduce((sum, item) => sum + item.subtotal, 0);
  const net = grossTotal - (options.discount || 0);
  const quote = options.tax ? grossUpQuote(net, 250) : { total: net };
  const paid = options.paid ?? quote.total;
  const method = options.method || 'QRIS';
  const payments = options.po ? [{ id: `${id}-po`, type: 'PO', method: 'PO', amount: 0, poNumber: options.po, createdAt: date }]
    : paid > 0 ? [{
      id: `${id}-payment`, type: paid < quote.total ? 'DP' : 'PAYMENT', method,
      amount: paid, createdAt: date, balanceAfter: quote.total - paid
    }] : [];
  return {
    id, code: `INV-120726-${String(number).padStart(3, '0')}`, customerName, createdAt: date,
    updatedAt: options.cancelledAt || date, status: options.cancelledAt ? 'BATAL' : 'SELESAI',
    grossTotal, total: quote.total, paidAmount: payments.some(payment => payment.type !== 'PO') ? paid : 0,
    items, payments, paymentConfirmed: payments.length > 0, paymentConfirmedAt: date, stockCommitted: true,
    ...(options.tax ? { taxGrossUp: { rateBps: 250, adjustment: quote.adjustment } } : {}),
    ...(options.discount ? { invoiceDiscount: { type: 'nominal', value: options.discount, amount: options.discount, appliedAt: at('07', '13:05') } } : {}),
    ...(options.cancelledAt ? { cancelledAt: options.cancelledAt, cancellationReason: 'Simulasi koreksi transaksi' } : {})
  };
}

export function seedReportsDashboard(state) {
  const tax = transaction('tax-report', 74, 'Percetakan Mitra Labuan Bajo', at('07', '15:41'),
    [line('tax-report', 1, 'paper', 1_230_000_000, { quantity: 50, details: '50 lbr · 1 Sisi' })], { tax: true });
  const original = transaction('original-report', 73, 'Pelanggan Tunai', at('07', '15:16'),
    [line('original-report', 1, 'retail', 35_000, { quantity: 2 })], { method: 'TUNAI' });
  const taxedCancellation = transaction('tax-cancel-report', 68, 'Toko Pelangi', at('06', '15:41'),
    [line('tax-cancel-report', 1, 'paper', 100_000, { quantity: 10 })], { tax: true, cancelledAt: at('07', '14:41') });
  const cancellation = transaction('cancel-report', 67, 'Toko Bahari', at('06', '11:30'),
    [line('cancel-report', 1, 'banner', 120_000)], { method: 'TRANSFER', cancelledAt: at('07', '14:32') });
  const dp = transaction('dp-report', 72, 'Koperasi Karyawan dan Mitra Operasional Labuan Bajo', at('07', '14:19'),
    Array.from({ length: 10 }, (_, index) => line('dp-report', index + 1, index % 2 ? 'banner' : 'paper',
      35_000 + index * 5000, { name: index === 0 ? 'Print A3+ Art Paper 260 gram dengan ukuran khusus untuk katalog pameran' : '',
        quantity: index + 2, details: `${index + 2} lbr · Potong ukuran khusus` })), { paid: 50_000, method: 'QRIS' });
  const po = transaction('po-report', 71, 'Mitra Pengadaan', at('07', '13:56'),
    [line('po-report', 1, 'banner', 350_000)], { po: 'PO-71/2026' });
  const discount = transaction('discount-report', 69, 'Sanggar Kreatif', at('06', '09:15'),
    [line('discount-report', 1, 'paper', 125_000)], { discount: 25_000, method: 'TUNAI' });
  const settled = transaction('settled-report', 70, 'Studio Karya', at('06', '10:00'),
    [line('settled-report', 1, 'banner', 180_000)], { paid: 80_000 });
  settled.payments.push({ id: 'settled-transfer', type: 'PAYMENT', method: 'TRANSFER', amount: 100_000,
    createdAt: at('07', '09:30'), balanceAfter: 0 });
  settled.paidAmount = settled.total;
  const filler = Array.from({ length: 26 }, (_, index) => {
    const id = `report-page-${index + 1}`;
    return transaction(id, index + 1, `Pelanggan simulasi ${index + 1}`, at('03', `10:${String(index).padStart(2, '0')}`),
      [line(id, 1, 'retail', 10_000 + index * 1000)], { paid: index % 2 ? 10_000 + index * 1000 : 0 });
  });
  state.orders = [tax, original, taxedCancellation, cancellation, dp, po, discount, settled, ...filler];
  state.cashReceipts = [
    { id: 'report-refund', orderId: taxedCancellation.id, orderCode: taxedCancellation.code,
      customerName: taxedCancellation.customerName, method: 'QRIS', amount: -taxedCancellation.total,
      kind: 'REFUND', createdAt: taxedCancellation.cancelledAt },
    { id: 'report-topup', customerName: 'Pelanggan Deposit', method: 'TRANSFER', amount: 65_000,
      depositAmount: 65_000, kind: 'TOPUP', createdAt: at('07', '12:12') }
  ];
  state.goodsReturns = [{
    id: 'report-return', code: 'RET-120726-001', orderId: original.id, invoice: original.code,
    customerName: original.customerName, actor: 'Staf Simulasi', createdAt: at('07', '16:02'), note: 'Penukaran defect simulasi',
    lines: [{ id: 'report-return-line', itemId: original.items[0].itemId, productName: original.items[0].productName,
      sku: 'SIM-MAP-A4', unitName: 'pcs', quantity: 1, sourceCode: 'SIM-MAP-01', cost: 8000 }]
  }];
  state.inventoryCycle = { status: 'TESTING', id: 'report-testing', startedAt: at('01', '08:00'),
    plannedEndAt: at('28', '17:00'), skuCount: state.inventory.length };
}

export function reportsDashboardFixture(cwd = fileURLToPath(new URL('../..', import.meta.url))) {
  const store = pathToFileURL(resolve(cwd, 'lib/store.js')).href;
  return 'data:text/javascript,' + encodeURIComponent(`
    import { Store } from ${JSON.stringify(store)};
    import { seedReportsDashboard } from ${JSON.stringify(import.meta.url)};
    const init = Store.prototype.init;
    const initializeStartupOwner = Store.prototype.initializeStartupOwner;
    // Report navigation does not depend on the daily briefing. Disable automatic
    // briefing for this fixture, including across the midnight WITA boundary.
    Store.prototype.initializeStartupOwner = function (createOwner) {
      return initializeStartupOwner.call(this, () => ({ ...createOwner(), briefingProfile: 'none' }));
    };
    Store.prototype.init = async function () {
      if (this.pool) throw new Error('Reports fixtures require an in-memory store');
      await init.call(this);
      seedReportsDashboard(this.memory);
    };
  `);
}
