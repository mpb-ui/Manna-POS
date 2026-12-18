import crypto from "node:crypto";
import { defaultStockMethod, normalizedStockUnit } from "../public/stock-methods.js";
import { ACTIVE_PRODUCTION_STATUSES, finishedItem, refreshOrderWorkflow } from "../public/item-workflow.js";
import { cancelled } from "../public/order-rules.js";
import { isMerchandise, PRODUCT_KIND } from "../public/product-kind.js";
import { ACTUAL_STOCK_SETUP } from "../public/inventory-cycle.js";

export const STOCK_SCHEMA_VERSION = 1;
export const PRINT_STOCK_VERSION = 1;
const round = value => Number(Number(value).toFixed(4));
const at = () => new Date().toISOString();
const tracksProductStock = product => product.productKind === PRODUCT_KIND.MERCHANDISE
  || (product.retailAtK && !product.materialSources?.length && !product.hasMaterialVariants);

// No quantity conversion: old area/length balances remain visible until an
// explicit physical count establishes a roll balance for that SKU.
export function initializeStockState(state) {
  state.materials ||= []; state.inventory ||= []; state.stockMovements ||= [];
  const byId = new Map(state.inventory.filter(row => row.materialId).map(row => [row.materialId, row]));
  for (const material of state.materials) {
    material.stockMethod ??= defaultStockMethod(material);
    material.stockUnit ??= material.stockMethod === "ROLL" ? "roll" : material.unit;
    material.stockNeedsCount ??= material.stockMethod === "ROLL" && normalizedStockUnit(material.unit) !== "roll";
    const row = byId.get(material.id);
    if (row) Object.assign(row, { stockMethod: material.stockMethod, stockUnit: material.stockUnit, stockNeedsCount: material.stockNeedsCount, rollWidthCm: material.rollWidthCm || null, unit: material.stockNeedsCount ? row.unit : material.stockUnit });
  }
  const bySku = new Map(state.inventory.map(row => [row.sku, row]));
  for (const move of state.stockMovements) move.unit ??= bySku.get(move.sku)?.unit || "satuan lama";
  const byProduct = new Map(state.inventory.filter(row => row.productId).map(row => [row.productId, row]));
  for (const product of state.products || []) {
    if (product.deletedAt || !tracksProductStock(product)) continue;
    let row = byProduct.get(product.id) || bySku.get(product.sku) || bySku.get(`${product.id}-unit`);
    if (row?.materialId || row?.productId && row.productId !== product.id) continue;
    if (!row) {
      if (!product.sku || bySku.has(product.sku)) continue;
      row = { sku: product.sku, productId: product.id, productName: product.name, category: product.category, quantity: 0, minStock: 0, unit: product.saleUnit || product.unitName || "pcs", updatedAt: at() };
      state.inventory.push(row); bySku.set(row.sku, row);
    }
    // Inventory is linked directly to the retail product, not a duplicate Bahan.
    Object.assign(row, { productId: product.id, productName: product.name, category: product.category, stockMethod: "UNIT", stockUnit: row.unit, stockNeedsCount: false });
    product.retailStockSku = row.sku;
  }
  const products = new Map((state.products || []).map(product => [product.id, product]));
  const legacyMigration = state.stockSchemaVersion !== STOCK_SCHEMA_VERSION;
  for (const order of state.orders || []) {
    if (legacyMigration && !Object.hasOwn(order,"stockCommitted") && ["SELESAI","DIAMBIL"].includes(order.status)) { order.stockCommitted = true; order.stockCommitBasis = "LEGACY_CLOSED_SKIP"; }
    for (const item of order.items || []) {
      item.stockCommitted ??= Boolean(order.stockCommitted);
      // Existing unpaid/draft orders may use the new sale rule. Existing paid
      // orders keep their historic production workflow, never deduct on read.
      const product = products.get(item.productId);
      item.stockTiming ??= !order.paymentConfirmed && isMerchandise(product) ? "SALE" : "PRODUCTION";
      if (product?.retailStockSku && (item.stockTiming === "SALE" || product.retailAtK)) item.retailStockSku ??= product.retailStockSku;
    }
  }
  state.stockSchemaVersion = STOCK_SCHEMA_VERSION;
  return state;
}

