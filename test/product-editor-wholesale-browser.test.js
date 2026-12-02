import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const browserName = process.env.TEST_PRODUCT_EDITOR_BROWSER || "chromium";
const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_WHOLESALE_SCREENSHOTS;
const browserTest = { skip: browserName === "chromium" && !executablePath, timeout: 60_000 };

const standardProduct = {
  productEditorVersion: 1,
  category: "Print A3+",
  saleUnit: "lbr",
  price: 8500,
  baseCost: 3150,
  machineIds: ["mach-digital"],
  materialSources: [{ materialId: "mat-a3-concorde-cream", quantity: 1, wastePercent: 0 }]
};

async function openMasterProducts(t) {
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t, { cwd: fileURLToPath(new URL("..", import.meta.url)) });
  const owner = await stockTestLogin(base);
  const browser = await playwright[browserName].launch(browserName === "chromium" ? {
    executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
  } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const dialog = page.getByRole("dialog");
  const production = dialog.getByRole("tab", { name: "Kebutuhan Produksi" });
  const save = dialog.getByRole("button", { name: "Simpan Produk", exact: true });

  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.locator("#product-search").waitFor();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="products"]').click();

  const createFixture = (fields) => owner.ok("/api/products", "POST", { ...standardProduct, ...fields });
  const openProduct = async (product) => {
    await page.locator("#master-search").fill(product.name);
    await page.locator(`[data-edit-product="${product.id}"]`).click();
    await production.click();
  };
  const saveProduct = async (product, expectedStatus = 200) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === `/api/products/${product.id}`),
      save.click()
    ]);
    const body = await response.json();
    const payload = response.request().postDataJSON();
    assert.equal(response.status(), expectedStatus, JSON.stringify({ body, priceTiers: payload.priceTiers }));
    if (response.ok()) await dialog.waitFor({ state: "hidden" });
    return { payload, body };
  };

  return { base, owner, page, dialog, production, save, createFixture, openProduct, saveProduct };
}

const minimum = (row) => row.getByLabel("Minimum grosir", { exact: true });
const maximum = (row) => row.getByLabel("Maksimum grosir", { exact: true });
const price = (row) => row.getByLabel("Harga grosir", { exact: true });
const addTier = (scope) => scope.getByRole("button", { name: "+ Harga Grosir", exact: true });

async function verifySingleRow(scope, screenshotName) {
  const rows = scope.locator("[data-tier]");
  const metrics = await rows.evaluateAll(elements => elements.map(row => {
    const bounds = row.getBoundingClientRect();
    const controls = [...row.children].filter(control => control.getClientRects().length > 0)
      .map(control => control.getBoundingClientRect());
    const inputs = [...row.querySelectorAll("input")].filter(input => input.getClientRects().length > 0);
    const clippedInputs = inputs.flatMap(input => {
      const style = getComputedStyle(input);
      const measure = document.createElement("span");
      Object.assign(measure.style, {
        position: "absolute", visibility: "hidden", whiteSpace: "pre",
        font: style.font, fontVariantNumeric: style.fontVariantNumeric, letterSpacing: style.letterSpacing
      });
      measure.textContent = input.value || input.placeholder;
      document.body.append(measure);
      const textWidth = measure.getBoundingClientRect().width;
      measure.remove();
      const contentWidth = input.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
      return textWidth <= contentWidth ? [] : [{ field: input.getAttribute("aria-label"), text: measure.textContent, textWidth, contentWidth }];
    });
    const scrollArea = row.closest(".pe-scroll");
    return {
      singleRow: controls.every(box => Math.abs(box.y + box.height / 2 - (bounds.y + bounds.height / 2)) < 1),
      fits: controls.every((box, index) => box.left >= bounds.left - 1 && box.right <= bounds.right + 1 &&
        (index === 0 || box.left >= controls[index - 1].right - 1)) &&
        row.scrollWidth <= row.clientWidth && scrollArea.scrollWidth <= scrollArea.clientWidth,
      removeAtEnd: Math.abs(controls.at(-1).right - bounds.right) < 1,
      clippedInputs
    };
  }));
  assert.ok(metrics.length);
  for (const metric of metrics) {
    assert.deepEqual(metric, { singleRow: true, fits: true, removeAtEnd: true, clippedInputs: [] }, screenshotName);
  }
  if (screenshots) {
    await mkdir(screenshots, { recursive: true });
    await rows.first().locator("xpath=..").screenshot({ path: join(screenshots, `${screenshotName}.png`) });
  }
}

