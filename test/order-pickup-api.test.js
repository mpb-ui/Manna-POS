import { administrativeCancellation } from './helpers/administrative-cancellation.js';
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { databaseConfig } from "../lib/database-config.js";
import { DTF_SHIRT_PRODUCT } from "../lib/dtf-catalog.js";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const printLine = quantity => ({ productId: "poster-backlite-film", sizeVariantId: "a3", quantity });
const detail = order => `/api/order-history/${order.id}`;
const itemPath = (order, item) => `/api/orders/${order.id}/items/${item.itemId}`;
const pickup = (item, pickedUpBy, source = "STATUS_ORDER") => ({ pickedUpBy, source, expectedStatusEnteredAt: item.statusEnteredAt });
const moneyFields = order => ({
  total: order.total, paidAmount: order.paidAmount, paymentStatus: order.paymentStatus,
  payments: order.payments, depositUsed: order.depositUsed, stockCommitted: order.stockCommitted
});

async function advance(owner, order, index, ...statuses) {
  const path = itemPath(order, order.items[index]);
  for (const status of statuses) order = await owner.ok(path + "/status", "PATCH", { status });
  return order;
}

test("pickup works per item and keeps PO, deposit, stock and production history intact", { timeout: 30_000 }, async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  await owner.ok("/api/inventory/BHN-BLF", "PATCH", { change: 40, reason: "Stok uji pengambilan" });
  await owner.ok("/api/inventory/KAOS-HIT-M", "PATCH", { change: 10, reason: "Stok uji pengambilan" });
  const customer = await owner.ok("/api/customers", "POST", { name: "Pelanggan Pickup", phone: "081215554004", requestId: "pickup-customer" });
  await owner.ok(`/api/customers/${customer.id}/deposit`, "POST", {
    kind: "OPENING", amount: 50_000, note: "Saldo awal uji", requestId: "pickup-deposit"
  });
  const depositSnapshot = async () => {
    const { customer: account, ledger } = await owner.ok(`/api/customers/${customer.id}`);
    return { balance: account.depositBalance, ledger };
  };
  const depositBefore = await depositSnapshot();
  let order = await owner.ok("/api/orders", "POST", {
    customerId: customer.id, customerName: customer.name, phone: customer.phone,
    items: [
      printLine(2), printLine(1),
      { productId: DTF_SHIRT_PRODUCT.id, dtfPackageId: "logo-a4", shirtVariants: [{ color: "Hitam", size: "M", quantity: 1 }] }
    ]
  });
  await owner.ok(`/api/orders/${order.id}/payments`, "POST", { type: "PO", method: "TRANSFER", poNumber: "PO-PICKUP-UJI" });
  await owner.ok(`/api/orders/${order.id}/design-pic`, "PATCH", { designPic: "Gema" });
  order = await advance(owner, order, 0, "CETAK", "FINISHING", "SELESAI");
  order = await advance(owner, order, 1, "CETAK", "FINISHING", "SELESAI");
  order = await advance(owner, order, 2, "CETAK");
  const [first, second, shirt] = order.items;
  assert.equal(first.productId, second.productId);
  assert.notEqual(first.itemId, second.itemId);
  const firstPath = itemPath(order, first) + "/pickup";
  const field = pickup(first, "  Rohman <Kurir>  ", "PROJECT_MANAGEMENT");
  const before = await owner.ok("/api/bootstrap");
  for (const invalid of ["", "    ", 42, "A".repeat(121), "a\u0000b", undefined]) {
    assert.equal((await owner.request(firstPath, "POST", { ...field, pickedUpBy: invalid })).status, 400);
  }
  assert.equal((await owner.request(firstPath, "POST", { ...field, source: ["PROJECT_MANAGEMENT"] })).status, 400);
  assert.equal((await owner.request(firstPath, "POST", { ...field, expectedStatusEnteredAt: first.createdAt })).status, 409);
  assert.equal((await owner.request(firstPath, "POST", field, { csrf: false })).status, 403);
  assert.equal((await owner.request(itemPath(order, { itemId: "other-order-item" }) + "/pickup", "POST", field)).status, 400);
  assert.equal((await owner.request(itemPath(order, shirt) + "/pickup", "POST", pickup(shirt, "Rohman"))).status, 409);
  assert.equal((await owner.request(`/api/orders/${order.id}/status`, "PATCH", { status: "DIAMBIL", confirmUnpaid: true })).body.code, "ITEM_PICKUP_REQUIRED");
  const clients = {};
  for (const [username, role, permissions] of [
    ["kasir-tanpa-nominal", "CASHIER", ["orders.pickup", "orders.view", "projects.orders"]],
    ["manager-status-order", "MANAGER", ["orders.pickup", "orders.view"]],
    ["admin-tanpa-pickup", "ADMIN", ["orders.view", "projects.orders", "projects.status"]],
    ["operator-design", "DESIGN", ["orders.pickup", "orders.view", "projects.orders"]],
    ["operator-cetak", "PRINT"], ["tim-produksi", "PRINT"], ["gudang", "WAREHOUSE"]
  ]) {
    await owner.ok("/api/users", "POST", { username, name: username, role, pin: "8523", ...(permissions ? { permissions } : {}) });
    clients[username] = await stockTestLogin(base, username, "8523");
  }
  for (const [username, client] of Object.entries(clients)) {
    if (username === "kasir-tanpa-nominal") continue;
    assert.equal((await client.request(firstPath, "POST", { ...field, confirmUnpaid: true })).status, 403, username);
  }
  assert.equal((await owner.request(firstPath, "POST", field)).body.outstanding, order.total);
  const cashier = clients["kasir-tanpa-nominal"];
  const warning = await cashier.request(firstPath, "POST", field);
  assert.equal(warning.status, 409);
  assert.deepEqual(warning.body, { error: "Pesanan belum lunas", code: "UNPAID_PICKUP_CONFIRMATION" });
  const { cancellation, ...orderAfterWarning } = await owner.ok(detail(order));
  assert.deepEqual(orderAfterWarning, order);
  assert.equal(cancellation.canRequest, false);
  assert.match(cancellation.unavailableReason, /memasuki proses produksi/);
  const response = await cashier.ok(firstPath, "POST", {
    ...field, confirmUnpaid: true, pickedUpAt: "1970-01-01T00:00:00Z", pickedUpRecordedBy: { name: "akun palsu" }
  });
  assert.equal(response.total, undefined);
  assert.equal(response.payments, undefined);
  const firstPickup = response.items[0];
  assert.equal(firstPickup.pickedUpBy, "Rohman <Kurir>");
  assert.equal(firstPickup.pickupSource, "PROJECT_MANAGEMENT");
  assert.notEqual(firstPickup.pickedUpAt, "1970-01-01T00:00:00Z");
  assert.equal(firstPickup.pickedUpAt, firstPickup.statusEnteredAt);
  assert.deepEqual(firstPickup.pickedUpRecordedBy, { userId: cashier.user.id, name: cashier.user.name });
  assert.equal(firstPickup.completedAt, first.completedAt);
  assert.deepEqual(response.items.map(item => item.status), ["DIAMBIL", "SELESAI", "CETAK"]);
  assert.equal(response.status, "CETAK");
  assert.equal(response.pickedUpAt, undefined);
  assert.equal((await owner.request(firstPath, "POST", { ...field, confirmUnpaid: true })).status, 409);
  assert.deepEqual(moneyFields(await owner.ok(detail(order))), moneyFields(order));

  const manager = clients["manager-status-order"];
  const next = await manager.ok(itemPath(order, second) + "/pickup", "POST", {
    ...pickup(second, "Andi"), confirmUnpaid: true
  });
  assert.equal(next.items[1].pickedUpBy, "Andi");
  assert.equal(next.items[1].pickedUpRecordedBy.name, manager.user.name);
  assert.ok(next.items[1].pickedUpAt > firstPickup.pickedUpAt);
  assert.equal(next.items[1].pickupSource, "STATUS_ORDER");
  assert.deepEqual(next.items[2].status, shirt.status);
  const afterSecond = await owner.ok("/api/bootstrap");
  assert.deepEqual(afterSecond.inventory, before.inventory);
  assert.deepEqual(afterSecond.stockMovements, before.stockMovements);

  const ready = await advance(owner, order, 2, "FINISHING", "SELESAI");
  assert.equal(ready.status, "SELESAI");
  const partial = (await owner.ok("/api/order-history?status=DIAMBIL_SEBAGIAN")).orders;
  assert.deepEqual(partial.map(row => row.id), [order.id]);
  const profile = await owner.ok(`/api/customers/${customer.id}`);
  assert.equal(profile.history.rows[0].pickupStatus, "Diambil Sebagian");
  assert.equal(profile.history.rows[0].pickupProgress, "2 dari 3 produk telah diambil");
  const report = await owner.ok("/api/reports");
  assert.equal(report.rows.find(row => row.id === order.id).status, "Diambil Sebagian");
  const picked = await owner.ok(itemPath(order, shirt) + "/pickup", "POST", {
    ...pickup(ready.items[2], "Kurir"), confirmUnpaid: true
  });
  assert.equal(picked.status, "DIAMBIL");
  assert.equal(picked.pickedUpAt, picked.items[2].pickedUpAt);
  assert.equal(picked.timeline.filter(event => event.message === "Status berubah menjadi Pesanan Diambil").length, 1);
  assert.equal((await owner.ok("/api/order-history?status=DIAMBIL_SEBAGIAN")).orders.length, 0);
  const after = await owner.ok("/api/bootstrap");
  assert.deepEqual(after.inventory, afterSecond.inventory);
  assert.deepEqual(after.stockMovements, afterSecond.stockMovements);
  assert.deepEqual(moneyFields(picked), moneyFields(ready));
  assert.deepEqual(await depositSnapshot(), depositBefore);
  const events = after.auditLogs.filter(log => log.action === "ORDER_ITEM_PICKUP");
  assert.equal(events.length, 3);
  const recorded = events.find(event => event.metadata.itemId === first.itemId);
  assert.deepEqual(recorded.metadata, {
    orderId: order.id, orderCode: order.code, itemId: first.itemId, productName: first.productName,
    quantity: first.quantity, status: "DIAMBIL", previousStatus: "SELESAI", pickedUpBy: firstPickup.pickedUpBy,
    pickedUpAt: firstPickup.pickedUpAt, pickedUpRecordedBy: firstPickup.pickedUpRecordedBy,
    pickupSource: "PROJECT_MANAGEMENT", confirmedUnpaid: true
  });
  assert.equal(recorded.userId, cashier.user.id);
  assert.equal(picked.timeline.filter(row => row.pickedUpBy).length, 3);

  let cancelled = await owner.ok("/api/orders", "POST", { customerName: "Uji Batal", phone: "081215554005", items: [printLine(1)] });
  await owner.ok(`/api/orders/${cancelled.id}/payments`, "POST", { method: "TRANSFER", amount: cancelled.total });
  await owner.ok(`/api/orders/${cancelled.id}/design-pic`, "PATCH", { designPic: "Gema" });
  cancelled = await advance(owner, cancelled, 0, "CETAK", "FINISHING", "SELESAI");
  await administrativeCancellation(owner.ok, cancelled.id, {
    requestId: "pickup-cancel", reason: "Pesanan uji dibatalkan", disposition: "REFUND", method: "TRANSFER"
  });
  const [cancelledItem] = cancelled.items;
  assert.equal((await owner.request(itemPath(cancelled, cancelledItem) + "/pickup", "POST", pickup(cancelledItem, "Nama Uji"))).status, 409);
  assert.equal((await owner.ok(detail(cancelled))).items[0].pickedUpBy, undefined);
});

