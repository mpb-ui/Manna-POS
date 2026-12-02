import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";
import { defaultScanControls, parseStockBarcode, scanTotals, stockScanAccess } from "../public/stock-scan-rules.js";
import { acceptsScan, deliberateClick, resetScan, reviewScan, scanDraft, selectScanMode, setScanQuantity, setScanReason, stageScannedMaterial, updateScanReview } from "../public/stock-scan-machine.js";
import { commitStockScan, parseScanCommit, stockScanCatalog } from "../lib/stock-scan.js";
import { syncStockScanBarcodes, validateStockScanBarcodes } from "../lib/stock-scan-barcodes.js";
import { commitPhysicalStock } from "../lib/physical-stock.js";
import { witaDay } from "../public/order-rules.js";

test("barcode dan draft memilih mode, mengaktifkan bahan unik, dan mengunci scan selama review", () => {
  const controls = new Map(defaultScanControls.map(row => [row.code, row]));
  const read = value => parseStockBarcode(value, controls);
  assert.deepEqual(read(" 12\r"), { type: "command", value: "OUT" });
  assert.deepEqual(read("11"), { type: "command", value: "IN" });
  assert.deepEqual(read("13"), { type: "command", value: "REVIEW" });
  assert.deepEqual(read("14"), { type: "command", value: "CANCEL" });
  assert.deepEqual(read("81000001"), { type: "material", value: "81000001" });
  assert.deepEqual(read("820001"), { type: "staff", value: "820001" });
  assert.deepEqual(read("830001"), { type: "staff", value: "830001" });
  assert.deepEqual(read("42"), { type: "reason", value: "WASTE" });
  for (const invalid of ["CMD:CONFIRM", "MAT:../id", "MAT:mat-test-110", "QTY:5", "STF:Eemp-maria", "OWN:Eowner-lama", "2004", "810002"]) assert.equal(read(invalid), null);
  for (const row of defaultScanControls.filter(row => row.type === "quantity")) assert.deepEqual(read(row.code), { type: "quantity", value: row.value });
  const draft = scanDraft();
  const first = { materialId: "mat-test-110", name: "FL 280", rollWidthCm: 110, stockMethod: "ROLL", unit: "roll", balance: 10 };
  const second = { materialId: "mat-test-220", name: "FL 280", rollWidthCm: 220, stockMethod: "ROLL", unit: "roll", balance: 4 };
  assert.equal(draft.direction, "OUT");
  assert.throws(() => setScanQuantity(draft, null, 1), /sebelum memilih jumlah/);
  assert.throws(() => reviewScan(draft), /minimal satu/);
  stageScannedMaterial(draft, first);
  assert.throws(() => selectScanMode(draft, "IN"), /Batalkan/);
  setScanQuantity(draft, first.materialId, 5);
  setScanQuantity(draft, first.materialId, 5);
  stageScannedMaterial(draft, second);
  stageScannedMaterial(draft, first);
  assert.equal(draft.activeId, first.materialId);
  assert.equal(draft.items.size, 2);
  assert.equal(draft.items.get(first.materialId).quantity, 6);
  assert.deepEqual([...draft.items.keys()], [first.materialId, second.materialId]);
  assert.equal(draft.items.get(second.materialId).quantity, 1);
  assert.throws(() => setScanQuantity(draft, second.materialId, 2.5), /tidak valid/);
  assert.throws(() => reviewScan(draft), /scan barcode staff/);
  draft.staff = { name: "Maria", barcode: "820001" };
  reviewScan(draft);
  assert.equal(draft.phase, "REVIEW");
  assert.equal(acceptsScan(draft), false);
  setScanQuantity(draft, first.materialId, 2);
  stageScannedMaterial(draft, { materialId: "unknown" });
  assert.equal(draft.items.size, 2);
  assert.equal(draft.items.get(first.materialId).quantity, 6);
  updateScanReview(draft, [{ materialId: first.materialId, current: { ...first, balance: 4 } }]);
  assert.equal(draft.items.get(first.materialId).balance, 4);
  resetScan(draft);
  assert.equal(draft.items.size, 0);
  assert.equal(draft.staff, null);
  assert.equal(draft.phase, "IDLE");
  assert.equal(draft.direction, "OUT");
  assert.equal(deliberateClick({ isTrusted: false, detail: 1 }), false);
  assert.equal(deliberateClick({ isTrusted: true, detail: 0 }), false);
  assert.equal(deliberateClick({ isTrusted: true, detail: 1 }), true);
});

