import { randomUUID } from 'node:crypto';
import { effectivePermissions, hasPermission, orderVisibleToUser } from './access.js';
import { cancelCustomerOrder, customerById, refundableOrderPayments } from './customer-deposits.js';
import { customerRoots } from './customer-directory.js';
import { CANCELLATION_REASONS, cancellationLocked } from '../public/cancellation-rules.js';
import { customerNameKey, matchesCustomerIdentity } from '../public/customer-identity.js';
import { requiredPhone } from '../public/customer-validation.js';
import { cancelled } from '../public/order-rules.js';
import { isDesignStage } from '../public/item-workflow.js';

const physicalStages = new Set(['CETAK', 'FINISHING', 'SELESAI', 'DIAMBIL']);
const physicalTransition = /(?:→|Status berubah menjadi)\s*(?:Proses Cetak|Finishing|Siap Diambil|Pesanan Diambil)\b|(?:Proses Cetak|Finishing|Siap Diambil|Pesanan Diambil)\s*→|telah diambil oleh/i;
const unidentifiedNames = new Set(['umum', 'pelanggan umum', 'walk-in', 'walk in', 'anonim', 'guest', 'tunai']);
const fail = (message, status = 409, code) => Object.assign(new Error(message), { status, code });
const denied = () => fail('Anda tidak memiliki akses untuk pengajuan ini.', 403);
const missing = () => fail('Pengajuan pembatalan tidak ditemukan.', 404);
const productionStarted = 'Pesanan sudah memasuki proses produksi dan tidak dapat diajukan pembatalan.';
const activeRequest = order => order.cancellationRequests?.at(-1);
const timestamp = () => new Date().toISOString();

export const canReviewCancellation = user => hasPermission(user, 'orders.cancellation.review');
export const canReceiveApprovals = user => canReviewCancellation(user) && hasPermission(user, 'notifications.view');
export const canRequestCancellation = user => ['orders.view', 'projects.money', 'orders.cancellation.request'].every(p => hasPermission(user, p));
export const canUseCancellationStream = user => canReceiveApprovals(user) || canRequestCancellation(user);
const canSee = (request, user) => canReviewCancellation(user) || canRequestCancellation(user) && request.requestedBy === user?.id;

function enteredProduction(order, state) {
  const items = order.items || [];
  if (physicalStages.has(order.status) || order.stockCommitted || order.stockCommittedAt || order.pickedUpAt || order.pickedUpBy) return true;
  if (items.some(item => physicalStages.has(item.status) || item.stockCommitted || item.stockCommittedAt ||
    item.physicalProductionStartedAt || item.pickedUpAt || item.pickedUpBy || item.completedAt)) return true;
  if ((order.timeline || []).some(entry => physicalStages.has(entry.status) || physicalStages.has(entry.previousStatus) ||
    entry.pickedUpAt || physicalTransition.test(entry.message || ''))) return true;
  if (Object.values(order.productionChecks || {}).some(checks => ['print', 'cut', 'quality'].some(key => checks[key]?.done))) return true;
  return (state.stockMovements || []).some(move => move.orderId === order.id &&
    (Number(move.change ?? move.amount ?? move.delta) < 0 || ['AUTO_USE', 'SALE_USE'].includes(move.type))) ||
    (state.auditLogs || []).some(log => log.metadata?.orderId === order.id &&
      (log.action === 'ORDER_ITEM_PICKUP' || ['ORDER_STATUS', 'ORDER_ITEM_STATUS'].includes(log.action) &&
        [log.metadata.status, log.metadata.previousStatus].some(status => physicalStages.has(status))));
}

export function cancellationEligibility(order, state = {}) {
  if (cancelled(order)) return { allowed: false, reason: '' };
  if (enteredProduction(order, state)) return { allowed: false, reason: productionStarted };
  const confirmed = order.paymentConfirmed || order.paymentConfirmedAt ||
    (order.payments || []).some(p => p.type === 'PO' || p.amount > 0 || p.taxWithheld > 0);
  const items = order.items || [];
  return { allowed: Boolean(confirmed && isDesignStage(order.status) && items.length &&
    items.every(item => isDesignStage(item.status ?? order.status))), reason: '' };
}