export function listStockMovements(state, offset, limit, canViewOrders) {
  const movements = state.stockMovements.slice(offset, offset + limit)
    .map(({ requestFingerprint: _fingerprint, ...move }) => move);
  if (!canViewOrders || !movements.some(move => move.orderCode && !move.orderId)) return movements;

  // Older movements stored the invoice number without the order ID.
  const orderIds = new Map(state.orders.map(order => [order.code, order.id]));
  return movements.map(move => {
    const orderId = !move.orderId && move.orderCode && orderIds.get(move.orderCode);
    return orderId ? { ...move, orderId } : move;
  });
}

export function filterStockMovements(state, { start, category, search }) {
  const end = start + 24 * 60 * 60 * 1000;
  const query = search.trim().toLowerCase();
  const byId = new Map(state.materials.map(material => [material.id, material]));
  const bySku = new Map(state.materials.map(material => [material.sku, material]));
  return state.stockMovements.filter(move => {
    if (start !== undefined) {
      const timestamp = Date.parse(move.createdAt);
      if (!(timestamp >= start && timestamp < end)) return false;
    }
    // Confirm both stored values before using a legacy SKU that could have been reused.
    const legacyMaterial = !move.materialId && !move.productId ? bySku.get(move.sku) : undefined;
    const material = move.materialId ? byId.get(move.materialId)
      : legacyMaterial?.name === move.productName ? legacyMaterial : undefined;
    const materialCategory = material?.category ?? move.materialCategory ?? (move.materialId ? move.category : undefined);
    if (category && category !== materialCategory) return false;
    return !query || [move.productName, move.sku, material?.name, material?.sku]
      .some(value => typeof value === "string" && value.toLowerCase().includes(query));
  }).sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

export function stockSources(item) {
  if (item.materials?.length) return item.materials;
  return item.retailStockSku ? [{ sku: item.retailStockSku, productId: item.productId, units: item.quantity, unit: item.unitName }]
    : item.stockSku ? [{ sku: item.stockSku, units: item.stockConsumption }] : [];
}

// Resolve stable inventory identities consistently. Never select an arbitrary
// first/last row when an identity is duplicated.
export function stockInventoryIndex(inventory) {
  const index = key => {
    const map = new Map();
    for (const row of inventory) if (row[key]) {
      map.set(row[key], map.has(row[key]) ? null : row);
    }
    return map;
  };
  return { bySku: index("sku"), byProduct: index("productId"), byMaterial: index("materialId") };
}

export function resolveStockInventory(index, source) {
  const row = source.materialId ? index.byMaterial.get(source.materialId)
    : source.productId ? index.byProduct.get(source.productId) : index.bySku.get(source.sku);
  if (row === null || row && index.bySku.get(row.sku) === null) throw Object.assign(new Error("Identitas stok duplikat; periksa hubungan SKU sebelum melanjutkan"), {
    status: 409, code: "INVENTORY_IDENTITY_AMBIGUOUS"
  });
  return row;
}

// calculateLine generates a legacy SKU even for unit/size-variant services
// with no physical stock. An existing row remains authoritative. Explicit
// materials or retail links must still resolve; missing tracked stock fails.
export function stockSourcesForInventory(state, item, index = null) {
  const sources = stockSources(item);
  if (item.stockTiming === "SALE" || item.retailStockSku || item.materials?.length || !item.stockSku || !item.productId) return sources;
  const hasRow = index ? index.bySku.has(item.stockSku) : state.inventory.some(row => row.sku === item.stockSku);
  if (hasRow) return sources;
  const legacyUnit = item.stockSku === `${item.productId}-unit`;
  // Preserve the pre-existing historical unit behavior only when a modern
  // material snapshot is unavailable.
  if (legacyUnit && !Array.isArray(item.materials)) return [];
  // A modern generated placeholder is safe only with an explicit empty
  // material snapshot AND a catalogue product with no configured materials.
  if (!Array.isArray(item.materials) || (!legacyUnit && item.priceBasis !== "unit" && !item.sizeVariantId)) return sources;
  const expected = `${item.productId}-${item.sizeVariantId || "unit"}${item.materialVariantId ? "-" + item.materialVariantId : ""}${item.subVariantId ? "-" + item.subVariantId : ""}`;
  if (item.stockSku !== expected) return sources;
  const product = (state.products || []).find(row => row.id === item.productId);
  if (!product) return legacyUnit ? [] : sources;
  if (isMerchandise(product) || product.retailStockSku) return sources;
  const variants = [...(product.fixedSizeVariants || []), ...(product.sizeVariants || []), ...(product.materialVariants || [])];
  if (product.materialSources?.length || variants.some(v => v.materialSources?.length || v.combinations?.some(c => c.materialSources?.length))
    || product.choiceGroups?.some(g => g.options?.some(o => o.materialId))
    || item.choices?.some(c => c.materialId)
    || item.finishing?.some(f => f.materialId)
    || [...(product.finishing || []), ...(state.finishings || []).filter(f => (product.finishingIds || []).includes(f.id))].some(f => f.materialId)
    || product.dtfShirt) return sources;
  return [];
}

export function commitPhysicalStock(state, order, { phase = "PRODUCTION", actor = "Sistem", timestamp = at(), itemIds = null, allowNegative = false, reason = "" } = {}) {
  if (cancelled(order)) return;
  const selected = order.items.filter(item => !item.stockCommitted && (!itemIds || itemIds.includes(item.itemId)) && (phase === "SALE" ? item.stockTiming === "SALE" : item.stockTiming !== "SALE" && ["CETAK", "FINISHING", "SELESAI", "DIAMBIL"].includes(item.status)));
  if (!selected.length) return;
  const inventoryIndex = stockInventoryIndex(state.inventory);
  if (state.inventoryCycle?.status === ACTUAL_STOCK_SETUP && selected.some(item => stockSourcesForInventory(state, item, inventoryIndex).length)) {
    throw Object.assign(new Error("Pemakaian stok dijeda selama penghitungan Saldo Awal Operasional."), { status: 409, code: "INVENTORY_STOCK_PAUSED" });
  }
  for (const item of selected) {
    if (phase === "SALE" && !item.retailStockSku && !item.materials?.length) throw new Error("Barang dagangan belum terhubung ke stok fisik");
    for (const source of stockSourcesForInventory(state, item, inventoryIndex)) {
      const row = resolveStockInventory(inventoryIndex, source);
      if (!row) throw new Error("Stok bahan/barang tidak ditemukan; periksa hubungan SKU sebelum melanjutkan");
      if (row.stockMethod === "ROLL") continue;
      const units = Number(source.units || 0);
      if (!Number.isFinite(units) || units < 0) throw new Error("Jumlah pemakaian stok tidak valid");
      if (!units) continue;
      if (row.stockNeedsCount) throw new Error(`Tetapkan saldo awal ${row.productName} melalui stok opname dahulu`);
      if (source.unit && normalizedStockUnit(source.unit) !== normalizedStockUnit(row.unit)) throw new Error(`Satuan konsumsi ${source.unit} tidak cocok dengan stok ${row.unit} untuk ${row.productName}`);
      if (!allowNegative && Number(row.quantity) < units) {
        if (phase === "SALE") {
          throw Object.assign(new Error(`Stok ${row.productName} tidak cukup untuk konfirmasi pembayaran.`), { status: 409, code: "RETAIL_STOCK_SHORTAGE" });
        }
        throw new Error(`Stok ${row.productName} tidak cukup untuk Proses Cetak`);
      }
      row.quantity = round(Number(row.quantity) - units); row.updatedAt = timestamp;
      state.stockMovements.unshift({ id: crypto.randomUUID(), type: "AUTO_USE", sku: row.sku, materialId: row.materialId || null, productId: row.productId || null, productName: row.productName, unit: row.unit, change: -units, balance: row.quantity, orderId: order.id, itemId: item.itemId, orderCode: order.code, phase, actor, reason: reason || (phase === "SALE" ? "Penjualan barang dagangan dikonfirmasi" : "Pemakaian bahan saat masuk Proses Cetak"), createdAt: timestamp, recordedAt: timestamp });
    }
    item.stockCommitted = true; item.stockCommittedAt = timestamp;
  }
  order.stockCommitted = order.items.every(item => item.stockCommitted);
}

export function confirmRetailStock(state, order, actor, timestamp, { requireAvailable = false } = {}) {
  if (cancelled(order)) return;
  commitPhysicalStock(state, order, { phase: "SALE", actor, timestamp, allowNegative: !requireAvailable });
  for (const item of order.items) if (item.stockTiming === "SALE" && !finishedItem(item)) {
    item.status = "SELESAI"; item.statusEnteredAt = timestamp; item.updatedAt = timestamp;
  }
  if (order.status !== "DIAMBIL" && order.items.every(item => item.stockTiming === "SALE") && order.paidAmount >= order.total) {
    order.items.forEach(item => { item.status = "DIAMBIL"; }); order.pickedUpAt = timestamp;
  }
  refreshOrderWorkflow(order, timestamp);
}

export function recordPhysicalStockCount(state, stock, body, actor, timestamp, { unit, stockMethod, productName } = stock) {
  const input = body.stockOpeningBalance;
  const balance = Number(input);
  const reason = typeof body.stockCountReason === "string" ? body.stockCountReason.trim() : "";
  if ((typeof input !== "number" && (typeof input !== "string" || input.trim() === "")) || !Number.isFinite(balance) || balance < 0) {
    throw new Error("Isi hasil hitung fisik dengan angka nol atau lebih");
  }
  if (stockMethod === "ROLL" && !Number.isInteger(balance)) throw new Error("Hasil hitung roll harus bilangan bulat");
  if (!reason) throw new Error("Alasan stok opname wajib diisi");
  const movement = {
    id: crypto.randomUUID(), type: "METHOD_OPENING", sku: stock.sku,
    materialId: stock.materialId, productId: stock.productId, productName, change: 0, balance, unit,
    previousBalance: stock.quantity, previousUnit: stock.unit, previousMethod: stock.stockMethod,
    stockMethod, actor, reason, createdAt: timestamp, recordedAt: timestamp
  };
  stock.quantity = balance;
  stock.updatedAt = timestamp;
  state.stockMovements.unshift(movement);
  return movement;
}

export function updateStockMethod(state, material, body, actor, timestamp = at(), { recordCount = false } = {}) {
  const method = body.stockMethod ?? material.stockMethod ?? defaultStockMethod(material);
  if (!["ROLL", "UNIT"].includes(method)) throw new Error("Metode pencatatan stok tidak valid");
  const width = Number(body.rollWidthCm ?? material.rollWidthCm ?? 0);
  if (method === "ROLL" && (!state.inventory.some(row=>row.materialId===material.id) || body.confirmStockCount === true) && (!Number.isFinite(width) || width <= 0)) throw new Error("Isi lebar roll (cm) untuk identitas SKU fisik");
  const unit = method === "ROLL" ? "roll" : String(body.stockUnit || (material.stockMethod === "UNIT" ? material.stockUnit : material.unit) || material.unit).trim();
  if (!unit || method === "UNIT" && normalizedStockUnit(unit) !== normalizedStockUnit(material.unit)) throw new Error("Satuan stok Per Satuan harus sesuai satuan konsumsi bahan");
  const stock = state.inventory.find(row => row.materialId === material.id);
  if (stock && material.stockNeedsCount && method === material.stockMethod && unit === material.stockUnit && body.confirmStockCount !== true) return;
  const changed = method !== material.stockMethod || normalizedStockUnit(unit) !== normalizedStockUnit(stock?.unit || material.unit) || material.stockNeedsCount;
  if (stock && (changed || recordCount)) {
    if (body.confirmStockCount !== true) throw new Error("Perubahan metode/satuan memerlukan stok opname, saldo awal dan alasan yang jelas");
    recordPhysicalStockCount(state, stock, body, actor, timestamp, { unit, stockMethod: method, productName: material.name });
    material.stock = stock.quantity;
  }
  Object.assign(material, { stockMethod: method, stockUnit: unit, stockNeedsCount: false, rollWidthCm: method === "ROLL" ? width || null : null });
  if (stock) Object.assign(stock, { stockMethod: method, stockUnit: unit, stockNeedsCount: false, rollWidthCm: material.rollWidthCm, unit });
}

export function adjustPhysicalStock(state, stock, body, actor, timestamp = at()) {
  if (body.requestId) {
    const previous = state.stockMovements.find(move => move.requestId === body.requestId && move.source !== "BARCODE" && move.source !== "CORRECTION");
    if (previous) {
      if (previous.sku !== stock.sku || previous.change !== Number(body.change) || (previous.reversalOf || null) !== (body.reversalOf || null)) throw new Error("Permintaan stok sudah digunakan untuk perubahan berbeda");
      return { stock, movement: previous, replayed: true };
    }
  }
  const change = Number(body.change);
  if (!Number.isFinite(change) || !change || stock.stockMethod === "ROLL" && !Number.isInteger(change)) throw new Error("Jumlah penyesuaian tidak valid; pengeluaran roll harus roll utuh");
  if (stock.stockNeedsCount) throw new Error("Saldo lama belum berupa roll. Tetapkan saldo melalui Stok Bahan → Stok Opname");
  if (stock.stockMethod === "ROLL" && Number(stock.quantity) + change < 0) throw new Error("Jumlah roll tidak mencukupi");
  const reason = String(body.reason || "").trim();
  if (!reason) throw new Error("Alasan mutasi stok wajib diisi");
  if (body.reversalOf) {
    const original = state.stockMovements.find(move => move.id === body.reversalOf && (move.sku === stock.sku || move.productId && move.productId === stock.productId || move.materialId && move.materialId === stock.materialId) && move.type === "AUTO_USE");
    const returned = state.stockMovements.filter(move => move.reversalOf === body.reversalOf).reduce((sum, move) => sum + Number(move.change), 0);
    if (!original || change <= 0 || change > -original.change - returned || body.physicalReturned !== true || original.unit !== stock.unit) throw new Error("Retur harus sesuai mutasi asal dan barang yang benar-benar telah kembali secara fisik");
  }
  const date = String(body.movementDate || "");
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00+08:00`)))) throw new Error("Tanggal stok tidak valid");
  stock.quantity = round(Number(stock.quantity) + change); stock.updatedAt = timestamp;
  const movement = {
    id: crypto.randomUUID(), type: body.reversalOf ? "PHYSICAL_RETURN" : "MANUAL",
    requestId: body.requestId || null, reversalOf: body.reversalOf || null, physicalReturned: body.physicalReturned === true,
    materialId: stock.materialId, productId: stock.productId, sku: stock.sku, productName: stock.productName,
    category: stock.category || "", change, balance: stock.quantity, unit: stock.unit, stockMethod: stock.stockMethod || "UNIT",
    orderCode: null, actor, reason, movementDate: date || null,
    createdAt: date ? new Date(`${date}T12:00:00+08:00`).toISOString() : timestamp, recordedAt: timestamp
  };
  state.stockMovements.unshift(movement);
  return { stock, movement };
}

export function syncRetailProductStock(state, product, previousSku) {
  if (tracksProductStock(product) && state.inventory.some(row => row.sku === product.sku && (row.materialId || row.productId && row.productId !== product.id))) throw new Error("SKU stok sudah digunakan bahan atau barang lain");
  const stock = state.inventory.find(row => row.productId === product.id);
  if (stock && isMerchandise(product)) {
    const unit = product.saleUnit || product.unitName || "pcs";
    if (normalizedStockUnit(unit) !== normalizedStockUnit(stock.unit)) {
      if (Number(stock.quantity)) throw new Error("Satuan jual tidak dapat diubah ketika masih memiliki saldo stok");
      stock.unit = unit; stock.stockUnit = unit;
    }
    if (stock.sku !== product.sku && (product.productKind === PRODUCT_KIND.MERCHANDISE || (previousSku && previousSku !== product.sku))) {
      if (state.inventory.some(row=>row!==stock && row.sku===product.sku)) throw new Error("SKU stok sudah digunakan");
      stock.sku = product.sku;
    }
  }
  initializeStockState(state);
}

// Runs only inside a backed-up startup transaction, never during read().
// Existing deductions remain authoritative; open printed jobs are caught up once.
export function migratePrintStock(state) {
  initializeStockState(state);
  for (const order of state.orders || []) {
    if (cancelled(order) || !ACTIVE_PRODUCTION_STATUSES.includes(order.status)) continue;
    for (const item of order.items || []) {
      if (!item.stockCommitted && state.stockMovements.some(move => move.type === "AUTO_USE" && move.orderId === order.id && move.itemId === item.itemId)) item.stockCommitted = true;
    }
    const itemIds = order.items.filter(item => !item.stockCommitted && item.stockTiming !== "SALE" && ["CETAK", "FINISHING"].includes(item.status)).map(item => item.itemId);
    if (itemIds.length) commitPhysicalStock(state, order, { itemIds, allowNegative: true, actor: "Migrasi sistem", reason: "Pemakaian produksi berjalan sebelum perpindahan pemicu stok ke Proses Cetak" });
    order.stockCommitted = Boolean(order.items.length && order.items.every(item => item.stockCommitted));
  }
  state.printStockVersion = PRINT_STOCK_VERSION;
}

