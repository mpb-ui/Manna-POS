import assert from "node:assert/strict";
import test from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const output = process.env.TEST_ORDER_TOTAL_ARTIFACTS;
const format = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const row = "[data-cart-total-row]";
const status = `${row} [role="status"]`;

test("Chromium POS rolls changed digits, retargets rapid cart changes and preserves checkout", {
  skip: !executablePath, timeout: 90_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  t.after(() => browser.close());
  if (output) await mkdir(output, { recursive: true });

  const product = async (name, sku, price, options = {}) => {
    const result = await owner.ok("/api/products", "POST", {
      name, sku, price, saleUnit: "pcs", category: "ATK", retailAtK: true, productEditorVersion: 1, ...options
    });
    await owner.ok(`/api/inventory/${sku}`, "PATCH", { change: 100, reason: "Saldo uji Total" });
    return result;
  };
  const set = await product("Paket Alat Tulis", "MOTION-SET", 275000);
  const pen = await product("Pulpen Gel", "MOTION-PEN", 15000);
  const book = await product("Buku Catatan", "MOTION-BOOK", 10000);
  const sticker = await product("Stiker Bonus", "MOTION-FREE", 1000, { discount: { enabled: true, type: "nominal", value: 1000 } });
  const tier = await product("Penggaris Grosir", "MOTION-TIER", 8000, {
    wholesaleEnabled: true, priceTiers: [{ min: 2, max: null, price: 3000 }]
  });
  const barcode = "5012345678900";
  await owner.ok("/api/pos-barcodes/register", "POST", { productId: pen.id, targetKey: '["","",""]', code: barcode });
  await owner.ok("/api/pos-barcodes/settings", "PUT", { enabled: true });
  const draft = await owner.ok("/api/orders", "POST", {
    customerName: "Pelanggan Draft Uji", phone: "081234000099", requestId: "motion-draft",
    items: [{ productId: set.id, quantity: 1, width: 1, length: 1, fileServiceId: "READY" }]
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, reducedMotion: "no-preference" });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.totalMotions = [];
    window.holdTotalMotion = true;
    Element.prototype.animate = function (keyframes, options) {
      const result = animate.call(this, keyframes, options);
      const digit = this.closest(".currency-digit");
      if (digit || this.matches("[data-cart-total-row]")) {
        if (window.holdTotalMotion) result.pause();
        window.totalMotions.push({
          animation: result, text: this.textContent, keyframes, options,
          place: digit ? Number(digit.dataset.place) : null
        });
      }
      return result;
    };
  });
  const total = value => page.waitForFunction(([selector, text]) => document.querySelector(selector)?.textContent === text, [status, format.format(value)]);
  const events = () => page.evaluate(() => window.totalMotions.map(({ animation, ...event }) => ({
    ...event, state: animation.playState
  })));
  const clear = () => page.evaluate(selector => {
    document.querySelector(selector).getAnimations({ subtree: true }).forEach(animation => animation.finish());
    window.totalMotions.length = 0;
  }, row);
  const settle = () => page.waitForFunction(selector => !document.querySelector(selector + " .currency-frame"), row);
  const category = page.locator('[data-category="atk"]');
  const pick = ({ id }) => page.locator(`[data-flat-row="${id}"] .atk-pick`).click();
  const summary = page.locator(".sticky-summary");
  const orderLine = item => summary.locator("[data-cart-row]").filter({ has: page.getByRole("button", { name: `Edit ${item.name}`, exact: true }) });
  const step = (item, selector) => orderLine(item).locator(`[data-cart-step="${selector}"]`);
  const remove = item => orderLine(item).locator("[data-remove]").click();
  const times = (button, count) => button.evaluate((element, count) => {
    for (let number = 0; number < count; number++) element.click();
  }, count);
  const shot = async filename => {
    if (output) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(output, filename) });
    }
  };

  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await total(0);
  assert.deepEqual(await events(), []);
  await page.locator('[data-view="order-history"]').click();
  await page.locator(`[data-history-order="${draft.id}"]`).click();
  await page.getByRole("button", { name: "Edit Pesanan", exact: true }).click();
  await total(275000);
  assert.deepEqual(await events(), []);
  await page.getByRole("button", { name: "Batal Edit", exact: true }).click();
  await total(0);
  assert.deepEqual(await events(), []);
  await category.click();
  await pick(set);
  await total(275000);
  await clear();
  await settle();
  const totalElement = page.locator(row);
  const oldGeometry = await totalElement.boundingBox();
  const payment = page.getByRole("button", { name: "Pembayaran", exact: true });
  const oldPayment = await payment.boundingBox();
  await page.evaluate(selector => { window.totalRow = document.querySelector(selector); }, row);
  await shot("01-total-sebelum.png");
  await pick(pen);
  await total(290000);
  assert.equal(await page.evaluate(selector => document.querySelector(selector) === window.totalRow, row), true);
  const movingGeometry = await totalElement.boundingBox();
  assert.equal(movingGeometry.height, oldGeometry.height);
  assert.equal(movingGeometry.width, oldGeometry.width);
  // Product cards can move the panel footer when their count changes. The Total
  // row's own box and the gap to the payment button stay the same during motion.
  const afterPayment = await payment.boundingBox();
  assert.equal(afterPayment.y - (await totalElement.boundingBox()).y, oldPayment.y - oldGeometry.y);
  assert.equal(await payment.isEnabled(), true);
  const first = await events();
  const rolling = first.filter(event => event.place !== null);
  assert.deepEqual(rolling.map(event => [event.place, event.text]), [[4, "7"], [4, "9"], [3, "5"], [3, "0"]]);
  assert.deepEqual(rolling.map(event => event.keyframes.map(frame => frame.transform)),
    [["translateY(0%)", "translateY(-100%)"], ["translateY(100%)", "translateY(0%)"],
      ["translateY(0%)", "translateY(-100%)"], ["translateY(100%)", "translateY(0%)"]]);
  assert.ok(rolling.every(event => event.options.duration === 200 && event.options.easing === "cubic-bezier(0.2, 0.75, 0.25, 1)" && !event.options.delay));
  assert.equal(first.filter(event => event.place === null).length, 1);
  assert.equal(first.find(event => event.place === null).options.duration, 450);
  assert.equal(first.find(event => event.place === null).keyframes[0].backgroundColor, "rgb(220 234 255 / 1)");
  assert.equal(await totalElement.locator(".animated-currency").getAttribute("aria-hidden"), "true");
  assert.match(await totalElement.locator("[data-cart-total]").evaluate(node => getComputedStyle(node).fontFamily), /Inter/);

  await page.evaluate(() => window.totalMotions.forEach(({ animation }) => { animation.currentTime = 40; }));
  assert.ok(await totalElement.locator(".currency-frame").count());
  await shot("02-total-rolling.png");
  await clear();
  await settle();
  assert.deepEqual(await totalElement.boundingBox(), movingGeometry);
  await shot("03-total-sesudah.png");

  await pick(sticker);
  await orderLine(sticker).waitFor();
  await total(290000);
  assert.deepEqual(await events(), []);
  await orderLine(pen).getByRole("button", { name: "Edit Pulpen Gel" }).click();
  await page.getByRole("button", { name: "Simpan Perubahan", exact: true }).click();
  await page.locator("#order-dialog").waitFor({ state: "hidden" });
  await total(290000);
  assert.deepEqual(await events(), []);
  await remove(pen);
  await total(275000);
  assert.equal((await events()).find(event => event.place === 4 && event.text === "9").keyframes[1].transform, "translateY(100%)");
  await clear();
  await settle();

  await pick(tier);
  await total(283000);
  await clear();
  await step(tier, "1").click();
  await total(281000);
  assert.ok((await events()).some(event => event.place !== null && event.keyframes[1].transform === "translateY(100%)"));
  await remove(tier);
  await total(275000);
  await clear();
  await settle();
  await page.locator("#product-search").pressSequentially(barcode);
  await page.locator("#product-search").press("Enter");
  await total(290000);
  await page.evaluate(() => window.totalMotions.forEach(({ animation }) => { animation.currentTime = 30; }));
  await times(step(pen, "1"), 10);
  await total(440000);
  await times(step(pen, "-1"), 6);
  await total(350000);
  await step(pen, "1").click();
  await step(pen, "-1").click();
  await total(350000);
  await pick(book);
  await total(360000);
  await remove(book);
  await total(350000);
  const active = (await events()).filter(event => event.state === "paused");
  assert.equal(active.filter(event => event.place === null).length, 1);
  assert.ok(active.some(event => event.place !== null));
  for (const place of new Set(active.map(event => event.place))) {
    if (place !== null) assert.ok(active.filter(event => event.place === place).length <= 2);
  }
  await clear();
  await settle();
  assert.equal(await totalElement.locator(".animated-currency").textContent(), format.format(350000));
  assert.equal(await totalElement.evaluate(element => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");

  await page.setViewportSize({ width: 375, height: 820 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await step(pen, "1").click();
  await total(365000);
  assert.deepEqual((await events()).map(event => event.place), [null]);
  assert.equal(await totalElement.locator(".animated-currency").textContent(), format.format(365000));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await clear();
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await step(pen, "1").click();
  await total(380000);
  assert.ok(await totalElement.locator(".currency-frame").count());
  await page.locator("#checkout-customer-name").fill("Pelanggan Uji Total");
  await page.locator("#checkout [name=phone]").fill("081234000098");
  const saved = page.waitForResponse(response => response.url() === `${base}/api/orders` && response.request().method() === "POST");
  await payment.click();
  assert.equal((await (await saved).json()).total, 380000);
  await page.getByRole("dialog").getByRole("heading", { name: "Pembayaran", exact: true }).waitFor();
  await total(0);
  assert.equal(await totalElement.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
  await page.reload();
  await total(0);
  assert.deepEqual(await events(), []);
  assert.deepEqual(errors, []);

  const cases = [
    [299000, 300000, [5, 4, 3]], [95000, 110000, [5, 4, 3]],
    [990000, 1005000, [6, 5, 4, 3]], [0, 15000, [4, 3, 2, 1]], [1500000, 1500000, []]
  ];
  const boundaries = await page.evaluate(async cases => {
    const { mountAnimatedCurrency } = await import("/animated-currency.js");
    const formatter = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
    const probe = document.createElement("span");
    probe.hidden = true;
    document.body.append(probe);
    const component = mountAnimatedCurrency(probe, { formatter });
    const result = [];
    for (const [before, after, places] of cases) {
      for (const [from, to] of [[before, after], [after, before]]) {
        component.update(from, { animate: false });
        window.totalMotions.length = 0;
        component.update(to);
        result.push({
          from, to, places,
          announced: probe.querySelector("[role=status]").textContent,
          moving: [...new Set(window.totalMotions.map(event => event.place))],
          exitDirection: window.totalMotions.filter(event => event.keyframes[0].transform === "translateY(0%)")
            .map(event => event.keyframes[1].transform)
        });
        probe.getAnimations({ subtree: true }).forEach(animation => animation.finish());
      }
    }
    component.destroy();
    probe.remove();
    return result;
  }, cases);
  for (const { from, to, places, announced, moving, exitDirection } of boundaries) {
    assert.equal(announced, format.format(to));
    assert.deepEqual(moving, places);
    assert.ok(exitDirection.every(transform => transform === `translateY(${Math.sign(from - to) * 100}%)`));
  }
});