function estimateDeposit(order) {
  const { cash, deposit } = refundableOrderPayments(order);
  return cash + deposit;
}

function requestSummary(order, request) {
  return { ...request, orderId: order.id, orderCode: order.code, customerName: order.customerName,
    estimatedDeposit: request.estimatedDeposit ?? estimateDeposit(order) };
}

export function cancellationView(order, user, evidence = {}) {
  const request = activeRequest(order);
  const eligible = canRequestCancellation(user) ? cancellationEligibility(order, evidence) : { allowed: false, reason: '' };
  return {
    canRequest: eligible.allowed && !cancellationLocked(order),
    unavailableReason: eligible.reason,
    ...(eligible.allowed ? { estimatedDeposit: estimateDeposit(order) } : {}),
    ...(request && canSee(request, user) ? {
      latest: requestSummary(order, request),
      canWithdraw: request.status === 'PENDING' && request.requestedBy === user.id && hasPermission(user, 'orders.cancellation.withdraw')
    } : {})
  };
}

// A projection of committed order snapshots. Event subscribers never read the
// order store, line items or ledger to calculate their notification count.
export function createCancellationIndex() {
  let revision = -1, byId = new Map(), pending = [], history = [];
  const count = user => canReceiveApprovals(user) ? pending.length : 0;
  function commit(orders, nextRevision = 0) {
    if (!orders || nextRevision <= revision) return [];
    const current = new Map();
    for (const order of orders) for (const request of order.cancellationRequests || []) {
      current.set(request.id, requestSummary(order, request));
    }
    const changes = revision < 0 ? [] : [...current.values()].filter(request => byId.get(request.id)?.status !== request.status);
    revision = nextRevision;
    byId = current;
    pending = [...current.values()].filter(r => r.status === 'PENDING').sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id));
    history = [...current.values()].filter(r => r.status !== 'PENDING').sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || b.id.localeCompare(a.id));
    return changes;
  }
  function page(user, tab, offset = 0, limit = 25) {
    const rows = (tab === 'history' ? history : pending);
    const visible = canReviewCancellation(user) ? rows : rows.filter(row => canSee(row, user));
    return { revision, count: count(user), rows: visible.slice(offset, offset + limit), hasMore: visible.length > offset + limit };
  }
  function missed(user, since) {
    return [...pending, ...history].flatMap(request => {
      const change = request.status === 'PENDING' ? request.requestedRevision : request.decidedRevision;
      if (change <= since || !Number.isSafeInteger(change)) return [];
      const visible = event(user, request);
      return visible ? [{ ...visible, revision: change }] : [];
    }).sort((a, b) => b.revision - a.revision).slice(0, 12);
  }
  function event(user, request) {
    if (!canReceiveApprovals(user) && (request.status === 'PENDING' || !canSee(request, user))) return null;
    return {
      revision, count: count(user), eventId: request.id + ':' + request.status,
      request: { id: request.id, orderId: request.orderId, orderCode: request.orderCode,
        status: request.status, customerName: request.customerName, estimatedDeposit: request.estimatedDeposit,
        depositCreditAmount: request.depositCreditAmount }
    };
  }
  return { commit, page, missed, get: id => byId.get(id), event };
}

function reasonText(input) {
  if (typeof input !== 'string' || !input.trim() || input.trim().length > 1000) {
    throw fail('Isi keterangan maksimal 1.000 karakter.', 422);
  }
  return input.trim();
}

function requireEligible(order, state) {
  const eligible = cancellationEligibility(order, state);
  if (!eligible.allowed) throw fail(eligible.reason || 'Invoice ini tidak memenuhi syarat pengajuan pembatalan.');
}

const customerError = (code, message) => fail(message, 422, 'CANCELLATION_CUSTOMER_' + code);
const inactiveCustomer = customer => customer.archivedAt || customer.deletedAt || customer.active === false || customer.mergedInto;
const identityMismatch = () => customerError('MISMATCH', 'Identitas profil pelanggan tidak sesuai dengan pesanan. Periksa kembali data pelanggan.');
const depositConflict = () => customerError('DEPOSIT_CONFLICT', 'Invoice ini menggunakan Deposit dari profil pelanggan lain. Selesaikan koreksi identitas terlebih dahulu.');

