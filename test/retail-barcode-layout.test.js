import assert from "node:assert/strict";
import test from "node:test";
import JsBarcode from "jsbarcode";
import { barcodeSheetCapacity, distinctBarcodeVariant, measureBarcodeSymbol, planRetailLabel, readLabelDimension } from "../public/pos-barcode-layout.js";

const internal = { code: "MPP60598507", kind: "INTERNAL" };
const envelope = { name: "Amplop Airmail Executive 310", variant: "" };
const measure = (text, font) => ({ width: [...text].length * font.size * 0.16, height: font.size * 0.27 });
const plan = (preset, width, height, row = envelope, entry = internal, price = "") =>
  planRetailLabel(row, entry, measureBarcodeSymbol(JsBarcode, entry.code), { preset, width, height }, price, measure);

test("ukuran desimal dengan koma dan titik serta kapasitas A4/A3+ dihitung pada grid yang sama", () => {
  for (const [input, value] of [["13,5", 13.5], ["35.25", 35.25], ["35,025", 35.025], ["40", 40]]) {
    assert.equal(readLabelDimension(input), value);
  }
  for (const input of ["", "0", "-3", "12,3.4", "1e3", "2cm", "1,2345"]) assert.ok(Number.isNaN(readLabelDimension(input)));
  assert.deepEqual(barcodeSheetCapacity("a4", 40, 30), { columns: 4, rows: 8, capacity: 32 });
  assert.deepEqual(barcodeSheetCapacity("a4", 35, 13.5), { columns: 5, rows: 18, capacity: 90 });
  assert.deepEqual(barcodeSheetCapacity("a3plus", 40, 30), { columns: 7, rows: 14, capacity: 98 });
  assert.deepEqual(barcodeSheetCapacity("a3plus", 35, 13.5), { columns: 8, rows: 30, capacity: 240 });
  assert.equal(barcodeSheetCapacity("a4", 37.2, 26.3).capacity, 50);
  assert.throws(() => barcodeSheetCapacity("a4", 200, 13.5), /melebihi area cetak/);
  assert.throws(() => barcodeSheetCapacity("a3plus", 50, 0), /lebih dari 0/);
});

test("hanya barcode internal Manna memakai pitch percobaan berdasarkan jumlah modul nyata", () => {
  const symbol = measureBarcodeSymbol(JsBarcode, internal.code);
  assert.equal(symbol.modules, 123 + 12 * 2);
  const compact = plan("compact", 35, 13.5);
  assert.equal(compact.code, internal.code);
  assert.equal(compact.bars.height, 5);
  assert.ok(compact.bars.width / symbol.modules >= 0.22 && compact.bars.width / symbol.modules < 0.254);
  assert.equal(compact.relaxed, true);
  const tallGlyphs = (text, font) => font.size === 6.4 ? { width: 32.25, height: 2.38 } : measure(text, font);
  const fitted = planRetailLabel(envelope, internal, symbol, { preset: "compact", width: 35, height: 13.5 }, "", tallGlyphs);
  assert.equal(fitted.name.size, 6);
  assert.equal(fitted.bars.height, 5);
  const hintedGlyphs = (text, font) => text === envelope.name ? { width: 32.25, height: 2.38 } : measure(text, font);
  const hinted = planRetailLabel(envelope, internal, symbol, { preset: "compact", width: 35, height: 13.5 }, "", hintedGlyphs);
  assert.equal(hinted.name.size, 6.4);
  assert.equal(hinted.codeLine, 1.85);
  assert.equal(hinted.bars.height, 5);
  assert.throws(() => plan("custom", 32, 15), /minimal 34,6 mm/);
  const standard = plan("standard", 40, 30);
  assert.ok(standard.bars.width / symbol.modules >= 0.254);
  assert.ok(standard.bars.height >= 8);
  assert.ok(plan("custom", 35, 15).bars.height > 5);
  assert.ok(plan("custom", 40, 20).bars.height >= 8);
  assert.equal(plan("custom", 50, 30).relaxed, false);
  assert.throws(() => plan("compact", 35, 13.5, envelope, { ...internal, kind: "FACTORY" }), /membutuhkan label lebih besar/);
  assert.throws(() => plan("custom", 35, 13.5, envelope, { code: "FAB-0012345678", kind: "FACTORY" }), /Perbesar label/);
});

test("pitch EAN dan UPC memperhitungkan guard bar, dan identitas kode dipertahankan", () => {
  for (const [code, format, modules, heightUnits] of [
    ["0012345678905", "EAN13", 95, 70], ["01234565", "EAN8", 67, 56], ["036000291452", "UPC", 95, 70]
  ]) {
    const entry = { code, kind: "FACTORY" };
    const symbol = measureBarcodeSymbol(JsBarcode, code);
    assert.equal(symbol.options.format, format);
    assert.equal(symbol.modules, modules + 24);
    assert.equal(symbol.guard, 7);
    assert.throws(() => plan("compact", 35, 13.5, envelope, entry), new RegExp(format + ".*label lebih besar"));
    const label = plan("standard", 40, 30, { ...envelope, variant: "Portrait" }, entry);
    const pitch = label.bars.width / symbol.modules;
    assert.ok(pitch >= 0.264 && pitch <= 0.33);
    assert.equal(label.code, code);
    assert.equal(label.bars.units + symbol.guard, heightUnits);
    assert.ok(Math.abs(label.bars.height / heightUnits - pitch) < 1e-9);
  }
});

test("varian, nominal dan nama panjang memerlukan ruang yang cukup dan tetap utuh", () => {
  const acrylic = { name: "Akrilik A4", variant: "A4 · Portrait" };
  assert.equal(distinctBarcodeVariant(acrylic.name, acrylic.variant), "Portrait");
  assert.equal(distinctBarcodeVariant("Akrilik A4B", "A4"), "A4");
  assert.throws(() => plan("compact", 35, 13.5, acrylic), /Nama produk atau informasi varian tidak muat/);
  assert.deepEqual(plan("custom", 38, 19, acrylic).variant.lines, ["Portrait"]);
  assert.throws(() => plan("compact", 35, 13.5, envelope, internal, "Rp 3.000"), /Perbesar tinggi label untuk menampilkan harga jual/);
  assert.equal(plan("custom", 43, 22, acrylic, internal, "Rp 3.000").price, "Rp 3.000");

  const long = { name: "Notebook bergaris sampul kulit edisi biru tua dengan penjepit", variant: "" };
  assert.throws(() => plan("compact", 35, 13.5, long), /Nama produk atau informasi varian tidak muat/);
  const label = plan("custom", 40, 20, long);
  assert.ok(label.name.lines.length >= 2);
  assert.equal(label.name.lines.join(" "), long.name);
  assert.equal(label.code, internal.code);
});

test("kode Code 128 panjang divalidasi sesuai hasil encoder, termasuk nol di depan", () => {
  const entry = { code: "ZZ-MANNA-PABRIK-XL-2026-01234567890", kind: "FACTORY" };
  const long = measureBarcodeSymbol(JsBarcode, entry.code);
  assert.equal(long.modules, 376 + 24);
  assert.throws(() => plan("custom", 50, 30, envelope, entry), /minimal 103,8 mm/);
  assert.equal(plan("custom", 120, 30, envelope, entry).code, entry.code);
  const leading = { code: "0000000123", kind: "FACTORY" };
  assert.equal(plan("standard", 40, 30, envelope, leading).code, leading.code);
});
