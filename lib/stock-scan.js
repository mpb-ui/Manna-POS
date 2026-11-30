import { createHash, randomUUID } from "node:crypto";
import { adjustPhysicalStock } from "./physical-stock.js";
import { assertStockWritable, verifyScanDraft } from "./inventory-cycle.js";
import { stockScanCode } from "./stock-scan-barcodes.js";
import { normalizedStockUnit } from "../public/stock-methods.js";
import { MATERIAL_SCAN_CODE, MATERIAL_SCAN_ID, MAX_SCAN_ITEMS, SCAN_REASONS, STAFF_SCAN_CODE,
  preciseStockNumber, scanBalanceIssue, stockAmount, stockScanBalance, validScanQuantity } from "../public/stock-scan-rules.js";

const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const revision = /^[a-f0-9]{64}$/;
const scanSources = ["BARCODE", "CORRECTION"];
const inputQuantity = value => value > 0 && (Number.isSafeInteger(value) || preciseStockNumber(value));
export const scanError = (status, code, message, details) => Object.assign(new Error(message), { status, code, details });

function activeStaff(person) {
  return person.active !== false && !person.deletedAt && !person.archivedAt && Boolean(person.name);
}

export function stockScanStaffCatalog(staff) {
  return staff.filter(person => activeStaff(person) && person.barcode).map(({ name, code, role, barcode }) => ({ name, code, role, barcode }))
    .sort((a, b) => Number(b.role === "OWNER") - Number(a.role === "OWNER") || a.name.localeCompare(b.name, "id") || a.barcode.localeCompare(b.barcode));
}

export function scanStaff(staff, barcode) {
  if (typeof barcode === "string" && STAFF_SCAN_CODE.test(barcode)) {
    const [person, duplicate] = staff.filter(row => row.barcode === barcode);
    if (person && !duplicate && activeStaff(person)) return { id: person.id, name: person.name, role: person.role };
  }
  const message = typeof barcode === "string" && barcode.startsWith("83")
    ? "Barcode Owner tidak dikenal atau akun Owner sudah tidak aktif."
    : "Barcode staff tidak dikenal atau karyawan sudah tidak aktif.";
  throw scanError(409, "SCAN_STAFF_INVALID", message);
}

function inspectMaterial(material, stock) {
  if (!material) return "Barcode bahan tidak dikenal.";
  if (material.deletedAt || material.archivedAt || material.active === false) return "Bahan ini sudah diarsipkan atau tidak aktif.";
  if (!stock || material.stockNeedsCount || stock.stockNeedsCount) return "Tetapkan saldo fisik melalui Stok Opname terlebih dahulu.";
  const { stockMethod, rollWidthCm, sku } = material;
  const unit = normalizedStockUnit(stock.unit);
  if (!MATERIAL_SCAN_ID.test(material.id) || !sku || stock.sku !== sku || stock.productId ||
      !["ROLL", "UNIT"].includes(stockMethod) || stock.stockMethod !== stockMethod || typeof unit !== "string" || !unit ||
      unit !== normalizedStockUnit(material.stockUnit || material.unit)) return "Periksa relasi SKU, metode, dan satuan di Master Data Bahan.";
  if (stockMethod === "ROLL" && (unit !== "roll" || !Number.isSafeInteger(stock.quantity) || stock.quantity < 0)) {
    return "Tetapkan saldo fisik roll melalui Stok Opname terlebih dahulu.";
  }
  if (stockMethod === "ROLL" && (!Number.isFinite(rollWidthCm) || rollWidthCm <= 0 || stock.rollWidthCm !== rollWidthCm)) {
    return "Periksa lebar roll di Master Data Bahan.";
  }
  if (!(Number.isSafeInteger(stock.quantity) || preciseStockNumber(stock.quantity))) return "Saldo bahan belum valid. Periksa melalui Stok Opname.";
  return null;
}

function snapshot({ id, sku, name, category, stockMethod, rollWidthCm }, stock, barcode) {
  const row = { materialId: id, sku, name, category: category || "Lainnya", stockMethod, unit: stock.unit,
    rollWidthCm: stockMethod === "ROLL" ? rollWidthCm : null, balance: stock.quantity };
  // Keep identity and balance in the revision. Barcode aliases do not change the physical balance.
  return { ...row, barcode, version: fingerprint([row, stock.updatedAt]) };
}

function uniqueIndex(rows, key) {
  const result = new Map();
  for (const row of rows) {
    if (row[key]) result.set(row[key], result.has(row[key]) ? null : row);
  }
  return result;
}

