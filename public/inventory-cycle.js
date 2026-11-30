export const TESTING_STOCK_BALANCE = 100000;
export const ACTUAL_STOCK_SETUP = "INITIALIZING_ACTUAL_STOCK";

export const inventoryRowKey = row => row.materialId ? `material:${row.materialId}` : row.productId ? `product:${row.productId}` : "";

export function inventoryNotice(status) {
  if (status === "TESTING") return "Inventory Testing Mode · Saldo dan indikator restock menggunakan data persediaan sementara.";
  if (status === ACTUAL_STOCK_SETUP) return "Saldo Awal Operasional · Saldo aktual sedang dihitung. Mutasi stok biasa dijeda.";
  return "";
}

export function inventoryMovementLabel(period) {
  return { TESTING: "Testing", TRANSITION: "Transisi", OPERATIONAL: "Operasional" }[period] || "";
}
