import assert from "node:assert/strict";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const scan = "/api/stock/scan";

test("Stock Scan menyelesaikan antrean HID tanpa menggandakan pembacaan atau mengubah stok sebelum konfirmasi", {
  skip: !executablePath, timeout: 60_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  for (const [sku, name, unit, stock] of [
    ["QA-AP150", "AP150 Uji", "lbr", 150],
    ["QA-KAKI", "Kaki X-Banner Uji", "pcs", 2]
  ]) await owner.ok("/api/materials", "POST", { sku, name, unit, stock, stockMethod: "UNIT" });
  const { materials, controls } = await owner.ok(scan + "/catalog");
  const paper = materials.find(row => row.sku === "QA-AP150");
  const legs = materials.find(row => row.sku === "QA-KAKI");
  const { staff } = await owner.ok(scan + "/staff");
  const badge = staff.find(row => row.role === "OWNER").barcode;
  const setTwo = controls.find(row => row.type === "quantity" && row.value === 2).code;

  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(8000);
  const reader = page.locator("#barcode-input");
  const ready = () => page.getByText("Siap scan", { exact: true }).waitFor();
  const send = async code => {
    await page.keyboard.insertText(code);
    await page.keyboard.press("Enter");
  };
  const checkBalances = async expected => {
    const { materials } = await owner.ok(scan + "/catalog");
    assert.deepEqual([paper, legs].map(source => materials.find(row => row.materialId === source.materialId).balance), expected);
  };
  const dialog = page.getByRole("dialog");
  const finish = page.getByRole("button", { name: "Selesai Scan", exact: true });
  const rows = page.locator(".scan-row");

  await page.goto(base + "/stock/scan");
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("PIN", { exact: true }).fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await ready();

  let releaseLookup;
  const blocked = new Promise(resolve => { releaseLookup = resolve; });
  const paperPath = `${scan}/catalog/${paper.barcode}`;
  await page.route("**" + paperPath, async route => {
    await blocked;
    await route.continue();
  });
  try {
    const lookup = page.waitForRequest(request => new URL(request.url()).pathname === paperPath);
    await page.keyboard.insertText(paper.barcode);
    await reader.dispatchEvent("input");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.keyboard.press("Enter");
    await lookup;
    for (let i = 0; i < 25; i++) await send(paper.barcode);
    await send(legs.barcode);
    await send(setTwo);
    await send(legs.barcode);
    await send(paper.barcode);
    await send(badge);
    assert.equal(await rows.count(), 0);
    assert.equal(await reader.evaluate(input => input === document.activeElement), true);
    await checkBalances([150, 2]);
  } finally { releaseLookup(); }

  await ready();
  assert.deepEqual(await rows.locator(".scan-row-index").allTextContents(), ["1", "2"]);
  assert.deepEqual(await rows.locator(".scan-item-label strong").allTextContents(), [paper.name, legs.name]);
  const [paperQuantity, legsQuantity] = await rows.getByRole("spinbutton").all();
  assert.equal(await paperQuantity.inputValue(), "27");
  assert.equal(await legsQuantity.inputValue(), "3");
  assert.equal(await rows.first().evaluate(row => row.classList.contains("active")), true);
  assert.equal(await page.locator("#scan-materials").isVisible(), false);

  await finish.click();
  await page.getByText(/Stok Kaki X-Banner Uji tersedia 2 pcs/).waitFor();
  assert.equal(await dialog.isVisible(), false);
  await checkBalances([150, 2]);
  await rows.nth(1).getByRole("button", { name: /Kurangi jumlah/ }).click();
  await ready();
  assert.equal(await legsQuantity.inputValue(), "2");
  await finish.click();
  await dialog.getByRole("heading", { name: "Konfirmasi Stok Keluar" }).waitFor();
  await dialog.locator("#review-apply-reason").selectOption("WASTE");
  await checkBalances([150, 2]);
  await dialog.getByRole("button", { name: "Konfirmasi", exact: true }).click();
  await page.getByText(/Stok Keluar tersimpan/).waitFor();
  await checkBalances([123, 0]);
  assert.equal(await rows.count(), 0);
  await ready();
  await send(paper.barcode);
  await ready();
  assert.deepEqual(await rows.locator(".scan-row-index").allTextContents(), ["1"]);
  assert.equal(await rows.getByRole("spinbutton").inputValue(), "1");
  await page.locator("#scan-cancel").click();
  await ready();
  assert.equal(await rows.count(), 0);
});
