import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { databaseConfig } from "../lib/database-config.js";
import { requestContext } from "../lib/request-context.js";
import { seedState, Store } from "../lib/store.js";
import { DTF_SHIRT_PRODUCT } from "../lib/dtf-catalog.js";
import { validateStockScanBarcodes } from "../lib/stock-scan-barcodes.js";
import { commitStockScan, correctStockScan, parseScanCommit, parseScanCorrection, scanCorrectionDetails, stockScanCatalog, stockScanStaffCatalog } from "../lib/stock-scan.js";

const databaseUrl = process.env.TEST_SECURITY_DATABASE_URL;

test("PostgreSQL mengunci batch scan, stok manual, audit, dan koreksi pada baris yang sama", { skip: !databaseUrl }, async () => {
  const config = databaseConfig(databaseUrl);
  const root = new pg.Pool(config);
  const schema = "scan_" + randomBytes(8).toString("hex");
  const one = new Store();
  const two = new Store();
  try {
    await root.query(`CREATE SCHEMA ${schema}`);
    const options = { ...config, options: "-csearch_path=" + schema };
    one.pool = new pg.Pool(options);
    two.pool = new pg.Pool(options);
    await one.init();
    const actor = { id: "operator-scan", name: "Operator Uji", active: true, sessionVersion: 1 };
    const owner = { id: randomUUID(), name: "Owner Uji", role: "OWNER", active: true, pinHash: "test-only" };
    const employee = { id: "emp-" + randomUUID(), name: "Karyawan Uji", code: "K042", active: true, basicSalary: 1000000 };
    const id = "roll-concurrent";
    await one.mutate(state => {
      state.users.push(actor, owner);
      state.employees.push(employee);
      state.orders.push({ id: "outside-stock-projection", total: 1000, items: [] });
      const roll = { id, sku: "HARN-110", name: "Roll Parallel", unit: "m²", stock: 10, stockMethod: "ROLL", stockUnit: "roll", stockNeedsCount: false, rollWidthCm: 110 };
      state.materials.push(roll);
      state.inventory.push({ sku: roll.sku, materialId: id, productName: roll.name, unit: "roll", stockMethod: "ROLL", stockUnit: "roll", rollWidthCm: 110, quantity: 10 });
    });
    const staff = await two.readStockScanStaff();
    const badges = stockScanStaffCatalog(staff);
    const ownerBarcode = badges.find(row => row.role === "OWNER").barcode;
    const staffBarcode = badges.find(row => row.code === employee.code).barcode;
    assert.ok(staff.every(row => !("basicSalary" in row) && !("pinHash" in row)));
    const row = async () => stockScanCatalog(await two.readStockScanCatalog()).find(material => material.materialId === id);
    const audit = (state, user, action, _reason, metadata) => state.auditLogs.unshift({ userId: user.id, action, metadata });
    const make = async () => parseScanCommit({ requestId: randomUUID(), direction: "OUT", staffBarcode, items: [{ materialId: id, quantity: 2, version: (await row()).version, barcode: (await row()).barcode }] });
    const payload = { ...await make(), staffBarcode: ownerBarcode };
    const run = (store, data) => requestContext.run({ userId: actor.id, version: 1 }, () => store.mutate(
      state => commitStockScan(state, data, actor, new Date().toISOString(), audit), { stockScan: true }
    ));
    const parallel = await Promise.all([run(one, payload), run(two, payload)]);
    assert.equal(parallel.filter(result => !result.replayed).length, 1);
    assert.equal(parallel[0].groupId, parallel[1].groupId);
    assert.equal((await row()).balance, 8);
    const original = parallel[0].movements[0];
    assert.equal(original.staffId, owner.id);
    assert.equal(original.staffName, owner.name);
    assert.equal(original.staffRole, "OWNER");
    assert.equal((await one.readStockScanHistory(actor.id, 0, 10)).length, 1);
    assert.deepEqual(await one.readStockScanHistory("someone-else", 0, 10), []);
    const [p1, p2] = await Promise.all([make(), make()]);
    const results = await Promise.allSettled([run(one, p1), run(two, p2)]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.code, "SCAN_REVIEW_CHANGED");
    assert.equal((await row()).balance, 6);

    const manualRace = await make();
    await one.mutate(state => {
      state.inventory.find(stock => stock.materialId === id).quantity = 9;
      state.materials.find(material => material.id === id).stock = 9;
    });
    await assert.rejects(run(two, manualRace), error => error.code === "SCAN_REVIEW_CHANGED");
    assert.equal((await row()).balance, 9);
    const rollback = await make();
    await assert.rejects(one.mutate(state => {
      commitStockScan(state, rollback, actor, new Date().toISOString(), audit);
      throw new Error("Force test rollback");
    }, { stockScan: true }), /test rollback/);
    assert.equal((await row()).balance, 9);
    assert.equal((await one.readStockScanHistory(actor.id, 0, 10)).length, 2);

    const details = scanCorrectionDetails(await one.readStockScanCorrection(original.id), original.id);
    assert.equal(details.current.balance, 9);
    const adjustment = parseScanCorrection({ requestId: randomUUID(), quantity: 1, version: details.current.version, reason: "Pemeriksaan fisik uji", physicalConfirmed: true }, original.id);
    const result = await two.mutate(state => correctStockScan(state, adjustment, actor, new Date().toISOString(), audit), { stockScan: true });
    assert.equal(result.movements[0].balance, 10);
    const updatedDetails = scanCorrectionDetails(await one.readStockScanCorrection(original.id), original.id);
    assert.equal(updatedDetails.correction.id, result.movements[0].id);
    assert.equal(updatedDetails.original.id, original.id);
    const complete = await one.read();
    assert.equal(complete.orders[0].id, "outside-stock-projection");
    assert.equal(complete.employees.find(row => row.id === employee.id).basicSalary, employee.basicSalary);
    assert.equal(complete.auditLogs.length, 3);
    assert.equal(complete.stockMovements.length, 3);

    await one.mutate(state => {
      state.employees.find(row => row.id === employee.id).active = false;
      state.users.find(row => row.id === owner.id).active = false;
    });
    await assert.rejects(run(two, await make()), error => error.code === "SCAN_STAFF_INVALID");
    await assert.rejects(run(two, { ...await make(), staffBarcode: ownerBarcode }), error => error.code === "SCAN_STAFF_INVALID");
    assert.equal((await run(two, payload)).replayed, true);
    await one.mutate(state => { state.users.find(user => user.id === actor.id).sessionVersion = 2; });
    await assert.rejects(run(two, await make()), /Akses akun berubah/);
    assert.equal((await row()).balance, 10);
  } finally {
    await Promise.all([one.pool?.end(), two.pool?.end()]);
    await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await root.end();
  }
});

