import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { matchesCustomerIdentity } from '../public/customer-identity.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';
import {
  approveCancellation, askCancellation, cancellationCustomer, cancellationDecisionPath, cancellationDraft,
  legacyCancellationFixtures, payCancellationDraft
} from './helpers/cancellation-review-fixture.js';

const legacy = { order: { customerId: null } };
const fixtures = {
  'Ayana Uji': legacy,
  'Kirana Utara': { order: { customerId: null, phone: '+62 812-5544-6622' } },
  'Barakuda Satu': legacy,
  'Fosil Laut': legacy,
  'Terumbu Merah': { order: { customerId: null, phone: 'LAMA-9364' } },
  'Cendrawasih Barat': { profile: { phone: ' ' } },
  'Batu Langit': { order: { customerId: 'legacy-missing-id' } },
  'Surya Padang': { profile: { archivedAt: '2026-01-01T00:00:00Z' } },
  'Samudera Dalam': { profile: { deletedAt: '2026-01-01T00:00:00Z' } },
  'Rusa Belantara': { ...legacy, duplicate: 'legacy-duplicate-identity' },
  'Lembayung Senja': { depositOwner: 'Purnama Asri' },
  'Seruling Kayu': legacy
};

test('kesamaan identitas membedakan kode literal dari format nomor telepon', () => {
  const matches = (phone, stored) => matchesCustomerIdentity('  Ayana Uji  ', phone, { name: 'ayana uji', phone: stored });
  assert.equal(matches('9364', '9364'), true);
  assert.equal(matches('+62 812-5544-6622', '081255446622'), true);
  assert.equal(matches('REF-9364', 'REF-9364'), true);
  assert.equal(matches('REF-9364', 'KLIEN-9364'), false);
  assert.equal(matches('KODE', 'LAIN'), false);
  assert.equal(matches(' ', ''), false);
  assert.equal(matches('621', '01'), false);
});

