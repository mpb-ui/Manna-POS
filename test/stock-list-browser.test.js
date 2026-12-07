import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { compareMasterNames } from "../public/master-filters.js";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const configuredBrowser = process.env.TEST_STOCK_LIST_BROWSER;
const options = { skip: !executablePath && !configuredBrowser, timeout: 100_000 };
const fixture = new URL("../scripts/stock-list-fixture.mjs", import.meta.url).href;
const refreshUrl = "**/api/data-refresh?view=stock&section=inventory";
const rowSelector = ".stock-table tbody tr[data-stock-row]";
const cyclePath = "/api/stock/inventory-cycle";
const screenshots = process.env.TEST_STOCK_LIST_SCREENSHOTS;
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });
const balanceText = stock => `${number.format(stock.quantity)} ${stock.unit}`;
const submit = page => page.locator("dialog[open] form button[type=submit]");
const skuRow = (page, sku) => page.locator(rowSelector).filter({ has: page.getByText(sku, { exact: true }) });
const byName = (scope, name) => scope.getByRole("button", { name, exact: true });

async function openStage(t) {
  const base = await startStockTestServer(t, { modules: [fixture] });
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const engine = configuredBrowser || "chromium";
  const browser = await playwright[engine].launch(engine === "chromium"
    ? { executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {});
  t.after(() => browser.close());
  const owner = await stockTestLogin(base);
  return { base, owner, browser };
}

async function openStock(page) {
  if (await page.locator("#nav-toggle").isVisible()) await page.locator("#nav-toggle").click();
  await page.locator('[data-view="stock"]').click();
  await page.locator(rowSelector).first().waitFor();
  await page.locator('#stock-movement-list:not([aria-busy="true"])').waitFor();
}

async function login(page, username = "admin", pin = "4321") {
  await page.locator("#login-username").fill(username);
  await page.locator("#login-pin").fill(pin);
  await byName(page, "Masuk").click();
  await page.locator("#app-shell").waitFor();
}

async function desktopStock(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(base);
  await login(page);
  await openStock(page);
  return { context, page };
}

async function shot(page, filename) {
  if (!screenshots) return;
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: join(screenshots, filename) });
}

async function place(row, offset = 180) {
  await row.evaluate((node, top) => window.scrollTo({ top: window.scrollY + node.getBoundingClientRect().top - top, behavior: "instant" }), offset);
  await row.page().evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return row.evaluate(node => node.getBoundingClientRect().top);
}

async function staysAt(row, expectedTop) {
  const top = await row.evaluate(node => node.getBoundingClientRect().top);
  assert.ok(Math.abs(top - expectedTop) <= 2, `row moved from ${expectedTop} to ${top}`);
}

async function countStock(page, row, quantity, reason) {
  await byName(row, "Stok Opname").click();
  const form = page.locator("#stock-count-form");
  await form.locator('[name="stockOpeningBalance"]').fill(String(quantity));
  await form.locator('[name="stockCountReason"]').fill(reason);
  return form;
}