test("PostgreSQL menyalin data sebelum migrasi, mempertahankan alias, dan melindungi pesanan DTF aktif", { skip: !databaseUrl }, async () => {
  const config = databaseConfig(databaseUrl);
  const root = new pg.Pool(config);
  const schema = "scan_v2_" + randomBytes(8).toString("hex");
  const one = new Store(), two = new Store();
  const actor = { id: "owner-v2", name: "Owner QA", role: "OWNER" };
  const timestamp = "2026-11-29T06:00:00.000Z";
  function addMaterial(state, id, quantity) {
    const material = { id, sku: `SKU-${id}`, name: `Bahan ${id}`, stockMethod: "UNIT", stockUnit: "pcs", unit: "pcs", stock: quantity };
    state.materials.push(material);
    state.inventory.push({ materialId: id, sku: material.sku, quantity, unit: "pcs", stockMethod: "UNIT", stockUnit: "pcs" });
  }
  try {
    await root.query(`CREATE SCHEMA ${schema}`);
    one.pool = new pg.Pool({ ...config, options: "-csearch_path=" + schema });
    two.pool = new pg.Pool({ ...config, options: "-csearch_path=" + schema });
    const raw = seedState();
    raw.users.push(actor);
    raw.stockMovements.push({ id: "existing-scan", source: "BARCODE", unit: "roll", change: 1, balance: 4, recordedAt: timestamp });
    raw.auditLogs.push({ id: "existing-audit", action: "STOCK_SCAN_IN" });
    raw.posBarcodeRegistry = [{ code: "11", productId: "existing-pos-product", targetKey: '["","",""]', kind: "FACTORY" }];
    addMaterial(raw, "qa-reserved-shirt", 10);
    await one.pool.query("CREATE TABLE app_state (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    await one.pool.query("INSERT INTO app_state (id,data) VALUES ('main',$1::jsonb)", [JSON.stringify(raw)]);
    await one.init();
    const migrated = await one.read();
    const [{ data: backup }] = (await one.pool.query("SELECT data FROM app_state_backups WHERE tag='stock-scan-barcodes-v2'")).rows;
    assert.equal(backup.stockScanBarcodes, undefined);
    assert.deepEqual(backup.stockMovements, migrated.stockMovements);
    assert.deepEqual(backup.auditLogs, migrated.auditLogs);
    assert.equal(backup.inventory.find(row => row.materialId === "qa-reserved-shirt").quantity, 10);
    assert.equal(migrated.inventory.find(row => row.materialId === "qa-reserved-shirt").quantity, 10);
    assert.ok(!Object.hasOwn(migrated.stockScanBarcodes.byCode, "11"));
    const existing = migrated.stockScanBarcodes.byEntity["material:qa-reserved-shirt"];
    await two.init();
    assert.deepEqual((await two.read()).stockScanBarcodes, migrated.stockScanBarcodes);
    await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? one : two).mutate(state => {
      addMaterial(state, `qa-concurrent-${index}`, 3);
    })));
    const registry = (await two.read()).stockScanBarcodes;
    validateStockScanBarcodes(registry);
    assert.equal(new Set(Array.from({ length: 12 }, (_, index) => registry.byEntity[`material:qa-concurrent-${index}`])).size, 12);
    assert.equal(registry.byEntity["material:qa-reserved-shirt"], existing);

    await one.mutate(state => state.orders.push({
      id: "order-reserved", paymentConfirmed: true, stockCommitted: false, status: "DESAIN",
      items: [{ productId: DTF_SHIRT_PRODUCT.id, stockCommitted: false, materials: [{ materialId: "qa-reserved-shirt", units: 8 }] }]
    }));
    const live = await two.readStockScanMaterial(existing);
    assert.deepEqual([live.materialId, live.materials.length, live.inventory.length], ["qa-reserved-shirt", 1, 1]);
    const snapshot = stockScanCatalog(await one.readStockScanCatalog()).find(row => row.barcode === existing);
    const staffBarcode = stockScanStaffCatalog(await two.readStockScanStaff()).find(row => row.role === "OWNER").barcode;
    const audit = (state, _user, action) => state.auditLogs.push({ action });
    const payload = quantity => parseScanCommit({ requestId: randomUUID(), direction: "OUT", staffBarcode,
      items: [{ materialId: snapshot.materialId, barcode: existing, version: snapshot.version, quantity, reason: "DAMAGED" }] });
    const run = input => two.mutate(state => commitStockScan(state, input, actor, timestamp, audit), { stockScan: true });
    await assert.rejects(run(payload(3)), /menyisakan 8 pcs/);
    assert.equal((await two.readStockScanMaterial(existing)).inventory[0].quantity, 10);
    assert.equal((await run(payload(2))).movements[0].balance, 8);
    const completed = await one.read();
    assert.equal(completed.orders.find(order => order.id === "order-reserved").stockCommitted, false);
    assert.equal(completed.stockMovements.find(move => move.id === "existing-scan").balance, 4);
  } finally {
    await Promise.all([one.pool?.end(), two.pool?.end()]);
    await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await root.end();
  }
});
