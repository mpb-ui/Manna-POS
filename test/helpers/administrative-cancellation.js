export async function administrativeCancellation(ok, orderId, body) {
  const order = await ok('/api/order-history/' + orderId);
  return ok('/api/reports/orders/' + orderId + '/cancel', 'POST', {
    ...body, expectedUpdatedAt: order.updatedAt, expectedTotal: order.total, expectedPaidAmount: order.paidAmount
  });
}