test("scan berulang menambah satu sesuai satuan, mempertahankan alasan, dan memvalidasi draft", () => {
  const draft = scanDraft();
  const paper = { materialId: "paper", name: "AP150", stockMethod: "UNIT", unit: "lbr", balance: 100 };
  const ink = { materialId: "ink", name: "Tinta", stockMethod: "UNIT", unit: "kg", balance: 10 };
  assert.equal(stageScannedMaterial(draft, paper).quantity, 1);
  setScanReason(draft, paper.materialId, "WASTE");
  for (const quantity of [2, 3]) assert.equal(stageScannedMaterial(draft, paper).quantity, quantity);
  assert.equal(draft.items.size, 1);
  assert.equal(draft.items.get(paper.materialId).reason, "WASTE");
  setScanQuantity(draft, paper.materialId, 100);
  assert.equal(stageScannedMaterial(draft, paper).quantity, 101);
  draft.staff = { name: "Maria", barcode: "820001" };
  assert.throws(() => reviewScan(draft), /Stok AP150 tersedia 100 lbr/);
  setScanQuantity(draft, paper.materialId, 100);
  assert.equal(draft.items.get(paper.materialId).quantity, 100);
  stageScannedMaterial(draft, ink);
  setScanQuantity(draft, ink.materialId, 0.1234);
  assert.equal(stageScannedMaterial(draft, ink).quantity, 1.1234);

  setScanQuantity(draft, paper.materialId, Number.MAX_SAFE_INTEGER);
  assert.throws(() => stageScannedMaterial(draft, paper), /Jumlah lbr tidak valid/);
  assert.equal(draft.items.get(paper.materialId).quantity, Number.MAX_SAFE_INTEGER);
});

test("Saldo Awal hanya menambah jumlah draft untuk SKU yang belum dihitung", () => {
  const draft = scanDraft();
  selectScanMode(draft, "OPENING");
  const material = { key: "sku:PAPER", materialId: "paper", name: "AP150", stockMethod: "UNIT", unit: "lbr", balance: 0 };
  stageScannedMaterial(draft, material);
  assert.equal(stageScannedMaterial(draft, material).quantity, 2);
  setScanQuantity(draft, material.key, 0);
  assert.equal(stageScannedMaterial(draft, material).quantity, 1);
  assert.throws(() => stageScannedMaterial(draft, { ...material, counted: true }), /sudah dihitung/);
  assert.equal(draft.items.get(material.key).quantity, 1);
  resetScan(draft);
  selectScanMode(draft, "OPENING");
  assert.throws(() => stageScannedMaterial(draft, { ...material, counted: true }), /sudah dihitung/);
  assert.equal(draft.items.size, 0);
});

test("retry lama boleh membaca bukti transaksi tanpa menetapkan Staff atau membuat mutasi baru", () => {
  const actor = { id: "gudang", name: "Operator Gudang" };
  const payload = parseScanCommit({
    requestId: randomUUID(), direction: "IN", items: [{ materialId: "roll-110", quantity: 1, version: "a".repeat(64) }]
  });
  const requestFingerprint = createHash("sha256").update(JSON.stringify(["scan", payload.direction, payload.items, payload.note])).digest("hex");
  const state = { stockMovements: [{
    id: "mutasi-lama", source: "BARCODE", actorId: actor.id, requestId: payload.requestId, requestFingerprint,
    groupId: "batch-lama", direction: "IN", materialId: "roll-110", balance: 3, change: 1
  }] };
  const audit = () => assert.fail("Retry tidak menjalankan audit atau mutasi");
  const run = data => commitStockScan(state, data, actor, "2026-11-28T00:00:00.000Z", audit);
  const receipt = run(payload);
  assert.equal(receipt.replayed, true);
  assert.equal(receipt.movements[0].staffName, undefined);
  assert.throws(() => run({ ...payload, requestId: randomUUID() }), error => error.code === "SCAN_LEGACY_EXPIRED");
  assert.equal(state.stockMovements.length, 1);
});