async function runIdentitySuite(t, databaseUrl) {
  const base = await startStockTestServer(t, { databaseUrl, modules: [legacyCancellationFixtures(fixtures)] });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Owner Kedua Uji', username: 'owner-identitas', pin: '6789', role: 'OWNER' });
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji', username: 'kasir-identitas', pin: '6789', role: 'CASHIER' });
  const [otherOwner, cashier] = await Promise.all([stockTestLogin(base, 'owner-identitas', '6789'), stockTestLogin(base, 'kasir-identitas', '6789')]);
  const customer = (name, phone) => cancellationCustomer(owner, name, phone);
  const begin = async (profile, draft, payment) => {
    const order = await payCancellationDraft(cashier, await cancellationDraft(cashier, profile, draft), payment);
    return { order, request: await askCancellation(cashier, order) };
  };
  const find = order => owner.ok(`/api/order-history/${order.id}`);
  const balance = async profile => (await owner.ok(`/api/customers/${profile.id}/balance`)).customer.depositBalance;
  const decide = (request, values = {}) => owner.request(cancellationDecisionPath(request), 'POST', { ...approveCancellation(request.estimatedDeposit), ...values });
  const deny = async (request, code, values) => {
    const result = await decide(request, values);
    assert.equal(result.status, 422, JSON.stringify(result.body));
    assert.equal(result.body.code, 'CANCELLATION_CUSTOMER_' + code);
  };

  const ayana = await customer('Ayana Uji', '9364');
  const other = await customer('Purnama Asri', '5981');
  const tax = await begin(ayana, { taxRateBps: 250 }, { amount: 100_000, taxWithheld: 2_564 });
  assert.equal(tax.order.total, 102_564);
  assert.equal(tax.order.customerId, null);
  assert.equal(tax.request.estimatedDeposit, 100_000);
  const review = await owner.ok(`/api/cancellations/${tax.request.id}`);
  assert.deepEqual(review.financial, { cash: 100_000, deposit: 0, withheld: 2_564 });
  assert.equal(review.order.paidAmount, 102_564);
  await deny(tax.request, 'REQUIRED');
  await deny(tax.request, 'NOT_FOUND', { customerId: randomUUID() });
  await deny(tax.request, 'MISMATCH', { customerId: other.id });
  assert.equal((await find(tax.order)).paidAmount, 102_564);
  assert.equal(await balance(other), 0);
  const body = { ...approveCancellation(100_000), customerId: ayana.id };
  const actors = [owner, otherOwner];
  const answers = await Promise.all(actors.map(actor => actor.request(cancellationDecisionPath(tax.request), 'POST', body)));
  assert.deepEqual(answers.map(a => a.status).sort(), [200, 409]);
  const winner = answers.findIndex(answer => answer.status === 200);
  const approved = answers[winner].body;
  assert.equal(approved.status, 'APPROVED');
  assert.equal(approved.depositCreditAmount, 100_000);
  assert.equal(approved.depositMovementIds.length, 1);
  assert.equal(approved.paymentReversalIds.length, 1);
  assert.deepEqual(await actors[winner].ok(cancellationDecisionPath(tax.request), 'POST', body), approved);
  assert.equal((await actors[winner].request(cancellationDecisionPath(tax.request), 'POST', { ...body, customerId: other.id })).status, 409);
  const cancelled = await find(tax.order);
  assert.equal(cancelled.status, 'BATAL');
  assert.equal(cancelled.customerId, ayana.id);
  assert.equal(cancelled.customerName, ayana.name);
  assert.equal(cancelled.phone, '9364');
  assert.equal(cancelled.total, 102_564);
  assert.deepEqual(cancelled.payments.slice(0, -1), tax.order.payments);
  assert.deepEqual([cancelled.payments.at(-1).amount, cancelled.payments.at(-1).taxWithheld], [-100_000, -2_564]);
  const ledger = await owner.ok(`/api/customers/${ayana.id}`);
  assert.equal(ledger.customer.depositBalance, 100_000);
  assert.deepEqual(ledger.ledger.rows.map(row => [row.kind, row.amount]), [['CANCEL_CREDIT', 100_000]]);
  const { auditLogs } = await owner.ok('/api/bootstrap?view=master');
  const events = auditLogs.filter(log => log.metadata?.orderId === tax.order.id);
  assert.equal(events.filter(event => event.action === 'ORDER_CANCELLATION_APPROVED').length, 1);
  const linked = events.filter(event => event.action === 'ORDER_CANCELLATION_CUSTOMER_ASSOCIATED');
  assert.equal(linked.length, 1);
  assert.equal(linked[0].metadata.customerId, ayana.id);
  assert.equal(linked[0].metadata.previousCustomerId, null);
  assert.equal((await owner.ok(`/api/cancellations/${tax.request.id}/push-state`)).pending, false);

  for (const [name, phone] of [['Kirana Utara', '081255446622'], ['Barakuda Satu', '7'], ['Fosil Laut', 'KLIEN-ABC']]) {
    const profile = await customer(name, phone);
    const { order, request } = await begin(profile, {}, { amount: 2_000 });
    const suggested = await owner.ok(`/api/customers/suggestions?exactIdentifier=${encodeURIComponent(phone)}`);
    assert.ok(suggested.rows.some(row => row.id === profile.id));
    assert.equal((await decide(request, { customerId: profile.id })).body.depositCreditAmount, 2_000);
    assert.equal((await find(order)).phone, order.phone);
    assert.equal(await balance(profile), 2_000);
  }

  for (const [name, phone, code] of [
    ['Terumbu Merah', 'BARU-9364', 'MISMATCH'], ['Cendrawasih Barat', '9381', 'PHONE_REQUIRED'],
    ['Batu Langit', '8476', 'NOT_FOUND'], ['Surya Padang', '6784', 'INACTIVE'],
    ['Samudera Dalam', '8884', 'INACTIVE'], ['Rusa Belantara', '9978', 'AMBIGUOUS']
  ]) {
    const profile = await customer(name, phone);
    const { order, request } = await begin(profile, {}, { amount: 2_000 });
    await deny(request, code, { customerId: profile.id });
    const unchanged = await find(order);
    assert.equal(unchanged.customerId, order.customerId);
    assert.equal(unchanged.paidAmount, 2_000);
    assert.equal(unchanged.cancellation.latest.status, 'PENDING');
  }

  const updated = await customer('Pohon Trembesi', '1234');
  const stale = await begin(updated, {}, { amount: 3_000 });
  await owner.ok(`/api/customers/${updated.id}`, 'PUT', { name: 'Trembesi Baru', phone: '8765' });
  await deny(stale.request, 'MISMATCH', { customerId: other.id });
  assert.equal((await decide(stale.request)).body.depositCreditAmount, 3_000);
  const historical = await find(stale.order);
  assert.equal(historical.customerName, updated.name);
  assert.equal(historical.phone, '1234');
  assert.equal(await balance(updated), 3_000);

  const used = await customer('Lembayung Senja', '080012345678');
  await owner.ok(`/api/customers/${used.id}/deposit`, 'POST', { requestId: randomUUID(), kind: 'OPENING', amount: 1_000, note: 'Saldo sintetis' });
  const conflict = await begin(used, {}, { amount: 2_000, depositAmount: 1_000 });
  await deny(conflict.request, 'DEPOSIT_CONFLICT');
  await deny(conflict.request, 'DEPOSIT_CONFLICT', { customerId: other.id });
  assert.deepEqual((await find(conflict.order)).payments, conflict.order.payments);

  const from = await customer('Beringin Tua', '0017'), to = await customer('Cahaya Timur', '+62 811-1444-6622');
  await owner.ok(`/api/customers/${from.id}/deposit`, 'POST', { requestId: randomUUID(), kind: 'OPENING', amount: 1_000, note: 'Saldo sintetis' });
  const mergeOrder = await begin(from, {}, { amount: 2_000, depositAmount: 1_000 });
  const preview = await owner.ok(`/api/customers/${from.id}/merge-preview`, 'POST', { targetId: to.id });
  await owner.ok(`/api/customers/${from.id}/merge`, 'POST', { targetId: to.id, requestId: randomUUID(), reason: 'Gabungan fixture', confirm: true, previewToken: preview.token });
  const mergeDecision = await decide(mergeOrder.request, { customerId: from.id });
  assert.equal(mergeDecision.status, 200, JSON.stringify(mergeDecision.body));
  assert.equal(mergeDecision.body.depositCreditAmount, 3_000);
  assert.equal(await balance(to), 3_000);
  assert.equal((await find(mergeOrder.order)).customerName, from.name);

  const limited = await customer('Seruling Kayu', 'S-2026-A');
  await owner.ok(`/api/customers/${limited.id}/deposit`, 'POST', { requestId: randomUUID(), kind: 'OPENING', amount: 1_000_000_000_000, note: 'Limit uji rollback' });
  const rollback = await begin(limited, {}, { amount: 1_000 });
  const failure = await decide(rollback.request, { customerId: limited.id });
  assert.equal(failure.status, 400);
  assert.match(failure.body.error, /melebihi batas/);
  const restored = await find(rollback.order);
  assert.equal(restored.customerId, null);
  assert.equal(restored.cancellation.latest.status, 'PENDING');
  assert.deepEqual(restored.payments, rollback.order.payments);
  assert.equal(await balance(limited), 1_000_000_000_000);
  assert.ok(!(await owner.ok('/api/bootstrap?view=master')).auditLogs.some(log => log.metadata?.orderId === rollback.order.id && log.action === 'ORDER_CANCELLATION_CUSTOMER_ASSOCIATED'));

  const duplicate = await owner.request('/api/customers', 'POST', { name: ayana.name, phone: ayana.phone, requestId: randomUUID() });
  assert.equal(duplicate.status, 400);
  assert.match(duplicate.body.error, /sudah tersedia/);
}

test('Approval memvalidasi identitas, pemilik Deposit, dan histori invoice untuk data legacy', t => runIdentitySuite(t, ''));
test('Approval identitas PostgreSQL menyimpan Rp100.000 sekali dan rollback pengaitan saat gagal', {
  skip: !process.env.TEST_CANCELLATION_IDENTITY_DATABASE_URL
}, t => runIdentitySuite(t, process.env.TEST_CANCELLATION_IDENTITY_DATABASE_URL));
