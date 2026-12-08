import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { printDocumentData } from "../lib/print-document.js";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_PRODUCT_INFORMATION_BROWSER || (executablePath ? "chromium" : "");
const evidence = process.env.TEST_PRODUCT_INFORMATION_SCREENSHOTS;
const baselinePath = process.env.TEST_PRODUCT_INFORMATION_BASELINE;
const voucherNote = "15 x 7cm = 12pcs\n9 x 6cm = 30pcs\n\nHarga dihitung per paket.";
const productionNote = "Potong sesuai file final.";
const specialNote = "Periksa bahan <b>White Matte</b> & ukuran 9 × 6 cm.\n\nGunakan opsi “Satu Sisi”.";
const longNote = "Gunakan panduan penawaran ini sebelum menambahkan produk.\n\n"
  + "KODEPANJANGUNTUKUJIPEMBUNGKUSANTEKSMOBILE".repeat(32)
  + "\n\nAkhir informasi produk.";
const guide = dialog => dialog.locator(".config-product-information");
const configurator = page => page.locator("dialog[open].product-config-dialog");
const close = dialog => dialog.getByRole("button", { name: "Tutup konfigurasi" }).click();

async function fixture(t, cwd) {
  const base = await startStockTestServer(t, { cwd });
  const owner = await stockTestLogin(base);
  await owner.ok("/api/categories/products", "POST", { name: "Produk Kertas" });
  const cutter = await owner.ok("/api/finishings", "POST", {
    name: "Potong Kupon Uji", code: "QA-GUIDE-CUT", type: "CUTTING", price: 1500,
    rule: "free", quantitySource: "product", categories: ["Produk Kertas"]
  });
  const create = (sku, name, settings) => owner.ok("/api/products", "POST", {
    sku, name, price: 12_000, saleUnit: "pcs", category: "Merchandise", productEditorVersion: 1,
    machineIds: ["mach-canon-copy"], ...settings
  });
  const voucher = await create("QA-GUIDE-VCH", "Kupon Voucher Satuan", {
    category: "Produk Kertas", hasMaterialVariants: true, variantType: "Varian Ukuran",
    materialVariants: [
      { id: "besar", label: "15 × 7 cm", price: 12_000, materialSources: [] },
      { id: "kecil", label: "9 × 6 cm", price: 10_000, materialSources: [], priceTiers: [{ min: 4, max: null, price: 9000 }] }
    ],
    finishingIds: [cutter.id], minimumEnabled: true, minimumQuantity: 2,
    purchaseMultiple: 2, note: voucherNote
  });
  const mug = await create("QA-GUIDE-MUG", "Mug Custom", { price: 40_000, machineIds: ["mach-mug"], note: longNote });
  const blank = await create("QA-GUIDE-EMPTY", "Gantungan Kunci Uji", { designServiceEnabled: false, note: " \t\n " });
  const retail = await create("QA-GUIDE-RETAIL", "Akrilik A4 Fixture", {
    category: "Akrilik", productKind: "MERCHANDISE", price: 35_000, machineIds: [],
    hasMaterialVariants: true, variantType: "Varian Ukuran",
    materialVariants: [
      { id: "portrait", label: "Portrait", price: 35_000, materialSources: [] },
      { id: "landscape", label: "Landscape", price: 38_000, materialSources: [] }
    ],
    note: "Pilih orientasi akrilik sesuai contoh fisik."
  });
  const { products } = await owner.ok("/api/bootstrap?view=pos");
  const updateNote = (product, note) => owner.ok("/api/products/" + product.id, "PUT", {
    ...product, finishingIds: product.finishing.map(row => row.id), note
  });
  const paper = await updateNote(products.find(row => row.a3Kind === "paper" && row.a3Side === "1S" && row.name.includes("AP150")),
    "Harga per lembar. Periksa sisi cetak sebelum menambah pesanan.");
  const sticker = await updateNote(products.find(row => row.name === "Sticker A3+ White Matte"), specialNote);
  await owner.ok("/api/users", "POST", {
    username: "qa-cashier-guide", name: "Kasir Panduan Uji", role: "CASHIER", pin: "638926", briefingProfile: "none"
  });
  const cashier = await stockTestLogin(base, "qa-cashier-guide", "638926");
  return {
    base, owner, cashier, voucher, cutter, mug, blank, retail, paper, sticker,
    outdoor: products.find(row => row.id === "fl-280-glossy"), albatros: products.find(row => row.id === "poster-albatros"),
    lfSticker: products.find(row => row.id === "lf-sticker-matte"), xBanner: products.find(row => row.id === "display-x-banner"),
    shirt: products.find(row => row.id === "dtf-sablon-kaos"), template: products.find(row => row.templateProduct)
  };
}

