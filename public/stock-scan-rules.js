import { normalizedStockUnit } from "./stock-methods.js";

export const SCAN_COMMANDS = [
  ["IN", "11", "Stok Masuk"],
  ["OUT", "12", "Stok Keluar"],
  ["REVIEW", "13", "Selesai Scan"],
  ["CANCEL", "14", "Batal Scan"]
];
export const SCAN_QUANTITIES = [1, 2, 3, 5, 10, 25, 50, 100, 200, 250, 500, 1000];
export const SCAN_REASONS = {
  DAMAGED: "Bahan Rusak",
  WASTE: "Gagal Cetak / Waste",
  SAMPLE: "Sample / Testing",
  INTERNAL: "Pemakaian Internal",
  OTHER: "Lainnya"
};
export const defaultScanControls = [
  ...SCAN_COMMANDS.map(([value, code, label]) => ({ type: "command", value, code, label })),
  ...SCAN_QUANTITIES.map(value => ({ type: "quantity", value, code: String(2000 + value), label: `×${value.toLocaleString("id-ID")}` })),
  ...Object.entries(SCAN_REASONS).map(([value, label], index) => ({ type: "reason", value, label, code: String(41 + index) }))
];
export const MAX_SCAN_ITEMS = 50;
export const MATERIAL_SCAN_ID = /^[a-zA-Z0-9_-]{1,160}$/;
export const MATERIAL_SCAN_CODE = /^81\d{6}$/;
export const STAFF_SCAN_CODE = /^8[23]\d{4}$/;
export const NUMERIC_SCAN_CONTROL = /^(?:\d{2}|\d{4})$/;
export const POS_STOCK_NOTICE = "Jangan mencatat kembali pemakaian bahan pesanan yang sudah dikurangi otomatis oleh POS.";
export const stockUpdatedKey = "manna-pos-stock-updated";
export const scanModeLabel = direction => ({ IN: "Stok Masuk", OUT: "Stok Keluar", OPENING: "Saldo Awal Operasional" })[direction] || "Stok Keluar";
export const scanItemId = item => item.key || item.materialId;
export const validOpeningQuantity = (quantity, item) => quantity === 0 || validScanQuantity(quantity, item);
export const stockNumber = number => Number(number).toLocaleString("id-ID", { maximumFractionDigits: 4 });
export const stockAmount = (number, unit) => `${stockNumber(number)} ${unit}`;
export const scanMaterialInfo = row => [row.stockMethod === "ROLL" && row.rollWidthCm ? `${row.rollWidthCm} cm` : "", row.unit, row.sku].filter(Boolean).join(" · ");

// The physical stock engine stores measurements to four decimal places.
const measurementUnits = new Set(["m", "m²", "m³", "mm", "cm", "cm²", "cm³", "kg", "g", "gr", "gram", "mg", "l", "liter", "ml"]);
export const scanQuantityStep = ({ stockMethod, unit }) => stockMethod === "UNIT" && measurementUnits.has(normalizedStockUnit(unit)) ? 0.0001 : 1;
export const preciseStockNumber = value => Number.isFinite(value)
  && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 10000 && Number(value.toFixed(4)) === value;
export const validScanQuantity = (quantity, item) => quantity > 0 && (scanQuantityStep(item) === 1
  ? Number.isSafeInteger(quantity) : preciseStockNumber(quantity));
export function stockScanBalance(item, change) {
  return scanQuantityStep(item) === 1 && Number.isInteger(item.balance) ? item.balance + change : Number((item.balance + change).toFixed(4));
}

export function scanBalanceIssue(item, change) {
  const balance = stockScanBalance(item, change);
  if (change < 0 && balance < 0) return `Stok ${item.name} tersedia ${stockAmount(item.balance, item.unit)}. Kurangi jumlah yang keluar.`;
  const validBalance = scanQuantityStep(item) === 1 ? Number.isSafeInteger(balance) || preciseStockNumber(balance) : preciseStockNumber(balance);
  if (!validBalance || change && balance === item.balance) return "Saldo bahan melebihi batas penyimpanan.";
  return "";
}

export function scanTotals(rows, getQuantity = row => row.quantity) {
  const groups = new Map();
  for (const row of rows) {
    const unit = normalizedStockUnit(row.unit);
    if (unit) groups.set(unit, (groups.get(unit) || 0) + getQuantity(row));
  }
  return [...groups].map(([unit, quantity]) => stockAmount(quantity, unit)).join(" · ");
}

export function signalStockUpdate() {
  try { localStorage.setItem(stockUpdatedKey, crypto.randomUUID()); } catch { /* Storage may be blocked by the browser. */ }
}

export function stockScanAccess(user) {
  const permissions = user?.permissions || [];
  const view = permissions.includes("stock.view");
  const supervisor = view && ["OWNER", "MANAGER"].includes(user?.role) && permissions.includes("stock.adjust");
  return {
    scan: view && (supervisor || permissions.includes("stock.scan")),
    print: view && (supervisor || permissions.includes("stock.scan.print")),
    correct: supervisor
  };
}

export function parseStockBarcode(value, controls) {
  const code = String(value).trim();
  const control = controls.get(code);
  if (control) return { type: control.type, value: control.value };
  if (STAFF_SCAN_CODE.test(code)) return { type: "staff", value: code };
  if (MATERIAL_SCAN_CODE.test(code)) return { type: "material", value: code };
  return null;
}
