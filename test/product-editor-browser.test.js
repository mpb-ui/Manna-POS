import assert from "node:assert/strict";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;

test("Chromium menyimpan perubahan nama Varian Bahan dan membacanya kembali di Edit Produk serta POS", {
  skip: !executablePath, timeout: 60_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const options = [{ id: "one", label: "1 Sisi" }, { id: "two", label: "2 Sisi" }];
  const product = await owner.ok("/api/products", "POST", {
    productEditorVersion: 1,
    name: "Print A3 Concorde",
    sku: "A3-CONCORDE-VARIANT-QA",
    category: "Print A3+",
    a3Kind: "paper",
    saleUnit: "lbr",
    price: 12000,
    machineIds: ["mach-digital"],
    hasMaterialVariants: true,
    variantType: "Varian Bahan",
    optionType: "Sisi Cetak",
    subVariants: options,
    materialVariants: ["cream", "white"].map((id, index) => ({
      id,
      label: options[index].label,
      price: 12000,
      materialSources: [],
      combinations: options.map(({ id: subVariantId }, side) => ({
        subVariantId,
        price: side ? 24000 : 12000,
        baseCost: side ? 5000 : 3500,
        active: id === "cream" || side === 1,
        priceTiers: side ? [] : [{ min: 5, max: null, price: 10000 }],
        materialSources: [{ materialId: `mat-a3-concorde-${id}`, quantity: 1 }]
      }))
    }))
  });

  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const dialog = page.getByRole("dialog");
  const search = page.locator("#product-search");
  const editProduction = async () => {
    await page.locator(`[data-edit-product="${product.id}"]`).click();
    await dialog.getByRole("tab", { name: "Kebutuhan Produksi" }).click();
  };
  const variantInput = number => dialog.getByRole("textbox", { name: `Varian ${number}`, exact: true });
  const names = ["Cream", "White"];

  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await search.waitFor();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="products"]').click();
  await page.locator("#master-search").fill(product.name);
  await editProduction();
  for (const [index, name] of names.entries()) {
    assert.equal(await variantInput(index + 1).inputValue(), options[index].label);
    await variantInput(index + 1).fill(name);
  }

  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === `/api/products/${product.id}`),
    dialog.getByRole("button", { name: "Simpan Produk", exact: true }).click()
  ]);
  const saved = await response.json();
  assert.ok(response.ok(), JSON.stringify(saved));
  assert.deepEqual(saved.materialVariants.map(variant => variant.label), names);
  assert.deepEqual(saved.subVariants, options);
  assert.deepEqual(saved.materialVariants.map(({ id, combinations }) => ({ id, combinations })),
    product.materialVariants.map(({ id, combinations }) => ({ id, combinations })));
  await dialog.waitFor({ state: "hidden" });

  await editProduction();
  for (const [index, name] of names.entries()) {
    assert.equal(await variantInput(index + 1).inputValue(), name);
    assert.equal(await dialog.getByRole("textbox", { name: `Opsi ${index + 1}`, exact: true }).inputValue(), options[index].label);
  }
  await dialog.getByRole("button", { name: "Batal", exact: true }).click();
  await page.locator('[data-view="pos"]').click();
  await search.fill(product.name);
  await page.locator(`[data-search-product="${product.id}"]`).click();
  assert.deepEqual(await dialog.locator('input[name="material-variant"] + label strong').allTextContents(), names);
  const sides = dialog.locator('[data-sub-options-for="cream"] input[name="sub-variant"] + label strong');
  assert.deepEqual(await sides.allTextContents(), options.map(option => option.label));
  await dialog.locator('input[name="material-variant"][value="white"] + label').click();
  assert.deepEqual(await dialog.locator('[data-sub-options-for="white"]:visible input[name="sub-variant"] + label strong').allTextContents(), ["2 Sisi"]);

  const quote = await owner.ok("/api/orders/check", "POST", {
    items: [{ productId: product.id, materialVariantId: "white", subVariantId: "two", quantity: 2 }],
    includeItems: true
  });
  assert.equal(quote.total, 48000);
  assert.deepEqual(quote.items[0].materials.map(({ materialId, units }) => ({ materialId, units })),
    [{ materialId: "mat-a3-concorde-white", units: 2 }]);
});
