import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Resolve the store in the worktree being tested, including a comparison baseline.
const { Store } = await import(pathToFileURL(resolve("lib/store.js")));
const init = Store.prototype.init;

Store.prototype.init = async function () {
  if (this.pool) throw new Error("The stock list fixture requires an in-memory test store");
  await init.call(this);
  await this.mutate(() => {});
  const size = Number(process.env.MANNA_STOCK_FIXTURE_SKUS || 247);
  const { inventory, materials } = this.memory;
  if (!Number.isSafeInteger(size) || size < inventory.length) throw new Error("Invalid stock fixture size");
  const seeded = inventory.length;
  const categories = ["Kertas", "Sticker", "Kaos Polos DTF"];
  for (let index = 1; index <= size - seeded; index++) {
    const id = `mat-sim-${index}`;
    const sku = `SIM-${String(index).padStart(4, "0")}`;
    const name = `Simulasi Bahan ${Math.ceil(index / 2)}`;
    const category = categories[index % categories.length];
    const roll = index % 5 === 0;
    const stockMethod = roll ? "ROLL" : "UNIT";
    const unit = roll ? "roll" : "pcs";
    const rollWidthCm = roll ? 152 : null;
    const stock = index % 7 ? (roll ? 12 : 12.5) : 0;
    const minStock = 3;
    materials.push({ id, sku, name, category, unit: roll ? "m²" : unit, stock, minStock, cost: 2000, active: true,
      stockMethod, stockUnit: unit, stockNeedsCount: false, rollWidthCm });
    inventory.push({ materialId: id, sku, productName: name, category, quantity: stock, minStock, unit, stockMethod,
      stockUnit: unit, stockNeedsCount: false, rollWidthCm, updatedAt: "2026-12-01T00:00:00.000Z" });
  }
};
