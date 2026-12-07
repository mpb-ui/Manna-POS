import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startStockTestServer, stockTestLogin } from "../test/helpers/stock-scan-server.js";

const baseline = process.argv[2];
const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
if (!baseline || !executablePath) throw new Error("Usage: TEST_STOCK_SCAN_CHROME=/path/to/chrome node scripts/stock-list-benchmark.mjs /path/to/baseline");
const candidate = fileURLToPath(new URL("..", import.meta.url));
const fixture = new URL("./stock-list-fixture.mjs", import.meta.url).href;
const screenshots = process.env.TEST_STOCK_LIST_SCREENSHOTS;
const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const median = values => +values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2);
const row = (page, sku) => page.locator(".stock-table tbody tr").filter({ has: page.getByText(sku, { exact: true }) });
const dialogButton = page => page.locator("dialog[open] form button[type=submit]");

async function shot(page, name) {
  if (!screenshots) return;
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: join(screenshots, name) });
}

async function openStock(page) {
  await page.locator('[data-view="stock"]').click();
  await page.locator(".stock-table tbody tr").first().waitFor();
  await page.locator('#stock-movement-list:not([aria-busy="true"])').waitFor();
}

async function network(responses, start) {
  const totals = {};
  for (const response of responses.slice(start)) {
    const path = new URL(response.url()).pathname;
    const key = `${response.request().method()} ${path}`;
    totals[key] ??= { requests: 0, bytes: 0 };
    totals[key].requests++;
    totals[key].bytes += (await response.body()).length;
  }
  return totals;
}

async function timeFilter(page, selector, event, value) {
  return page.evaluate(({ selector, event, value }) => {
    const input = document.querySelector(selector);
    const body = document.querySelector(".stock-table tbody");
    const samples = [];
    for (let i = 0; i < 7; i++) {
      input.value = value;
      const start = performance.now();
      input.dispatchEvent(new Event(event));
      void body.offsetHeight;
      samples.push(performance.now() - start);
      input.value = "";
      input.dispatchEvent(new Event(event));
      void body.offsetHeight;
    }
    return samples;
  }, { selector, event, value });
}

