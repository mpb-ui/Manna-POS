import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const browserConfigured = executablePath || process.env.TEST_SMART_CART_CHROMIUM === "1";
const output = process.env.TEST_SMART_CART_ARTIFACTS;
const summarySelector = ".sticky-summary > .panel-body";
const highlightSelector = "#cart-list .is-last-scanned";
const barcodeApi = "/api/pos-barcodes";
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });

async function seedCartFixtures(owner) {
  async function retail(name, sku, price, stock, configuration = {}) {
    const product = await owner.ok("/api/products", "POST", {
      productEditorVersion: 1, name, sku, price, saleUnit: "pcs", category: "ATK", retailAtK: true, ...configuration
    });
    if (stock) await owner.ok("/api/inventory/" + product.sku, "PATCH", { change: stock, reason: "Saldo uji Smart Cart" });
    return product;
  }
  async function register(product, code, targetKey = '["","",""]') {
    await owner.ok(barcodeApi + "/register", "POST", { productId: product.id, targetKey, code });
    return { ...product, code };
  }
  const names = ["Bolpen Snowman V5 Biru Uji", "Penghapus Staedtler Uji", "Spidol Snowman Hitam Uji"];
  const products = [];
  for (let index = 0; index < 50; index++) {
    const number = String(index + 1).padStart(2, "0");
    const product = await retail(names[index] ?? "Barang Uji " + number, "CART-UJI-" + number, 2000 + index * 100, 25);
    products.push(await register(product, "SMART-POS-" + number));
  }
  const unavailable = await register(await retail("Barang Uji Habis", "CART-UJI-HABIS", 1000, 0), "SMART-POS-HABIS");
  const inactive = await register(await retail("Barang Uji Nonaktif", "CART-UJI-NONAKTIF", 1000, 3), "SMART-POS-NONAKTIF");
  await owner.ok("/api/products/" + inactive.id, "PUT", { ...inactive, active: false });

  await owner.ok("/api/categories/products", "POST", { name: "Frame Foto" });
  const frame = await retail("Frame Foto Meja Uji", "CART-UJI-FRAME", 35000, 25, {
    category: "Frame Foto", productKind: "MERCHANDISE", hasMaterialVariants: true, variantType: "Varian Ukuran",
    materialVariants: [
      { id: "a5", label: "A5", price: 35000, materialSources: [] },
      { id: "a6", label: "A6", price: 29000, materialSources: [] }
    ]
  });
  const { rows } = await owner.ok(barcodeApi + "/catalog?productId=" + frame.id);
  const variants = [
    await register(frame, "SMART-FRAME-A5", rows[0].targetKey),
    await register(frame, "SMART-FRAME-A6", rows[1].targetKey)
  ];
  const manual = await retail("Notebook Catatan Produksi Uji", "CART-UJI-CATATAN", 7000, 10);
  const draft = await owner.ok("/api/orders", "POST", {
    customerName: "Pelanggan Draft Smart Cart", phone: "081200009451",
    requestId: "smart-cart-draft",
    items: [products[0], ...products.slice(2, 10), manual].map(product => ({ productId: product.id, quantity: 1, width: 1, length: 1, fileServiceId: "READY" }))
  });
  await owner.ok(barcodeApi + "/settings", "PUT", { enabled: true });
  return { products, unavailable, inactive, frame, variants, manual, draft };
}

