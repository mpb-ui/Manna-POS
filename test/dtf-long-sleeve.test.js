import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { databaseConfig } from "../lib/database-config.js";
import { DTF_LONG_SLEEVE_ID, DTF_SHIRT_PRODUCT } from "../lib/dtf-catalog.js";
import { Store } from "../lib/store.js";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const shortId = DTF_SHIRT_PRODUCT.id, longId = DTF_LONG_SLEEVE_ID;
const databaseUrl = process.env.TEST_SECURITY_DATABASE_URL;

async function isolatedPostgres(t) {
  const schema = "dtf_" + randomBytes(8).toString("hex");
  const root = new pg.Pool(databaseConfig(databaseUrl));
  await root.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(databaseUrl);
  url.searchParams.set("options", "-csearch_path=" + schema);
  t.after(async () => {
    try { await root.query(`DROP SCHEMA ${schema} CASCADE`); }
    finally { await root.end(); }
  });
  return url.toString();
}

test("PostgreSQL menambah produk DTF setelah backup terverifikasi dan mempertahankan seluruh data lainnya", {
  skip: !databaseUrl
}, async t => {
  const store = new Store(await isolatedPostgres(t));
  t.after(() => store.pool.end());
  await store.init();
  const old = await store.readRawInventoryState();
  old.products = old.products.filter(product => product.id !== longId);
  delete old.dtfLongSleeveVersion;
  const short = old.products.find(product => product.id === shortId);
  Object.assign(short.dtfPackages[0], { price: 101500, baseCost: 12000, printCost: 3250 });
  short.dtfWholesaleTiers = [{ min: 25, max: null, prices: { logo: 99300 } }];
  short.dtfSizeSurcharges = [{ size: "XXL", amount: 22500 }];
  short.dtfShirtCosts = [{ size: "XXL", amount: 33000 }];
  short.machineIds = ["mach-dtf", "mach-press"];
  const material = old.materials.find(row => row.sku === "KAOS-HIT-M");
  Object.assign(material, { stock: 47, cost: 35000, supplier: "Supplier lama", minStock: 5 });
  old.inventory.find(row => row.materialId === material.id).quantity = 47;
  old.orders.push({ id: "order-lama", items: [{ productId: shortId, materials: [{ materialId: material.id, units: 2 }] }], total: 203000 });
  old.stockMovements.push({ id: "mutasi-lama", materialId: material.id, change: 47 });
  old.customers.push({ id: "customer-lama", name: "Pelanggan Uji", phone: "12345" });
  await store.pool.query("UPDATE app_state SET data=$1::jsonb WHERE id='main'", [JSON.stringify(old)]);
  await store.pool.query("INSERT INTO pos_product_barcodes (code, product_id, target_key, kind) VALUES ('0123456789', 'atk-pulpen-standard-hitam', 'base', 'FACTORY')");
  const posRows = () => store.pool.query("SELECT * FROM pos_product_barcodes ORDER BY code").then(result => result.rows);
  const barcodesBefore = await posRows();

  await Promise.all([store.init(), store.init()]);
  const migrated = await store.readRawInventoryState();
  const [long] = migrated.products.filter(product => product.id === longId);
  const { rows: [backup] } = await store.pool.query("SELECT data FROM app_state_backups WHERE tag='dtf-long-sleeve-v1'");
  assert.deepEqual(backup.data, old);
  assert.deepEqual(migrated, { ...old, dtfLongSleeveVersion: 1, products: [...old.products, long] });
  assert.deepEqual(await posRows(), barcodesBefore);
  assert.deepEqual(long.dtfPackages, short.dtfPackages.map(({ id, label, price }) => ({ id, label, price })));
  assert.deepEqual(long.machineIds, short.machineIds);
  assert.deepEqual(long.dtfStockVariants, []);
  assert.deepEqual(long.dtfWholesaleTiers, []);
  assert.deepEqual(long.dtfShirtCosts, []);
  assert.deepEqual(long.dtfSizeSurcharges, []);
  assert.equal(long.active, false);

  Object.assign(long, { deletedAt: "2026-12-01T00:00:00.000Z", name: "Nama setelah diarsipkan" });
  long.dtfPackages[0].price = 127500;
  await store.pool.query("UPDATE app_state SET data=$1::jsonb WHERE id='main'", [JSON.stringify(migrated)]);
  await store.init();
  assert.deepEqual(await store.readRawInventoryState(), migrated);

  // A mismatched pre-existing backup aborts the migration before any write.
  const changed = { ...old, nextOrderNumber: old.nextOrderNumber + 1 };
  await store.pool.query("UPDATE app_state SET data=$1::jsonb WHERE id='main'", [JSON.stringify(changed)]);
  await assert.rejects(store.init(), /Backup migrasi kaos lengan panjang belum terverifikasi/);
  assert.deepEqual(await store.readRawInventoryState(), changed);
  assert.deepEqual(await posRows(), barcodesBefore);
});