test("katalog menolak ID ganda dan produksi mengurangi hanya bahan stok Per Satuan", async () => {
  const roll = { id: "roll-110", sku: "ROLL-110", stockMethod: "ROLL", stockUnit: "roll", rollWidthCm: 110, name: "Roll uji" };
  const rollStock = { sku: roll.sku, materialId: roll.id, productName: roll.name, unit: "roll", stockMethod: "ROLL", rollWidthCm: 110, quantity: 14 };
  const unitStock = { sku: "PAPER", unit: "lbr", stockMethod: "UNIT", quantity: 20 };
  const state = { materials: [roll], inventory: [rollStock, unitStock], stockMovements: [], orders: [] };
  await syncStockScanBarcodes(state);
  assert.equal(stockScanCatalog(state).length, 1);
  assert.equal(stockScanCatalog({ ...state, inventory: [...state.inventory, { ...rollStock }] }).length, 0);
  assert.equal(stockScanCatalog({ ...state, materials: [roll, { ...roll, deletedAt: "2026-11-27" }] }).length, 0);
  const order = { id: "order", code: "QA-001", status: "CETAK", items: [
    { itemId: "roll", status: "CETAK", materials: [{ sku: roll.sku, materialId: roll.id, units: 2 }] },
    { itemId: "paper", status: "CETAK", materials: [{ sku: unitStock.sku, units: 3 }] }
  ] };
  commitPhysicalStock(state, order);
  assert.equal(rollStock.quantity, 14);
  assert.equal(unitStock.quantity, 17);
  assert.deepEqual(state.stockMovements.map(move => move.type), ["AUTO_USE"]);
});

test("hak akses scanner dan print terpisah dari penyesuaian dan koreksi", () => {
  assert.deepEqual(stockScanAccess({ role: "WAREHOUSE", permissions: ["stock.view", "stock.scan"] }), { scan: true, print: false, correct: false });
  assert.deepEqual(stockScanAccess({ role: "WAREHOUSE", permissions: ["stock.view", "stock.adjust"] }), { scan: false, print: false, correct: false });
  assert.deepEqual(stockScanAccess({ role: "MANAGER", permissions: ["stock.view", "stock.adjust"] }), { scan: true, print: true, correct: true });
  assert.deepEqual(stockScanAccess({ role: "CASHIER", permissions: ["stock.scan", "stock.scan.print"] }), { scan: false, print: false, correct: false });
});

const scanApi = "/api/stock/scan";