test("Grosir jumlah tetap satu baris dan mempertahankan angka ribuan serta perhitungan POS", browserTest, async t => {
  const editor = await openMasterProducts(t);
  const { base, owner, page, dialog, production, createFixture, openProduct, saveProduct } = editor;
  const tiers = [
    { min: 100, max: 999, price: 8000 },
    { min: 1000, max: 1999, price: 7500 },
    { min: 2000, max: 99999, price: 7000 },
    { min: 100000, max: null, price: 6500 }
  ];
  const stock = () => owner.ok("/api/stock-balances").then(result => result.inventory);

  await page.locator("#add-master").click();
  await production.click();
  await addTier(dialog).click();
  const draftMinimum = minimum(dialog);
  await draftMinimum.fill("2000");
  await draftMinimum.press("Tab");
  assert.equal(await draftMinimum.inputValue(), "2.000");
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await verifySingleRow(dialog, "tambah-produk-desktop");
  await dialog.getByRole("button", { name: "Batal", exact: true }).click();

  const product = await createFixture({ name: "Kertas Grosir Jumlah Uji", sku: "QA-GROSIR-JUMLAH",
    wholesaleEnabled: true, priceTiers: tiers });
  // Reload the catalog so the editor sees the fixture added via API.
  await page.reload();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="products"]').click();
  const quote = quantity => owner.ok("/api/orders/check", "POST", {
    items: [{ productId: product.id, quantity }], includeItems: true
  }).then(result => result.total);
  const stockBefore = await stock();
  assert.equal(await quote(2000), 14_000_000);
  assert.equal(await quote(100001), 650_006_500);

  await openProduct(product);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const rows = dialog.locator("[data-tier]");
  const bounds = dialog.locator("[data-tier-min], [data-tier-max]");
  const verifyBounds = async () => {
    const metrics = await bounds.evaluateAll((inputs) => inputs.map(input => {
      const rect = input.getBoundingClientRect();
      const style = getComputedStyle(input);
      const measure = document.createElement("span");
      Object.assign(measure.style, {
        position: "absolute", visibility: "hidden", whiteSpace: "pre", fontFamily: style.fontFamily,
        fontWeight: input.value ? style.fontWeight : getComputedStyle(input, "::placeholder").fontWeight,
        fontSize: style.fontSize, fontVariantNumeric: style.fontVariantNumeric, letterSpacing: style.letterSpacing
      });
      measure.textContent = input.value || input.placeholder;
      document.body.append(measure);
      const textWidth = measure.getBoundingClientRect().width;
      measure.remove();
      const contentWidth = rect.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
      return { width: rect.width, height: rect.height, type: input.type, mode: input.inputMode,
        fontSize: style.fontSize, fontWeight: style.fontWeight, numeric: style.fontVariantNumeric,
        radius: style.borderRadius, border: style.borderColor, alignsLeft: style.textAlign === "left",
        padding: [style.paddingLeft, style.paddingRight], fits: textWidth <= contentWidth };
    }));
    assert.deepEqual(metrics, Array.from({ length: 8 }, () => ({
      width: 68, height: 38, type: "text", mode: "numeric", fontSize: "14px", fontWeight: "600",
      numeric: "tabular-nums", radius: "8px", border: "rgb(215, 223, 233)", alignsLeft: true,
      padding: ["2px", "2px"], fits: true
    })));
  };
  await verifyBounds();
  await verifySingleRow(dialog, "produk-satuan-desktop");
  assert.deepEqual(await bounds.evaluateAll(inputs => inputs.map(input => input.value)),
    ["100", "999", "1.000", "1.999", "2.000", "99.999", "100.000", ""]);
  assert.equal(await maximum(rows.last()).getAttribute("placeholder"), "Maks");
  const thirdMinimum = minimum(rows.nth(2));
  if (browserName === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  for (const text of ["2.000", "2000"]) {
    if (browserName === "chromium") {
      await page.evaluate(value => navigator.clipboard.writeText(value), text);
      await thirdMinimum.press("ControlOrMeta+a");
      await thirdMinimum.press("ControlOrMeta+v");
      await page.waitForFunction(value => document.activeElement.value === value, text);
    } else {
      await thirdMinimum.fill(text);
    }
    await thirdMinimum.press("Tab");
    assert.equal(await thirdMinimum.inputValue(), "2.000");
  }
  await thirdMinimum.focus();
  await thirdMinimum.hover();
  await page.mouse.wheel(0, 100);
  await thirdMinimum.press("Tab");
  assert.equal(await thirdMinimum.inputValue(), "2.000");

  for (const text of ["abc", "-2000", "1,5", "1.5", "1e3", "2.00"]) {
    await thirdMinimum.fill(text);
    await thirdMinimum.press("Tab");
    assert.equal(await thirdMinimum.getAttribute("aria-invalid"), "true", text);
  }
  await editor.save.click();
  const error = dialog.locator(".pe-error");
  await error.waitFor();
  assert.match(await error.textContent(), /minimum grosir harus bilangan bulat/i);
  await thirdMinimum.fill("2000");

  const removal = { name: "Hapus tingkat grosir", exact: true };
  await rows.last().getByRole("button", removal).click();
  await rows.last().getByRole("button", removal).click();
  assert.equal(await rows.count(), 2);
  await addTier(dialog).click();
  assert.equal(await minimum(rows.nth(2)).inputValue(), "2.000");
  await maximum(rows.nth(2)).fill("99999");
  await price(rows.nth(2)).fill("7000");
  await addTier(dialog).click();
  assert.equal(await minimum(rows.nth(3)).inputValue(), "100.000");
  await price(rows.nth(3)).fill("6500");

  await dialog.getByRole("tab", { name: "Informasi Produk" }).click();
  await production.click();
  assert.equal(await maximum(rows.nth(2)).inputValue(), "99.999");
  await page.setViewportSize({ width: 320, height: 800 });
  await verifyBounds();
  await verifySingleRow(dialog, "produk-satuan-320px");
  await page.setViewportSize({ width: 1440, height: 900 });

  await maximum(rows.first()).fill("1.000");
  const overlap = await saveProduct(product, 400);
  assert.match(overlap.body.error, /tumpang tindih/);
  assert.equal(overlap.payload.priceTiers[0].max, 1000);
  await maximum(rows.first()).fill("999");
  const saved = await saveProduct(product);
  assert.deepEqual(saved.payload.priceTiers, tiers);
  assert.deepEqual(saved.body.priceTiers, tiers);
  assert.equal(saved.body.price, product.price);
  assert.equal(saved.body.baseCost, product.baseCost);
  assert.deepEqual(saved.body.materialSources, product.materialSources);
  assert.deepEqual(await stock(), stockBefore);
  await openProduct(product);
  assert.equal(await minimum(rows.last()).inputValue(), "100.000");
  assert.equal(await maximum(rows.last()).inputValue(), "");
  assert.equal(await quote(2000), 14_000_000);
  assert.equal(await quote(100001), 650_006_500);
});

