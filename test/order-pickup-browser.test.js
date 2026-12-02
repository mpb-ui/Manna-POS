import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_PICKUP_SCREENSHOTS;

async function oldProductionFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "manna-pickup-fixture-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const module = join(directory, "old-production.mjs");
  await writeFile(module, `
    import { Store } from ${JSON.stringify(new URL("../lib/store.js", import.meta.url).href)};
    const init = Store.prototype.init;
    Store.prototype.init = async function () {
      await init.call(this);
      for (const [days, status, productName] of [[2, "SELESAI", "Print A3+ AP150"], [45, "SELESAI", "Brosur AP150"], [60, "DIAMBIL", "Kartu Nama AP260"]]) {
        const at = new Date(Date.now() - days * 86400000).toISOString();
        this.memory.orders.push({
          id: "old-" + days, code: "INV-ARSIP-" + days, status, total: 15000, paidAmount: 15000,
          customerName: "Pelanggan Arsip", phone: "081234000772", timeline: [], payments: [],
          confirmed: true, paymentConfirmed: true, createdAt: at, statusEnteredAt: at, stockCommitted: true,
          items: [{ itemId: "old-item-" + days, productName, quantity: 1, priceBasis: "unit", saleUnit: "lbr",
            status, statusEnteredAt: at, completedAt: at, stockCommitted: true }]
        });
      }
    };
  `);
  return module;
}