test("API scan terautentikasi, validasi batch atomik, retry, konflik antar sesi, dan koreksi dua arah", async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const anotherOwnerSession = await stockTestLogin(base);
  const fixture = (name, sku, width, quantity) => ({ name, sku, category: "Roll Outdoor", unit: "m²", stock: quantity, stockMethod: "ROLL", rollWidthCm: width });
  const first = await owner.ok("/api/materials", "POST", fixture("FL Scan 110", "SCAN-QA-110", 110, 10));
  const second = await owner.ok("/api/materials", "POST", fixture("FL Scan 220", "SCAN-QA-220", 220, 3));
  const unit = await owner.ok("/api/materials", "POST", { name: "Kertas Scan Uji", sku: "SCAN-QA-UNIT", unit: "lbr", stock: 10, stockMethod: "UNIT" });
  const employeeData = { name: "Mariano Fadi Uji", startDate: "2026-01-01", employmentStatus: "ACTIVE", basicSalary: 1000000 };
  const employee = await owner.ok("/api/employees", "POST", employeeData);
  const namesake = await owner.ok("/api/employees", "POST", employeeData);
  const inactive = await owner.ok("/api/employees", "POST", { ...employeeData, name: "Nonaktif Uji", active: false });
  const staffUser = await owner.ok("/api/users", "POST", { name: "Staf Gudang Uji", username: "stock-test", pin: "7654", role: "WAREHOUSE", permissions: ["stock.view", "stock.scan"] });
  await owner.ok("/api/users", "POST", { name: "Print Uji", username: "label-test", pin: "7654", role: "WAREHOUSE", permissions: ["stock.view", "stock.scan.print"] });
  await owner.ok("/api/users", "POST", { name: "Gudang Uji", username: "default-stock-test", pin: "7654", role: "WAREHOUSE" });
  const staff = await stockTestLogin(base, "stock-test", "7654");
  const print = await stockTestLogin(base, "label-test", "7654");
  const other = await stockTestLogin(base, "default-stock-test", "7654");
  const { staff: badges } = await print.ok(scanApi + "/staff");
  const ownerBadge = badges[0];
  const badge = badges.find(row => row.code === employee.code);
  const staffBarcode = badge.barcode;
  const codes = new Map();
  const material = async (id, account = staff) => {
    if (!codes.has(id)) {
      const { materials } = await account.ok(scanApi + "/catalog");
      materials.forEach(row => codes.set(row.materialId, row.barcode));
    }
    return (await account.ok(`${scanApi}/catalog/${codes.get(id)}`)).material;
  };
  const payload = (direction, items, note) => ({ requestId: randomUUID(), direction, staffBarcode, items: items.map(([row, quantity, reason]) => ({ materialId: row.materialId, barcode: row.barcode, version: row.version, quantity, reason })), note });
  const apply = (body, account = staff) => account.ok(`${scanApi}/commit`, "POST", body);
  const checked = async (status, path, method, body, account = staff) => {
    const result = await account.request(path, method, body);
    assert.equal(result.status, status, JSON.stringify(result));
    return result.body;
  };

  assert.equal((await fetch(`${base}${scanApi}/catalog`)).status, 401);
  assert.equal((await fetch(`${base}${scanApi}/staff`)).status, 401);
  assert.deepEqual(Object.keys(badge).sort(), ["barcode", "code", "name"]);
  assert.deepEqual(Object.keys(ownerBadge).sort(), ["barcode", "name", "role"]);
  assert.equal(ownerBadge.name, owner.user.name);
  assert.equal(ownerBadge.role, "OWNER");
  assert.match(ownerBadge.barcode, /^83[0-9]{4}$/);
  assert.ok(!badges.some(row => row.name === staffUser.name));
  assert.notEqual(badges.find(row => row.code === namesake.code).barcode, staffBarcode);
  assert.ok(!badges.some(row => row.code === inactive.code));
  const lookup = scanApi + "/staff/" + encodeURIComponent(staffBarcode);
  assert.deepEqual((await staff.ok(lookup)).staff, { id: employee.id, name: employee.name });
  await checked(403, scanApi + "/staff");
  await checked(403, lookup, "GET", undefined, print);
  await checked(403, lookup, "GET", undefined, other);
  const ownerLookup = scanApi + "/staff/" + encodeURIComponent(ownerBadge.barcode);
  assert.deepEqual((await staff.ok(ownerLookup)).staff, { id: owner.user.id, name: owner.user.name, role: "OWNER" });
  await checked(403, ownerLookup, "GET", undefined, print);
  const { materials } = await staff.ok(scanApi + "/catalog");
  assert.deepEqual(materials.filter(row => row.sku.startsWith("SCAN-QA-")).map(row => [row.stockMethod, row.unit, row.rollWidthCm]), [["UNIT", "lbr", null], ["ROLL", "roll", 110], ["ROLL", "roll", 220]]);
  assert.ok(materials.every(row => !("cost" in row) && !("supplier" in row)));
  assert.equal((await print.ok(scanApi + "/catalog")).materials.length, materials.length);
  await checked(403, scanApi + "/history", "GET", undefined, print);
  await checked(403, scanApi + "/catalog", "GET", undefined, other);
  await checked(403, "/api/inventory/" + first.sku, "PATCH", { change: 1, reason: "Uji" });
  assert.equal((await material(unit.id)).unit, "lbr");
  assert.ok(!materials.some(row => row.materialId === "mat-flexi-280"));
  await checked(404, scanApi + "/catalog/81999999");
  await checked(404, scanApi + "/catalog/" + unit.id);

  const out = payload("OUT", [[await material(first.id), 1]], "Gudang uji");
  assert.equal((await staff.request(scanApi + "/commit", "POST", out, { csrf: false })).status, 403);
  await checked(403, scanApi + "/commit", "POST", out, print);
  assert.equal((await checked(400, scanApi + "/commit", "POST", { ...out, staffBarcode: undefined })).code, "SCAN_STAFF_REQUIRED");
  assert.equal((await checked(409, scanApi + "/commit", "POST", { ...out, staffBarcode: "829999" })).code, "SCAN_STAFF_INVALID");
  assert.equal((await material(first.id)).balance, 10);
  const { movements: [removed], groupId } = await apply({ ...out, actorId: "palsu", actor: "palsu", staffName: "palsu", balance: 9999 });
  assert.equal(removed.previousBalance, 10);
  assert.equal(removed.balance, 9);
  assert.equal(removed.actor, staffUser.name);
  assert.equal(removed.staffId, employee.id);
  assert.equal(removed.staffName, employee.name);
  assert.equal(removed.reason, "Buka Roll Baru");
  assert.equal(removed.note, "Gudang uji");
  assert.equal(removed.source, "BARCODE");
  const inPayload = payload("IN", [[await material(first.id), 5]]);
  const { movements: [received] } = await apply(inPayload);
  assert.equal(received.balance, 14);
  assert.equal(received.reason, "Penerimaan Bahan");
  assert.equal((await apply(out)).groupId, groupId);
  assert.equal((await apply(out)).replayed, true);
  assert.equal((await material(first.id)).balance, 14);
  await checked(409, scanApi + "/commit", "POST", { ...out, note: "ubah" });
  await checked(409, scanApi + "/commit", "POST", { ...out, staffBarcode: badges.find(row => row.code === namesake.code).barcode });
  await checked(409, scanApi + "/commit", "POST", out, owner);
  await checked(400, scanApi + "/commit", "POST", payload("OUT", [[await material(first.id), 1.5]]));
  await checked(413, scanApi + "/commit", "POST", { ...out, note: "a".repeat(30_000) });

  const snapshot1 = await material(first.id), snapshot2 = await material(second.id);
  await checked(400, scanApi + "/commit", "POST", payload("IN", [[snapshot1, 1], [snapshot1, 2]]));
  assert.equal((await checked(409, scanApi + "/commit", "POST", payload("OUT", [[snapshot1, 1], [snapshot2, 6]]))).code, "SCAN_REVIEW_CHANGED");
  assert.equal((await material(first.id)).balance, 14);
  assert.equal((await material(second.id)).balance, 3);
  const concurrent = await Promise.all([owner, anotherOwnerSession].map(account => account.request(scanApi + "/commit", "POST", payload("OUT", [[snapshot1, 2], [snapshot2, 1]]))));
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  const concurrentReceipt = concurrent.find(result => result.status === 200).body;
  assert.equal(concurrentReceipt.movements.length, 2);
  assert.equal(new Set(concurrentReceipt.movements.map(row => row.groupId)).size, 1);
  assert.equal((await material(first.id)).balance, 12);
  assert.equal((await material(second.id)).balance, 2);
  assert.equal(concurrent.find(result => result.status === 409).body.materials[0].current.balance > 0, true);

  const beforeRename = await material(second.id);
  await owner.ok("/api/materials/" + second.id, "PUT", { ...second, sku: "SCAN-QA-RENAME", name: "FL Scan Lebar 220" });
  const reusedSku = await owner.ok("/api/materials", "POST", fixture("Bahan SKU terpakai ulang", second.sku, 250, 0));
  assert.notEqual(reusedSku.id, second.id);
  const renamed = await material(second.id);
  assert.equal(renamed.sku, "SCAN-QA-RENAME");
  assert.equal(renamed.barcode, beforeRename.barcode);
  assert.equal(renamed.rollWidthCm, 220);
  await checked(409, scanApi + "/commit", "POST", payload("OUT", [[beforeRename, 1]]));
  const committed = await apply(payload("IN", [[renamed, 2]]));
  assert.equal(committed.movements[0].productName, "FL Scan Lebar 220");
  const beforeArchive = await material(reusedSku.id);
  await owner.ok("/api/materials/" + reusedSku.id, "DELETE");
  await checked(409, scanApi + "/catalog/" + beforeArchive.barcode);
  const archiveConflict = await checked(409, scanApi + "/commit", "POST", payload("IN", [[beforeArchive, 2]]));
  assert.equal(archiveConflict.materials[0].current, null);
  const converting = await owner.ok("/api/materials", "POST", fixture("Bahan uji ubah metode", "SCAN-QA-CONVERT", 130, 0));
  const beforeConversion = await material(converting.id);
  const physical = (await owner.ok("/api/stock-balances")).inventory.find(stock => stock.materialId === converting.id);
  await owner.ok("/api/materials/" + converting.id, "PUT", { ...converting, stockMethod: "UNIT", unit: "m²",
    expectedQuantity: physical.quantity, expectedUnit: physical.unit, expectedMethod: physical.stockMethod,
    expectedUpdatedAt: physical.updatedAt, confirmStockCount: true, stockOpeningBalance: 0, stockCountReason: "Pencatatan m²"
  });
  const methodConflict = await checked(409, scanApi + "/commit", "POST", payload("IN", [[beforeConversion, 2]]));
  assert.match(methodConflict.error, /Saldo atau informasi/);
  assert.equal(methodConflict.materials[0].current.stockMethod, "UNIT");
  const correction = move => `${scanApi}/movements/${move.id}/correction`;
  await checked(403, correction(removed));
  const correctPayload = async (original, overrides) => ({ requestId: randomUUID(), quantity: 1, version: (await material(original.materialId)).version, reason: "Nomor roll salah", physicalConfirmed: true, ...overrides });
  await checked(400, correction(removed), "POST", await correctPayload(removed, { physicalConfirmed: false }), owner);
  await checked(400, correction(removed), "POST", await correctPayload(removed, { quantity: 2 }), owner);
  const correctOut = await correctPayload(removed);
  const { movements: [restored] } = await owner.ok(correction(removed), "POST", correctOut);
  assert.equal(restored.change, 1);
  assert.equal(restored.reversalOf, removed.id);
  assert.equal(restored.source, "CORRECTION");
  assert.equal((await owner.ok(correction(removed), "POST", correctOut)).replayed, true);
  await checked(409, correction(removed), "POST", await correctPayload(removed), owner);
  const { movements: [deducted] } = await owner.ok(correction(received), "POST", await correctPayload(received, { quantity: 2 }));
  assert.equal(deducted.change, -2);
  assert.equal(deducted.reversalOf, received.id);
  assert.equal((await owner.ok(correction(removed))).correction.id, restored.id);
  assert.equal((await owner.ok("/api/stock-balances")).inventory.find(row => row.materialId === first.id).quantity, 11);

  const history = await staff.ok(scanApi + "/history?limit=2");
  assert.equal(history.hasMore, true);
  assert.deepEqual(history.movements.map(row => row.id), [committed.movements[0].id, received.id]);
  assert.deepEqual((await staff.ok(scanApi + "/history?offset=2&limit=2")).movements.map(row => row.id), [removed.id]);
  const recent = (await owner.ok("/api/stock-movements?date=" + witaDay() + "&limit=25")).movements;
  assert.ok(recent.some(row => row.id === removed.id && row.actorId === staffUser.id && row.staffName === employee.name));
  assert.ok(recent.some(row => row.id === restored.id && row.actorId === owner.user.id));
  assert.ok(recent.every(row => !("requestFingerprint" in row)));
  const audit = (await owner.ok("/api/bootstrap?view=master")).auditLogs;
  assert.ok(audit.some(row => row.metadata.groupId === groupId && row.userId === staffUser.id && row.metadata.staffId === employee.id));
  const updated = await owner.ok("/api/employees/" + employee.id, "PUT", { ...employee, name: "Mariano Nama Baru", code: "K999" });
  assert.equal((await staff.ok(lookup)).staff.name, updated.name);
  assert.equal((await print.ok(scanApi + "/staff")).staff.find(row => row.code === updated.code).barcode, staffBarcode);
  const beforeDeactivate = await material(first.id);
  await owner.ok("/api/employees/" + employee.id, "DELETE", { revision: updated.revision });
  await checked(409, lookup);
  assert.equal((await checked(409, scanApi + "/commit", "POST", payload("IN", [[beforeDeactivate, 1]]))).code, "SCAN_STAFF_INVALID");
  assert.equal((await material(first.id)).balance, beforeDeactivate.balance);
  assert.equal((await apply(out)).movements[0].staffName, employee.name);

  const ownerIn = { ...payload("IN", [[beforeDeactivate, 1]]), staffBarcode: ownerBadge.barcode };
  const ownerReceipt = await apply(ownerIn, owner);
  const [ownerMove] = ownerReceipt.movements;
  assert.equal(ownerMove.balance, beforeDeactivate.balance + 1);
  assert.equal(ownerMove.staffId, owner.user.id);
  assert.equal(ownerMove.staffName, owner.user.name);
  assert.equal(ownerMove.staffRole, "OWNER");
  const ownerOut = { ...payload("OUT", [[await material(first.id), 1]]), staffBarcode: ownerBadge.barcode };
  const { movements: [sharedScannerMove] } = await apply(ownerOut);
  assert.equal(sharedScannerMove.balance, beforeDeactivate.balance);
  assert.equal(sharedScannerMove.staffId, owner.user.id);
  assert.equal(sharedScannerMove.actor, staffUser.name);
  const ownerAudit = (await owner.ok("/api/bootstrap?view=master")).auditLogs
    .find(row => row.metadata.groupId === ownerReceipt.groupId);
  assert.equal(ownerAudit.metadata.staffRole, "OWNER");
  assert.equal(ownerAudit.userId, owner.user.id);

  await staff.ok("/api/logout", "POST", {});
  await checked(401, scanApi + "/history");
});

