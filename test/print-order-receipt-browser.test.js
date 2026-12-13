import { administrativeCancellation } from './helpers/administrative-cancellation.js';
import assert from "node:assert/strict";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const money = amount => rupiah.format(amount).replace(/\s/g, "");

async function exercise(t, base) {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const owner = await stockTestLogin(base);
  const { pics } = await owner.ok("/api/bootstrap?view=master");
  if (!pics.some(pic => pic.name === "Gema")) await owner.ok("/api/pics", "POST", { name: "Gema", color: "yellow" });
  await owner.ok("/api/inventory/BHN-BLF", "PATCH", { change: 25, reason: "Stok uji cetak" });
  const customer = await owner.ok("/api/customers", "POST", {
    name: "Pelanggan Cetak Uji", phone: "081255550127", requestId: "customer-print-receipt"
  });
  await owner.ok(`/api/customers/${customer.id}/deposit`, "POST", {
    kind: "OPENING", amount: 50000, note: "Saldo uji cetak", requestId: "deposit-print-receipt"
  });
  const scenarios = [
    {
      name: "tanpa Gross Up Pajak", payment: { type: "PO", poNumber: "PO-CETAK-UJI" },
      total: 125000, paid: 0
    },
    {
      name: "Gross Up Pajak", rate: 250, payment: { amount: 128205 }, total: 128205, paid: 128205,
      rows: { "Total Pesanan": money(125000), "Penyesuaian Harga": "+" + money(3205) }
    },
    {
      name: "potongan pajak aktual", rate: 250, payment: { amount: 125705, taxWithheld: 2500 },
      total: 128205, paid: 128205,
      rows: { "Total Pesanan": money(125000), "Penyesuaian Harga": "+" + money(3205), "Potongan Pajak": money(2500) }
    },
    { name: "DP", payment: { amount: 30000 }, total: 125000, paid: 30000 },
    { name: "Lunas", payment: { amount: 125000 }, total: 125000, paid: 125000, pickedUp: true },
    {
      name: "Deposit", payment: { amount: 75000, depositAmount: 50000, customerId: customer.id },
      total: 125000, paid: 125000, rows: { "Pembayaran deposit": money(50000) }
    },
    {
      name: "diskon", payment: { amount: 105000, invoiceDiscountAmount: 20000 }, total: 105000, paid: 105000,
      rows: { "Total Pesanan": money(125000), "Diskon Pesanan": "−" + money(20000) }
    }
  ];
  const create = (taxRateBps = 0) => owner.ok("/api/orders", "POST", {
    customerId: customer.id, customerName: customer.name, phone: customer.phone,
    taxRateBps,
    items: [{ productId: "poster-backlite-film", sizeVariantId: "a3", quantity: 1 }]
  });
  async function prepare(scenario, index) {
    const order = await create(scenario.rate);
    const path = `/api/orders/${order.id}`;
    await owner.ok(path + "/payments", "POST", {
      method: "TRANSFER", requestId: `receipt-payment-${index}`, ...scenario.payment
    });
    await owner.ok(path + "/design-pic", "PATCH", { designPic: "Gema" });
    let ready;
    for (const status of ["CETAK", "FINISHING", "SELESAI"]) ready = await owner.ok(path + "/status", "PATCH", { status });
    if (scenario.pickedUp) {
      const [item] = ready.items;
      await owner.ok(`${path}/items/${item.itemId}/pickup`, "POST", {
        source: "STATUS_ORDER", pickedUpBy: "Pengambil Uji", expectedStatusEnteredAt: item.statusEnteredAt
      });
    }
    return order;
  }
  const orders = [];
  for (const [index, scenario] of scenarios.entries()) orders.push(await prepare(scenario, index));
  const cancelled = await prepare({ payment: { amount: 125000 } }, scenarios.length);
  await administrativeCancellation(owner.ok, cancelled.id, {
    requestId: "cancel-print-receipt", reason: "Pesanan uji dibatalkan", disposition: "REFUND", method: "TRANSFER"
  });
  // Consume the optional daily briefing for this test account before opening the page.
  await owner.ok("/api/briefing/open", "POST", {});

  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(8000);
  // The Linux browser runner has no installed mannaprint protocol handler.
  // Observe the native handoff without invoking an OS dialog in the fallback test.
  await page.route('**/print-helper-ui.js*', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('fallback-source')) return route.continue();
    return route.fulfill({ contentType: 'text/javascript', body: `
      import { createPrintHelperUI as create } from '/print-helper-ui.js?fallback-source=1';
      export const createPrintHelperUI = options => create({
        launch: value => window.helperLaunches.push(value), ...options
      });
    ` });
  });
  await page.addInitScript(() => {
    window.helperLaunches = [];
    window.printedDocuments = [];
    window.print = () => {
      const doc = document.querySelector("#print-document");
      window.printedDocuments.push({
        type: doc.className,
        thermalColumns: [...doc.querySelectorAll('.thermal-column-labels > span')].map(cell => cell.textContent),
        thermalPrices: [...doc.querySelectorAll('.thermal-invoice-item .thermal-price-row > span:first-child')].map(cell => cell.textContent),
        thermalFontsReady: [500, 600, 700].every(weight => document.fonts.check(`${weight} 12px "Roboto Mono"`)),
        logoReady: Boolean(doc.querySelector('.thermal-logo')?.naturalWidth),
        heading: doc.querySelector(".print-subtitle")?.textContent,
        text: doc.textContent,
        totals: Object.fromEntries(Array.from(doc.querySelectorAll(".print-total"), row =>
          [row.firstElementChild.textContent, row.lastElementChild.textContent.replace(/\s/g, "")]
        ))
      });
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.getByRole("button", { name: "Status Order", exact: true }).click();

  const button = name => page.getByRole("button", { name, exact: true });
  const receiptButton = button("Print Tanda Terima");
  async function select(order) {
    await page.locator(`[data-history-order="${order.id}"]`).click();
    await page.getByText(`${order.code} · ${order.customerName}`, { exact: true }).waitFor();
  }
  async function capturePrint(action) {
    const next = await page.evaluate(() => window.printedDocuments.length);
    await action();
    const result = await (await page.waitForFunction(index => {
      const error = document.querySelector('.toast-card[data-state="error"] .toast-title');
      return window.printedDocuments[index] || (error && { error: error.textContent });
    }, next)).jsonValue();
    if (result.error) {
      const notice = page.locator('.toast-card[data-state="error"]').filter({ hasText: result.error });
      await notice.getByRole("button", { name: "Tutup notifikasi", exact: true }).click();
      await notice.waitFor({ state: "hidden" });
      assert.fail(result.error);
    }
    return result;
  }
  async function printThroughHelper(order, action, kind) {
    const nextLaunch = await page.evaluate(() => window.helperLaunches.length);
    const [response] = await Promise.all([
      page.waitForResponse(response =>
        new URL(response.url()).pathname === "/api/print-jobs" && response.request().method() === "POST"),
      button(action).click()
    ]);
    assert.equal(response.status(), 201);
    assert.deepEqual(response.request().postDataJSON(), { orderId: order.id, kind });
    const job = await response.json();
    const launch = await page.waitForFunction(index => window.helperLaunches[index], nextLaunch);
    assert.equal(await launch.jsonValue(), job.launchUrl);
    return capturePrint(() => button("Cetak melalui browser").click());
  }

  for (const [index, scenario] of scenarios.entries()) {
    await t.test(scenario.name, async () => {
      const order = orders[index];
      await select(order);
      const printed = await capturePrint(() => receiptButton.click());
      assert.equal(printed.heading, "TANDA TERIMA PESANAN");
      assert.ok(printed.text.includes(order.code));
      assert.ok(printed.text.includes(customer.name));
      assert.ok(printed.text.includes("Backlite Film"));
      assert.ok(printed.text.includes(`Status pembayaran: ${scenario.paid === scenario.total ? "LUNAS" : "BELUM LUNAS"}`));
      assert.deepEqual(printed.totals, {
        ...scenario.rows,
        "Total Tagihan": money(scenario.total),
        [scenario.payment.taxWithheld ? "Total Pelunasan" : "Dibayar"]: money(scenario.paid),
        Sisa: money(scenario.total - scenario.paid)
      });
    });
  }

  await t.test("Nota Ulang dan Print SPK tetap membuat dokumen", async () => {
    const order = orders[2];
    await select(order);
    const invoice = await printThroughHelper(order, "Nota Ulang", "invoice");
    assert.equal(invoice.type, "print-document thermal-print invoice");
    assert.ok(invoice.text.includes(order.code));
    assert.match(invoice.text, /Total potongan pajak/);
    assert.deepEqual(invoice.thermalColumns, ['HARGA', 'JUMLAH', 'SUBTOTAL']);
    assert.deepEqual(invoice.thermalPrices, ['125.000']);
    assert.equal(invoice.thermalFontsReady, true);
    assert.equal(invoice.logoReady, true);
    const workOrder = await printThroughHelper(order, "Print SPK", "work-order");
    assert.equal(workOrder.type, "print-document thermal-print spk");
    assert.ok(workOrder.text.includes(order.code));
    assert.match(workOrder.text, /WORK ORDER/);
  });

  await t.test("fallback browser merilis dialog Helper sebelum pekerjaan cetak berikutnya", async () => {
    const result = await page.evaluate(async () => {
      const { createPrintHelperUI } = await import('/print-helper-ui.js');
      let openCount = 0, dialogRemoved;
      const helper = createPrintHelperUI({
        api: async () => ({ id: String(++openCount), downloadUrl: '#', launchUrl: '#' }),
        identity: () => 'browser-test', launch: () => {}, toast: () => {}
      });
      const next = { orderId: 'work-order-synthetic', kind: 'work-order', browserPrint: () => {} };
      let retry;
      await helper.open({ orderId: 'invoice-synthetic', kind: 'invoice', browserPrint() {
        dialogRemoved = !document.querySelector('.print-helper-dialog');
        retry = helper.open(next);
      } });
      document.querySelector('.print-helper-dialog [data-print-browser]').click();
      await retry;
      helper.reset();
      return { dialogRemoved, openCount };
    });
    assert.deepEqual(result, { dialogRemoved: true, openCount: 2 });
  });

  await t.test("pesanan dibatalkan mempertahankan aturan cetak", async () => {
    await select(cancelled);
    assert.equal(await receiptButton.isDisabled(), true);
    assert.equal(await button("Print SPK").isDisabled(), true);
    const invoice = await printThroughHelper(cancelled, "Nota Ulang", "invoice");
    assert.ok(invoice.text.includes(cancelled.code));
    assert.match(invoice.text, /PESANAN DIBATALKAN/);
  });
}

test("Status Order mencetak Tanda Terima dengan ringkasan pembayaran aktual", {
  skip: !executablePath, timeout: 60_000
}, async t => {
  if (process.env.TEST_SPLIT_PRINT_BROWSER === '1') {
    const { withRuntimeFixture } = await import('../scripts/performance/split-fixture.js');
    const { withServer } = await import('../scripts/performance/support.js');
    await withRuntimeFixture({ orders: 0, jobs: 0, storage: 'split' }, url =>
      withServer(url, { storage: 'split' }, ({ origin }) => exercise(t, origin)));
  } else await exercise(t, await startStockTestServer(t));
});
