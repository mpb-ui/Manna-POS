import assert from "node:assert/strict";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

test("cakupan finishing Print A3+ berlaku untuk produk lama dan baru, serta menjaga pesanan yang sudah dicatat", async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const master = () => owner.ok("/api/bootstrap?view=master");
  const find = async id => (await master()).allProducts.find(product => product.id === id);
  const save = (product, finishingIds) => owner.ok(`/api/products/${product.id}`, "PUT", { ...product, finishingIds });
  const create = (name, a3Scope, fields = {}) => owner.ok("/api/finishings", "POST", {
    name, code: name.replaceAll(" ", "-"), type: "CUTTING", categories: ["Print A3+"],
    price: 5000, rule: "free", a3Scope, ...fields
  });
  const { products } = await master();
  const bontak = products.find(product => product.a3Family === "Bontak" && product.a3Kind === "sticker");
  const paper = products.find(product => product.a3Family === "Concorde" && product.a3Side === "1S");
  const cut = await create("Cutting Putus Uji", "sticker");
  const paperCut = await create("Cutting Kertas Uji", "paper");
  const both = await create("Cutting Pisau Bersama Uji", "both", { categories: ["Print A3+", "ATK"] });
  const inactive = await create("Cutting Nonaktif Uji", "sticker", { active: false });
  const legacy = await create("Cutting Lama Uji");
  assert.ok(!cut.id.startsWith("fin-a3-sticker-"));

  const savedSticker = await save(bontak, [...bontak.finishingIds, cut.id, paperCut.id, both.id, inactive.id, legacy.id]);
  assert.deepEqual(savedSticker.finishingIds, [...bontak.finishingIds, cut.id, both.id]);
  assert.deepEqual((await save(paper, [...paper.finishingIds, cut.id, paperCut.id, both.id])).finishingIds,
    [...paper.finishingIds, paperCut.id, both.id]);
  const newSticker = await owner.ok("/api/products", "POST", {
    productEditorVersion: 1, name: "Sticker Cetak Uji", sku: "SCOPED-STICKER-QA", price: 10000, category: "Print A3+",
    a3Kind: "sticker", saleUnit: "lbr", machineIds: ["mach-digital"], finishingIds: [paperCut.id, cut.id, both.id]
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
  for (const a3Scope of ["ready", "", null, ["sticker"]]) {
    const response = await owner.request(`/api/finishings/${cut.id}`, "PUT", { ...cut, a3Scope, price: 1 });
    assert.equal(response.status, 400);
  }
  const preserved = await revise({ a3Scope: undefined });
  assert.equal(preserved.a3Scope, "sticker");
  assert.equal(preserved.price, cut.price);

  await revise({ a3Scope: "paper" });
  const scopedOut = await find(bontak.id);
  assert.deepEqual(scopedOut.finishingIds, savedSticker.finishingIds);
  assert.ok(scopedOut.finishing.every(finish => finish.id !== cut.id));
  assert.equal((await quote()).total, bontak.price * 2);
  const oldOrder = await owner.ok(`/api/order-history/${order.id}`);
  assert.deepEqual(oldOrder.items, order.items);
  assert.equal(oldOrder.total, order.total);

  await revise({ a3Scope: "both" });
  assert.equal((await quote()).total, order.total);
  await owner.ok("/api/categories/products/Print%20A3%2B", "PUT", { name: "Cetak A3" });
  const renamed = await find(bontak.id);
  assert.equal(renamed.category, "Cetak A3");
  assert.deepEqual((await save(renamed, [cut.id, paperCut.id])).finishingIds, [cut.id]);
});