test("registry mempertahankan kode dan melewati barcode POS sebelum menjadi alias stok", async () => {
  const state = {
    materials: [{ id: "paper-150", sku: "QA-PAPER", name: "AP150" }],
    employees: [{ id: "emp-old", name: "Staff Uji" }],
    users: [{ id: "owner-old", role: "OWNER", name: "Owner Uji" }],
    posBarcodeRegistry: ["11", "2001", "81000001", "820001", "830001"].map(code => ({ code }))
  };
  assert.equal(await syncStockScanBarcodes(state), true);
  const registry = state.stockScanBarcodes;
  validateStockScanBarcodes(registry);
  assert.equal(registry.controls.find(row => row.value === "IN").code, "3101");
  assert.equal(registry.controls.find(row => row.type === "quantity" && row.value === 1).code, "3102");
  assert.ok(state.posBarcodeRegistry.every(row => !Object.hasOwn(registry.byCode, row.code)));
  const original = structuredClone(registry);
  Object.assign(state.materials[0], { sku: "QA-PAPER-NEW", name: "Kertas Baru" });
  state.employees[0].name = "Staff Ganti Nama";
  assert.equal(await syncStockScanBarcodes(state), false);
  assert.deepEqual(registry, original);
  state.employees.shift();
  state.employees.push({ id: "emp-new", name: "Staff Baru" });
  await syncStockScanBarcodes(state);
  assert.equal(registry.byEntity["staff:emp-old"], original.byEntity["staff:emp-old"]);
  assert.notEqual(registry.byEntity["staff:emp-new"], original.byEntity["staff:emp-old"]);
  validateStockScanBarcodes(registry);
  assert.throws(() => validateStockScanBarcodes({ ...registry, byCode: { ...registry.byCode, "820111": "staff:invalid" } }), /Indeks/);
});

