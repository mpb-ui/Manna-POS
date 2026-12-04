import { roleCanAdvance } from "../public/item-workflow.js";

const cancellationRequestPermissions = ['orders.cancellation.request', 'orders.cancellation.withdraw'];
const cancellationApprovalPermissions = [
  'orders.cancellation.review', 'orders.cancellation.approve', 'orders.cancellation.reject',
  'notifications.view', 'notifications.manage'
];
const cancellationApprovalRoles = new Set(['OWNER']);

export const PERMISSIONS = [
  ["pos.view", "Buka POS", "POS"],
  ["pos.create", "Buat pesanan", "POS"],
  ["pos.edit", "Edit draft pesanan", "POS"],
  ["pos.payment", "Terima pembayaran", "POS"],
  ["orders.view", "Buka Status Order dan riwayat pesanan", "Status Order"],
  ["orders.return", "Retur / tukar barang defect", "Status Order"],
  ["orders.pickup", "Selesaikan produk dan tandai pesanan Diambil", "Status Order"],
  ["orders.cancellation.request", "Ajukan pembatalan pesanan", "Status Order"],
  ["orders.cancellation.withdraw", "Tarik pengajuan pembatalan sendiri", "Status Order"],
  ["orders.cancellation.review", "Review pengajuan pembatalan", "Approval Center"],
  ["orders.cancellation.approve", "Setujui pembatalan ke Deposit", "Approval Center"],
  ["orders.cancellation.reject", "Tolak pengajuan pembatalan", "Approval Center"],
  ["notifications.view", "Lihat notifikasi pengajuan", "Notifikasi"],
  ["notifications.manage", "Kelola perangkat notifikasi", "Notifikasi"],
  ["projects.orders", "Lihat tab Order", "Project Management"],
  ["projects.waiting", "Lihat Menunggu Pembayaran", "Project Management"],
  ["projects.money", "Lihat nilai pesanan", "Project Management"],
  ["projects.assign", "Pilih dan ubah PIC", "Project Management"],
  ["projects.status", "Ubah status pekerjaan", "Project Management"],
  ["stock.view", "Lihat stok bahan", "Stok"],
  ["stock.value", "Lihat harga dan nilai stok", "Stok"],
  ["stock.adjust", "Tambah atau sesuaikan stok", "Stok"],
  ["stock.scan", "Gunakan Stock Scan untuk bahan", "Stok"],
  ["stock.scan.print", "Cetak barcode Stock Scan", "Stok"],
  ["reports.view", "Buka Laporan", "Laporan"],
  ["reports.money", "Lihat omzet dan pembayaran", "Laporan"],
  ["reports.cost", "Lihat HPP, laba, dan margin", "Laporan"],
  ["reports.export", "Download laporan", "Laporan"],
  ["reports.print", "Print laporan", "Laporan"],
  ["customers.view", "Lihat pelanggan dan saldo deposit", "Pelanggan"],
  ["customers.create", "Tambah pelanggan", "Pelanggan"],
  ["customers.edit", "Edit identitas pelanggan", "Pelanggan"],
  ["deposit.use", "Gunakan deposit untuk pembayaran", "Pelanggan"],
  ["deposit.manage", "Saldo awal, koreksi dan refund deposit", "Pelanggan"],
  ["master.view", "Buka Master Data", "Master Data"],
  ["master.products", "Kelola produk dan harga", "Master Data"],
  ["master.materials", "Kelola bahan", "Master Data"],
  ["master.finishings", "Kelola finishing", "Master Data"],
  ["master.machines", "Kelola mesin", "Master Data"],
  ["users.manage", "Kelola user dan akses", "User & Akses"],
  ["audit.view", "Lihat audit log", "User & Akses"]
].map(([id, label, group]) => ({ id, label, group }));

const ALL = PERMISSIONS.map((item) => item.id);

export const ROLE_PRESETS = {
  OWNER: { label: "Owner", permissions: ALL, reportScope: "all" },
  ADMIN: { label: "Admin", permissions: ALL.filter((id) => id !== "audit.view" && !cancellationApprovalPermissions.includes(id)), reportScope: "all" },
  CASHIER: {
    label: "Kasir",
    permissions: ["pos.view", "pos.create", "pos.edit", "pos.payment", "customers.view", "customers.create", "deposit.use", "orders.view", "orders.pickup", "orders.return", "projects.orders", "projects.waiting", "projects.money", "projects.assign", "reports.view", "reports.money", "reports.export", "reports.print", ...cancellationRequestPermissions],
    reportScope: "all"
  },
  DESIGN: {
    label: "Operator Design",
    permissions: ["projects.orders", "projects.assign", "projects.status"],
    reportScope: "own"
  },
  PRINT: {
    label: "Operator Cetak",
    permissions: ["projects.orders", "projects.status"],
    reportScope: "own"
  },
  WAREHOUSE: {
    label: "Staff Gudang",
    permissions: ["stock.view", "stock.adjust", "reports.view", "reports.export", "reports.print"],
    reportScope: "today"
  }
};

ROLE_PRESETS.MANAGER = {
  label: "Manager",
  permissions: [...new Set(["CASHIER", "DESIGN", "PRINT", "WAREHOUSE"].flatMap(role => ROLE_PRESETS[role].permissions))],
  reportScope: "all"
};