test("PostgreSQL preserves pickup across server restart and rejects concurrent overwrite", {
  skip: !process.env.TEST_SECURITY_DATABASE_URL, timeout: 45_000
}, async t => {
  const root = new pg.Pool(databaseConfig(process.env.TEST_SECURITY_DATABASE_URL));
  const schema = "pickup_" + randomBytes(8).toString("hex");
  await root.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    try { await root.query(`DROP SCHEMA ${schema} CASCADE`); }
    finally { await root.end(); }
  });
  const url = new URL(process.env.TEST_SECURITY_DATABASE_URL);
  url.searchParams.set("options", "-csearch_path=" + schema);
  const databaseUrl = url.toString();
  let picked;
  await t.test("write through two server processes", async t => {
    const owner = await stockTestLogin(await startStockTestServer(t, { databaseUrl }));
    const other = await stockTestLogin(await startStockTestServer(t, { databaseUrl }));
    await owner.ok("/api/inventory/BHN-BLF", "PATCH", { change: 4, reason: "Stok uji restart" });
    let order = await owner.ok("/api/orders", "POST", { customerName: "Uji Restart", phone: "081555575400", items: [printLine(1)] });
    await owner.ok(`/api/orders/${order.id}/payments`, "POST", { method: "TRANSFER", amount: order.total });
    await owner.ok(`/api/orders/${order.id}/design-pic`, "PATCH", { designPic: "Gema" });
    order = await advance(owner, order, 0, "CETAK", "FINISHING", "SELESAI");
    const [ready] = order.items;
    const path = itemPath(order, ready) + "/pickup";
    const results = await Promise.all([
      owner.request(path, "POST", pickup(ready, "Kurir Satu")),
      other.request(path, "POST", pickup(ready, "Kurir Dua", "PROJECT_MANAGEMENT"))
    ]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    picked = results.find(result => result.status === 200).body;
    assert.equal(picked.items[0].completedAt, ready.completedAt);
    assert.equal(picked.timeline.filter(event => event.pickedUpBy).length, 1);
  });
  await t.test("read after restart", async t => {
    const owner = await stockTestLogin(await startStockTestServer(t, { databaseUrl }));
    const { cancellation, ...restarted } = await owner.ok(detail(picked));
    assert.deepEqual(restarted, picked);
    assert.equal(cancellation.canRequest, false);
    assert.match(cancellation.unavailableReason, /memasuki proses produksi/);
    assert.equal((await owner.ok("/api/bootstrap")).auditLogs.filter(event => event.action === "ORDER_ITEM_PICKUP").length, 1);
  });
});
