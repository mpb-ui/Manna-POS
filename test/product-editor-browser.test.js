import assert from "node:assert/strict";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const withoutSpaces = value => value.replace(/\s/g, "");

async function assertPricedChoices(scope, inputName, choices) {
  const labels = scope.locator(`input[name="${inputName}"] + label:visible`);
  assert.deepEqual(await labels.locator("strong").allTextContents(), choices.map(([name]) => name));
  assert.deepEqual((await labels.locator("small:visible").allTextContents()).map(withoutSpaces),
    choices.map(([, price]) => price));
  const fits = await labels.evaluateAll(cards => cards.every(card => {
    const bounds = card.getBoundingClientRect();
    const name = card.querySelector("strong").getBoundingClientRect();
    const price = document.createRange();
    price.selectNodeContents(card.querySelector("small"));
    const priceBounds = price.getBoundingClientRect();
    const grid = card.closest(".chips");
    return name.bottom <= priceBounds.top && priceBounds.bottom <= bounds.bottom &&
      priceBounds.left >= bounds.left && priceBounds.right <= bounds.right && grid.scrollWidth <= grid.clientWidth;
  }));
  assert.ok(fits, "Harga harus terbaca utuh di bawah nama pada setiap kartu");
}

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
  assert.equal(await dialog.locator('input[name="material-variant"] + label small').count(), 0);
  const creamOptions = dialog.locator('[data-sub-options-for="cream"]');
  const sidePrices = [["1 Sisi", "Rp12.000"], ["2 Sisi", "Rp24.000"]];
  await assertPricedChoices(creamOptions, "sub-variant", sidePrices);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertPricedChoices(creamOptions, "sub-variant", sidePrices);
  assert.equal(await dialog.locator('input[name="material-variant"] + label small').count(), 0);
  await page.setViewportSize({ width: 1440, height: 900 });

  const itemPrice = async () => withoutSpaces(await dialog.locator("#item-price").textContent());
  assert.equal(await itemPrice(), "Rp12.000");
  await creamOptions.locator('input[name="sub-variant"][value="two"] + label').click();
  assert.equal(await itemPrice(), "Rp24.000");
  await creamOptions.locator('input[name="sub-variant"][value="one"] + label').click();
  await dialog.locator("#quantity").fill("5");
  assert.equal(await itemPrice(), "Rp50.000");
  assert.match(withoutSpaces(await dialog.locator("[data-print-wholesale]").textContent()), /HargaSatuanRp10\.000/);
  await assertPricedChoices(creamOptions, "sub-variant", sidePrices);
  await dialog.locator("#quantity").fill("2");

  const selectMaterial = id => dialog.locator(`input[name="material-variant"][value="${id}"] + label`).click();
  const selectedSide = () => dialog.locator('[data-sub-options-for]:visible input[name="sub-variant"]:checked').inputValue();
  await selectMaterial("white");
  assert.equal(await selectedSide(), "two");
  await assertPricedChoices(dialog.locator('[data-sub-options-for="white"]'), "sub-variant", [sidePrices[1]]);
  assert.equal(await itemPrice(), "Rp48.000");
  await selectMaterial("cream");
  assert.equal(await selectedSide(), "two");
  assert.match(withoutSpaces(await dialog.locator("[data-print-wholesale]").textContent()), /HargaSatuanRp24\.000/);

  const quote = await owner.ok("/api/orders/check", "POST", {
    items: [{ productId: product.id, materialVariantId: "white", subVariantId: "two", quantity: 2 }],
    includeItems: true
  });
  assert.equal(quote.total, 48000);
  assert.deepEqual(quote.items[0].materials.map(({ materialId, units }) => ({ materialId, units })),
    [{ materialId: "mat-a3-concorde-white", units: 2 }]);
});