function materialIndex(state) {
  return {
    materials: uniqueIndex(state.materials, "id"), materialSkus: uniqueIndex(state.materials, "sku"),
    inventory: uniqueIndex(state.inventory, "materialId"), stockSkus: uniqueIndex(state.inventory, "sku")
  };
}

function findMaterial(state, materialId, index = materialIndex(state), barcode = stockScanCode(state, "material", materialId)) {
  const material = index.materials.get(materialId);
  const stock = index.inventory.get(materialId);
  const duplicate = material === null || stock === null || index.materialSkus.get(material?.sku) === null || index.stockSkus.get(stock?.sku) === null;
  const error = duplicate ? "Identitas bahan atau SKU memiliki lebih dari satu catatan. Periksa Master Data." : inspectMaterial(material, stock);
  return { material, stock, error, current: error ? null : snapshot(material, stock, barcode) };
}

export function stockScanCatalog(state) {
  const index = materialIndex(state);
  return [...index.materials.keys()].flatMap(id => {
    const { current } = findMaterial(state, id, index);
    return current?.barcode ? [current] : [];
  }).sort((a, b) => a.category.localeCompare(b.category, "id") || a.name.localeCompare(b.name, "id", { numeric: true })
    || (a.rollWidthCm || 0) - (b.rollWidthCm || 0) || a.sku.localeCompare(b.sku, "id"));
}

export function scanMaterial(state, materialId, barcode) {
  const { material, error, current } = findMaterial(state, materialId, materialIndex(state), barcode);
  if (error || !current?.barcode) throw scanError(material ? 409 : 404, "SCAN_MATERIAL", error || "Barcode bahan tidak dikenal.");
  return current;
}

function scanNote(value, required = false) {
  const note = typeof value === "string" ? value.trim() : "";
  if (value !== undefined && typeof value !== "string" || note.length > 250 || required && !note) {
    throw scanError(400, "SCAN_INPUT", required ? "Isi alasan koreksi, maksimal 250 karakter." : "Catatan maksimal 250 karakter.");
  }
  return note;
}

export function parseScanCommit(body) {
  const { requestId, direction, items, note, staffBarcode, inventorySessionId, inventoryStatus, draftId } = body || {};
  if (typeof requestId !== "string" || !uuid.test(requestId) || !["IN", "OUT"].includes(direction) || !Array.isArray(items) || items.length < 1 || items.length > MAX_SCAN_ITEMS) {
    throw scanError(400, "SCAN_INPUT", "Pilih mode dan masukkan 1–50 jenis bahan.");
  }
  const used = new Set();
  const entries = items.map(item => {
    const { materialId, quantity, version, barcode, reason } = item || {};
    if (typeof materialId !== "string" || !MATERIAL_SCAN_ID.test(materialId) || used.has(materialId) ||
        !inputQuantity(quantity) || typeof version !== "string" || !revision.test(version) ||
        barcode !== undefined && (typeof barcode !== "string" || !MATERIAL_SCAN_CODE.test(barcode)) ||
        reason !== undefined && (typeof reason !== "string" || !Object.hasOwn(SCAN_REASONS, reason))) {
      throw scanError(400, "SCAN_INPUT", "Identitas bahan, jumlah, atau alasan pengeluaran tidak valid.");
    }
    used.add(materialId);
    return { materialId, quantity, version, ...(barcode !== undefined ? { barcode } : {}), ...(reason !== undefined ? { reason } : {}) };
  }).sort((a, b) => a.materialId.localeCompare(b.materialId));
  // Keep a legacy request's exact fingerprint readable for receipts already written.
  if (staffBarcode !== undefined && (typeof staffBarcode !== "string" || staffBarcode.length > 170)) {
    throw scanError(400, "SCAN_STAFF_INVALID", "Scan barcode staff yang valid.");
  }
  if ([inventorySessionId, draftId].some(id => id != null && (typeof id !== "string" || !uuid.test(id))) ||
      inventoryStatus != null && !["NORMAL", "TESTING", "LIVE"].includes(inventoryStatus)) {
    throw scanError(400, "SCAN_INPUT", "Periode persediaan atau draft tidak valid.");
  }
  return { requestId, direction, items: entries, note: scanNote(note), staffBarcode, inventorySessionId, inventoryStatus, draftId };
}

export function parseScanCorrection(body, movementId) {
  const { requestId, quantity, version, reason, physicalConfirmed } = body || {};
  if (typeof requestId !== "string" || !uuid.test(requestId) || !inputQuantity(quantity) || typeof version !== "string" || !revision.test(version) || physicalConfirmed !== true) {
    throw scanError(400, "SCAN_INPUT", "Isi jumlah dan konfirmasi bahwa kondisi fisik stok sudah diperiksa.");
  }
  return { requestId, movementId, quantity, version, reason: scanNote(reason, true) };
}