async function timeScroll(page) {
  return page.evaluate(() => new Promise(resolve => {
    const samples = [];
    let previous;
    const tick = time => {
      if (previous !== undefined) samples.push(time - previous);
      if (samples.length === 60) {
        const sorted = samples.toSorted((a, b) => a - b);
        window.scrollTo(0, 0);
        resolve({ p95Ms: +sorted[56].toFixed(2), over25Ms: samples.filter(value => value > 25).length });
        return;
      }
      previous = time;
      window.scrollTo(0, samples.length * 30);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
}

async function save(page, sku, operation, sequence) {
  const skuRow = row(page, sku);
  const reason = `Simulasi ${operation} ${sequence}`;
  const opname = operation === "opname";
  await skuRow.getByRole("button", { name: opname ? "Stok Opname" : "Stok Masuk / Keluar", exact: true }).click();
  const form = page.locator("dialog[open] form");
  if (opname) {
    await form.locator('[name="stockOpeningBalance"]').fill(String(12 + sequence));
    await form.locator('[name="stockCountReason"]').fill(reason);
  } else {
    if (operation === "keluar") await form.locator('label:has(input[value="out"])').click();
    await form.locator('[name="change"]').fill("1");
    await form.locator('[name="reason"]').fill(reason);
  }
  const start = performance.now();
  await dialogButton(page).click();
  await page.locator("#stock-movement-list").getByText(reason, { exact: false }).waitFor();
  return +(performance.now() - start).toFixed(2);
}

async function run(worktree, size, variant) {
  process.env.MANNA_STOCK_FIXTURE_SKUS = String(size);
  const cleanups = [];
  const base = await startStockTestServer({ after: fn => cleanups.push(fn) }, { cwd: worktree, modules: [fixture] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const owner = await stockTestLogin(base);
    const page = await context.newPage();
    await page.goto(base);
    await page.locator("#login-username").fill("admin");
    await page.locator("#login-pin").fill("4321");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.locator(".pos-layout").waitFor();
    const responses = [];
    page.on("response", response => {
      if (/^\/api\/(bootstrap|data-refresh|stock-movements|data-revisions|inventory\/)/.test(new URL(response.url()).pathname)) {
        responses.push(response);
      }
    });
    const pageTimes = [], tableTimes = [];
    let initialNetwork;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) {
        await page.locator('[data-view="pos"]').click();
        await page.locator(".pos-layout").waitFor();
      }
      await page.evaluate(() => {
        window.stockTableTiming = new Promise(resolve => {
          const observer = new MutationObserver(() => {
            const body = document.querySelector(".stock-table tbody");
            if (!body?.rows.length) return;
            observer.disconnect();
            const resources = performance.getEntriesByType("resource");
            const download = resources.findLast(entry => entry.name.includes("/api/bootstrap?view=stock"));
            void body.offsetHeight;
            resolve(performance.now() - download.responseEnd);
          });
          observer.observe(document.querySelector("#view-root"), { childList: true, subtree: true });
        });
      });
      const requestStart = responses.length;
      const start = performance.now();
      await openStock(page);
      pageTimes.push(performance.now() - start);
      tableTimes.push(await page.evaluate(() => window.stockTableTiming));
      if (!attempt) initialNetwork = await network(responses, requestStart);
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    await cdp.send("HeapProfiler.collectGarbage");
    const { metrics } = await cdp.send("Performance.getMetrics");
    const tableRows = await page.locator(".stock-table tbody tr").count();
    const domElements = await page.evaluate(() => document.querySelectorAll("*").length);
    const heapMiB = +(metrics.find(metric => metric.name === "JSHeapUsedSize").value / 1024 ** 2).toFixed(2);
    if (variant === "baseline" && size === 247) await shot(page, "01-daftar-bahan-sebelum.png");
    const searchMs = median(await timeFilter(page, "#stock-search", "input", "SIM-00"));
    const categoryMs = median(await timeFilter(page, "#stock-category", "change", "Kertas"));
    const scroll = await timeScroll(page);
    const saves = {};
    for (const operation of ["opname", "masuk", "keluar"]) {
      const times = [];
      let requests;
      for (let sequence = 1; sequence <= 3; sequence++) {
        const requestStart = responses.length;
        times.push(await save(page, "KRT-AP260", operation, sequence));
        if (sequence === 3) requests = await network(responses, requestStart);
      }
      saves[operation] = { ms: median(times), network: requests };
    }
    if (variant === "baseline" && size === 247 && screenshots) {
      const next = page.locator("[data-stock-next]");
      for (let index = 0; index < 6; index++) await next.click();
      await shot(page, "03a-sebelum-opname-halaman-terakhir.png");
      const lastSku = await page.locator(".stock-table tbody .stock-item small:first-of-type").last().textContent();
      await save(page, lastSku, "opname", 4);
      await page.locator("[data-stock-page-label]").scrollIntoViewIfNeeded();
      await shot(page, "03-sebelum-opname-kembali-ke-awal.png");
    }
    for (const action of ["activate", "reset"]) {
      const preview = await owner.ok(`/api/stock/inventory-cycle/preview/${action}`);
      await owner.ok(`/api/stock/inventory-cycle/transition/${action}`, "POST", {
        pin: "4321", phrase: "RESET STOK SAJA", requestId: randomUUID(), revision: preview.revision
      });
    }
    await page.locator('[data-view="pos"]').click();
    await page.locator(".pos-layout").waitFor();
    await openStock(page);
    const countStatusMs = median(await timeFilter(page, "#stock-count-filter", "change", "pending"));
    return { variant, size, tableRows, pageMs: median(pageTimes), tableMs: median(tableTimes), searchMs, categoryMs,
      countStatusMs, domElements, heapMiB, scroll, initialNetwork, saves };
  } finally {
    await context.close();
    for (const cleanup of cleanups) await cleanup();
  }
}

try {
  const results = [];
  for (const size of [247, 500, 1000, 2000]) {
    for (const [variant, worktree] of [["baseline", resolve(baseline)], ["candidate", candidate]]) {
      const result = await run(worktree, size, variant);
      results.push(result);
      console.error(`${variant} · ${size} SKU · ${result.tableRows} rows · table ${result.tableMs} ms`);
    }
  }
  console.log(JSON.stringify({ browser: browser.version(), node: process.version, viewport: "1440×900",
    backend: "in-memory synthetic fixture", payload: "decoded API body bytes", results }, null, 2));
} finally { await browser.close(); }