export const BRIEFING_PROFILES = ["auto", "cashier", "design", "print", "finishing", "all", "none"];
export function normalizeBriefingProfile(value) {
  if (value == null || value === "") return "auto";
  if (!BRIEFING_PROFILES.includes(value)) throw new Error("Profil briefing tidak valid");
  return value;
}

export function effectivePermissions(user) {
  if (!user) return [];
  return [...new Set(Array.isArray(user.permissions) ? user.permissions : ROLE_PRESETS[user.role]?.permissions || [])]
    .filter((id) => PERMISSIONS.some((item) => item.id === id) &&
      (!cancellationApprovalPermissions.includes(id) || cancellationApprovalRoles.has(user.role)));
}

export function migrateCancellationAccess(state) {
  if (state.cancellationAccessVersion === 1) return;
  for (const user of state.users || []) {
    if (!Array.isArray(user.permissions)) continue;
    const preset = ROLE_PRESETS[user.role]?.permissions || [];
    const before = preset.filter(id => !cancellationRequestPermissions.includes(id) && !cancellationApprovalPermissions.includes(id));
    if (before.length === user.permissions.length && before.every(id => user.permissions.includes(id))) {
      user.permissions = [...preset];
    }
  }
  state.cancellationAccessVersion = 1;
}

export function repairCancellationAccess(state) {
  // Keep a separate marker so the original migration can still read the state during rollout.
  if (state.cancellationAccessRepairVersion >= 1) return false;
  migrateCancellationAccess(state);
  for (const user of state.users || []) {
    if (user.deletedAt || user.active === false || !Array.isArray(user.permissions)) continue;
    const { permissions } = user;
    const eligibleCashier = user.role === 'CASHIER'
      && permissions.includes('orders.view') && permissions.includes('projects.money');
    const grants = user.role === 'OWNER' ? [...cancellationRequestPermissions, ...cancellationApprovalPermissions]
      : eligibleCashier ? cancellationRequestPermissions : [];
    const missing = grants.filter(permission => !permissions.includes(permission));
    if (missing.length) user.permissions = [...permissions, ...missing];
  }
  state.cancellationAccessRepairVersion = 1;
  return true;
}

export function hasPermission(user, permission) {
  return effectivePermissions(user).includes(permission);
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.role,
    roleLabel: ROLE_PRESETS[user.role]?.label || user.role,
    permissions: effectivePermissions(user),
    reportScope: user.reportScope || ROLE_PRESETS[user.role]?.reportScope || "all",
    briefingProfile: user.briefingProfile || "auto",
    active: user.active !== false,
    pinRecoveryNeeded: Boolean(user.pinRecoveryNeeded),
    lastLoginAt: user.lastLoginAt || null
  };
}

export function orderVisibleToUser(order, user) {
  if (!user) return false;
  if (hasPermission(user, "orders.view")) return true;
  if (order.status === "MENUNGGU_PEMBAYARAN") return hasPermission(user, "projects.waiting");
  return hasPermission(user, "projects.orders");
}

// Upgrade only unchanged role presets. Explicit custom permission sets stay intact.
export function migrateOrderHistoryAccess(state) {
  if (state.orderHistoryAccessVersion === 1) return;
  for (const user of state.users || []) {
    if (!["OWNER", "ADMIN", "CASHIER", "MANAGER"].includes(user.role) || !Array.isArray(user.permissions)) continue;
    const before = ROLE_PRESETS[user.role].permissions.filter(id => !id.startsWith("orders."));
    if (user.permissions.length === before.length && before.every(id => user.permissions.includes(id))) {
      user.permissions = [...ROLE_PRESETS[user.role].permissions];
    }
  }
  state.orderHistoryAccessVersion = 1;
}

export function allowedStatusForRole(role, current, target) {
  return roleCanAdvance(role, current, target);
}

export function canRequestStatus(user, target) {
  return hasPermission(user, "projects.status") ||
    user.role === "CASHIER" && target === "SELESAI" && hasPermission(user, "orders.pickup");
}

// Upgrade unchanged presets only; explicit custom access stays restricted.
export function migrateCustomerAccess(state) {
  if(state.customerAccessVersion===1)return;
  const added=["customers.view","customers.create","customers.edit","deposit.use","deposit.manage"];
  for(const user of state.users || []) {
    if(!["OWNER","ADMIN","CASHIER","MANAGER"].includes(user.role)||!Array.isArray(user.permissions))continue;
    const previous=ROLE_PRESETS[user.role].permissions.filter(id=>!added.includes(id));
    if(user.permissions.length===previous.length&&previous.every(id=>user.permissions.includes(id)))user.permissions=[...ROLE_PRESETS[user.role].permissions];
  }
  state.customerAccessVersion=1;
}

export function migrateGoodsReturnAccess(state) {
  if (state.goodsReturnAccessVersion === 1) return;
  for (const user of state.users || []) {
    const preset = ROLE_PRESETS[user.role];
    if (!preset?.permissions.includes("orders.return") || !Array.isArray(user.permissions)) continue;
    const before = preset.permissions.filter(permission => permission !== "orders.return");
    if (user.permissions.length === before.length && before.every(permission => user.permissions.includes(permission))) user.permissions = [...preset.permissions];
  }
  state.goodsReturnAccessVersion = 1;
}
