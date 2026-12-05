import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const print = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1, fileServiceId: 'READY' };
const template = { productId: 'spanduk-template', width: 1.5, length: 1, quantity: 1, templateDesign: 'SB-01' };
const outdoor = { productId: 'fl-280-glossy', imageWidthCm: 100, imageLengthCm: 200 };
const history = order => `/api/order-history/${order.id}`;
const itemPath = (order, item) => `/api/orders/${order.id}/items/${item.itemId}`;
const pay = (actor, order, body) => actor.ok(`/api/orders/${order.id}/payments`, 'POST', body);
const currencies = order => order.items.map(item => [item.itemId, item.quantity, item.unitPrice, item.subtotal, item.fileServiceTotal, item.templateDesignTotal]);
const databaseUrl = process.env.TEST_DESIGN_QUEUE_DATABASE_URL || '';

test('routing per item berlaku pada konfirmasi pertama dan menjaga pembayaran, reservasi serta pengambilan', { timeout: 45_000 }, async t => {
  const base = await startStockTestServer(t, { databaseUrl });
  const owner = await stockTestLogin(base);
  const pin = String(randomInt(100_000, 1_000_000));
  for (const [username, role] of [['design-queue-operator', 'DESIGN'], ['design-queue-cashier', 'CASHIER']]) {
    await owner.ok('/api/users', 'POST', { username, name: username, role, pin });
  }
  const designer = await stockTestLogin(base, 'design-queue-operator', pin);
  const cashier = await stockTestLogin(base, 'design-queue-cashier', pin);
  assert.equal(designer.user.roleLabel, 'Operator Design');
  await owner.ok('/api/inventory/BHN-BLF', 'PATCH', { change: 40, reason: 'Fixture saldo Design dan Layout' });
  const printStock = async () => (await owner.ok('/api/stock-balances')).inventory.find(row => row.sku === 'BHN-BLF').quantity;

  const orderFor = (items, customer) => owner.ok('/api/orders', 'POST', {
    customerName: customer?.name ?? 'FIXTURE-DESIGN-QUEUE',
    phone: customer?.phone ?? 'fixture-design-queue-contact',
    ...(customer ? { customerId: customer.id } : {}), items
  });
  const fromBoard = async (order, actor = designer) => (await actor.ok('/api/projects/sync')).orders.find(row => row.id === order.id);
  const before = await printStock();
  const mixed = await orderFor([
    { ...outdoor, quantity: 3, fileServiceId: 'READY' },
    { ...outdoor, quantity: 2, fileServiceId: 'DESIGN_A', fileServiceQuantity: 1, fileServiceNote: 'Logo pelanggan' },
    print,
    { ...print, quantity: 2, fileServiceId: 'DESIGN_B' },
    { ...print, fileServiceId: 'DESIGN_C' },
    { productId: 'poster-albatros', sizeVariantId: 'a1', quantity: 2, fileServiceId: 'DESIGN_D' },
    template
  ]);
  const [readyOutdoor, designOutdoor, ready, designB, , designD, banner] = mixed.items;
  assert.notEqual(readyOutdoor.itemId, designOutdoor.itemId);
  assert.ok(mixed.items.every(item => item.status === 'MENUNGGU_PEMBAYARAN'));
  assert.equal(await fromBoard(mixed), undefined);
  assert.equal((await owner.request(`/api/orders/${mixed.id}/status`, 'PATCH', { status: 'ANTRIAN_DESAIN' })).status, 400);

  const dpBody = { requestId: 'design-queue-dp', amount: 10_000, method: 'TUNAI' };
  const dp = await pay(cashier, mixed, dpBody);
  assert.deepEqual(await pay(cashier, mixed, dpBody), dp);
  assert.equal(dp.total, mixed.total);
  assert.equal(dp.paymentStatus, 'BELUM_LUNAS');
  assert.deepEqual(currencies(dp), currencies(mixed));
  assert.deepEqual(dp.items.map(item => item.status), ['DESAIN', 'ANTRIAN_DESAIN', 'DESAIN', 'ANTRIAN_DESAIN', 'ANTRIAN_DESAIN', 'ANTRIAN_DESAIN', 'ANTRIAN_DESAIN']);
  assert.equal(dp.status, 'ANTRIAN_DESAIN');
  assert.equal(await printStock(), before);
  const visible = await fromBoard(mixed);
  assert.match(visible.items.find(item => item.itemId === designOutdoor.itemId).specification, /Design A$/);
  assert.match(visible.items.find(item => item.itemId === designD.itemId).specification, /Design D$/);
  const bannerSpecification = visible.items.find(item => item.itemId === banner.itemId).specification;
  assert.match(bannerSpecification, /Design Template SB-01$/);
  assert.equal(bannerSpecification.match(/SB-01/g).length, 1);
  assert.doesNotMatch(JSON.stringify(visible), /"(?:total|paidAmount|fileServiceTotal|unitPrice|payments)"/);
  const reserved = await owner.ok('/api/orders/check', 'POST', { items: [print] });
  assert.ok(reserved.stock.rows.find(row => row.sku === 'BHN-BLF')?.reserved > 0);

  const designPath = itemPath(dp, designB);
  const transition = { status: 'DESAIN', expectedStatus: 'ANTRIAN_DESAIN' };
  assert.equal((await cashier.request(designPath + '/project-status', 'PATCH', transition)).status, 403);
  assert.match((await designer.request(designPath + '/status', 'PATCH', transition)).body.error, /PIC/);
  const { pics, products } = await owner.ok('/api/bootstrap?view=master');
  const [designPic, layoutPic] = pics.map(pic => pic.name);
  await designer.ok(designPath + '/design-pic', 'PATCH', { designPic });
  await designer.ok(designPath + '/hold', 'PATCH', { reason: 'Menunggu approval customer', note: 'Cek rancangan' });
  assert.equal((await designer.ok(designPath + '/production-details')).item.status, 'ANTRIAN_DESAIN');
  assert.equal((await designer.request(designPath + '/status', 'PATCH', transition)).body.code, 'ORDER_HELD');
  await designer.ok(designPath + '/hold', 'PATCH', { release: true });
  const layout = await designer.ok(designPath + '/status', 'PATCH', transition);
  assert.equal(layout.items.find(item => item.itemId === designB.itemId).status, 'DESAIN');
  assert.ok(layout.timeline.some(row => row.message.includes('Antrian Design → Antrian Layout')));
  assert.equal(await printStock(), before);

  const readyPath = itemPath(dp, ready);
  await owner.ok(readyPath + '/design-pic', 'PATCH', { designPic: layoutPic });
  const staged = await owner.ok(readyPath + '/project-status', 'PATCH', { expectedStatus: 'DESAIN', status: 'SELESAI' });
  assert.equal(staged.item.status, 'SELESAI');
  const afterCommit = await printStock();
  assert.ok(afterCommit < before);
  await owner.ok(readyPath + '/project-status', 'PATCH', { expectedStatus: 'SELESAI', status: 'DESAIN' });
  await owner.ok(readyPath + '/project-status', 'PATCH', { expectedStatus: 'DESAIN', status: 'SELESAI' });
  assert.equal(await printStock(), afterCommit);

  const current = await owner.ok(history(mixed));
  const pickup = { source: 'PROJECT_MANAGEMENT', expectedStatusEnteredAt: current.items.find(item => item.itemId === ready.itemId).statusEnteredAt, confirmUnpaid: true };
  assert.equal((await owner.request(readyPath + '/pickup', 'POST', pickup)).status, 400);
  const picked = await owner.ok(readyPath + '/pickup', 'POST', { ...pickup, pickedUpBy: 'Pengambil Uji' });
  assert.equal(picked.status, 'ANTRIAN_DESAIN');
  assert.equal(picked.items.find(item => item.itemId === ready.itemId).pickedUpBy, 'Pengambil Uji');
  assert.equal((await fromBoard(mixed)).items.length, mixed.items.length - 1);
  assert.ok((await owner.ok('/api/order-history?status=ANTRIAN_DESAIN')).orders.some(row => row.id === mixed.id));

  const settled = await pay(cashier, mixed, { requestId: 'design-queue-lunas', amount: mixed.total - picked.paidAmount, method: 'TUNAI' });
  assert.equal(settled.paidAmount, mixed.total);
  assert.equal(settled.paymentStatus, 'LUNAS');
  assert.deepEqual(settled.items.map(item => [item.status, item.statusEnteredAt]), picked.items.map(item => [item.status, item.statusEnteredAt]));
  assert.deepEqual(currencies(settled), currencies(mixed));
  assert.equal(await printStock(), afterCommit);

  const design = { ...print, fileServiceId: 'DESIGN_C' };
  const paidOrder = await orderFor([design]);
  assert.equal((await pay(cashier, paidOrder, { amount: paidOrder.total, method: 'TUNAI' })).status, 'ANTRIAN_DESAIN');
  const po = await orderFor([template, print]);
  const confirmedPo = await pay(cashier, po, { type: 'PO', poNumber: 'PO-DESIGN-UJI' });
  assert.equal(confirmedPo.paidAmount, 0);
  assert.deepEqual(confirmedPo.items.map(item => item.status), ['ANTRIAN_DESAIN', 'DESAIN']);

  const customer = await owner.ok('/api/customers', 'POST', {
    requestId: 'design-queue-customer', name: 'FIXTURE-DEPOSIT', phone: 'fixture-deposit-contact'
  });
  const deposit = await orderFor([design], customer);
  await owner.ok(`/api/customers/${customer.id}/deposit`, 'POST', { requestId: 'design-queue-deposit-opening', kind: 'OPENING', note: 'Saldo fixture', amount: deposit.total });
  const paidDeposit = await pay(cashier, deposit, { requestId: 'design-queue-deposit', amount: 0, depositAmount: deposit.total, customerId: customer.id });
  assert.equal(paidDeposit.items[0].status, 'ANTRIAN_DESAIN');
  assert.equal(paidDeposit.paidAmount, deposit.total);
  assert.equal((await owner.ok(`/api/customers/${customer.id}/balance`)).customer.depositBalance, 0);

  const product = products.find(row => row.retailAtK);
  const stock = (await owner.ok('/api/stock-balances')).inventory.find(row => row.productId === product.id);
  await owner.ok(`/api/inventory/${encodeURIComponent(stock.sku)}`, 'PATCH', { change: 5, reason: 'Fixture barang dagangan' });
  const retail = await orderFor([{ productId: product.id, quantity: 1, fileServiceId: 'READY' }]);
  const paidRetail = await pay(cashier, retail, { amount: retail.total, method: 'TUNAI' });
  assert.equal(paidRetail.items[0].status, 'DIAMBIL');
  assert.equal(await fromBoard(retail), undefined);

  if (databaseUrl) {
    const persisted = await owner.ok(history(mixed));
    const restarted = await startStockTestServer(t, { databaseUrl });
    const reloadedOwner = await stockTestLogin(restarted);
    assert.deepEqual(await reloadedOwner.ok(history(mixed)), persisted);
    const restartedBoard = (await reloadedOwner.ok('/api/projects/sync')).orders.find(order => order.id === po.id);
    assert.deepEqual(restartedBoard.items.map(item => item.status), ['ANTRIAN_DESAIN', 'DESAIN']);
  }
});
