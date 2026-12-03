import test from "node:test";
import assert from "node:assert/strict";
import { ROLE_PRESETS, allowedStatusForRole, effectivePermissions, hasPermission, orderVisibleToUser, repairCancellationAccess } from "../lib/access.js";

function user(role, overrides = {}) {
  return { id: role.toLowerCase(), name: role, role, permissions: ROLE_PRESETS[role].permissions, ...overrides };
}

test("Staff Gudang dapat melihat laporan quantity tanpa akses nilai uang", () => {
  const warehouse = user("WAREHOUSE");
  assert.equal(hasPermission(warehouse, "reports.view"), true);
  assert.equal(hasPermission(warehouse, "reports.money"), false);
  assert.equal(hasPermission(warehouse, "reports.cost"), false);
  assert.equal(ROLE_PRESETS.WAREHOUSE.reportScope, "today");
});

test("Operator Cetak hanya mendapat Order dan perpindahan status produksi", () => {
  const printer = user("PRINT");
  assert.equal(hasPermission(printer, "projects.orders"), true);
  assert.equal(hasPermission(printer, "projects.waiting"), false);
  assert.equal(hasPermission(printer, "pos.view"), false);
  assert.equal(orderVisibleToUser({ status: "CETAK" }, printer), true);
  assert.equal(orderVisibleToUser({ status: "MENUNGGU_PEMBAYARAN" }, printer), false);
  assert.equal(allowedStatusForRole("PRINT", "CETAK", "FINISHING"), true);
  assert.equal(allowedStatusForRole("PRINT", "DESAIN", "CETAK"), false);
});

test("permission khusus user menggantikan template role", () => {
  const cashier = user("CASHIER", { permissions: ["pos.view"] });
  assert.deepEqual(effectivePermissions(cashier), ["pos.view"]);
  assert.equal(hasPermission(cashier, "pos.payment"), false);
});

test("Owner memiliki seluruh permission yang terdaftar", () => {
  assert.ok(ROLE_PRESETS.OWNER.permissions.length > ROLE_PRESETS.ADMIN.permissions.length);
  assert.equal(hasPermission(user("OWNER"), "users.manage"), true);
  assert.equal(hasPermission(user("OWNER"), "reports.cost"), true);
});

test("Koreksi akses pembatalan v1 hanya menambahkan izin relevan pada akun yang berhak", () => {
  const request = ["orders.cancellation.request", "orders.cancellation.withdraw"];
  const approval = ["orders.cancellation.review", "orders.cancellation.approve", "orders.cancellation.reject", "notifications.view", "notifications.manage"];
  const orderAccess = ["orders.view", "projects.money"];
  const owner = user("OWNER", { permissions: ["pos.view", ...orderAccess, "audit.view", "notifications.view"] });
  const cashier = user("CASHIER", { permissions: ["pos.payment", ...orderAccess, request[0]] });
  const restricted = user("CASHIER", { permissions: ["pos.view", "orders.view"] });
  const manager = user("MANAGER", { permissions: [...orderAccess, ...approval] });
  const disabled = user("OWNER", { active: false, permissions: ["pos.view"] });
  const newOwner = user("OWNER");
  const state = { cancellationAccessVersion: 1, users: [owner, cashier, restricted, manager, disabled, newOwner] };
  const before = structuredClone(state.users);

  assert.equal(repairCancellationAccess(state), true);
  assert.equal(state.cancellationAccessVersion, 1);
  assert.deepEqual(owner.permissions, [...new Set([...before[0].permissions, ...request, ...approval])]);
  assert.deepEqual(cashier.permissions, [...before[1].permissions, request[1]]);
  assert.deepEqual(state.users.slice(2), before.slice(2));
  assert.deepEqual(effectivePermissions(manager), orderAccess);

  owner.permissions = owner.permissions.filter(permission => permission !== "notifications.manage");
  const applied = structuredClone(state);
  assert.equal(repairCancellationAccess(state), false);
  assert.deepEqual(state, applied);
});