test("Salin rentang grosir mempertahankan jumlah dan harga terpisah untuk varian dan kombinasi", browserTest, async t => {
  const { page, dialog, createFixture, openProduct, saveProduct } = await openMasterProducts(t);
  const tiers = [{ min: 2000, max: 2999, price: 15000 }, { min: 3000, max: null, price: 13500 }];
  const options = [{ id: "one", label: "1 Sisi" }, { id: "two", label: "2 Sisi" }];
  const product = await createFixture({
    name: "Varian Kertas Grosir Uji", sku: "QA-GROSIR-VARIAN", price: 17000,
    hasMaterialVariants: true, variantType: "Varian Bahan", optionType: "Sisi Cetak",
    subVariants: options, materialVariants: ["cream", "white"].map(id => ({
      id, label: id === "cream" ? "Cream" : "White", price: 17000,
      priceTiers: id === "cream" ? tiers : [], materialSources: [],
      combinations: options.map(({ id: subVariantId }) => ({
        subVariantId, price: 17000, active: true, materialSources: [],
        priceTiers: id === "cream" && subVariantId === "one" ? tiers : []
      }))
    }))
  });
  await page.reload();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="products"]').click();
  await openProduct(product);
  const source = dialog.locator('[data-price-card="cream|one"]');
  const target = dialog.locator('[data-price-card="cream|two"]');
  const copy = scope => scope.getByRole("button", { name: "Pakai jumlah grosir yang sama", exact: true }).click();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await verifySingleRow(source, "varian-dengan-opsi-desktop");
  await page.setViewportSize({ width: 320, height: 800 });
  await verifySingleRow(source, "varian-dengan-opsi-320px");
  await page.setViewportSize({ width: 1440, height: 900 });

  await copy(target);
  assert.equal(await minimum(target).first().inputValue(), "2.000");
  assert.equal(await maximum(target).first().inputValue(), "2.999");
  assert.equal(await maximum(target).last().inputValue(), "");
  assert.equal(await price(target).first().inputValue(), "");
  await price(target).first().fill("7200");
  await price(target).last().fill("6600");

  const toggleOptions = dialog.getByRole("switch", { name: "Varian memiliki opsi" });
  await toggleOptions.uncheck();
  const white = dialog.locator('[data-price-card="white"]');
  await copy(white);
  assert.equal(await minimum(white).first().inputValue(), "2.000");
  await price(white).first().fill("7100");
  await price(white).last().fill("6700");
  await verifySingleRow(white, "varian-tanpa-opsi-desktop");
  await page.setViewportSize({ width: 320, height: 800 });
  await verifySingleRow(white, "varian-tanpa-opsi-320px");
  await page.setViewportSize({ width: 1440, height: 900 });
  await toggleOptions.check();
  await dialog.getByLabel("Opsi 2", { exact: true }).fill("Cetak 2 Sisi");
  assert.equal(await price(target).first().inputValue(), "7.200");
  assert.equal(await price(source).first().inputValue(), "15.000");

  const { body } = await saveProduct(product);
  assert.deepEqual(body.materialVariants[0].combinations[0].priceTiers, tiers);
  assert.deepEqual(body.materialVariants[0].combinations[1].priceTiers,
    [{ ...tiers[0], price: 7200 }, { ...tiers[1], price: 6600 }]);
  assert.deepEqual(body.materialVariants[1].priceTiers,
    [{ ...tiers[0], price: 7100 }, { ...tiers[1], price: 6700 }]);
  assert.equal(body.subVariants[1].label, "Cetak 2 Sisi");
  await openProduct(product);
  assert.equal(await price(target).last().inputValue(), "6.600");
});