export function scanMovementView(move) {
  const { id, groupId, materialId, productName, sku, rollWidthCm, change, balance, balanceVersion, previousBalance,
    unit, stockMethod, direction, source, reason, reasonCode, note, createdAt, reversalOf, actor, staffId, staffName, staffRole, inventoryPeriod, inventorySessionId } = move;
  return { id, groupId, materialId, productName, sku, rollWidthCm, change, balance, balanceVersion, previousBalance,
    unit, stockMethod, direction, source, reason, reasonCode, note, createdAt, reversalOf, actor, staffId, staffName, staffRole, inventoryPeriod, inventorySessionId };
}

function receipt(movements, replayed) {
  const { groupId, requestId, direction } = movements[0];
  return { groupId, requestId, direction, movements: movements.map(scanMovementView).sort((a, b) => a.materialId.localeCompare(b.materialId)), replayed };
}

function previousReceipt(state, requestId, digest, actor) {
  const previous = state.stockMovements.find(move => scanSources.includes(move.source) && move.requestId === requestId);
  if (!previous) return null;
  if (previous.actorId !== actor.id || previous.requestFingerprint !== digest) {
    throw scanError(409, "SCAN_REQUEST_REUSED", "ID transaksi sudah digunakan. Muat ulang untuk memeriksa transaksi sebelumnya.");
  }
  return receipt(state.stockMovements.filter(move => move.groupId === previous.groupId && scanSources.includes(move.source)), true);
}

function recordMovement(state, { material, stock, current }, change, context) {
  const { reason, actor, timestamp } = context;
  const { movement } = adjustPhysicalStock(state, stock, { change, reason }, actor.name, timestamp);
  material.stock = stock.quantity;
  Object.assign(movement, {
    type: context.source === "CORRECTION" ? "BARCODE_CORRECTION" : change > 0 ? "SCAN_IN" : "SCAN_OUT",
    source: context.source,
    direction: change > 0 ? "IN" : "OUT",
    groupId: context.groupId,
    requestId: context.requestId,
    requestFingerprint: context.digest,
    materialId: current.materialId,
    productName: current.name,
    rollWidthCm: current.rollWidthCm,
    previousBalance: current.balance,
    balanceVersion: snapshot(material, stock, current.barcode).version,
    actorId: actor.id,
    ...context.staff,
    reasonCode: context.reasonCode || null,
    note: context.note || null,
    reversalOf: context.reversalOf || null,
    physicalConfirmed: context.source === "CORRECTION"
  });
  return movement;
}

function balanceError(state, current, change) {
  const issue = scanBalanceIssue(current, change);
  if (issue) return issue;
  const reserved = state.stockScanReservations?.get(current.materialId) || 0;
  if (change < 0 && reserved > 0 && stockScanBalance(current, change) < reserved) {
    return `Stok ${current.name} harus menyisakan ${stockAmount(reserved, current.unit)} untuk pesanan aktif.`;
  }
  return "";
}

function movementReason(direction, current, item, note) {
  if (direction === "IN") return "Penerimaan Bahan";
  if (current.stockMethod === "ROLL") return "Buka Roll Baru";
  if (!Object.hasOwn(SCAN_REASONS, item.reason)) return "";
  if (item.reason === "OTHER" && !note) return "";
  return SCAN_REASONS[item.reason];
}

