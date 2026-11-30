import assert from "node:assert/strict";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

test("kategori finishing menentukan pilihan produk dan menjaga snapshot pesanan lama", async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const master = () => owner.ok("/api/bootstrap?view=master");
  const find = async id => (await master()).allProducts.find(product => product.id === id);
  const save = (product, finishingIds) => owner.ok(`/api/products/${product.id}`, "PUT", { ...product, finishingIds });
  const create = (name, categories, fields = {}) => owner.ok("/api/finishings", "POST", {
    name, code: name.replaceAll(" ", "-"), type: "CUTTING", categories,
    price: 5000, rule: "free", ...fields
  });
  const { products } = await master();
  const bontak = products.find(product => product.a3Family === "Bontak" && product.a3Kind === "sticker");
  const paper = products.find(product => product.a3Family === "Concorde" && product.a3Side === "1S");
  const cut = await create("Cutting Putus Uji", ["Sticker A3+"]);
  const paperCut = await create("Cutting Kertas Uji", ["Print A3+"]);
  const both = await create("Cutting Pisau Bersama Uji", ["Print A3+", "Sticker A3+", "ATK"]);
  const inactive = await create("Cutting Nonaktif Uji", ["Sticker A3+"], { active: false });
  const other = await create("Cutting Luar Kategori Uji", ["LF Sticker"]);
  assert.ok(!cut.id.startsWith("fin-a3-sticker-"));

  const savedSticker = await save(bontak, [...bontak.finishingIds, cut.id, paperCut.id, both.id, inactive.id, other.id]);
  assert.deepEqual(savedSticker.finishingIds, [...bontak.finishingIds, cut.id, both.id]);
  assert.deepEqual((await save(paper, [...paper.finishingIds, cut.id, paperCut.id, both.id])).finishingIds,
    [...paper.finishingIds, paperCut.id, both.id]);
  const newSticker = await owner.ok("/api/products", "POST", {
    productEditorVersion: 1, name: "Sticker Cetak Uji", sku: "SCOPED-STICKER-QA", price: 10000, category: "Sticker A3+",
    saleUnit: "lbr", machineIds: ["mach-digital"], finishingIds: [paperCut.id, cut.id, both.id]
  });
  assert.deepEqual(newSticker.finishingIds, [cut.id, both.id]);
  const otherCategory = await owner.ok("/api/products", "POST", {
    productEditorVersion: 1, name: "Finishing Lintas Kategori Uji", sku: "SCOPED-ATK-QA", price: 10000,
    category: "ATK", saleUnit: "pcs", machineIds: ["mach-digital"], finishingIds: [cut.id, both.id]
  });
  assert.deepEqual(otherCategory.finishingIds, [both.id]);

  const items = [{ productId: bontak.id, quantity: 2, finishing: [{ id: cut.id, units: 2 }] }];
  const quote = () => owner.ok("/api/orders/check", "POST", { items, includeItems: true });
  assert.equal((await quote()).total, bontak.price * 2 + 10000);
  const order = await owner.ok("/api/orders", "POST", { customerName: "Uji Finishing Bontak", phone: "081234567891", items });
  const revise = data => owner.ok(`/api/finishings/${cut.id}`, "PUT", { ...cut, ...data });
  for (const categories of [[], ["Kategori belum ada"]]) {
    const response = await owner.request(`/api/finishings/${cut.id}`, "PUT", { ...cut, categories, price: 1 });
    assert.equal(response.status, 400);
  }
  const preserved = (await master()).finishings.find(finish => finish.id === cut.id);
  assert.deepEqual(preserved.categories, ["Sticker A3+"]);
  assert.equal(preserved.price, cut.price);

  await revise({ categories: ["Print A3+"] });
  const scopedOut = await find(bontak.id);
  assert.deepEqual(scopedOut.finishingIds, savedSticker.finishingIds);
  assert.ok(scopedOut.finishing.every(finish => finish.id !== cut.id));
  assert.equal((await quote()).total, bontak.price * 2);
  const oldOrder = await owner.ok(`/api/order-history/${order.id}`);
  assert.deepEqual(oldOrder.items, order.items);
  assert.equal(oldOrder.total, order.total);

  await revise({ categories: ["Print A3+", "Sticker A3+"] });
  assert.equal((await quote()).total, order.total);
  await owner.ok("/api/categories/products/Sticker%20A3%2B", "PUT", { name: "Cetak Stiker" });
  const renamed = await find(bontak.id);
  assert.equal(renamed.category, "Cetak Stiker");
  assert.deepEqual((await save(renamed, [cut.id, paperCut.id])).finishingIds, [cut.id]);
});