test("Per Satuan menyimpan kuantitas, alasan, saldo, dan koreksi lintas satuan tanpa menulis sebagian batch", async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  await owner.ok("/api/categories/materials", "POST", { name: "Bahan Uji V2" });
  const add = (name, sku, unit, stock, options = {}) => owner.ok("/api/materials", "POST", {
    name, sku, category: "Bahan Uji V2", unit, stock, stockMethod: "UNIT", ...options
  });
  const paper = await add("Art Paper 150 A3+", "SCAN-PAPER", "lbr", 1000);
  const feet = await add("Kaki X-Banner Uji", "SCAN-FEET", "pcs", 50);
  const pack = await add("Bahan Finishing", "SCAN-PACK", "pack", 3);
  const ink = await add("Tinta Pigment", "SCAN-INK", "kg", 1.2);
  const roll = await add("FL 280", "SCAN-ROLL", "m²", 10, { stockMethod: "ROLL", rollWidthCm: 110 });
  const { materials } = await owner.ok(scanApi + "/catalog");
  const aliases = new Map(materials.map(row => [row.materialId, row.barcode]));
  assert.ok([paper, feet, pack, ink, roll].every(row => /^81\d{6}$/.test(aliases.get(row.id))));
  const stock = async row => (await owner.ok(`${scanApi}/catalog/${aliases.get(row.id)}`)).material;
  const { staff } = await owner.ok(scanApi + "/staff");
  const staffBarcode = staff.find(row => row.role === "OWNER").barcode;
  const body = async (direction, rows, note) => ({
    requestId: randomUUID(), staffBarcode, direction, note,
    items: await Promise.all(rows.map(async ([row, quantity, reason]) => {
      const { materialId, barcode, version } = await stock(row);
      return { materialId, barcode, version, quantity, reason };
    }))
  });
  const commit = async (direction, rows, note) => owner.ok(scanApi + "/commit", "POST", await body(direction, rows, note));
  const received = await commit("IN", [[paper, 500], [pack, 5], [ink, 0.1234]]);
  assert.deepEqual(received.movements.map(move => move.balance).sort((a, b) => b - a), [1500, 8, 1.3234]);
  assert.equal(scanTotals([{ unit: "lbr", quantity: 500 }, { unit: "lembar", quantity: 25 }, { unit: "pack", quantity: 5 }]), "525 lembar · 5 pack");
  const invalid = await body("OUT", [[roll, 1], [paper, 25, "OTHER"]]);
  assert.equal((await owner.request(scanApi + "/commit", "POST", invalid)).status, 400);
  assert.equal((await stock(roll)).balance, 10);
  const overdraw = await body("OUT", [[roll, 1], [feet, 51, "DAMAGED"]]);
  assert.equal((await owner.request(scanApi + "/commit", "POST", overdraw)).status, 409);
  assert.equal((await stock(roll)).balance, 10);
  assert.equal((await stock(feet)).balance, 50);
  for (const [row, quantity] of [[paper, 1.5], [pack, 0.5], [ink, 0.00001], [feet, 0], [roll, "2"]]) {
    assert.equal((await owner.request(scanApi + "/commit", "POST", await body("IN", [[row, quantity]]))).status, 400);
  }
  const mismatched = await body("IN", [[paper, 1]]);
  mismatched.items[0].barcode = aliases.get(pack.id);
  assert.equal((await owner.request(scanApi + "/commit", "POST", mismatched)).status, 409);
  const mixed = await commit("OUT", [[roll, 1], [paper, 25, "WASTE"], [feet, 2, "DAMAGED"]], "Inspeksi QA");
  const take = id => mixed.movements.find(row => row.materialId === id);
  assert.deepEqual([take(roll.id).reason, take(paper.id).reason, take(feet.id).reason], ["Buka Roll Baru", "Gagal Cetak / Waste", "Bahan Rusak"]);
  assert.deepEqual([take(roll.id).balance, take(paper.id).balance, take(feet.id).balance], [9, 1475, 48]);
  assert.deepEqual([take(paper.id).unit, take(paper.id).previousBalance, take(paper.id).note], ["lbr", 1500, "Inspeksi QA"]);
  const correct = async (move, row, quantity) => {
    const current = await stock(row);
    const path = `${scanApi}/movements/${move.id}/correction`;
    const data = { requestId: randomUUID(), quantity, reason: "Hitung fisik ulang", version: current.version, physicalConfirmed: true };
    const receipt = await owner.ok(path, "POST", data);
    assert.equal((await owner.ok(path, "POST", data)).replayed, true);
    assert.equal((await owner.request(path, "POST", { ...data, requestId: randomUUID() })).status, 409);
    return receipt.movements[0];
  };
  assert.equal((await correct(take(paper.id), paper, 20)).balance, 1495);
  assert.equal((await correct(received.movements.find(row => row.materialId === ink.id), ink, 0.12)).balance, 1.2034);
  await owner.ok("/api/inventory/" + pack.sku, "PATCH", { change: -10, reason: "Menggambarkan saldo lama" });
  assert.equal((await stock(pack)).balance, -2);
  assert.equal((await owner.request(scanApi + "/commit", "POST", await body("OUT", [[pack, 1, "INTERNAL"]]))).status, 409);
  assert.equal((await commit("IN", [[pack, 1]])).movements[0].balance, -1);
});
