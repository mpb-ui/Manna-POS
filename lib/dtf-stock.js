import { DTF_SHIRT_MATERIALS } from "./dtf-catalog.js";
import { LEGACY_DTF_SHIRT_ID } from "../public/dtf-variants.js";
import { cancelled } from "../public/order-rules.js";

// Older snapshots could omit the package ID. New orders always snapshot it.
export function isDtfShirtLine(line) {
  return line.productId === LEGACY_DTF_SHIRT_ID || (typeof line.dtfPackageId === "string" && line.dtfPackageId !== "");
}

export function shirtRequirements(order) {
  const requirements = new Map();
  for (const line of order.items || []) {
    if (!isDtfShirtLine(line) || line.stockCommitted) continue;
    for (const source of line.materials || []) {
      if (source.materialId) {
        requirements.set(source.materialId, (requirements.get(source.materialId) || 0) + Number(source.units || 0));
      }
    }
  }
  return requirements;
}

export function shirtReservations(state, excludeOrderId = null) {
  const reserved = new Map();
  for (const order of state.orders || []) {
    if (order.id === excludeOrderId || !order.paymentConfirmed || order.stockCommitted || cancelled(order)) continue;
    for (const [materialId, quantity] of shirtRequirements(order)) {
      reserved.set(materialId, (reserved.get(materialId) || 0) + quantity);
    }
  }
  return reserved;
}

export function shirtAvailability(state) {
  const reserved = shirtReservations(state);
  const balances = new Map(state.inventory.map(row => [row.materialId, Number(row.quantity || 0)]));
  return state.products.filter(product => product.dtfShirt && product.active !== false && !product.deletedAt)
    .flatMap(product => (product.dtfStockVariants || []).filter(variant => variant.materialId && !variant.unavailable)
      .map(({ materialId, color, size }) => ({
        productId: product.id, materialId, color, size,
        available: Math.max(0, (balances.get(materialId) || 0) - (reserved.get(materialId) || 0))
      })));
}

export function ensureShirtStock(state, order, { physical = false } = {}) {
  const reserved = physical ? new Map() : shirtReservations(state, order.id);
  for (const [materialId, quantity] of shirtRequirements(order)) {
    const material = state.materials?.find((item) => item.id === materialId) || DTF_SHIRT_MATERIALS.find((item) => item.id === materialId) || { name: materialId };
    const row = state.inventory.find((item) => item.materialId === materialId);
    if (!row) throw new Error(`Stok ${material.name} belum tersedia`);
    const available = Number(row.quantity || 0) - Number(reserved.get(materialId) || 0);
    if (quantity > available) throw new Error(`Stok ${material.name} tidak cukup (tersedia ${Math.max(0, available)} pcs, dibutuhkan ${quantity} pcs)`);
  }
}