test("pickup from List, Kanban and Status Order uses one per-item flow on desktop and mobile", {
  skip: !executablePath, timeout: 75_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t, { modules: [await oldProductionFixture(t)] });
  const owner = await stockTestLogin(base);
  const deadlineDate = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const order = await owner.ok("/api/orders", "POST", {
    customerName: "Meruorah", phone: "081255500122", deadline: `${deadlineDate}T14:00:00+08:00`,
    items: [
      { productId: "lf-sticker-sandblast-plain", width: 1, length: 1, quantity: 15 },
      { productId: "poster-albatros", width: 0.9, length: 1, quantity: 2 },
      { productId: "display-x-banner", sizeVariantId: "albatros", quantity: 1 }
    ]
  });
  await owner.ok(`/api/orders/${order.id}/payments`, "POST", { method: "TRANSFER", amount: 500_000 });
  const [sandblast, albatros, banner] = order.items;
  const itemApi = item => `/api/orders/${order.id}/items/${item.itemId}`;
  for (const [item, pic] of [[sandblast, "Gema"], [albatros, "Qori"], [banner, "Cc/Ko"]]) {
    await owner.ok(itemApi(item) + "/design-pic", "PATCH", { designPic: pic });
    await owner.ok(itemApi(item) + "/production-details", "PATCH", {
      expectedRevision: 0, productionNote: "", driveUrl: "https://drive.google.com/drive/folders/fixture"
    });
    await owner.ok(itemApi(item) + "/status", "PATCH", { status: "CETAK" });
    if (item === banner) continue;
    for (const status of ["FINISHING", "SELESAI"]) await owner.ok(itemApi(item) + "/status", "PATCH", { status });
  }
  const expectedBalance = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(order.total - 500_000);
  await owner.ok("/api/briefing/open", "POST", {});
  await owner.ok("/api/users", "POST", {
    username: "operator-uji", name: "Operator Uji", role: "PRINT", pin: "8523", briefingProfile: "none"
  });

  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const shot = async (name, target = page) => {
    if (screenshots) await target.screenshot({ path: join(screenshots, name + ".png"), animations: "disabled" });
  };
  async function dismissNotices() {
    await page.getByRole("button", { name: "Tutup notifikasi", exact: true })
      .evaluateAll(buttons => buttons.forEach(button => button.click()));
    await page.locator(".toast-card").first().waitFor({ state: "hidden" });
  }
  async function login(page, username = "admin", pin = "4321") {
    await page.goto(base);
    await page.locator("#login-username").fill(username);
    await page.locator("#login-pin").fill(pin);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.locator("#app-shell").waitFor();
  }
  async function goTo(page, view) {
    if (await page.locator("#nav-toggle").isVisible()) await page.locator("#nav-toggle").click();
    await page.locator(`[data-view="${view}"]`).click();
  }
  async function noPageOverflow(page) {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  const row = (item, context = page) => context.locator(`[data-project-row-item="${item.itemId}"]`);
  const pick = (item, context) => row(item, context).getByRole("button", { name: "Pesanan Diambil", exact: true });
  const popup = page.getByRole("dialog", { name: "Pesanan Diambil", exact: true });
  const name = popup.getByRole("textbox", { name: "Nama Pengambil *" });
  const confirm = popup.getByRole("button", { name: "Konfirmasi Pengambilan", exact: true });
  const invoiceRow = page.locator(`[data-history-order="${order.id}"]`);

  await login(page);
  await goTo(page, "projects");
  const readyGroup = page.locator('[data-project-group="SELESAI"]');
  await readyGroup.getByText("Siap Diambil", { exact: true }).waitFor();
  await page.locator('[data-project-row-item="old-item-2"]').waitFor();
  await page.locator('[data-project-row-item="old-item-45"]').waitFor();
  assert.equal(await page.locator('[data-project-row-item="old-item-60"]').count(), 0);
  assert.equal(await pick(banner).count(), 0);
  assert.equal(await row(sandblast).locator("select[data-project-status-item]").inputValue(), "SELESAI");
  assert.equal(await row(sandblast).getByRole("link", { name: /Google Drive/ }).count(), 1);
  const desktopActions = row(sandblast).locator(".project-row-actions");
  const actionLayout = await desktopActions.evaluate(element => {
    const select = element.querySelector("select").getBoundingClientRect();
    const button = element.querySelector("button").getBoundingClientRect();
    return { gap: button.left - select.right, verticalOffset: (button.top + button.bottom - select.top - select.bottom) / 2, width: button.width };
  });
  assert.ok(actionLayout.gap >= 0, JSON.stringify(actionLayout));
  assert.ok(Math.abs(actionLayout.verticalOffset) <= 2, JSON.stringify(actionLayout));
  assert.equal(Math.round(actionLayout.width), 116);
  await noPageOverflow(page);
  await shot("01-list-siap-diambil");

  await page.locator('[data-project-view="kanban"]').click();
  await page.locator(".kanban-column.status-selesai").getByRole("heading", { name: "Siap Diambil" }).waitFor();
  await pick(sandblast).scrollIntoViewIfNeeded();
  await shot("02-kanban-siap-diambil");
  await pick(sandblast).click();
  await popup.waitFor();
  assert.equal(await name.inputValue(), "");
  assert.equal(await name.evaluate(element => document.activeElement === element), true);
  assert.equal(await confirm.isDisabled(), true);
  assert.match(await popup.innerText(), /Meruorah\s+LF Sticker Sandblast Tanpa Cetak/);
  assert.doesNotMatch(await popup.innerText(), /X-Banner/);
  await shot("03-popup-pesanan-diambil");
  await name.fill("   ");
  assert.equal(await confirm.isDisabled(), true);
  await popup.getByRole("button", { name: "Batal", exact: true }).click();
  await popup.waitFor({ state: "hidden" });
  await pick(sandblast).waitFor();

  await page.locator('[data-project-view="list"]').click();
  await page.setViewportSize({ width: 1366, height: 768 });
  await pick(sandblast).click();
  await name.fill("  Rohman  ");
  let requests = 0;
  const pickupRoute = "**" + itemApi(sandblast) + "/pickup";
  const reject = async route => {
    requests++;
    return route.fulfill({ status: 409, json: { code: "STALE_ITEM_STATUS", error: "Simulasi perubahan status" } });
  };
  await page.route(pickupRoute, reject);
  await popup.locator("form").evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await popup.locator(".project-item-feedback").getByText("Simulasi perubahan status").waitFor();
  assert.equal(requests, 1);
  assert.equal(await name.inputValue(), "  Rohman  ");
  await pick(sandblast).waitFor();
  await dismissNotices();
  await page.unroute(pickupRoute, reject);

  const unpaid = page.getByRole("dialog", { name: "Pesanan belum lunas", exact: true });
  await confirm.click();
  await unpaid.getByText(expectedBalance, { exact: false }).waitFor();
  await unpaid.getByRole("button", { name: "Cek Kembali", exact: true }).click();
  await unpaid.waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), "  Rohman  ");
  await confirm.click();
  await unpaid.getByRole("button", { name: "Ya, Pesanan Diambil", exact: true }).click();
  await popup.waitFor({ state: "hidden" });
  await row(sandblast).waitFor({ state: "detached" });
  await row(albatros).waitFor();
  await row(banner).waitFor();
  await page.getByText("Menampilkan 4 produk dari 3 pesanan", { exact: true }).waitFor();
  await page.locator(".toast-title").getByText("Pesanan berhasil ditandai diambil.", { exact: true }).waitFor();
  await dismissNotices();
  await shot("06-list-setelah-pengambilan");

  await goTo(page, "order-history");
  await invoiceRow.getByText("Proses Cetak", { exact: true }).waitFor();
  await invoiceRow.getByText("1 dari 3 produk telah diambil", { exact: true }).waitFor();
  await goTo(page, "projects");
  await row(banner).locator("select[data-project-status-item]").selectOption("SELESAI");
  await pick(banner).waitFor();
  await noPageOverflow(page);
  await goTo(page, "order-history");
  await page.locator('#history-filters select[name="status"]').selectOption("DIAMBIL_SEBAGIAN");
  await invoiceRow.getByText("Diambil Sebagian", { exact: true }).waitFor();
  await invoiceRow.click();
  await page.getByText(`${order.code} · ${order.customerName}`, { exact: true }).waitFor();
  await dismissNotices();
  await shot("05-status-order-diambil-sebagian");
  await page.getByRole("button", { name: "Detail", exact: true }).click();
  const invoice = page.locator("#order-dialog");
  const pickedItem = item => invoice.locator(`[data-detail-item="${item.itemId}"]`);
  await pickedItem(sandblast).getByText("Rohman", { exact: true }).waitFor();
  await pickedItem(albatros).getByRole("button", { name: "Pesanan Diambil", exact: true }).click();
  assert.equal(await name.inputValue(), "");
  await name.fill("Andi");
  await confirm.click();
  await unpaid.getByRole("button", { name: "Ya, Pesanan Diambil", exact: true }).click();
  await pickedItem(albatros).getByText("Andi", { exact: true }).waitFor();
  await pickedItem(sandblast).getByText(/WITA$/).waitFor();
  await pickedItem(albatros).getByText(/WITA$/).waitFor();
  assert.equal(await pickedItem(banner).getByRole("button", { name: "Pesanan Diambil", exact: true }).count(), 1);
  await dismissNotices();
  await page.setViewportSize({ width: 1366, height: 950 });
  await invoice.locator(".invoice-detail-body").evaluate(element => { element.scrollTop = 0; });
  await shot("04-detail-nama-pengambil", invoice);
  await invoice.getByRole("button", { name: "Tutup detail order", exact: true }).click();
  await invoiceRow.getByText("2 dari 3 produk telah diambil", { exact: true }).waitFor();
  await page.locator('#history-filters select[name="status"]').selectOption("");
  await page.locator('[data-history-order="old-60"]').click();
  await page.getByRole("button", { name: "Detail", exact: true }).click();
  await invoice.getByText("Tidak tercatat", { exact: true }).first().waitFor();
  await invoice.getByRole("button", { name: "Tutup detail order", exact: true }).click();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await login(mobile);
  await goTo(mobile, "projects");
  await pick(banner, mobile).waitFor();
  assert.equal(await row(sandblast, mobile).count(), 0);
  assert.equal(await row(albatros, mobile).count(), 0);
  await noPageOverflow(mobile);
  await pick(banner, mobile).tap();
  const mobilePopup = mobile.getByRole("dialog", { name: "Pesanan Diambil", exact: true });
  await mobilePopup.getByRole("textbox", { name: "Nama Pengambil *" }).waitFor();
  await noPageOverflow(mobile);
  await mobilePopup.getByRole("button", { name: "Batal", exact: true }).tap();
  await mobilePopup.waitFor({ state: "hidden" });
  await mobile.close();

  const operator = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await login(operator, "operator-uji", "8523");
  await row(banner, operator).waitFor();
  assert.equal(await operator.locator("[data-project-pickup]").count(), 0);
  await noPageOverflow(operator);
  assert.deepEqual(errors, []);
});