async function saveStock(page, row) {
  const response = page.waitForResponse(value => /\/api\/inventory\//.test(value.url()) && value.request().method() !== "GET");
  await submit(page).click();
  const saved = await response;
  assert.equal(saved.status(), 200, await saved.text());
  const { stock, movement } = await saved.json();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  await row.locator(".stock-balance").getByText(balanceText(stock), { exact: false }).waitFor();
  await page.locator("#stock-movement-list").getByText(movement.reason, { exact: false }).first().waitFor();
  return stock;
}

test("247 SKU terurut, filter dan scroll bertahan saat saldo serta pengaturan stok disimpan", options, async t => {
  const { owner, browser, base } = await openStage(t);
  const { page } = await desktopStock(browser, base);
  const { inventory } = await owner.ok("/api/stock-balances");
  const ordered = inventory.toSorted((a, b) => compareMasterNames(a.productName, b.productName) || compareMasterNames(a.sku, b.sku));
  assert.equal(ordered.length, 247);
  assert.deepEqual(await page.locator(`${rowSelector} .stock-item small:first-of-type`).allTextContents(), ordered.map(row => row.sku));
  assert.equal(await page.locator("[data-stock-list-count]").textContent(), "247 SKU");
  assert.equal(await page.locator(".stock-page-controls,[data-stock-prev],[data-stock-next]").count(), 0);
  await shot(page, "02-daftar-bahan-sesudah.png");

  const stockPage = await page.locator(".stock-page").elementHandle();
  const firstRow = await page.locator(rowSelector).first().elementHandle();
  const requests = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/bootstrap" || url.pathname === "/api/data-refresh") requests.push(url.pathname);
  });
  for (const index of [0, 40, 99, 199, 246]) {
    const stock = ordered[index];
    const row = skuRow(page, stock.sku);
    const top = await place(row);
    const form = await countStock(page, row, index === 199 ? 0 : 7, `Opname sintetis SKU ke-${index + 1}`);
    if (stock.stockNeedsCount) await form.locator('[name="rollWidthCm"]').fill("110");
    if (index === 246) await shot(page, "04-opname-sku-terakhir.png");
    await saveStock(page, row);
    await staysAt(row, top);
    if (index === 199) {
      assert.ok(await row.locator(".stock-negative").isVisible());
      await row.locator(":scope.stock-row-updated").waitFor();
      if (screenshots) {
        await row.evaluate(node => node.getAnimations().forEach(animation => { animation.pause(); animation.currentTime = 100; }));
        await shot(page, "05-highlight-dan-stok-minimum.png");
        await row.evaluate(node => node.getAnimations().forEach(animation => animation.play()));
      }
    }
    if (index === 246) await shot(page, "06-saldo-sku-terakhir-dan-scroll.png");
  }
  assert.ok(await stockPage.evaluate(node => node.isConnected));
  assert.equal(await firstRow.evaluate(node => node.isConnected), false, "only the first save replaces the first row");
  assert.deepEqual(requests, Array(5).fill("/api/data-refresh"));

  const search = page.locator("#stock-search");
  const category = page.locator("#stock-category");
  await search.fill("SIMULASI");
  await category.selectOption("Kertas");
  const matching = ordered.filter(row => row.category === "Kertas" && row.productName.includes("Simulasi"));
  assert.equal(await page.locator(rowSelector).count(), matching.length);
  assert.equal(await page.locator("[data-stock-list-count]").textContent(), `${matching.length} dari 247 SKU`);
  await search.fill("bahan yang tidak ada");
  await page.getByText("Bahan tidak ditemukan.", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-stock-list-count]").textContent(), "0 dari 247 SKU");
  await search.fill("Simulasi");

  const row = skuRow(page, "SIM-0063");
  const untouched = await skuRow(page, "SIM-0066").elementHandle();
  const top = await place(row);
  for (const direction of ["in", "out"]) {
    await byName(row, "Stok Masuk / Keluar").click();
    const entry = page.locator("#stock-entry-form");
    await entry.locator(`label:has(input[value="${direction}"])`).click();
    await entry.locator('[name="change"]').fill("0.5");
    await entry.locator('[name="reason"]').fill(`Mutasi simulasi ${direction}`);
    await saveStock(page, row);
    await staysAt(row, top);
    assert.equal(await search.inputValue(), "Simulasi");
    assert.equal(await category.inputValue(), "Kertas");
  }
  assert.ok(await untouched.evaluate(node => node.isConnected));

  const countForm = await countStock(page, row, 2, "Ubah metode dan lebar roll simulasi");
  await countForm.locator("[data-configure-stock]").check();
  await countForm.locator('[name="stockMethod"]').selectOption("ROLL");
  await countForm.locator('[name="unit"]').selectOption("m²");
  await countForm.locator('[name="rollWidthCm"]').fill("152");
  await countForm.locator('[name="minStock"]').fill("3");
  const changed = await saveStock(page, row);
  await staysAt(row, top);
  assert.equal(changed.unit, "roll");
  assert.equal(await row.locator(".stock-method").textContent(), "Per Roll");
  assert.equal(await row.locator(".stock-minimum").textContent(), "3 roll");
  assert.ok(await row.getByText("Lebar 152 cm").isVisible());
  const nextForm = await countStock(page, row, 2, "Cek konfigurasi tersimpan");
  assert.equal(await nextForm.locator('[name="unit"]').inputValue(), "m²");
  assert.equal(await nextForm.locator('[name="rollWidthCm"]').inputValue(), "152");
  await byName(nextForm, "Batal").click();
});

