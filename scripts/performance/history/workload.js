import { calculateOrder } from '../../../lib/domain.js';
import { customerRoots } from '../../../lib/customer-directory.js';
import { allocateCustomerPayment, appendDeposit, cashReceipt, checkOperation, customerById, finishOperation } from '../../../lib/customer-deposits.js';
import { invoiceCode } from '../../../lib/invoice-numbers.js';
import { stockReadiness, workflowSnapshot } from '../../../lib/order-assistance.js';
import { adjustPhysicalStock } from '../../../lib/physical-stock.js';
import { STATUS } from '../../../public/item-workflow.js';
import { basket } from '../generate-fixtures.js';

export const from = '2026-12-01T00:00:00+08:00';
export const to = '2026-12-08T00:00:00+08:00';
export const at = '2026-12-07T04:00:00.000Z';
const actor = { id: 'perf-user-00', name: 'Petugas Simulasi' };
const worker = { id: 'perf-user-02', name: 'Petugas Stok Simulasi' };
const owner = { id: 'perf-user-20', name: 'Pemilik Simulasi' };
const catalog = ['products', 'machines', 'catalogOptions'];

export function operations(repo, fixture) {
  const active = slot => 'perf-order-' + (slot % fixture.config.jobs + 1);
  const request = (kind, slot) => `history-lab:${kind}:${slot}`;
  const payment = (slot, kind, options = {}) => {
    const keys = ['customers', ...(repo.split ? [] : ['depositLedger'])];
    const requestId = request(kind, slot);
    return repo.change({ keys, orderId: fixture.paymentOrderId, ...options }, async (state, order, client) => {
      if (!order) throw new Error('Missing synthetic payment order');
      const { roots } = customerRoots(state);
      const root = roots.get(order.customerId) ?? order.customerId;
      const aliases = [root, ...[...roots].filter(([id, target]) => root === target && id !== root).map(([id]) => id)];
      const ledger = repo.split ? await repo.ledger(client, aliases) : state.depositLedger;
      const previous = await repo.operation(client, requestId);
      const work = { customers: state.customers, depositLedger: ledger ?? [], cashReceipts: [], customerOperations: previous ? [previous] : [] };
      const count = work.depositLedger.length;
      const body = { amount: kind === 'payment' ? 1 : 0, depositAmount: kind === 'deposit' ? 1 : 0,
        method: 'TUNAI', requestId };
      const { old, fingerprint } = checkOperation(work, requestId, body, actor);
      if (old) return { value: old.result };
      if (kind === 'refund') {
        const movement = appendDeposit(work, root, -1, 'REFUND', actor);
        cashReceipt(work, null, customerById(work, root), actor, { kind: 'REFUND', method: 'TUNAI',
          amount: -1, depositMovementId: movement.id });
      } else {
        allocateCustomerPayment(work, order, body, actor, { canUse: true });
      }
      const value = finishOperation(work, requestId, fingerprint, actor, {
        orderId: order.id, paidAmount: order.paidAmount, receipts: work.cashReceipts.length
      });
      const additions = { customerOperations: work.customerOperations };
      if (work.cashReceipts.length) additions.cashReceipts = work.cashReceipts;
      if (repo.split && work.depositLedger.length > count) additions.depositLedger = work.depositLedger.slice(count);
      return { value, replacement: kind !== 'refund', additions,
        patch: !repo.split && work.depositLedger.length > count ? { depositLedger: work.depositLedger } : {} };
    });
  };
  return {
    async quote() {
      const { data } = await repo.pos('quote');
      const priced = calculateOrder(data.products, basket(5), data.catalogOptions.sheetCalculatorProfiles);
      return { result: { total: priced.total, stock: stockReadiness(data, { items: priced.items }) } };
    },
    async bootstrap() { return { result: (await repo.pos('bootstrap')).data }; },
    async invoice() { return { result: await repo.invoice(fixture.oldInvoice) }; },
    async customer() { return { result: await repo.customer(fixture.customerId) }; },
    async history() { return { result: await repo.history([fixture.customerId], '2023-12-01T00:00:00+08:00', to) }; },
    async report() { return { result: await repo.report(from, to) }; },
    async board() { return { result: await repo.board() }; },
    create(slot) {
      return repo.change({ keys: [...catalog, 'nextOrderNumber'] }, state => {
        const id = request('order', slot);
        const priced = calculateOrder(state.products, basket(1), state.catalogOptions.sheetCalculatorProfiles);
        const items = workflowSnapshot(priced.items, state.products, state.machines)
          .map((item, index) => ({ ...item, itemId: `${id}:${index}`, status: STATUS.WAITING_PAYMENT }));
        const code = invoiceCode(state.nextOrderNumber, new Date(at));
        const order = { id, code, createdAt: at, updatedAt: at, createdById: actor.id,
          status: STATUS.WAITING_PAYMENT, customerId: fixture.customerId, items,
          payments: [], total: priced.total, grossTotal: priced.total, paidAmount: 0, paymentConfirmed: false };
        return { value: { id, code }, patch: { nextOrderNumber: state.nextOrderNumber + 1 }, additions: { orders: [order] } };
      });
    },
    edit(slot) {
      return repo.change({ orderId: active(slot), shared: false }, (_state, order) => {
        order.note = request('edit', slot);
        return { value: order.id, replacement: true };
      });
    },
    pic(slot, options) {
      return repo.change({ orderId: active(slot), shared: false, ...options }, (_state, order) => {
        order.items[0].picId = slot % 2 ? 'perf-pic-a' : 'perf-pic-b';
        return { replacement: true, value: order.items[0].picId,
          additions: { activities: [{ id: request('pic', slot), orderId: order.id, userId: owner.id, createdAt: at }] } };
      });
    },
    status(slot) {
      // A storage update for a non-stock transition. Production transitions
      // require the inventory and reservation transaction boundary.
      return repo.change({ orderId: active(slot), shared: false }, (_state, order) => {
        order.items[0].deadline = slot % 2 ? at : null;
        return { value: order.id, replacement: true };
      });
    },
    payment: (slot, options) => payment(slot, 'payment', options),
    deposit: (slot, options) => payment(slot, 'deposit', options),
    refund: (slot, options) => payment(slot, 'refund', options),
    stock(slot, options) {
      return repo.change({ keys: ['inventory'], ...options }, state => {
        const stock = state.inventory.find(row => row.sku === fixture.stockSku);
        const scratch = { stockMovements: [] };
        const { movement } = adjustPhysicalStock(scratch, stock, { change: 1, reason: 'Pengujian terisolasi',
          requestId: request('stock', slot) }, worker.name, at);
        return { value: stock.quantity, patch: { inventory: state.inventory }, additions: { stockMovements: [movement] } };
      });
    }
  };
}

// Stable open-loop schedule. Both layouts see the same slot, synthetic actor
// and payload. The label describes a repository operation, without HTTP cost.
export const schedule = ['quote', 'bootstrap', 'quote', 'invoice', 'create', 'edit', 'payment', 'board',
  'quote', 'pic', 'status', 'history', 'stock', 'customer', 'deposit', 'refund', 'report'];
