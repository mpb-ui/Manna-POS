import { roleCanAdvance } from './item-workflow.js';
import { cancelled } from './order-rules.js';

export const PICKUP_SOURCES = {
  PROJECT_MANAGEMENT: { permission: 'projects.orders', label: 'Project Management' },
  STATUS_ORDER: { permission: 'orders.view', label: 'Status Order' }
};
export const PICKUP_NAME_MAX_LENGTH = 120;
export const PARTIAL_PICKUP_FILTER = 'DIAMBIL_SEBAGIAN';
export const PARTIAL_PICKUP_LABEL = 'Diambil Sebagian';

export function normalizePickupName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name.length <= PICKUP_NAME_MAX_LENGTH && !/[\u0000-\u001f\u007f]/u.test(name) ? name : '';
}

export function canPickUpOrders(user, source) {
  return typeof source === 'string' && Object.hasOwn(PICKUP_SOURCES, source) &&
    user?.permissions?.includes('orders.pickup') &&
    user.permissions.includes(PICKUP_SOURCES[source].permission) &&
    roleCanAdvance(user.role, 'SELESAI', 'DIAMBIL');
}

export function pickupItemReady(order, item, source) {
  return Boolean(item?.itemId && (item.status || order.status) === 'SELESAI' &&
    !cancelled(order) && !item.hold && !item.pickedUpAt && !item.pickedUpBy &&
    (source !== 'PROJECT_MANAGEMENT' || item.stockTiming !== 'SALE'));
}

export function partialPickup(order) {
  if (cancelled(order)) return null;
  const statuses = (order.items || []).map(item => item.status || order.status);
  const picked = statuses.filter(status => status === 'DIAMBIL').length;
  if (!picked || picked === statuses.length) return null;
  return {
    remainingReady: statuses.every(status => status === 'SELESAI' || status === 'DIAMBIL'),
    progress: `${picked} dari ${statuses.length} produk telah diambil`
  };
}