test("saldo awal mempertahankan pencarian, kategori, anchor terdekat, dan akses per akun", options, async t => {
  const { owner, browser, base } = await openStage(t);
  await owner.ok("/api/users", "POST", { name: "Staf Gudang Simulasi", username: "gudang-simulasi", pin: "5678",
    role: "WAREHOUSE", permissions: ["stock.view"] });
  for (const action of ["activate", "reset"]) {
    const preview = await owner.ok(`${cyclePath}/preview/${action}`);
    await owner.ok(`${cyclePath}/transition/${action}`, "POST", {
      pin: "4321", phrase: "RESET STOK SAJA", requestId: randomUUID(), revision: preview.revision
    });
  }
  const { page } = await desktopStock(browser, base);
  const search = page.locator("#stock-search");
  const category = page.locator("#stock-category");
  const count = page.locator("#stock-count-filter");
  await search.fill("Simulasi");
  await category.selectOption("Kertas");
  await count.selectOption("pending");
  // Leave enough rows below the anchor to align it at the header on every platform.
  const row = skuRow(page, "SIM-0033");
  const next = skuRow(page, "SIM-0036");
  const visibleTop = await page.evaluate(() => document.querySelector(".top-navigation").offsetHeight +
    document.querySelector(".stock-table thead").offsetHeight - 2);
  const top = await place(row, visibleTop);
  assert.ok(Math.abs(top - visibleTop) <= 2);
  const previousCount = await page.locator(rowSelector).count();
  await byName(row, "Tetapkan saldo awal").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Hasil hitung fisik/).fill("3");
  await submit(page).click();
  await row.waitFor({ state: "detached" });
  await staysAt(next, top);
  assert.equal(await page.locator(rowSelector).count(), previousCount - 1);
  assert.equal(await search.inputValue(), "Simulasi");
  assert.equal(await category.inputValue(), "Kertas");
  assert.equal(await count.inputValue(), "pending");
  await shot(page, "07-filter-belum-dihitung-dan-anchor.png");
  await count.selectOption("");
  const correctionTop = await place(row);
  await byName(row, "Koreksi saldo awal").click();
  await dialog.getByLabel(/Hasil hitung fisik/).fill("4");
  await dialog.getByLabel("Alasan koreksi").fill("Koreksi simulasi saldo awal");
  await submit(page).click();
  await row.getByText("4 pcs", { exact: false }).waitFor();
  await staysAt(row, correctionTop);
  await count.selectOption("counted");
  await row.getByText("Sudah dihitung", { exact: true }).waitFor();
  await shot(page, "08-filter-sudah-dihitung.png");

  await page.reload();
  await openStock(page);
  assert.equal(await search.inputValue(), "Simulasi");
  assert.equal(await category.inputValue(), "Kertas");
  assert.equal(await count.inputValue(), "counted");
  await page.locator("#account-menu summary").click();
  await page.locator("#logout-btn").click();
  await login(page, "gudang-simulasi", "5678");
  if (!await page.locator(".stock-page").isVisible()) await openStock(page);
  assert.equal(await search.inputValue(), "");
  assert.equal(await category.inputValue(), "");
  assert.equal(await count.inputValue(), "");
  assert.equal(await page.locator(".stock-actions,[data-inventory-transition]").count(), 0);
});