test("POS anchors the committed cart row and retains one successful scan highlight through rapid work and checkout", {
  skip: !browserConfigured, timeout: 150_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const fixtures = await seedCartFixtures(owner);
  const { products, unavailable, inactive, frame, variants, manual, draft } = fixtures;
  const [pen, eraser, marker] = products;
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 850 }, reducedMotion: "no-preference" });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (output) await mkdir(output, { recursive: true });

  const lookupCodes = [];
  const recentApiResponses = [];
  const lookupPath = barcodeApi + "/lookup";
  page.on("response", async response => {
    const url = new URL(response.url());
    if (url.pathname !== lookupPath && url.pathname !== "/api/orders/check") return;
    const data = await response.json().catch(() => ({}));
    recentApiResponses.push({ endpoint: url.pathname, status: response.status(), code: data.code,
      message: !response.ok() ? data.error : undefined, count: data.items?.length });
  });
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === lookupPath) lookupCodes.push(url.searchParams.get("code"));
  });
  await page.addInitScript(selector => {
    const nativeScroll = Element.prototype.scrollTo;
    window.cartScrollCalls = [];
    Element.prototype.scrollTo = function (...args) {
      const settings = args[0];
      if (settings && typeof settings === "object" && this.matches(selector) && Math.abs(settings.top - this.scrollTop) > 1) {
        window.cartScrollCalls.push({ top: settings.top, behavior: settings.behavior });
      }
      return nativeScroll.apply(this, args);
    };
  }, summarySelector);

  const search = page.locator("#product-search");
  const summary = page.locator(".sticky-summary");
  const body = page.locator(summarySelector);
  const cart = summary.locator("[data-cart-row]");
  const highlight = summary.locator(highlightSelector);
  const dialog = page.getByRole("dialog");
  const row = product => cart.filter({ has: page.getByRole("button", { name: "Edit " + product.name, exact: true }) });
  const ids = () => cart.evaluateAll(cards => cards.map(card => card.dataset.cartRow));
  const itemNames = () => cart.locator("h4 button").allTextContents();
  const scrollTop = () => body.evaluate(element => element.scrollTop);
  const setScroll = top => body.evaluate((element, target) => { element.scrollTop = target; }, top);
  const viewportScroll = () => page.evaluate(() => [
    window.scrollX, window.scrollY, document.querySelector(".pos-workspace").scrollTop,
    document.querySelector("#pos-category-list").scrollTop
  ]);
  const count = n => summary.locator("[data-cart-count]").getByText(n + " item", { exact: true }).waitFor();
  const idle = () => page.locator(".sticky-summary[aria-busy=false]").waitFor();
  const shot = async filename => {
    if (output) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(output, filename), animations: "disabled" });
    }
  };
  const show = async (locator, headingOnly = false) => {
    const cardId = await locator.getAttribute("data-cart-row");
    await page.waitForFunction(({ cardId, headingOnly }) => {
      const card = document.querySelector('[data-cart-row="' + CSS.escape(cardId) + '"]');
      const panel = card.closest(".panel-body").getBoundingClientRect();
      const footer = document.querySelector(".checkout-footer").getBoundingClientRect();
      const bounds = (headingOnly ? card.querySelector(".cart-item-heading") : card).getBoundingClientRect();
      return bounds.top >= panel.top - 1 && bounds.bottom <= Math.min(panel.bottom, footer.top) + 1;
    }, { cardId, headingOnly });
  };
  const lastScan = async locator => {
    const cartId = await locator.getAttribute("data-cart-row");
    await highlight.and(page.locator('[data-cart-row="' + cartId + '"]')).waitFor({ state: "attached" });
    assert.equal(await highlight.count(), 1);
    return cartId;
  };
  async function login() {
    await page.locator("#login-username").fill("admin");
    await page.locator("#login-pin").fill("4321");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await search.waitFor();
  }
  async function hid(code) {
    await page.keyboard.type(code, { delay: 3 });
    await page.keyboard.press("Enter");
  }
  async function scan(product, target = row(product)) {
    await hid(product.code);
    try {
      await target.waitFor({ state: "attached" });
      await lastScan(target);
      await idle();
    } catch (error) {
      t.diagnostic(JSON.stringify({
        code: product.code, lastLookup: lookupCodes.at(-1),
        focus: await page.evaluate(() => document.activeElement?.id),
        feedback: await page.locator("#toast").textContent(),
        responses: recentApiResponses.slice(-5), order: await itemNames(),
        busy: await summary.getAttribute("aria-busy"), dialogs: await page.locator("dialog[open]").count()
      }));
      throw error;
    }
  }
  const focusSearch = () => search.evaluate(input => input.focus({ preventScroll: true }));
  const isSearchFocused = () => search.evaluate(input => input === document.activeElement);
  const quantity = product => row(product).locator("[data-cart-quantity]");
  const fillSearch = async product => {
    await search.fill(product.name);
    await search.press("Enter");
    await dialog.getByRole("heading", { name: product.name, exact: true }).waitFor();
  };
  const warning = pattern => page.locator("#toast").getByText(pattern).first().waitFor();

  await page.goto(base);
  await login();
  await count(0);
  assert.equal(await highlight.count(), 0);
  await focusSearch();
  await scan(pen);
  const penId = await lastScan(row(pen));
  await shot("01-scan-bolpen.png");
  await hid(pen.code);
  await hid(pen.code);
  await idle();
  await count(1);
  assert.equal(await quantity(pen).inputValue(), "3");
  assert.equal(await lastScan(row(pen)), penId);
  const style = () => row(pen).evaluate(element => {
    const css = getComputedStyle(element);
    return { background: css.backgroundColor, border: css.borderTopColor, shadow: css.boxShadow, radius: css.borderRadius };
  });
  const activeStyle = await style();
  assert.equal(activeStyle.background, "rgb(237, 244, 255)");
  assert.equal(activeStyle.border, "rgb(185, 205, 231)");
  assert.equal(activeStyle.shadow, "rgb(10, 104, 244) 2px 0px 0px 0px inset");
  assert.equal(activeStyle.radius, "8px");
  await row(pen).hover();
  assert.deepEqual(await style(), activeStyle);
  await scan(eraser);
  await shot("02-highlight-pindah-ke-penghapus.png");
  await scan(marker);
  const firstOrder = await ids();
  const firstScroll = await scrollTop();
  await page.evaluate(() => { window.cartScrollCalls.length = 0; });
  await scan(pen);
  assert.equal(await quantity(pen).inputValue(), "4");
  assert.deepEqual(await ids(), firstOrder);
  assert.equal(await scrollTop(), firstScroll);
  assert.deepEqual(await page.evaluate(() => window.cartScrollCalls), []);
  assert.equal(await isSearchFocused(), true);

  const a5 = row(frame).filter({ hasText: "A5" });
  const a6 = row(frame).filter({ hasText: "A6" });
  await scan(variants[0], a5);
  const a5Id = await lastScan(a5);
  await scan(variants[1], a6);
  assert.notEqual(await lastScan(a6), a5Id);
  await scan(variants[0], a5);
  assert.equal(await lastScan(a5), a5Id);
  assert.equal(await a5.locator("[data-cart-quantity]").inputValue(), "2");
  await a6.locator("[data-remove]").click();
  await a6.waitFor({ state: "detached" });
  assert.equal(await lastScan(a5), a5Id);
  await a5.locator("[data-remove]").click();
  await a5.waitFor({ state: "detached" });
  assert.equal(await highlight.count(), 0);
  assert.deepEqual(await ids(), firstOrder);

  await focusSearch();
  for (const product of products.slice(3, 10)) await hid(product.code);
  await count(10);
  await idle();
  await lastScan(row(products[9]));
  await show(row(products[9]));
  await shot("03-anchor-sepuluh-produk.png");

  // Hold the first quote while the keyboard wedge continues delivering scans.
  await page.route("**/api/orders/check", async route => {
    await setTimeout(220);
    await route.continue();
  }, { times: 1 });
  const beforeBurst = lookupCodes.length;
  const burst = products.slice(10, 20).map(product => product.code);
  burst.splice(3, 0, pen.code, "99999999");
  const beforeViewport = await viewportScroll();
  for (const code of burst) await hid(code);
  await count(20);
  await idle();
  await lastScan(row(products[19]));
  await show(row(products[19]));
  assert.deepEqual(lookupCodes.slice(beforeBurst), burst);
  assert.deepEqual(await viewportScroll(), beforeViewport);
  assert.equal(await quantity(pen).inputValue(), "5");
  assert.deepEqual(await itemNames(), products.slice(0, 20).map(product => product.name));
  assert.equal(await isSearchFocused(), true);
  const expectedTotal = products.slice(0, 20).reduce((sum, product) => sum + product.price, pen.price * 4);
  await summary.getByRole("status").filter({ hasText: rupiah.format(expectedTotal) }).first().waitFor();

  const orderAtTwenty = await ids();
  await scan(pen);
  await show(row(pen));
  assert.equal(await quantity(pen).inputValue(), "6");
  assert.deepEqual(await ids(), orderAtTwenty);
  await page.waitForFunction(selector => document.querySelector(selector).scrollTop < 12, summarySelector);
  await shot("04-scan-ulang-urutan-tetap.png");

  // Failure cannot move an already hidden previous highlight into the viewport.
  await setScroll(450);
  const keptScroll = await scrollTop();
  const keptRows = await ids();
  await hid(unavailable.code);
  await warning(/Stok .* tidak cukup/i);
  await idle();
  assert.equal(await scrollTop(), keptScroll);
  assert.deepEqual(await ids(), keptRows);
  assert.equal(await lastScan(row(pen)), penId);
  await hid(inactive.code);
  await warning(/Produk barcode sudah nonaktif/);
  await idle();
  assert.equal(await scrollTop(), keptScroll);
  assert.equal(await lastScan(row(pen)), penId);
  await page.route("**/api/pos-barcodes/lookup?*", route => route.abort("failed"), { times: 1 });
  await hid(eraser.code);
  await warning("Gagal memproses barcode");
  await idle();
  assert.equal(await scrollTop(), keptScroll);
  assert.equal(await lastScan(row(pen)), penId);

  await owner.ok("/api/products/" + eraser.id, "PUT", { ...eraser, price: eraser.price + 500 });
  await hid(marker.code);
  await warning(/Harga atau konfigurasi produk berubah/);
  await idle();
  assert.equal(await scrollTop(), keptScroll);
  assert.equal(await lastScan(row(pen)), penId);
  await page.locator("#account-menu summary").click();
  await page.locator("#refresh-btn").click();
  await page.getByRole("button", { name: "Perbarui Harga", exact: true }).click();
  await idle();
  assert.equal(await scrollTop(), keptScroll);
  assert.equal(await lastScan(row(pen)), penId);
  assert.deepEqual(await ids(), keptRows);
  const closeToasts = page.locator("#toast").getByRole("button", { name: "Tutup notifikasi" });
  await closeToasts.evaluateAll(buttons => buttons.forEach(button => button.click()));

  await focusSearch();
  for (const segment of [products.slice(20, 30), products.slice(30, 40), products.slice(40, 50)]) {
    for (const product of segment) await hid(product.code);
    await lastScan(row(segment.at(-1)));
    await idle();
  }
  await count(50);
  const lastProduct = products[49];
  const lastProductId = await lastScan(row(lastProduct));
  await show(row(lastProduct));
  assert.deepEqual(await itemNames(), products.map(product => product.name));
  const footer = summary.locator(".checkout-footer");
  const footerOffset = () => footer.evaluate(element =>
    element.closest(".panel-body").getBoundingClientRect().bottom - element.getBoundingClientRect().bottom);
  const footerOffsetBefore = await footerOffset();
  await page.waitForFunction(id => {
    const bottom = document.querySelector('[data-cart-row="' + CSS.escape(id) + '"]').getBoundingClientRect().bottom;
    return document.querySelector(".checkout-footer").getBoundingClientRect().top - bottom >= 11;
  }, lastProductId);
  await shot("05-anchor-lima-puluh-produk.png");

  await page.locator('[data-category="atk"]').click();
  const flat = page.locator('[data-flat-row="' + lastProduct.id + '"]');
  await setScroll(0);
  await flat.locator('[data-flat-qty="1"]').evaluate(button => button.click());
  await idle();
  await show(row(lastProduct));
  assert.equal(await quantity(lastProduct).inputValue(), "2");
  await setScroll(100);
  await flat.locator('[data-flat-qty="-1"]').evaluate(button => button.click());
  await idle();
  assert.equal(await quantity(lastProduct).inputValue(), "1");
  assert.equal(await scrollTop(), 100);
  assert.equal(await lastScan(row(lastProduct)), lastProductId);

  await setScroll(0);
  await fillSearch(lastProduct);
  await dialog.locator("#add-item").click();
  await dialog.waitFor({ state: "hidden" });
  await idle();
  await show(row(lastProduct));
  await count(50);
  assert.equal(await quantity(lastProduct).inputValue(), "2");
  assert.equal(await lastScan(row(lastProduct)), lastProductId);
  assert.ok(Math.abs((await footerOffset()) - footerOffsetBefore) < 2);

  await setScroll(0);
  await fillSearch(manual);
  await dialog.locator("#add-item").click();
  await dialog.waitFor({ state: "hidden" });
  await idle();
  await count(51);
  await show(row(manual));
  assert.equal(await lastScan(row(lastProduct)), lastProductId);
  await shot("06-anchor-setelah-konfigurator.png");

  // Direct +/- and editing preserve the scroll chosen by the cashier.
  await row(manual).locator('[data-cart-step="1"]').click();
  await idle();
  const editScroll = await scrollTop();
  await row(manual).getByRole("button", { name: "Edit " + manual.name }).click();
  await dialog.locator("#add-item").click();
  await dialog.waitFor({ state: "hidden" });
  await idle();
  assert.ok(Math.abs((await scrollTop()) - editScroll) < 2);
  assert.equal(await lastScan(row(lastProduct)), lastProductId);

  // Use a tall note and tax footer on the same mobile layout cashiers see.
  await page.setViewportSize({ width: 390, height: 700 });
  await summary.evaluate(element => element.scrollIntoView({ block: "start" }));
  await footer.locator("[data-tax-add]").click();
  await footer.locator('[name="taxRate"]').fill("2");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setScroll(0);
  await fillSearch(manual);
  const notes = dialog.locator("#production-note");
  await notes.fill("Catatan produksi uji, jangan dilipat. ".repeat(50));
  await setScroll(0);
  const viewportBeforeAddition = await viewportScroll();
  await page.evaluate(() => { window.cartScrollCalls.length = 0; });
  await dialog.locator("#add-item").click();
  await dialog.waitFor({ state: "hidden" });
  await idle();
  const longRow = row(manual).filter({ has: page.locator(".cart-production-note") });
  await count(52);
  await show(longRow, true);
  assert.deepEqual(await viewportScroll(), viewportBeforeAddition);
  assert.equal(await lastScan(row(lastProduct)), lastProductId);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const knownScrolls = await page.evaluate(() => window.cartScrollCalls);
  assert.equal(knownScrolls.at(-1)?.behavior, "instant");
  assert.ok((await longRow.boundingBox()).height > (await body.boundingBox()).height - (await footer.boundingBox()).height);
  await shot("07-mobile-catatan-panjang-gross-up.png");
  await setScroll(0);
  assert.equal(await scrollTop(), 0, "The cashier can still scroll away from the last anchor");

  await page.setViewportSize({ width: 1440, height: 850 });
  await page.locator('[data-view="order-history"]').click();
  await page.locator('[data-history-order="' + draft.id + '"]').click();
  await page.getByRole("button", { name: "Edit Pesanan", exact: true }).click();
  await count(10);
  assert.equal(await highlight.count(), 0);
  // Opening the saved customer can focus its field once its balance loads.
  if (draft.customerId) {
    await page.waitForFunction(() => document.activeElement?.id === "checkout-customer-name");
  }
  await focusSearch();
  await scan(products[10]);
  await show(row(products[10]));
  assert.equal(await footer.locator("#cancel-edit").isVisible(), true);
  await shot("08-anchor-saat-edit-draft.png");
  await scan(pen);
  await show(row(pen));
  assert.equal(await quantity(pen).inputValue(), "2");
  await page.locator("#cancel-edit").click();
  await count(0);
  assert.equal(await highlight.count(), 0);

  await focusSearch();
  await scan(eraser);
  await page.locator("#checkout-customer-name").fill("Kasir Uji Smart Cart");
  await page.locator('#checkout [name="phone"]').fill("081200009452");
  await page.getByRole("button", { name: "Simpan Draft", exact: true }).click();
  await warning("Pesanan berhasil disimpan");
  await page.locator('[data-view="pos"]').click();
  await count(0);
  assert.equal(await highlight.count(), 0);

  await focusSearch();
  await scan(marker);
  await page.locator("#account-menu summary").click();
  await page.locator("#logout-btn").click();
  await login();
  await count(0);
  assert.equal(await highlight.count(), 0);
  assert.deepEqual(errors, []);
});
