import { MAX_SCAN_ITEMS, SCAN_REASONS, scanBalanceIssue, scanItemId, scanModeLabel, stockScanBalance, validOpeningQuantity, validScanQuantity } from "./stock-scan-rules.js";
import { normalizedStockUnit } from "./stock-methods.js";

export function scanDraft() {
  return { phase: "IDLE", direction: "OUT", activeId: null, staff: null, items: new Map() };
}

export function resetScan(draft, phase = "IDLE") {
  Object.assign(draft, scanDraft(), { phase });
}

export const acceptsScan = draft => ["IDLE", "SCANNING", "SUCCESS"].includes(draft.phase);
const scanChange = (direction, item) => (direction === "OUT" ? -1 : 1) * item.quantity;
export const stockAfterScan = (direction, item) => direction === "OPENING" ? item.quantity : stockScanBalance(item, scanChange(direction, item));
export const deliberateClick = event => event.isTrusted && event.detail > 0;
export const needsScanReason = (draft, row) => draft.direction === "OUT" && row.stockMethod === "UNIT";

export function selectScanMode(draft, direction) {
  if (!acceptsScan(draft)) return;
  if (draft.items.size && draft.direction !== direction) {
    throw new Error(`Draft ${scanModeLabel(draft.direction)} masih berisi bahan. Batalkan draft sebelum mengganti mode.`);
  }
  draft.direction = direction;
  draft.phase = "SCANNING";
}

function differentStockIdentity(before, after) {
  return before.stockMethod !== after.stockMethod || normalizedStockUnit(before.unit) !== normalizedStockUnit(after.unit)
    || before.stockMethod === "ROLL" && before.rollWidthCm !== after.rollWidthCm;
}

function assertScanQuantity(draft, item, quantity) {
  const valid = draft.direction === "OPENING" ? validOpeningQuantity : validScanQuantity;
  if (!valid(quantity, item)) throw new Error(`Jumlah ${item.unit} tidak valid. Periksa satuan dan ketelitian jumlah.`);
}

export function stageScannedMaterial(draft, material) {
  if (!acceptsScan(draft)) return;
  const id = scanItemId(material);
  if (draft.direction === "OPENING" && material.counted) throw new Error(`${material.name} sudah dihitung. Koreksi saldo awal tersedia di Stok Bahan.`);
  const current = draft.items.get(id);
  if (!current && draft.items.size >= MAX_SCAN_ITEMS) throw new Error("Satu transaksi dapat memuat maksimal 50 jenis bahan.");
  if (current && (current.identityChanged || differentStockIdentity(current, material))) throw new Error("Metode atau satuan bahan berubah. Hapus dari draft lalu scan ulang.");
  const quantity = Number(((current?.quantity ?? 0) + 1).toFixed(4));
  assertScanQuantity(draft, material, quantity);
  const item = { ...material, quantity, invalidQuantity: undefined, reason: current?.reason };
  draft.items.set(id, item);
  draft.activeId = id;
  draft.phase = "SCANNING";
  return item;
}

export function setScanQuantity(draft, id, quantity) {
  if (!acceptsScan(draft)) return;
  const item = draft.items.get(id);
  if (!item) throw new Error("Scan barcode bahan sebelum memilih jumlah.");
  assertScanQuantity(draft, item, quantity);
  item.quantity = quantity;
  delete item.invalidQuantity;
  draft.activeId = id;
}

export function setScanReason(draft, id, reason) {
  const item = draft.items.get(id);
  if (!item || !needsScanReason(draft, item)) throw new Error("Pilih bahan Per Satuan pada mode Stok Keluar.");
  if (reason && !Object.hasOwn(SCAN_REASONS, reason)) throw new Error("Alasan pengeluaran tidak valid.");
  item.reason = reason || undefined;
}

export function scanProblem(draft, { requireReasons = false, note = "" } = {}) {
  for (const item of draft.items.values()) {
    if (item.unavailable) return item.unavailable;
    if (item.invalidQuantity !== undefined || !(draft.direction === "OPENING" ? validOpeningQuantity : validScanQuantity)(item.quantity, item)) return `Periksa kembali jumlah ${item.unit} yang belum valid.`;
    if (draft.direction === "OPENING") continue;
    const balanceIssue = scanBalanceIssue(item, scanChange(draft.direction, item));
    if (balanceIssue) return balanceIssue;
    if (!requireReasons || !needsScanReason(draft, item)) continue;
    if (!Object.hasOwn(SCAN_REASONS, item.reason)) return "Pilih alasan pengeluaran untuk setiap bahan Per Satuan.";
    if (item.reason === "OTHER" && !note.trim()) return "Isi catatan untuk alasan Lainnya.";
  }
  return "";
}

export function reviewScan(draft) {
  if (!acceptsScan(draft)) return;
  if (!draft.items.size) throw new Error("Scan minimal satu bahan sebelum menyelesaikan scan.");
  if (!draft.staff) throw new Error("Untuk mengisi, scan barcode staff.");
  const problem = scanProblem(draft);
  if (problem) throw new Error(problem);
  draft.phase = "REVIEW";
}

export function updateScanReview(draft, materials) {
  for (const { materialId, current, issue } of materials) {
    const old = draft.items.get(materialId);
    if (!old) continue;
    const identityChanged = current && differentStockIdentity(old, current);
    const unavailable = identityChanged ? "Metode, satuan, atau lebar roll berubah. Hapus bahan dari draft lalu scan ulang."
      : current ? null : issue;
    draft.items.set(materialId, { ...old, ...current, unavailable, identityChanged });
  }
  draft.phase = "REVIEW";
}