function cancellationCustomer(state, id) {
  let customer;
  try { customer = customerById(state, id, { allowArchived: true }); }
  catch { throw customerError('NOT_FOUND', 'Profil pelanggan tidak ditemukan. Pilih kembali profil pelanggan.'); }
  if (inactiveCustomer(customer)) throw customerError('INACTIVE', 'Profil pelanggan sudah tidak aktif. Periksa identitas pelanggan.');
  const name = customerNameKey(customer.name);
  if (!name || unidentifiedNames.has(name)) throw customerError('ANONYMOUS', 'Profil pelanggan anonim perlu dikoreksi sebelum pembatalan ini dapat disetujui.');
  try { requiredPhone(customer.phone); }
  catch { throw customerError('PHONE_REQUIRED', 'WhatsApp pelanggan belum diisi. Lengkapi profil pelanggan terlebih dahulu.'); }
  return customer;
}

function verifyDepositRecipient(state, order, customer, payments) {
  if (!payments.length) return;
  const { roots } = customerRoots(state);
  const entries = new Map((state.depositLedger || []).filter(move => move.orderId === order.id && move.kind === 'USE').map(move => [move.id, move]));
  for (const payment of payments) {
    const movement = entries.get(payment.depositMovementId);
    if (!movement || movement.amount !== -payment.amount || !roots.has(movement.customerId)) {
      throw customerError('DEPOSIT_UNVERIFIED', 'Sumber Deposit invoice belum dapat diverifikasi. Selesaikan koreksi identitas terlebih dahulu.');
    }
    if (roots.get(movement.customerId) !== customer.id) throw depositConflict();
    entries.delete(movement.id);
  }
}

function validateCancellationRecipient(state, order, choice, actor, audit) {
  const linked = Boolean(order.customerId);
  if (!linked && !choice) throw customerError('REQUIRED', 'Pilih profil pelanggan terlebih dahulu.');
  const recipient = cancellationCustomer(state, linked ? order.customerId : choice);
  const used = refundableOrderPayments(order).positive.filter(payment => payment.type === 'DEPOSIT');
  if (linked && choice && cancellationCustomer(state, choice).id !== recipient.id) {
    throw used.length ? depositConflict() : identityMismatch();
  }
  if (!linked && !matchesCustomerIdentity(order.customerName, order.phone, recipient)) throw identityMismatch();
  verifyDepositRecipient(state, order, recipient, used);
  if (linked) return;
  if (!used.length && state.customers.some(customer => customer.id !== recipient.id && !inactiveCustomer(customer) &&
    matchesCustomerIdentity(order.customerName, order.phone, customer))) {
    throw customerError('AMBIGUOUS', 'Ada beberapa profil yang cocok dengan invoice. Periksa identitas pelanggan di Master Data sebelum melanjutkan.');
  }
  order.customerId = recipient.id;
  audit(state, actor, 'ORDER_CANCELLATION_CUSTOMER_ASSOCIATED', 'Menghubungkan pelanggan untuk pembatalan ' + order.code,
    { orderId: order.id, customerId: recipient.id, previousCustomerId: null, snapshotName: order.customerName });
}

function sameRecipient(state, order, choice) {
  if (!choice) return true;
  const { roots } = customerRoots(state);
  return roots.has(choice) && roots.get(choice) === roots.get(order.customerId);
}