test("Grosir m² dan meter lari menjaga presisi desimal dan draft saat dasar berganti", browserTest, async t => {
  const { page, dialog, save, createFixture, openProduct, saveProduct } = await openMasterProducts(t);
  const products = await Promise.all([["area", "m²"], ["length", "m lari"]].map(([basis, saleUnit]) =>
    createFixture({ name: `Grosir Ukuran Uji ${basis}`, sku: `QA-GROSIR-${basis}`, category: "Outdoor",
      saleUnit, widths: [2], wholesaleEnabled: true, wholesaleBasis: basis,
      priceTiers: [{ min: 3.125, max: null, price: 7000 }] })));
  await page.reload();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="products"]').click();

  for (const product of products) {
    await openProduct(product);
    const basis = dialog.getByLabel("Dasar Harga Grosir");
    const min = minimum(dialog);
    const max = maximum(dialog);
    assert.equal(await min.getAttribute("type"), "number");
    assert.equal(await min.evaluate(input => getComputedStyle(input).appearance), "textfield");
    assert.equal(await max.isVisible(), false);
    assert.equal(await min.inputValue(), "3.125");
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await verifySingleRow(dialog, `${product.wholesaleBasis}-desktop`);
    await page.setViewportSize({ width: 320, height: 800 });
    await verifySingleRow(dialog, `${product.wholesaleBasis}-320px`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await min.focus();
    if (browserName === "webkit") {
      // Headless WebKit can route mouse.wheel to the modal scroller instead of this input.
      await min.dispatchEvent("wheel", { deltaY: 100 });
    } else {
      await min.hover();
      await page.mouse.wheel(0, 100);
    }
    await page.waitForFunction(() => !document.activeElement.matches("[data-tier-min]"));
    assert.equal(await min.inputValue(), "3.125");

    await basis.selectOption("quantity");
    assert.equal(await min.inputValue(), "3,125");
    await save.click();
    const error = dialog.locator(".pe-error");
    await error.waitFor();
    assert.match(await error.textContent(), /minimum grosir harus bilangan bulat/i);
    await basis.selectOption(product.wholesaleBasis);
    assert.equal(await min.inputValue(), "3.125");

    await basis.selectOption("quantity");
    await min.fill("2.000");
    await max.fill("2.999");
    await basis.selectOption(product.wholesaleBasis);
    assert.equal(await min.inputValue(), "2000");
    await basis.selectOption("quantity");
    assert.equal(await min.inputValue(), "2.000");
    assert.equal(await max.inputValue(), "2.999");

    await basis.selectOption(product.wholesaleBasis);
    await min.fill("3.1254321");
    const { payload, body } = await saveProduct(product);
    assert.deepEqual(payload.priceTiers, [{ min: 3.1254321, max: null, price: 7000 }]);
    assert.deepEqual(body.priceTiers, payload.priceTiers);
    await openProduct(product);
    assert.equal(await min.inputValue(), "3.1254321");
    await dialog.getByRole("button", { name: "Batal", exact: true }).click();
  }
});