test("Chromium memisahkan katalog A3 dan menyediakan finishing Bontak berdasarkan kategori", {
  skip: !executablePath, timeout: 60_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const { products } = await owner.ok("/api/bootstrap?view=master");
  const bontak = products.find(product => product.a3Family === "Bontak" && product.a3Kind === "sticker");
  const create = (name, code, categories) => owner.ok("/api/finishings", "POST", {
    name, code, type: "CUTTING", rule: "free", price: 5000, categories
  });
  const sticker = await create("Cutting Putus Uji", "FINA3-DCSTICKER-QA", ["Print A3+", "ATK"]);
  const paper = await create("Cutting Bentuk Uji", "FINA3-DCPAPER-QA", ["Print A3+"]);
  const both = await create("Cutting Pisau Uji", "FINA3-CUT8-QA", ["Print A3+", "Sticker A3+"]);
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const dialog = page.getByRole("dialog");
  const category = dialog.getByLabel("Kategori", { exact: true });
  const paperCatalog = page.getByRole("tab", { name: "Print A3+", exact: true });
  const stickerCatalog = page.getByRole("tab", { name: "Sticker A3+", exact: true });
  const productSelect = page.locator("#a3-product-select");
  const infoTab = dialog.getByRole("tab", { name: "Informasi Produk" });
  const productionTab = dialog.getByRole("tab", { name: "Kebutuhan Produksi" });
  const finishing = item => dialog.locator(`label:has(input[name="finishingId"][value="${item.id}"])`);
  const search = page.locator("#product-search");

  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await search.waitFor();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="finishings"]').click();
  await page.locator(`[data-edit-finishing="${sticker.id}"]`).click();
  assert.equal(await dialog.locator('[name="a3Scope"]').count(), 0);
  await dialog.getByRole("checkbox", { name: "Print A3+", exact: true }).uncheck();
  await dialog.getByRole("checkbox", { name: "Sticker A3+", exact: true }).check();
  await dialog.getByRole("button", { name: "Simpan Finishing", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  const finishingRow = page.getByRole("row").filter({ hasText: sticker.name });
  await page.locator("#filter-category").selectOption("Sticker A3+");
  await finishingRow.getByText("Sticker A3+", { exact: true }).waitFor();
  await page.locator("#filter-category").selectOption("Print A3+");
  await finishingRow.waitFor({ state: "hidden" });

  await page.locator('[data-master-tab="products"]').click();
  await page.locator("#master-search").fill(bontak.name);
  await page.locator(`[data-edit-product="${bontak.id}"]`).click();
  assert.equal(await category.inputValue(), "Sticker A3+");
  assert.equal(await dialog.locator('[name="a3Kind"]').count(), 0);
  assert.equal(await dialog.locator('[name="sheetCalculatorEnabled"]').isChecked(), true);
  await productionTab.click();
  await finishing(sticker).waitFor();
  assert.equal(await finishing(paper).count(), 0);
  await finishing(sticker).getByRole("checkbox").check();
  await finishing(both).getByRole("checkbox").check();

  await infoTab.click();
  await category.selectOption("Print A3+");
  await productionTab.click();
  await finishing(paper).waitFor();
  assert.equal(await finishing(sticker).count(), 0);
  assert.equal(await finishing(both).locator("input").isChecked(), true);

  await infoTab.click();
  await category.selectOption("Sticker A3+");
  await productionTab.click();
  assert.equal(await finishing(sticker).locator("input").isChecked(), true);
  assert.equal(await finishing(both).locator("input").isChecked(), true);
  await dialog.getByRole("button", { name: "Simpan Produk", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });

  await page.locator('[data-view="pos"]').click();
  await paperCatalog.click();
  assert.equal(await page.locator("[data-a3-kind]").count(), 0);
  assert.equal(await productSelect.locator('option[value="family:Bontak"]').count(), 0);
  await productSelect.selectOption("family:Concorde");
  await dialog.locator('[data-a3-side="2S"]').click();
  assert.equal(await dialog.locator('[data-a3-side="2S"]').getAttribute("aria-pressed"), "true");
  await dialog.locator(".detail-close").click();
  await stickerCatalog.click();
  assert.equal(await page.locator("[data-a3-kind]").count(), 0);
  assert.equal(await productSelect.locator('option[value="family:Concorde"]').count(), 0);
  await productSelect.selectOption("family:Bontak");
  await dialog.locator("#sheet-toggle").waitFor();
  await dialog.locator(".detail-close").click();
  await search.fill(bontak.name);
  await page.locator(`[data-search-product="${bontak.id}"]`).click();
  assert.equal(await stickerCatalog.getAttribute("aria-selected"), "true");
  const available = await dialog.locator("input[data-print-finish]").evaluateAll(inputs => inputs.map(input => input.value));
  assert.deepEqual(available.sort(), [...bontak.finishingIds, sticker.id, both.id].sort());
});

test("Chromium menampilkan harga setiap pilihan produk satu tingkat dan mempertahankan harga Produk Satuan", {
  skip: !executablePath, timeout: 60_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const fields = {
    productEditorVersion: 1, category: "Print A3+", saleUnit: "lbr",
    price: 12000, machineIds: ["mach-digital"], materialSources: []
  };
  const banner = await owner.ok("/api/products", "POST", {
    ...fields, name: "X-Banner 60x160", sku: "QA-XBANNER-60X160", category: "Display & Banner", saleUnit: "set", price: 175000,
    hasMaterialVariants: true, variantType: "Varian Bahan",
    materialVariants: [
      { id: "fl410", label: "FL 410", price: 175000, materialSources: [] },
      { id: "albatros", label: "Albatros", price: 185000, materialSources: [] },
      { id: "luster", label: "Luster", price: 190000, materialSources: [] },
      { id: "unavailable", label: "Bahan Nonaktif", price: 199000, active: false, materialSources: [] }
    ]
  });
  const createPaper = (sku, name, settings = {}) => owner.ok("/api/products", "POST", { ...fields, sku, name, ...settings });
  const optionsOnly = await createPaper("QA-ONLY-SIDES", "Kertas Opsi Sisi Cetak Uji", {
    hasMaterialVariants: true, variantType: "Sisi Cetak",
    materialVariants: [
      { id: "one", label: "1 Sisi", price: 12000, materialSources: [] },
      { id: "two", label: "2 Sisi", price: 24000, materialSources: [] }
    ]
  });
  const equalVariants = await createPaper("QA-EQUAL-PRICES", "Kertas Varian Harga Sama Uji", {
    hasMaterialVariants: true, variantType: "Varian Bahan",
    materialVariants: [
      { id: "cream", label: "Cream", price: 12000, materialSources: [] },
      { id: "white", label: "White", price: 12000, materialSources: [] }
    ]
  });
  const oneVariant = await createPaper("QA-ONE-VARIANT", "Kertas Satu Varian Uji", {
    hasMaterialVariants: true, variantType: "Varian Bahan",
    materialVariants: [{ id: "cream", label: "Cream", price: 12000, materialSources: [] }]
  });
  const single = await createPaper("A3-SINGLE-PRICE-QA", "Kertas Satuan Harga Uji");
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const dialog = page.getByRole("dialog");
  const search = page.locator("#product-search");
  const configure = async product => {
    await search.fill(product.name);
    await page.locator(`[data-search-product="${product.id}"]`).click();
    await dialog.waitFor();
  };
  const close = () => dialog.getByRole("button", { name: "Tutup konfigurasi", exact: true }).click();
  const select = id => dialog.locator(`input[name="material-variant"][value="${id}"] + label`).click();
  const itemPrice = async () => withoutSpaces(await dialog.locator("#item-price").textContent());

  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await search.waitFor();

  await configure(banner);
  const bannerPrices = [["FL 410", "Rp175.000"], ["Albatros", "Rp185.000"], ["Luster", "Rp190.000"]];
  await assertPricedChoices(dialog, "material-variant", bannerPrices);
  assert.equal(await itemPrice(), "Rp175.000");
  await page.setViewportSize({ width: 390, height: 844 });
  await assertPricedChoices(dialog, "material-variant", bannerPrices);
  await select("luster");
  assert.equal(await itemPrice(), "Rp190.000");
  await assertPricedChoices(dialog, "material-variant", bannerPrices);
  await page.setViewportSize({ width: 1440, height: 900 });
  await select("albatros");
  await dialog.locator("#quantity").fill("2");
  assert.equal(await itemPrice(), "Rp370.000");
  const [cartQuote] = await Promise.all([
    page.waitForResponse(response => response.ok() && new URL(response.url()).pathname === "/api/orders/check"),
    dialog.getByRole("button", { name: "+ Tambah ke Pesanan", exact: true }).click()
  ]);
  const { total, items } = await cartQuote.json();
  assert.equal(total, 370000);
  assert.equal(items[0].materialVariantId, "albatros");
  assert.equal(items[0].unitPrice, 185000);
  await dialog.waitFor({ state: "hidden" });

  await configure(optionsOnly);
  assert.equal(await dialog.getByText("Sisi Cetak *", { exact: true }).isVisible(), true);
  await assertPricedChoices(dialog, "material-variant", [["1 Sisi", "Rp12.000"], ["2 Sisi", "Rp24.000"]]);
  assert.equal(await dialog.locator("[data-sub-options-for]").count(), 0);
  await select("two");
  assert.equal(await itemPrice(), "Rp24.000");
  await close();

  await configure(equalVariants);
  await assertPricedChoices(dialog, "material-variant", [["Cream", "Rp12.000"], ["White", "Rp12.000"]]);
  await close();

  await configure(oneVariant);
  await assertPricedChoices(dialog, "material-variant", [["Cream", "Rp12.000"]]);
  await close();

  await configure(single);
  assert.match(withoutSpaces(await dialog.locator(".configurator-title p").textContent()), /Rp12\.000/);
  assert.equal(await itemPrice(), "Rp12.000");
  assert.equal(await dialog.locator('[data-variant-price], [data-sub-options-for]').count(), 0);
});
