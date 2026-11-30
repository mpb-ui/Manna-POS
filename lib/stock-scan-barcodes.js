import { MATERIAL_SCAN_CODE, MATERIAL_SCAN_ID, NUMERIC_SCAN_CONTROL, STAFF_SCAN_CODE, defaultScanControls } from "../public/stock-scan-rules.js";
import { retailBarcodeFormat } from "../public/pos-barcode-rules.js";

export const STOCK_SCAN_BARCODE_VERSION = 2;
const kinds = { material: ["81", 6], staff: ["82", 4], owner: ["83", 4] };
const entityKey = (kind, id) => `${kind}:${id}`;
export const stockScanCode = (state, kind, id) => state.stockScanBarcodes?.byEntity[entityKey(kind, id)];
export const stockScanEntity = (state, barcode) => state.stockScanBarcodes?.byCode[barcode];

export function validateStockScanBarcodes(registry) {
  if (registry?.version !== STOCK_SCAN_BARCODE_VERSION || !registry.byCode || !registry.byEntity
    || !Array.isArray(registry.controls) || registry.controls.length !== defaultScanControls.length) throw new Error("Registry barcode stok tidak valid");
  const used = new Set();
  const controlKeys = new Set();
  for (const control of registry.controls) {
    const expected = defaultScanControls.find(row => row.type === control.type && row.value === control.value);
    const key = entityKey(control.type, control.value);
    if (!expected || expected.label !== control.label || typeof control.code !== "string" || !NUMERIC_SCAN_CONTROL.test(control.code)
      || controlKeys.has(key) || used.has(control.code) || registry.byCode[control.code] !== key) {
      throw new Error("Barcode perintah stok bentrok atau rusak");
    }
    controlKeys.add(key);
    used.add(control.code);
  }
  for (const [entity, barcode] of Object.entries(registry.byEntity)) {
    const [kind, id] = entity.split(":");
    const rule = kind === "material" ? MATERIAL_SCAN_CODE : STAFF_SCAN_CODE;
    if (!Object.hasOwn(kinds, kind) || typeof id !== "string" || !MATERIAL_SCAN_ID.test(id) || entity !== entityKey(kind, id)
      || typeof barcode !== "string" || !rule.test(barcode) || !barcode.startsWith(kinds[kind][0])
      || used.has(barcode) || registry.byCode[barcode] !== entity || retailBarcodeFormat(barcode) === "EAN8") {
      throw new Error("Barcode identitas stok bentrok atau rusak");
    }
    used.add(barcode);
  }
  if (used.size !== Object.keys(registry.byCode).length || Object.keys(kinds).some(kind =>
    !Number.isSafeInteger(registry.next?.[kind]) || registry.next[kind] < 1)) throw new Error("Indeks barcode stok tidak valid");
}

export async function syncStockScanBarcodes(state, client) {
  const current = state.stockScanBarcodes;
  const missing = new Map();
  const subjects = [
    ["material", state.materials || []],
    ["staff", state.employees || []],
    ["owner", (state.users || []).filter(user => user.role === "OWNER")]
  ];
  for (const [kind, rows] of subjects) {
    for (const row of rows) {
      if (typeof row.id !== "string" || !MATERIAL_SCAN_ID.test(row.id) || stockScanCode(state, kind, row.id)) continue;
      missing.set(entityKey(kind, row.id), kind);
    }
  }
  if (current && !missing.size) return false;
  const retail = client ? (await client.query("SELECT code FROM pos_product_barcodes WHERE code ~ '^[0-9]{2,8}$'")).rows : state.posBarcodeRegistry || [];
  const taken = new Set(retail.map(row => row.code));
  for (const product of state.products || []) if (typeof product.barcode === "string") taken.add(product.barcode);
  if (!current) {
    const registry = { version: STOCK_SCAN_BARCODE_VERSION, byCode: {}, byEntity: {}, controls: [], next: { material: 1, staff: 1, owner: 1 } };
    let alternative = 3100;
    for (const entry of defaultScanControls) {
      let code = entry.code;
      while (taken.has(code) || Object.hasOwn(registry.byCode, code)) {
        if (++alternative > 3999) throw new Error("Ruang barcode perintah stok penuh");
        code = String(alternative);
      }
      registry.controls.push({ ...entry, code });
      registry.byCode[code] = entityKey(entry.type, entry.value);
    }
    state.stockScanBarcodes = registry;
  }
  const registry = state.stockScanBarcodes;
  for (const [entity, kind] of missing) {
    const [prefix, digits] = kinds[kind];
    let code;
    do {
      const sequence = registry.next[kind]++;
      if (sequence >= 10 ** digits) throw new Error(`Ruang barcode stok ${kind} penuh`);
      code = prefix + String(sequence).padStart(digits, "0");
    } while (taken.has(code) || Object.hasOwn(registry.byCode, code) || retailBarcodeFormat(code) === "EAN8");
    registry.byEntity[entity] = code;
    registry.byCode[code] = entity;
  }
  return true;
}
