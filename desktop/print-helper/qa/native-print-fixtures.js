import assert from 'node:assert/strict';
import { administrativeCancellation } from '../../../test/helpers/administrative-cancellation.js';

export async function nativePrintFixtures(owner, { extended = false, includeLongReceipt = false } = {}) {
  const productId = 'a3-paper-art-paper-ap-ap-260-a3-1s';
  const { products } = await owner.ok('/api/bootstrap?view=master');
  const paper = products.find(product => product.id === productId);
  await owner.ok('/api/products/' + productId, 'PUT', {
    ...paper, name: 'Print A3+ AP260', price: 18_000, wholesaleEnabled: false, priceTiers: []
  });
  const items = [
    { productId, quantity: 48, productionNote: 'Cetak sesuai file final.' },
    { productId: 'fl-280-glossy', imageWidthCm: 300, imageLengthCm: 200, quantity: 2, allowanceCm: 0,
      finishing: [{ id: 'fin-out-eyelet', unitsPerProduct: 6 }, { id: 'fin-out-seaming', unitsPerProduct: 4 }],
      productionNote: 'Jaga sisi cetak saat finishing.' }
  ];

  const tomorrowWita = new Date(Date.now() + 32 * 3600_000).toISOString().slice(0, 10);
  let serial = 120;
  const create = (name, options = {}) => owner.ok('/api/orders', 'POST', {
    customerName: name, phone: '081200000' + ++serial, items, deadline: tomorrowWita + 'T10:00', ...options
  });
  const pay = (order, requestId, amount, options = {}) => owner.ok('/api/orders/' + order.id + '/payments', 'POST', {
    method: 'TRANSFER', requestId, amount, ...options
  });
  const full = await create('Bajo Creative Lunas');
  assert.equal(full.total, 1_250_000);
  assert.deepEqual(full.items.map(item => item.baseTotal), [864_000, 360_000]);
  assert.deepEqual(full.items[1].finishing.map(row => row.subtotal), [6_000, 20_000]);
  await pay(full, 'native-print-lunas', 1_250_000, { method: 'TUNAI' });

  const partial = await create('Bajo Creative DP');
  const dp = await pay(partial, 'native-print-dp', 500_000);
  const paid = await pay(partial, 'native-print-pelunasan', 750_000);
  const jobs = [
    { name: 'nota-lunas', kind: 'invoice', orderId: full.id },
    { name: 'nota-ulang', kind: 'invoice', orderId: partial.id },
    { name: 'bukti-dp-historis', kind: 'payment', orderId: partial.id, paymentId: dp.payments[0].id },
    { name: 'bukti-pelunasan', kind: 'payment', orderId: partial.id, paymentId: paid.payments.at(-1).id },
    { name: 'spk', kind: 'work-order', orderId: full.id }
  ];

  // A current DP is separate from the historical DP of an already settled order.
  const openDp = await create('Bajo Creative Belum Lunas');
  const openDpPaid = await pay(openDp, 'native-print-open-dp', 500_000);
  jobs.push({ name: 'bukti-dp', kind: 'payment', orderId: openDp.id, paymentId: openDpPaid.payments[0].id });
  if (extended) {
    const small = [{ productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 }];
    const tax = await create('Pajak Sintetis', { items: small, taxRateBps: 250 });
    await pay(tax, 'native-print-tax', 125_705, { taxWithheld: 2_500 });

    const customer = await owner.ok('/api/customers', 'POST', {
      name: 'Deposit Sintetis', phone: '081200000132', requestId: 'native-print-customer'
    });
    await owner.ok('/api/customers/' + customer.id + '/deposit', 'POST', {
      kind: 'OPENING', amount: 50_000, note: 'Saldo staging', requestId: 'native-print-deposit'
    });
    const discounted = await create(customer.name, { items: small, customerId: customer.id, phone: customer.phone });
    await pay(discounted, 'native-print-discount', 55_000, {
      customerId: customer.id, depositAmount: 50_000, invoiceDiscountAmount: 20_000
    });

    const cancelled = await create('Pembatalan Sintetis', { items: small });
    await pay(cancelled, 'native-print-cancel-sale', 125_000);
    await administrativeCancellation(owner.ok, cancelled.id, {
      requestId: 'native-print-cancel', reason: 'Pesanan staging dibatalkan', disposition: 'REFUND', method: 'TRANSFER'
    });
    jobs.push(
      { name: 'pajak', kind: 'invoice', orderId: tax.id },
      { name: 'diskon-deposit', kind: 'invoice', orderId: discounted.id },
      { name: 'dibatalkan', kind: 'invoice', orderId: cancelled.id }
    );
  }
  if (includeLongReceipt) {
    const manyItems = Array.from({ length: 50 }, (_, index) => index % 5 === 0
      ? { ...items[1], productionNote: "Periksa finishing.\nSimpan nota ini sebagai contoh." }
      : { ...items[0], quantity: 1, productionNote: "" });
    const long = await create('Bajo Creative Nota Panjang', { items: manyItems });
    assert.equal(long.items.length, 50);
    await pay(long, 'native-print-long', long.total);
  }
  return jobs;
}
