import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { cancellationEligibility, createCancellationIndex } from '../lib/cancellation-requests.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const product = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 };
const find = id => '/api/order-history/' + id;
const requestPath = order => '/api/orders/' + order.id + '/cancellation-requests';
const decisionPath = row => '/api/cancellations/' + row.id + '/decision';
const requestBody = () => ({ requestId: randomUUID(), reasonCategory: 'SPECIFICATION_CHANGE', reason: 'Customer mengganti spesifikasi.' });
const approve = credit => ({ decision: 'APPROVED', confirmed: true, expectedDeposit: credit });
const active = async owner => (await owner.ok('/api/cancellations')).count;
const apply = (actor, order, values) => actor.ok('/api/orders/' + order.id + '/payments', 'POST', { requestId: randomUUID(), method: 'TUNAI', ...values });

test('kelayakan menilai seluruh item, produksi historis, mutasi dan pengambilan', () => {
  const queue = { id: 'INV', status: 'DESAIN', paymentConfirmed: true, items: [{ status: 'DESAIN' }] };
  assert.equal(cancellationEligibility(queue).allowed, true);
  assert.equal(cancellationEligibility({ ...queue, status: 'ANTRIAN_DESAIN', items: [{ status: 'ANTRIAN_DESAIN' }] }).allowed, true);
  for (const status of ['CETAK', 'FINISHING', 'SELESAI', 'DIAMBIL']) {
    assert.equal(cancellationEligibility({ ...queue, items: [...queue.items, { status }] }).allowed, false);
  }
  const history = { ...queue, timeline: [{ message: 'A3 (item 1): Proses Cetak → Antrian Layout' }, { message: 'A3 (item 1): Design → Proses Cetak' }] };
  assert.match(cancellationEligibility(history).reason, /memasuki proses produksi/);
  for (const flag of ['stockCommitted', 'stockCommittedAt', 'pickedUpAt', 'pickedUpBy', 'completedAt']) {
    assert.equal(cancellationEligibility({ ...queue, items: [{ status: 'DESAIN', [flag]: true }] }).allowed, false);
  }
  assert.equal(cancellationEligibility(queue, { stockMovements: [{ orderId: 'INV', type: 'AUTO_USE' }] }).allowed, false);
  assert.equal(cancellationEligibility(queue, { auditLogs: [{ action: 'ORDER_ITEM_STATUS', metadata: { orderId: 'INV', status: 'DESAIN', previousStatus: 'CETAK' } }] }).allowed, false);
  assert.equal(cancellationEligibility({ ...queue, paymentConfirmed: false, status: 'MENUNGGU_PEMBAYARAN' }).allowed, false);
});

test('indeks pengajuan menghitung hanya PENDING dan membatasi notifikasi kepada penerima', () => {
  const index = createCancellationIndex();
  const owner = { id: 'owner', role: 'OWNER' }, requester = { id: 'cashier-a', role: 'CASHIER' };
  const other = { id: 'cashier-b', role: 'CASHIER' }, operator = { id: 'operator', role: 'PRINT' };
  const order = { id: 'order', code: 'INV-1', customerName: 'Pelanggan Uji', payments: [], cancellationRequests: [
    { id: 'request', status: 'PENDING', requestedBy: requester.id, requestedAt: '2026-12-03T01:00:00Z', estimatedDeposit: 42000 }
  ] };
  index.commit([], 0);
  const [opened] = index.commit([order], 1);
  assert.equal(index.page(owner).count, 1);
  assert.equal(index.page(owner).count, 1);
  assert.equal(index.page(other).rows.length, 0);
  assert.equal(index.event(operator, opened), null);
  assert.equal(index.event(requester, opened), null);
  assert.equal(index.event(owner, opened).request.estimatedDeposit, 42000);
  Object.assign(order.cancellationRequests[0], { status: 'REJECTED', decidedAt: '2026-12-03T01:05:00Z' });
  const [closed] = index.commit([order], 2);
  assert.equal(index.page(owner).count, 0);
  assert.equal(index.page(requester, 'history').rows.length, 1);
  assert.equal(index.event(requester, closed).request.status, 'REJECTED');
  assert.equal(index.event(other, closed), null);
  assert.deepEqual(index.commit([order], 1), []);
});