test("sinkronisasi dua tab mengabaikan respons lama dan menunda refresh selama form opname terbuka", options, async t => {
  const { owner, browser, base } = await openStage(t);
  const { context, page } = await desktopStock(browser, base);
  const second = await context.newPage();
  await second.goto(base);
  await openStock(second);
  const sku = "SIM-0063";
  const row = skuRow(page, sku);
  await page.locator("#stock-search").fill("Simulasi");
  await page.locator("#stock-category").selectOption("Kertas");
  const top = await place(row);
  await page.locator("#stock-search").evaluate(input => {
    input.focus({ preventScroll: true });
    input.setSelectionRange(2, 5);
  });
  let readCaptured, release;
  const captured = new Promise(resolve => { readCaptured = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  t.after(release);
  await page.route(refreshUrl, async route => {
    const response = await route.fetch();
    readCaptured();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  await page.locator("#account-menu summary").click();
  await page.locator("#refresh-btn").click();
  await captured;
  await countStock(second, skuRow(second, sku), 24, "Opname dari tab lain");
  await saveStock(second, skuRow(second, sku));
  release();
  await row.getByText("24 pcs", { exact: true }).waitFor();
  await staysAt(row, top);
  assert.equal(await page.locator("#stock-search").inputValue(), "Simulasi");
  assert.equal(await page.locator("#stock-category").inputValue(), "Kertas");
  await shot(page, "09-sinkronisasi-tab.png");

  const form = await countStock(page, row, 88, "Draft tetap terlihat");
  await countStock(second, skuRow(second, sku), 25, "Saldo berubah saat popup terbuka");
  await saveStock(second, skuRow(second, sku));
  assert.equal(await form.locator('[name="stockOpeningBalance"]').inputValue(), "88");
  assert.equal(await row.locator(".stock-balance").textContent(), "24 pcs");
  const conflict = page.waitForResponse(response => response.url().includes(`/api/inventory/${sku}/count`));
  await submit(page).click();
  assert.equal((await conflict).status(), 409);
  await form.locator("[data-stock-form-error]").waitFor();
  assert.equal(await form.locator('[name="stockCountReason"]').inputValue(), "Draft tetap terlihat");
  await byName(form, "Batal").click();
  await row.getByText("25 pcs", { exact: true }).waitFor();
  await staysAt(row, top);

  // A different session has no storage event to share. Use revision tracking.
  await owner.ok(`/api/inventory/${sku}`, "PATCH", { change: 1, reason: "Revisi dari sesi lain", requestId: randomUUID() });
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await row.getByText("26 pcs", { exact: true }).waitFor();
  await staysAt(row, top);
});

test("refresh gagal setelah simpan dapat dimuat ulang tanpa mengirim ulang mutasi", options, async t => {
  const { browser, base } = await openStage(t);
  const { page } = await desktopStock(browser, base);
  const sku = "SIM-0063";
  const row = skuRow(page, sku);
  const top = await place(row);
  await page.route(refreshUrl, route => route.fulfill({ status: 503, json: { error: "Uji refresh" } }), { times: 1 });
  let writes = 0;
  page.on("request", request => {
    if (request.url().endsWith(`/api/inventory/${sku}/count`)) writes++;
  });
  const form = await countStock(page, row, 99, "Satu mutasi meskipun refresh gagal");
  await form.evaluate(node => { node.requestSubmit(); node.requestSubmit(); });
  await page.getByText("Saldo terbaru belum dapat dimuat.", { exact: true }).waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.notEqual(await row.locator(".stock-balance").textContent(), "99 pcs");
  assert.equal(await row.locator(":scope.stock-row-updated").count(), 0);
  await byName(page, "Muat saldo").click();
  await row.getByText("99 pcs", { exact: true }).waitFor();
  await staysAt(row, top);
  assert.equal(writes, 1);
});

test("header mengikuti scroll vertikal dan horizontal pada laptop serta mobile", options, async t => {
  const { browser, base } = await openStage(t);
  for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    const mobile = viewport.width === 390;
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(base);
    await login(page);
    await openStock(page);
    const row = skuRow(page, "SIM-0063");
    const top = await place(row);
    await page.waitForFunction(() => {
      const head = document.querySelector(".stock-table thead").getBoundingClientRect();
      const nav = document.querySelector(".top-navigation").getBoundingClientRect();
      return Math.abs(head.top - nav.bottom) <= 1;
    });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (mobile) await shot(page, "10-mobile-header-sticky.png");
    const wrap = page.locator(".stock-table-wrap");
    await wrap.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    const columnAligned = await row.evaluate(node => {
      const header = node.closest("table").querySelector("th:last-child");
      return Math.abs(header.getBoundingClientRect().right - node.lastElementChild.getBoundingClientRect().right) < 1;
    });
    assert.ok(columnAligned);
    const form = await countStock(page, row, mobile ? 41 : 31, "Opname viewport kecil");
    assert.ok(await form.isVisible());
    await saveStock(page, row);
    await staysAt(row, top);
    if (mobile) await shot(page, "11-mobile-saldo-setelah-opname.png");
    await context.close();
  }
});