export function commitStockScan(state, { requestId, direction, items, note, staffBarcode, inventorySessionId, inventoryStatus, draftId }, actor, timestamp, audit) {
  const fields = ["scan", direction, items, note];
  if (staffBarcode !== undefined) fields.push(staffBarcode);
  const digest = fingerprint(fields);
  const previous = previousReceipt(state, requestId, digest, actor);
  if (previous) return previous;
  assertStockWritable(state);
  verifyScanDraft(state, draftId, inventorySessionId, inventoryStatus, actor, Date.parse(timestamp));
  if (items.every(item => !item.barcode)) {
    throw scanError(409, "SCAN_LEGACY_EXPIRED", "Transaksi dengan barcode lama tidak ditemukan. Scan ulang dengan label numerik.");
  }
  if (!staffBarcode) throw scanError(400, "SCAN_STAFF_REQUIRED", "Untuk mengisi, scan barcode staff.");
  const person = scanStaff(state.stockScanStaff, staffBarcode);
  const staff = { staffId: person.id, staffName: person.name };
  if (person.role) staff.staffRole = person.role;
  const sign = direction === "OUT" ? -1 : 1;
  const index = materialIndex(state);
  const validated = items.map(item => {
    const details = findMaterial(state, item.materialId, index);
    const { current } = details;
    const issue = details.error || (!current.barcode || current.barcode !== item.barcode ? "Barcode bahan tidak cocok dengan Master Data." : null)
      || (item.version !== current.version ? "Saldo atau informasi bahan berubah. Periksa kembali sebelum konfirmasi." : null);
    if (issue) return { ...details, item, issue };
    if (!validScanQuantity(item.quantity, current)) throw scanError(400, "SCAN_INPUT", `Jumlah ${current.unit} tidak sesuai dengan satuan stok.`);
    return { ...details, item, issue: balanceError(state, current, sign * item.quantity) };
  });
  if (validated.some(result => result.issue)) {
    const materials = validated.map(({ item, current, issue }) => ({ materialId: item.materialId, current, issue }));
    throw scanError(409, "SCAN_REVIEW_CHANGED", validated.find(result => result.issue).issue, { materials });
  }
  const context = { source: "BARCODE", groupId: randomUUID(), requestId, digest, actor, staff, timestamp, note };
  const reasons = validated.map(({ item, current }) => movementReason(direction, current, item, note));
  if (reasons.some(reason => !reason)) throw scanError(400, "SCAN_INPUT", "Pilih alasan pengeluaran untuk setiap bahan Per Satuan dan isi catatan jika memilih Lainnya.");
  const movements = validated.map((details, index) => recordMovement(state, details, sign * details.item.quantity, {
    ...context, reason: reasons[index], reasonCode: direction === "OUT" && details.current.stockMethod === "UNIT" ? details.item.reason : null
  }));
  audit(state, actor, `STOCK_SCAN_${direction}`, [...new Set(reasons)].join(" / "), {
    groupId: context.groupId, requestId, ...staff, movementIds: movements.map(move => move.id)
  });
  return receipt(movements, false);
}

export function scanCorrectionDetails(state, movementId) {
  const original = state.stockMovements.find(move => move.id === movementId && move.source === "BARCODE");
  if (!original) throw scanError(404, "SCAN_ORIGINAL_MISSING", "Mutasi barcode asal tidak ditemukan.");
  const { current, error } = findMaterial(state, original.materialId);
  const existing = state.stockMovements.find(move => move.source === "CORRECTION" && move.reversalOf === original.id);
  const changed = current && (current.stockMethod !== original.stockMethod || normalizedStockUnit(current.unit) !== normalizedStockUnit(original.unit) ||
    current.stockMethod === "ROLL" && current.rollWidthCm !== original.rollWidthCm);
  const earlierPeriod = state.inventoryCycle?.resetAt && (original.recordedAt || original.createdAt) < state.inventoryCycle.resetAt;
  const issue = existing ? "Mutasi ini sudah dikoreksi."
    : earlierPeriod ? "Mutasi ini berasal dari sebelum reset stok. Gunakan hasil penghitungan fisik melalui Stok Opname."
    : error || (changed ? "Identitas fisik, metode, atau satuan bahan sudah berubah. Periksa saldo melalui Stok Opname." : null);
  return { original: scanMovementView(original), current, correction: existing ? scanMovementView(existing) : null, issue };
}

export function correctStockScan(state, { requestId, movementId, quantity, version, reason }, actor, timestamp, audit) {
  const digest = fingerprint(["correction", movementId, quantity, version, reason]);
  const previous = previousReceipt(state, requestId, digest, actor);
  if (previous) return previous;
  assertStockWritable(state);
  const { original, current, issue } = scanCorrectionDetails(state, movementId);
  if (issue) throw scanError(409, "SCAN_CORRECTION_REVIEW", issue);
  if (!validScanQuantity(quantity, current) || quantity > Math.abs(original.change)) {
    throw scanError(400, "SCAN_INPUT", "Jumlah koreksi harus sesuai satuan dan tidak boleh melebihi mutasi asal.");
  }
  const change = original.change > 0 ? -quantity : quantity;
  const balanceIssue = balanceError(state, current, change);
  if (current.version !== version || balanceIssue) {
    throw scanError(409, "SCAN_CORRECTION_REVIEW", balanceIssue || "Saldo bahan berubah. Periksa kembali sebelum konfirmasi.");
  }
  const context = { source: "CORRECTION", groupId: randomUUID(), requestId, digest, actor, timestamp, reason, reversalOf: original.id };
  const movement = recordMovement(state, findMaterial(state, original.materialId), change, context);
  audit(state, actor, "STOCK_SCAN_CORRECTION", reason, { groupId: context.groupId, requestId, movementId: movement.id, reversalOf: original.id });
  return receipt([movement], false);
}