for (const engine of ["memory", "PostgreSQL"]) {
  test(`DTF ${engine} mengisolasi harga dan varian serta berbagi reservasi berdasarkan bahan fisik`, {
    skip: engine === "PostgreSQL" && !databaseUrl, timeout: 60_000
  }, async t => {
    const base = await startStockTestServer(t, { databaseUrl: engine === "PostgreSQL" ? await isolatedPostgres(t) : "" });
    const { ok, request } = await stockTestLogin(base);
    const product = async id => (await ok("/api/bootstrap?view=master")).allProducts.find(row => row.id === id);
    const configure = (id, data) => ok(`/api/products/${id}/dtf-packages`, "PUT", data);
    const updatePath = `/api/products/${longId}/dtf-packages`;
    const line = (productId, quantity, size = "M") => ({
      productId, dtfPackageId: "logo-a4", shirtVariants: [{ color: "Hitam", size, quantity }],
      productionNote: "Catatan DTF uji"
    });
    const input = items => ({ items, customerName: "Pelanggan DTF Uji", phone: "08123456789" });
    const quote = items => ok("/api/orders/check", "POST", { items, includeItems: true });
    const sale = items => ok("/api/orders", "POST", input(items));
    const pay = order => request(`/api/orders/${order.id}/payments`, "POST", { method: "TUNAI", amount: 1 });
    const stock = async () => (await ok("/api/pos/shirt-stock")).shirtStock;
    const short = await product(shortId);
    const initial = await product(longId);
    assert.equal(initial.active, false);
    assert.deepEqual(initial.dtfStockVariants, []);
    assert.equal((await request("/api/orders", "POST", input([line(longId, 1)]))).status, 400);
    assert.equal((await request("/api/orders/check", "POST", { items: [line(longId, 1)] })).status, 400);
    assert.equal((await request(updatePath, "PUT", { packages: initial.dtfPackages, active: true })).status, 400);

    const packages = initial.dtfPackages.map(pack => pack.id === "logo-a4" ? { ...pack, price: 126000, printCost: 4000 } : pack);
    const stockVariants = [{ color: "Hitam", size: "M", materialId: "" }, { color: "Hitam", size: "XXL", materialId: "" }];
    const prices = { packages, shirtCosts: [{ size: "M", amount: 7000 }] };
    assert.equal((await configure(longId, prices)).active, false);
    const draft = await configure(longId, { ...prices, stockVariants });
    assert.deepEqual(draft.dtfStockVariants, stockVariants);
    assert.equal((await request(updatePath, "PUT", { ...prices, active: true })).status, 400);
    assert.deepEqual(await product(shortId), short);

    await ok("/api/inventory/KAOS-HIT-M", "PATCH", { change: 18, reason: "Saldo uji" });
    await ok("/api/inventory/KAOS-HIT-XXL", "PATCH", { change: 5, reason: "Saldo uji" });
    const longM = await ok("/api/materials", "POST", {
      name: "Bahan Uji Lengan Panjang M", sku: "DTF-UJI-MATERIAL", category: "Kaos Polos DTF",
      unit: "pcs", stockMethod: "UNIT", stockUnit: "pcs", stock: 14, cost: 5300
    });
    const shared = short.dtfStockVariants.find(row => row.color === "Hitam" && row.size === "XXL").materialId;
    stockVariants[0].materialId = longM.id;
    stockVariants[1].materialId = shared;
    assert.equal((await request(updatePath, "PUT", {
      ...prices, stockVariants: stockVariants.map(row => ({ ...row, materialId: shared })), active: true
    })).status, 400);
    const tier = (packs, amount) => [{ min: 25, max: null, prices: Object.fromEntries(packs.map(pack => [pack.id, pack.price - amount])) }];
    await configure(shortId, { packages: short.dtfPackages, wholesaleTiers: tier(short.dtfPackages, 5000) });
    await configure(longId, { ...prices, stockVariants, active: true, wholesaleTiers: tier(packages, 8000) });

    const fallback = await sale([{ ...line(longId, 1), dtfPackageId: "logo" }]);
    assert.equal(fallback.items[0].baseCostTotal, 7000);
    await configure(longId, { packages, shirtCosts: [] });
    const materialOnly = await sale([{ ...line(longId, 1), dtfPackageId: "logo" }]);
    assert.equal(materialOnly.items[0].baseCostTotal, 5300);
    await ok("/api/materials/" + longM.id, "PUT", { ...longM, cost: 6200 });
    const history = (await ok("/api/bootstrap?view=pos")).orders.find(row => row.id === materialOnly.id);
    assert.equal(history.items[0].baseCostTotal, 5300);
    await configure(longId, prices);

    const selection = await stock();
    assert.deepEqual((await ok("/api/bootstrap?view=pos")).shirtStock, selection);
    assert.deepEqual(selection.filter(row => row.color === "Hitam" && row.size === "M").map(row => [row.productId, row.available]), [[shortId, 18], [longId, 14]]);
    assert.deepEqual((await quote([line(shortId, 1, "XXL"), line(longId, 1, "XXL")])).items.map(row => row.subtotal), [135000, 126000]);
    await configure(longId, { ...prices, sizeSurcharges: [{ size: "XXL", amount: 3500 }] });
    assert.equal((await quote([line(longId, 1, "XXL")])).total, 129500);
    const mixedInput = [line(shortId, 15), line(longId, 10)];
    assert.deepEqual((await quote(mixedInput)).items.map(row => row.unitPrice), [120000, 126000]);
    assert.deepEqual((await quote([line(shortId, 25), line(longId, 25)])).items.map(row => row.unitPrice), [115000, 118000]);
    const receipt = await sale(mixedInput);
    assert.equal(receipt.total, 3060000);
    assert.deepEqual(receipt.items.map(row => row.productName), ["Sablon Kaos", "Sablon Kaos Lengan Panjang"]);
    assert.equal(receipt.items[1].baseCostTotal, 110000);

    await ok("/api/users", "POST", { name: "Kasir Uji DTF", username: "dtf-kasir", pin: "8523", role: "CASHIER" });
    const cashier = await stockTestLogin(base, "dtf-kasir", "8523");
    const cashierData = await cashier.ok("/api/bootstrap?view=pos");
    assert(cashierData.products.filter(row => row.dtfShirt).every(row =>
      !Object.hasOwn(row, "dtfShirtCosts") && row.dtfPackages.every(pack => !("baseCost" in pack) && !("printCost" in pack))));
    const cashierQuote = await cashier.ok("/api/orders/check", "POST", { items: mixedInput, includeItems: true });
    assert.equal(cashierQuote.total, receipt.total);
    assert(cashierQuote.items.every(row => !Object.hasOwn(row, "baseCostTotal")));

    assert.equal((await pay(receipt)).status, 200);
    assert.deepEqual((await stock()).filter(row => row.color === "Hitam" && row.size === "M").map(row => row.available), [3, 4]);
    const shortage = (await quote([line(longId, 5)])).stock.shortages[0];
    assert.equal(shortage.materialId, longM.id);
    assert.equal(shortage.available, 4);

    const drafts = await Promise.all([sale([line(shortId, 3, "XXL")]), sale([line(longId, 3, "XXL")])]);
    const confirmations = await Promise.all(drafts.map(pay));
    assert.deepEqual(confirmations.map(result => result.status).sort(), [200, 400]);
    const remainderId = confirmations[0].status === 200 ? longId : shortId;
    assert.equal((await pay(await sale([line(remainderId, 2, "XXL")]))).status, 200);
    assert.deepEqual((await stock()).filter(row => row.materialId === shared).map(row => row.available), [0, 0]);

    const scan = "/api/stock/scan";
    const { staff } = await ok(scan + "/staff");
    const staffBarcode = staff.find(row => row.role === "OWNER").barcode;
    const stockRow = async materialId => (await ok(scan + "/catalog")).materials.find(row => row.materialId === materialId);
    const before = await stockRow(shared);
    const scanPayload = async (direction, materialId, quantity) => {
      const { barcode, version } = await stockRow(materialId);
      return { requestId: randomUUID(), direction, staffBarcode, items: [{ materialId, quantity, barcode, version, reason: "DAMAGED" }] };
    };
    assert.equal(before.balance, 5);
    assert.equal((await request(scan + "/commit", "POST", await scanPayload("OUT", shared, 1))).status, 409);
    const stockIn = await ok(scan + "/commit", "POST", await scanPayload("IN", shared, 2));
    assert.equal(stockIn.movements[0].balance, 7);
    assert.equal((await ok(scan + "/catalog/" + before.barcode)).material.balance, 7);
    const stockOut = await ok(scan + "/commit", "POST", await scanPayload("OUT", shared, 2));
    assert.equal(stockOut.movements[0].balance, 5);

    await configure(longId, { ...prices, stockVariants: [{ ...stockVariants[0], materialId: shared }] });
    await ok(`/api/products/${longId}`, "DELETE");
    assert.deepEqual((await stock()).filter(row => row.materialId === shared).map(row => row.available), [0]);
    assert.equal((await request(scan + "/commit", "POST", await scanPayload("OUT", longM.id, 5))).status, 409);
    const longLine = receipt.items[1];
    const itemPath = `/api/orders/${receipt.id}/items/${longLine.itemId}`;
    await ok(itemPath + "/design-pic", "PATCH", { designPic: "Gema" });
    const printing = await ok(itemPath + "/status", "PATCH", { status: "CETAK" });
    assert.equal(printing.items[1].stockCommitted, true);
    assert.deepEqual(printing.items[1].materials, longLine.materials);
    assert.equal(printing.items[1].baseCostTotal, longLine.baseCostTotal);
    assert.equal(printing.items[1].productionNote, longLine.productionNote);
    assert.equal(printing.total, receipt.total);
    assert.equal((await stockRow(longM.id)).balance, 4);
    await ok(itemPath + "/status", "PATCH", { status: "FINISHING" });
    assert.equal((await stockRow(longM.id)).balance, 4);
    assert.equal((await stockRow(shared)).balance, 5);
    assert.equal((await request("/api/orders", "POST", input([line(longId, 1)]))).status, 400);
  });
}