async function runWorkflow(t, databaseUrl) {
  const url = await startStockTestServer(t, { databaseUrl });
  const owner = await stockTestLogin(url);
  const add = (username, role, permissions) => owner.ok('/api/users', 'POST', {
    username, name: username, pin: '9057', role, ...(permissions ? { permissions } : {})
  });
  await add('kasir-pengajuan', 'CASHIER');
  await add('owner-kedua', 'OWNER');
  await add('manager-pengajuan', 'MANAGER', ['orders.view', 'projects.money', 'orders.cancellation.review',
    'orders.cancellation.approve', 'orders.cancellation.reject', 'notifications.view', 'notifications.manage']);
  await add('admin-pengajuan', 'ADMIN');
  await add('operator-pengajuan', 'PRINT');
  const [cashier, second, manager, admin, operator] = await Promise.all(
    ['kasir-pengajuan', 'owner-kedua', 'manager-pengajuan', 'admin-pengajuan', 'operator-pengajuan'].map(name => stockTestLogin(url, name, '9057')));
  const person = await owner.ok('/api/customers', 'POST', {
    requestId: randomUUID(), name: 'Pelanggan Pengujian Pembatalan', phone: '081299206922'
  });
  const balance = async () => (await owner.ok('/api/customers/' + person.id)).customer.depositBalance;
  const draft = (items = [product], personOverride = person) => cashier.ok('/api/orders', 'POST', {
    customerName: personOverride.name, phone: personOverride.phone, customerId: personOverride.id, items
  });
  const start = async (order, amount = order.total) => apply(cashier, order, { amount });
  const ask = (order, body = requestBody()) => cashier.ok(requestPath(order), 'POST', body);
  const begin = async (order, target = 'CETAK') => {
    const path = '/api/orders/' + order.id + '/items/' + order.items[0].itemId;
    await owner.ok(path + '/design-pic', 'PATCH', { designPic: 'Gema' });
    return owner.ok(path + '/project-status', 'PATCH', { status: target, expectedStatus: order.items[0].status });
  };

  const original = await start(await draft(), 2_000);
  assert.equal(original.status, 'DESAIN');
  const productionPath = '/api/orders/' + original.id + '/items/' + original.items[0].itemId;
  await owner.ok(productionPath + '/design-pic', 'PATCH', { designPic: 'Gema' });
  assert.equal((await cashier.ok(find(original.id))).cancellation.canRequest, true);
  const stockBefore = (await owner.ok('/api/bootstrap?view=stock')).inventory;
  assert.equal((await cashier.request(requestPath(original), 'POST', { ...requestBody(), reason: '   ' })).status, 422);
  const body = requestBody();
  const [one, retry] = await Promise.all([ask(original, body), ask(original, body)]);
  assert.equal(one.id, retry.id);
  assert.equal(one.estimatedDeposit, 2_000);
  assert.equal(await active(owner), 1);
  assert.equal((await cashier.request(requestPath(original), 'POST', requestBody())).status, 409);
  const locked = await cashier.ok(find(original.id));
  assert.equal(locked.status, 'DESAIN');
  assert.equal(locked.cancellationPending, true);
  assert.equal((await cashier.ok('/api/order-history?status=CANCELLATION_PENDING')).orders[0].id, original.id);
  const snap = await operator.ok('/api/projects/sync');
  assert.equal(snap.orders.find(order => order.id === original.id).cancellationPending, true);
  assert.equal(Object.hasOwn(snap.orders.find(order => order.id === original.id), 'cancellationRequests'), false);
  assert.equal((await owner.request('/api/orders/' + original.id + '/payments', 'POST', { method: 'TUNAI', amount: 1 })).body.code, 'CANCELLATION_PENDING');
  assert.equal((await owner.request(productionPath + '/project-status', 'PATCH', { status: 'CETAK', expectedStatus: 'DESAIN' })).status, 409);
  assert.equal((await owner.request(productionPath + '/design-pic', 'PATCH', { designPic: 'Qori' })).status, 409);
  assert.equal((await owner.request('/api/reports/orders/' + original.id + '/cancel', 'POST', {})).status, 409);
  for (const actor of [cashier, manager, admin, operator]) {
    assert.equal((await actor.request(decisionPath(one), 'POST', approve(2_000))).status, 403);
    assert.equal((await actor.request('/api/notifications/devices')).status, 403);
  }
  assert.equal((await operator.request('/api/cancellations/' + one.id)).status, 404);
  assert.equal((await owner.ok('/api/notifications/devices')).enabled, false);
  assert.equal((await owner.ok('/api/data-revisions?view=pos&notifications=yes')).counters.cancellations, 1);
  assert.equal((await owner.ok('/api/cancellations/' + one.id)).request.status, 'PENDING');
  assert.equal(await active(owner), 1);
  assert.equal(await balance(), 0);
  assert.equal((await owner.request(decisionPath(one), 'POST', { decision: 'REJECTED', reason: ' ' })).status, 422);
  await owner.ok(decisionPath(one), 'POST', { decision: 'REJECTED', reason: 'Konfirmasi customer belum lengkap.' });
  assert.equal((await owner.ok(find(original.id))).status, 'DESAIN');
  assert.equal((await owner.ok(find(original.id))).paidAmount, 2_000);
  assert.equal(await active(owner), 0);
  assert.equal(await balance(), 0);
  assert.deepEqual((await owner.ok('/api/bootstrap?view=stock')).inventory, stockBefore);

  const withdrawn = await ask(original);
  assert.equal((await owner.request(decisionPath(withdrawn), 'POST', { decision: 'WITHDRAWN', reason: 'Bukan pengaju.' })).status, 403);
  await cashier.ok(decisionPath(withdrawn), 'POST', { decision: 'WITHDRAWN', reason: 'Customer mengurungkan perubahan.' });
  assert.equal((await owner.request(decisionPath(withdrawn), 'POST', approve(2_000))).status, 409);

  const current = await ask(original);
  assert.equal((await owner.request(decisionPath(current), 'POST', approve(original.total))).status, 409);
  const outcomes = await Promise.all([owner, second].map(actor => actor.request(decisionPath(current), 'POST', approve(2_000))));
  assert.deepEqual(outcomes.map(row => row.status).sort(), [200, 409]);
  const approved = outcomes.find(o => o.status === 200).body;
  assert.equal(approved.depositCreditAmount, 2_000);
  assert.equal(approved.depositMovementIds.length, 1);
  assert.equal(approved.paymentReversalIds.length, 1);
  assert.equal(await balance(), 2_000);
  assert.equal(await active(owner), 0);
  assert.equal((await owner.ok('/api/cancellations/' + approved.id + '/push-state')).pending, false);
  const archived = await owner.ok(find(original.id));
  assert.equal(archived.status, 'BATAL');
  assert.equal(archived.total, original.total);
  assert.equal(archived.items[0].status, 'BATAL');
  assert.equal(archived.cancellation.latest.status, 'APPROVED');
  assert.equal((await operator.ok('/api/projects/sync')).orders.some(order => order.id === original.id), false);
  assert.deepEqual((await owner.ok('/api/bootstrap?view=stock')).inventory, stockBefore);
  const replacement = await draft();
  await apply(cashier, replacement, { amount: replacement.total - 2_000, depositAmount: 2_000, customerId: person.id });
  assert.equal(await balance(), 0);
  const report = await owner.ok('/api/reports');
  assert.ok(report.rows.some(row => row.id === original.id && row.kind === 'CANCELLATION' && row.sales === -original.total));
  assert.equal(report.receipts.filter(receipt => [original.id, replacement.id].includes(receipt.orderId)).reduce((sum, receipt) => sum + receipt.paid, 0), replacement.total);

  const po = await apply(cashier, await draft(), { type: 'PO', amount: 0, poNumber: 'PO-QA-REQ' });
  const poRequest = await ask(po);
  assert.equal((await owner.ok(decisionPath(poRequest), 'POST', approve(0))).depositMovementIds.length, 0);
  const splitDraft = await draft();
  await owner.ok('/api/customers/' + person.id + '/deposit', 'POST', { requestId: randomUUID(), kind: 'OPENING', amount: 1_000, note: 'Saldo uji' });
  const split = await apply(cashier, splitDraft, { amount: splitDraft.total - 1_000, depositAmount: 1_000, customerId: person.id });
  const splitRequest = await ask(split);
  const splitApproval = await owner.ok(decisionPath(splitRequest), 'POST', approve(split.total));
  assert.equal(splitApproval.depositMovementIds.length, 2);
  assert.equal(await balance(), split.total);

  const taxable = await draft();
  const withheld = await apply(cashier, taxable, { amount: taxable.total - 500, taxWithheld: 500 });
  const taxRequest = await ask(withheld);
  assert.equal((await owner.ok(decisionPath(taxRequest), 'POST', approve(taxable.total - 500))).depositCreditAmount, taxable.total - 500);

  const generic = await start(await draft([product], { name: 'Pelanggan Umum', phone: '081299206923' }));
  const genericRequest = await ask(generic);
  const beforeGeneric = await balance();
  for (const selection of [{}, { customerId: person.id }]) {
    const denied = await owner.request(decisionPath(genericRequest), 'POST', { ...approve(generic.total), ...selection });
    assert.equal(denied.status, 422);
    assert.equal(denied.body.code, 'CANCELLATION_CUSTOMER_ANONYMOUS');
  }
  const untouched = await owner.ok(find(generic.id));
  assert.equal(untouched.customerName, 'Pelanggan Umum');
  assert.equal(untouched.customerId, generic.customerId);
  assert.equal(untouched.cancellation.latest.status, 'PENDING');
  assert.equal(await balance(), beforeGeneric);
  await owner.ok(decisionPath(genericRequest), 'POST', { decision: 'REJECTED', reason: 'Identitas pelanggan perlu diperiksa.' });

  const rollbackDraft = await draft();
  const rollbackOrder = await apply(cashier, rollbackDraft, { amount: 100, depositAmount: 10, customerId: person.id });
  const ceiling = 1_000_000_000_000 - 10;
  await owner.ok('/api/customers/' + person.id + '/deposit', 'POST', {
    requestId: randomUUID(), kind: 'CORRECTION', amount: ceiling - await balance(), note: 'Batas saldo untuk uji rollback.'
  });
  const cannotCredit = await ask(rollbackOrder);
  const failure = await owner.request(decisionPath(cannotCredit), 'POST', approve(110));
  assert.equal(failure.status, 400);
  assert.match(failure.body.error, /melebihi batas/);
  assert.equal(await balance(), ceiling);
  const afterFailure = await owner.ok(find(rollbackOrder.id));
  assert.equal(afterFailure.cancellation.latest.status, 'PENDING');
  assert.equal(afterFailure.paidAmount, 110);
  assert.deepEqual(afterFailure.payments, rollbackOrder.payments);
  await owner.ok(decisionPath(cannotCredit), 'POST', { decision: 'REJECTED', reason: 'Akhiri fixture rollback.' });

  await owner.ok('/api/inventory/BHN-BLF', 'PATCH', { change: 10, reason: 'Persediaan produksi uji' });
  const mixed = await start(await draft([product, product]));
  const printed = await begin(mixed);
  assert.equal(printed.item.status, 'CETAK');
  const mixAttempt = await cashier.request(requestPath(mixed), 'POST', requestBody());
  assert.equal(mixAttempt.status, 409);
  assert.match(mixAttempt.body.error, /proses produksi/);
  const mixedPath = '/api/orders/' + mixed.id + '/items/' + mixed.items[0].itemId;
  await owner.ok(mixedPath + '/project-status', 'PATCH', { status: 'DESAIN', expectedStatus: 'CETAK' });
  assert.equal((await cashier.request(requestPath(mixed), 'POST', requestBody())).status, 409);
  assert.equal((await owner.request('/api/orders/' + mixed.id + '/cancel', 'POST', {})).body.code, 'CANCELLATION_REQUEST_REQUIRED');

  const racer = await start(await draft());
  const racerPath = '/api/orders/' + racer.id + '/items/' + racer.items[0].itemId;
  await owner.ok(racerPath + '/design-pic', 'PATCH', { designPic: 'Qori' });
  const race = await Promise.all([cashier.request(requestPath(racer), 'POST', requestBody()),
    owner.request(racerPath + '/project-status', 'PATCH', { status: 'CETAK', expectedStatus: 'DESAIN' })]);
  assert.deepEqual(race.map(outcome => outcome.status).sort(), [200, 409]);

  if (databaseUrl) {
    const recovered = await startStockTestServer(t, { databaseUrl });
    const reviewer = await stockTestLogin(recovered);
    assert.ok((await reviewer.ok('/api/cancellations?tab=history')).rows.some(row => row.id === current.id && row.status === 'APPROVED'));
    assert.equal((await reviewer.ok('/api/cancellations/' + current.id)).request.depositCreditAmount, 2_000);
    assert.equal(await active(reviewer), race[0].status === 200 ? 1 : 0);
  }
}

test('pengajuan dan keputusan aman pada alur pesanan, stok, pembayaran dan Deposit', t => runWorkflow(t, ''));
test('approval PostgreSQL atomik dan indeks pulih setelah server baru', { skip: !process.env.TEST_CANCELLATION_DATABASE_URL },
  t => runWorkflow(t, process.env.TEST_CANCELLATION_DATABASE_URL));
