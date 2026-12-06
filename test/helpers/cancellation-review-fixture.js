import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const cancellationItem = {
  productId: 'poster-albatros', sizeVariantId: 'a1', quantity: 1, finishing: [{ id: 'fin-out-cut' }]
};
export const cancellationNote = 'Ubah ukuran file';
export const approveCancellation = expectedDeposit => ({ decision: 'APPROVED', confirmed: true, expectedDeposit });

export function legacyCancellationFixtures(cases, cwd = fileURLToPath(new URL('../..', import.meta.url))) {
  // Model legacy data after an otherwise ordinary POS payment in the test server only.
  return 'data:text/javascript,' + encodeURIComponent(`
    import { Store } from ${JSON.stringify(pathToFileURL(resolve(cwd, 'lib/store.js')).href)};
    const cases = new Map(${JSON.stringify(Object.entries(cases))});
    const prepared = new Set();
    const mutate = Store.prototype.mutate;
    Store.prototype.mutate = function (update, options) {
      return mutate.call(this, async (state, client) => {
        const result = await update(state, client);
        const fixture = cases.get(result?.customerName);
        if (!fixture || !result.paymentConfirmed || prepared.has(result.id)) return result;
        const order = state.orders.find(row => row.id === result.id);
        if (!order) return result;
        const customer = state.customers.find(row => row.id === order.customerId);
        Object.assign(customer, fixture.profile);
        Object.assign(order, fixture.order);
        if (fixture.depositOwner) {
          const movement = state.depositLedger.find(row => row.kind === 'USE' && row.orderId === order.id);
          movement.customerId = state.customers.find(row => row.name === fixture.depositOwner).id;
        }
        if (fixture.duplicate) state.customers.push({ ...customer, id: fixture.duplicate });
        prepared.add(order.id);
        return result;
      }, options);
    };
  `);
}

export const cancellationCustomer = (owner, name, phone) => owner.ok('/api/customers', 'POST', { name, phone, requestId: randomUUID() });

export function cancellationDraft(cashier, customer, options) {
  return cashier.ok('/api/orders', 'POST', {
    customerName: customer.name, phone: customer.phone, customerId: customer.id, items: [cancellationItem], ...options
  });
}

export function payCancellationDraft(cashier, order, payment = {}) {
  return cashier.ok(`/api/orders/${order.id}/payments`, 'POST', {
    requestId: randomUUID(), method: 'TRANSFER', amount: order.total, ...payment
  });
}

export const askCancellation = (cashier, order, reason = cancellationNote) => cashier.ok(`/api/orders/${order.id}/cancellation-requests`, 'POST', {
  requestId: randomUUID(), reasonCategory: 'SPECIFICATION_CHANGE', reason
});

export const cancellationDecisionPath = request => `/api/cancellations/${request.id}/decision`;