async function openPos(browser, base, session, errors, viewport = { width: 1440, height: 1000 }, fastRevision = false) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Makassar", locale: "id-ID" });
  await context.addCookies([{ name: "manna_session", value: session.cookie.split("=")[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(12_000);
  if (fastRevision) await page.addInitScript(() => {
    const timer = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => timer(callback, delay >= 25500 && delay <= 34500 ? 600 : delay, ...args);
  });
  await page.goto(base);
  await page.locator("#product-search").waitFor();
  return page;
}

async function openProduct(page, product) {
  assert.ok(product?.id, "Test fixture product must exist");
  await page.locator("#product-search").fill(product.name);
  await page.locator('[data-search-product="' + product.id + '"]').click();
  const dialog = configurator(page);
  await dialog.getByRole("heading", { name: product.name, exact: true }).waitFor();
  return dialog;
}

async function capture(locator, name) {
  if (evidence) await locator.screenshot({ path: join(evidence, name + ".png"), animations: "disabled" });
}

async function assertGuide(dialog, expected) {
  const panel = guide(dialog);
  await panel.waitFor();
  assert.equal(await panel.count(), 1);
  assert.equal(await panel.getByRole("heading", { name: "Informasi Produk", exact: true }).count(), 1);
  assert.equal(await panel.locator(".config-product-information-content").textContent(), expected);
  assert.equal(await panel.locator("img,svg,i,button,input,textarea,.config-step,[contenteditable],b").count(), 0);
  assert.equal(await dialog.locator("#product-note").count(), 0);
  assert.equal(await panel.evaluate(node => node.parentElement.firstElementChild === node), true);
  const steps = await dialog.locator(".config-step").allTextContents();
  assert.deepEqual(steps, steps.map((_, index) => String(index + 1)));
}

async function voucherQuote(page, data, before = false) {
  let dialog = await openProduct(page, data.voucher);
  assert.equal(await dialog.evaluate(node => node.classList.contains("print-config-dialog")), true);
  if (before) {
    assert.equal(await guide(dialog).count(), 0);
    assert.doesNotMatch(await dialog.textContent(), /Harga dihitung per paket/);
  } else {
    await assertGuide(dialog, voucherNote);
    assert.deepEqual(await guide(dialog).evaluate(panel => {
      const body = panel.parentElement;
      const top = body.previousElementSibling.getBoundingClientRect().bottom;
      const r = panel.getBoundingClientRect();
      const firstSection = body.querySelector(".config-section").getBoundingClientRect();
      const css = getComputedStyle(panel), title = getComputedStyle(panel.querySelector("h3"));
      const text = getComputedStyle(panel.querySelector("p"));
      return {
        bg: css.backgroundColor, radius: css.borderRadius, padding: css.padding, gap: css.gap, border: css.borderTopWidth,
        shadow: css.boxShadow, align: css.textAlign, titleSize: title.fontSize, titleWeight: title.fontWeight,
        titleColor: title.color, inter: title.fontFamily.includes("Inter"), textSize: text.fontSize, textWeight: text.fontWeight,
        textColor: text.color, lineHeight: text.lineHeight, whitespace: text.whiteSpace, wrap: text.overflowWrap,
        gapNext: Math.round(firstSection.top - r.bottom), underHeader: r.top >= top,
        fullWidth: Math.abs(r.width - (body.clientWidth - parseFloat(getComputedStyle(body).paddingLeft) * 2)) < 2
      };
    }), {
      bg: "rgb(233, 241, 254)", radius: "8px", padding: "12px", gap: "4px", border: "0px", shadow: "none", align: "left",
      titleSize: "12px", titleWeight: "600", titleColor: "rgb(10, 104, 244)", inter: true, textSize: "13px", textWeight: "400",
      textColor: "rgb(23, 38, 60)", lineHeight: "19.5px", whitespace: "pre-wrap", wrap: "anywhere", gapNext: 20,
      underHeader: true, fullWidth: true
    });
  }
  await capture(dialog, before ? "01-voucher-before" : "02-voucher-after");
  assert.equal(await dialog.locator("#quantity").inputValue(), "2");
  await dialog.getByText("9 × 6 cm", { exact: true }).click();
  await dialog.getByText(data.cutter.name, { exact: true }).click();
  await dialog.locator("[data-product-plus]").click();
  assert.equal(await dialog.locator("#quantity").inputValue(), "4");
  const production = dialog.locator("#production-note");
  assert.equal(await production.inputValue(), "");
  await production.fill(productionNote);
  const preview = await dialog.locator("#item-price").textContent();
  const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/orders/check"
    && r.request().method() === "POST" && r.request().postDataJSON()?.includeItems === true);
  await dialog.locator("#add-item").click();
  const quoteResponse = await response;
  assert.equal(quoteResponse.ok(), true);
  const quote = await quoteResponse.json();
  assert.doesNotMatch(JSON.stringify(quoteResponse.request().postDataJSON()), /Harga dihitung per paket/);
  assert.doesNotMatch(JSON.stringify(quote.items), /Harga dihitung per paket/);
  await dialog.waitFor({ state: "hidden" });
  const row = page.locator("[data-cart-row]").filter({ hasText: data.voucher.name });
  await row.waitFor();
  assert.match(await row.textContent(), /Potong sesuai file final/);
  assert.doesNotMatch(await row.textContent(), /Harga dihitung per paket/);
  const item = quote.items[0];
  assert.equal(item.productionNote, productionNote);
  assert.equal(item.quantity, 4);
  assert.equal(item.finishing.length, 1);
  assert.equal(Number(preview.replace(/\D/g, "")), quote.total);
  const syntheticOrder = { code: "FIXTURE-GUIDE", createdAt: "2026-01-01T04:00:00Z", total: quote.total, items: quote.items, payments: [] };
  for (const kind of ["invoice", "work-order"]) {
    assert.doesNotMatch(JSON.stringify(printDocumentData(syntheticOrder, kind)), /Harga dihitung per paket/);
  }
  const cart = await row.textContent();
  await row.locator(".cart-edit-button").click();
  dialog = configurator(page);
  await dialog.getByRole("button", { name: "Simpan Perubahan", exact: true }).waitFor();
  assert.equal(await dialog.locator("#production-note").inputValue(), productionNote);
  assert.equal(await dialog.locator("#quantity").inputValue(), "4");
  if (!before) {
    await assertGuide(dialog, voucherNote);
    await capture(dialog, "07-edit-pesanan");
  }
  await close(dialog);
  return { preview, cart, total: quote.total, unitPrice: item.unitPrice, subtotal: item.subtotal, quantity: item.quantity,
    finishingTotal: item.finishingTotal, productionNote: item.productionNote };
}

test("Informasi Produk covers POS configurations, scrolling, cart and catalog refresh", { skip: !engine, timeout: 155_000 }, async t => {
  const data = await fixture(t);
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const browser = await playwright[engine].launch(executablePath && engine === "chromium"
    ? { executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {});
  t.after(() => browser.close());
  if (evidence) await mkdir(evidence, { recursive: true });
  const errors = [];
  const staff = await openPos(browser, data.base, data.cashier, errors, undefined, true);
  const after = await voucherQuote(staff, data);
  if (baselinePath) {
    const legacy = await fixture(t, baselinePath);
    const beforePage = await openPos(browser, legacy.base, legacy.cashier, errors);
    const before = await voucherQuote(beforePage, legacy, true);
    assert.deepEqual(after, before);
    if (evidence) await writeFile(join(evidence, "voucher-transaction-comparison.json"), JSON.stringify({ before, after }, null, 2));
    await beforePage.context().close();
  }

  for (const [product, screenshot] of [
    [data.paper], [data.sticker], [data.outdoor, "03-outdoor"], [data.albatros], [data.lfSticker],
    [data.xBanner], [data.template], [data.shirt, "04-dtf"], [data.retail]
  ]) {
    const dialog = await openProduct(staff, product);
    await assertGuide(dialog, product.note);
    if (product.sheetCalculatorEnabled) assert.equal(await dialog.locator("[data-sheet-entry]").count(), 1);
    if (product.dtfShirt) {
      assert.equal(await dialog.locator("[data-shirt-quantity]").count(), 1);
      assert.match(await dialog.locator(".product-note").textContent(), /Stok mengikuti warna dan ukuran/);
    }
    if (product.templateProduct) assert.ok(await dialog.locator("[name=template-design]").count());
    if (product.id === data.outdoor.id) {
      assert.match(await guide(dialog).textContent(), /Minimum 1×1 m/);
      assert.match(await dialog.locator(".product-config").textContent(), /Lebihan/i);
    }
    if (screenshot) await capture(dialog, screenshot);
    await close(dialog);
  }

  const mobile = await openPos(browser, data.base, data.cashier, errors, { width: 390, height: 844 });
  let dialog = await openProduct(mobile, data.sticker);
  await assertGuide(dialog, specialNote);
  await capture(dialog, "05-multiline-mobile");
  await close(dialog);
  dialog = await openProduct(mobile, data.blank);
  assert.equal(await guide(dialog).count(), 0);
  assert.equal(await dialog.locator(".config-step").count(), 0);
  assert.equal(await dialog.locator(".configurator-body").evaluate(body =>
    Math.abs(body.querySelector(".config-production-note").getBoundingClientRect().top
      - (body.getBoundingClientRect().top + parseFloat(getComputedStyle(body).paddingTop))) < 2), true);
  await capture(dialog, "06-tanpa-informasi");
  await close(dialog);

  await mobile.setViewportSize({ width: 320, height: 720 });
  dialog = await openProduct(mobile, data.mug);
  await assertGuide(dialog, longNote);
  const scroll = await dialog.evaluate(node => {
    const body = node.querySelector(".configurator-body"), panel = node.querySelector(".config-product-information");
    const footer = node.querySelector(".sticky-quantity-footer");
    const start = footer.getBoundingClientRect();
    body.scrollTop = body.scrollHeight;
    return { moves: panel.getBoundingClientRect().top < body.getBoundingClientRect().top,
      footer: Math.abs(start.top - footer.getBoundingClientRect().top) < 1 && start.bottom <= window.innerHeight,
      fits: body.scrollWidth <= body.clientWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1, panelScroll: panel.scrollTop };
  });
  assert.deepEqual(scroll, { moves: true, footer: true, fits: true, panelScroll: 0 });
  await dialog.locator("[data-product-plus]").click();
  assert.equal(await dialog.locator("#quantity").inputValue(), "2");
  await close(dialog);
  await mobile.context().close();

  const ownerPage = await openPos(browser, data.base, data.owner, errors);
  await ownerPage.locator('[data-view="master"]').click();
  await ownerPage.locator("#master-search").fill(data.voucher.name);
  await ownerPage.locator('[data-edit-product="' + data.voucher.id + '"]').click();
  const form = ownerPage.locator("dialog[open] #product-form");
  const revisedNote = "Penawaran baru dari Master Data.\nTetap per paket.";
  await form.getByLabel("Informasi produk (opsional)", { exact: true }).fill(revisedNote);

  dialog = await openProduct(staff, data.voucher);
  await dialog.locator("#production-note").fill("Draf produksi masih diedit.");
  await dialog.locator("[data-product-plus]").click();
  await form.getByRole("button", { name: "Simpan Produk", exact: true }).click();
  await form.waitFor({ state: "hidden" });
  await staff.locator(".toast-card[data-state=refresh]").getByRole("button", { name: "Refresh", exact: true }).click();
  await assertGuide(dialog, voucherNote);
  assert.equal(await dialog.locator("#production-note").inputValue(), "Draf produksi masih diedit.");
  assert.equal(await dialog.locator("#quantity").inputValue(), "4");
  const refresh = staff.waitForResponse(r => new URL(r.url()).pathname === "/api/orders/check"
    && r.request().method() === "POST" && r.request().postDataJSON()?.includeCatalog === true && r.ok());
  await close(dialog);
  await refresh;
  await staff.locator(".toast-card[data-state=refresh]").waitFor({ state: "hidden" });
  dialog = await openProduct(staff, data.voucher);
  await assertGuide(dialog, revisedNote);
  assert.equal(await dialog.locator("#production-note").inputValue(), "Draf produksi masih diedit.");
  assert.equal(await dialog.locator("#quantity").inputValue(), "4");
  await close(dialog);
  assert.deepEqual(errors, []);
});