export function registerCancellationRoutes(app, { store, index, push, normalizeOrder, sanitizeOrder, activity, audit }) {
  const route = (method, path, handler) => app[method](path, async (req, res, next) => {
    try { res.set('Cache-Control', 'no-store').json(await handler(req)); }
    catch (error) { next(error); }
  });
  route('get', '/api/cancellations', req => {
    if (!canUseCancellationStream(req.user)) throw denied();
    const offset = Math.min(100_000, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const result = index.page(req.user, req.query.tab, offset, limit);
    const since = Number.parseInt(req.query.since, 10);
    if (Number.isSafeInteger(since) && since >= 0 && since < result.revision) result.missed = index.missed(req.user, since);
    return result;
  });
  route('get', '/api/cancellations/:requestId/push-state', req => {
    if (!canReceiveApprovals(req.user)) throw denied();
    return { pending: index.get(req.params.requestId)?.status === 'PENDING' };
  });
  route('get', '/api/cancellations/:requestId', async req => {
    const entry = index.get(req.params.requestId);
    if (!entry || !canSee(entry, req.user)) throw missing();
    const order = await store.readProjectOrder(entry.orderId);
    const persisted = order?.cancellationRequests?.find(request => request.id === entry.id);
    if (!persisted || !canSee(persisted, req.user)) throw missing();
    normalizeOrder(order);
    const reviewer = canReviewCancellation(req.user);
    const user = reviewer ? { ...req.user, permissions: [...effectivePermissions(req.user), 'projects.money'] } : req.user;
    const safe = sanitizeOrder(order, user);
    const { cash, deposit, positive } = refundableOrderPayments(order);
    const { code, customerName, phone, customerId, status, createdAt, items, total, paidAmount, invoiceDiscount, taxGrossUp, timeline } = safe;
    return {
      request: requestSummary(order, persisted), order: { code, customerName, phone, customerId, status, createdAt,
        items, total, paidAmount, invoiceDiscount, taxGrossUp, timeline: timeline.slice(0, 20) },
      financial: { cash, deposit, withheld: positive.reduce((sum, payment) => sum + Number(payment.taxWithheld || 0), 0) },
      canApprove: reviewer && hasPermission(req.user, 'orders.cancellation.approve'),
      canReject: reviewer && hasPermission(req.user, 'orders.cancellation.reject'),
      canWithdraw: persisted.requestedBy === req.user.id && hasPermission(req.user, 'orders.cancellation.withdraw')
    };
  });
  route('post', '/api/orders/:id/cancellation-requests', async req => {
    if (!canRequestCancellation(req.user)) throw denied();
    const { requestId, reasonCategory } = req.body;
    const reason = reasonText(req.body.reason);
    if (typeof requestId !== 'string' || !/^[\w-]{8,100}$/.test(requestId) || !Object.hasOwn(CANCELLATION_REASONS, reasonCategory)) {
      throw fail('Pilih kategori alasan pengajuan yang valid.', 422);
    }
    const result = await store.mutateScoped({ kind: 'cancellation-request', orderId: req.params.id }, async (state, client) => {
      const order = state.orders.find(order => order.id === req.params.id);
      if (!order || !orderVisibleToUser(order, req.user)) throw missing();
      normalizeOrder(order);
      order.cancellationRequests ||= [];
      const retry = order.cancellationRequests.find(r => r.requestedBy === req.user.id && r.clientRequestId === requestId);
      if (retry) {
        if (retry.reason !== reason || retry.reasonCategory !== reasonCategory) throw fail('Identitas pengajuan sudah dipakai untuk data berbeda.');
        return requestSummary(order, retry);
      }
      if (cancellationLocked(order)) throw fail('Invoice sudah memiliki pengajuan aktif.', 409, 'CANCELLATION_PENDING');
      requireEligible(order, state);
      const id = randomUUID(), at = timestamp();
      state.cancellationRevision = (state.cancellationRevision || 0) + 1;
      const request = { id, clientRequestId: requestId, status: 'PENDING', reasonCategory, reason, requestedAt: at,
        requestedRevision: state.cancellationRevision, requestedBy: req.user.id, requestedByName: req.user.name, estimatedDeposit: estimateDeposit(order),
        notifications: [{ id: id + ':PENDING', type: 'cancellation.requested', at }] };
      order.cancellationRequests.push(request);
      order.updatedAt = at;
      const metadata = { orderId: order.id, requestId: id, reasonCategory, reason, productionStatus: order.status };
      activity(state, order, 'Pengajuan Pembatalan dibuat', req.user.name);
      audit(state, req.user, 'ORDER_CANCELLATION_REQUESTED', 'Mengajukan pembatalan ' + order.code, metadata);
      await push.enqueue(client, request);
      return requestSummary(order, request);
    });
    push.wake();
    return result;
  });
  route('post', '/api/cancellations/:requestId/decision', req => {
    const decision = req.body.decision;
    const permission = { APPROVED: 'orders.cancellation.approve', REJECTED: 'orders.cancellation.reject',
      WITHDRAWN: 'orders.cancellation.withdraw' }[decision];
    if (typeof permission !== 'string' || !hasPermission(req.user, permission) ||
      (decision === 'WITHDRAWN' ? !canRequestCancellation(req.user) : !canReviewCancellation(req.user))) throw denied();
    const entry = index.get(req.params.requestId);
    if (!entry || !canSee(entry, req.user)) throw missing();
    const decisionReason = decision === 'APPROVED' ? null : reasonText(req.body.reason);
    return store.mutateScoped({ kind: 'cancel', orderId: entry.orderId, customerId: req.body.customerId,
      requestId: 'approval:' + entry.id }, async (state, client) => {
      const order = state.orders.find(order => order.id === entry.orderId);
      const request = order?.cancellationRequests?.find(row => row.id === entry.id);
      if (!request || !canSee(request, req.user)) throw missing();
      if (decision === 'WITHDRAWN' && request.requestedBy !== req.user.id) throw denied();
      if (request.status !== 'PENDING') {
        if (request.status === decision && request.decidedBy === req.user.id && request.decisionReason === decisionReason &&
          (decision !== 'APPROVED' || req.body.confirmed === true && req.body.expectedDeposit === request.depositCreditAmount &&
            sameRecipient(state, order, req.body.customerId))) {
          return requestSummary(order, request);
        }
        throw fail('Pengajuan sudah diputuskan di perangkat lain. Buka ulang pengajuan.');
      }
      normalizeOrder(order);
      const previousStatus = order.status;
      const at = timestamp();
      if (decision === 'APPROVED') {
        requireEligible(order, state);
        const credit = estimateDeposit(order);
        if (req.body.confirmed !== true || req.body.expectedDeposit !== credit) throw fail('Konfirmasi kembali nominal Deposit pengajuan ini.');
        if (credit > 0) validateCancellationRecipient(state, order, req.body.customerId, req.user, audit);
        const ledgerLength = state.depositLedger?.length || 0;
        const paymentLength = order.payments.length;
        cancelCustomerOrder(state, order, { requestId: 'approval:' + request.id, disposition: 'DEPOSIT', reason: request.reason }, req.user);
        request.depositCreditAmount = credit;
        request.depositMovementIds = state.depositLedger.slice(ledgerLength).map(m => m.id);
        request.paymentReversalIds = order.payments.slice(paymentLength).map(p => p.id);
      }
      Object.assign(request, { status: decision, decidedAt: at, decidedBy: req.user.id, decidedByName: req.user.name, decisionReason });
      request.notifications.push({ id: request.id + ':' + decision, type: 'cancellation.' + decision.toLowerCase(), at });
      order.updatedAt = at;
      state.cancellationRevision = (state.cancellationRevision || 0) + 1;
      request.decidedRevision = state.cancellationRevision;
      const messages = { APPROVED: 'Pesanan Dibatalkan melalui approval', REJECTED: 'Pengajuan pembatalan ditolak', WITHDRAWN: 'Pengajuan pembatalan ditarik' };
      activity(state, order, messages[decision], req.user.name);
      audit(state, req.user, 'ORDER_CANCELLATION_' + decision, messages[decision] + ' ' + order.code,
        { orderId: order.id, requestId: request.id, requestReason: request.reason, decisionReason, previousStatus,
          status: order.status, depositCreditAmount: request.depositCreditAmount, depositMovementIds: request.depositMovementIds,
          paymentReversalIds: request.paymentReversalIds });
      await push.resolve(client, request.id);
      return requestSummary(order, request);
    });
  });
}
