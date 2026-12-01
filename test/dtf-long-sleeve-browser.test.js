import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { DTF_LONG_SLEEVE_ID, DTF_SHIRT_PRODUCT } from "../lib/dtf-catalog.js";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshotDir = process.env.TEST_DTF_SCREENSHOTS;

test("Chromium mengelola bahan DTF di Master Data dan memisahkan dua produk di POS", {
  skip: !executablePath, timeout: 60_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const medium = await owner.ok("/api/materials", "POST", {
    name: "Kaos Polos Lengan Panjang Hitam M", sku: "QA-BAHAN-M",
    category: "Kaos Polos DTF", unit: "pcs", stockMethod: "UNIT", stockUnit: "pcs", stock: 8
  });
  await owner.ok("/api/inventory/KAOS-HIT-M", "PATCH", { change: 8, reason: "Stok uji kasir" });
  await owner.ok("/api/inventory/KAOS-HIT-XXL", "PATCH", { change: 2, reason: "Stok uji kasir" });

  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  t.after(() => browser.close());
  page.setDefaultTimeout(8000);
  const dialog = page.locator("#order-dialog");
  const add = dialog.locator("#add-item");
  const quantity = dialog.locator("[data-shirt-quantity]");
  const cart = page.locator("[data-cart-row]");
  const long = DTF_LONG_SLEEVE_ID, short = DTF_SHIRT_PRODUCT.id;
  const tab = key => dialog.locator(`[data-dtf-tab="${key}"]`);
  const editorPath = `/api/products/${long}/dtf-packages`;
  const openEditor = () => page.locator(`[data-edit-product="${long}"]`).click();
  const capture = async name => {
    if (!screenshotDir) return;
    await mkdir(screenshotDir, { recursive: true });
    const notices = page.getByRole("button", { name: "Tutup notifikasi", exact: true });
    while (await notices.count()) await notices.first().click();
    await page.locator(".toast-card").first().waitFor({ state: "hidden" });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.screenshot({ path: join(screenshotDir, name + ".png"), animations: "disabled" });
  };
  const save = async () => {
    const active = await dialog.locator('input[name="active"]').isChecked();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === editorPath),
      dialog.getByRole("button", { name: "Simpan Produk", exact: true }).click()
    ]);
    const saved = await response.json();
    assert.ok(response.ok(), JSON.stringify(saved));
    await dialog.waitFor({ state: "hidden" });
    await page.locator(`tr:has([data-edit-product="${long}"])`).getByText(active ? "AKTIF" : "NONAKTIF", { exact: true }).waitFor();
    await page.getByText("Sablon Kaos Lengan Panjang berhasil disimpan", { exact: true }).first().waitFor();
    return saved;
  };
  const selectMaterial = async (size, sku, materialId) => {
    await dialog.getByRole("button", { name: `Bahan stok ukuran ${size}, warna 1` }).click();
    const picker = page.getByRole("dialog", { name: "Pilih sumber bahan" });
    await picker.getByRole("combobox", { name: "Cari nama atau SKU bahan" }).fill(sku);
    await picker.locator(`[data-material-option="${materialId}"]`).click();
  };

  await page.goto(base);
  await page.locator("#login-username").fill("admin");
  await page.locator("#login-pin").fill("4321");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.locator("#product-search").waitFor();
  await page.locator('[data-view="master"]').click();
  await page.locator('[data-master-tab="products"]').click();
  await page.locator("#master-search").fill("Sablon Kaos");
  await page.getByText("DTF-KAOS-LP", { exact: true }).waitFor();
  assert.match(await page.locator(`tr:has([data-edit-product="${long}"])`).innerText(), /Nonaktif/i);
  assert.match(await page.locator(`tr:has([data-edit-product="${short}"])`).innerText(), /DTF-KAOS\b/);
  await capture("01-master-data");

  await openEditor();
  await dialog.getByRole("heading", { name: "Edit Sablon Kaos Lengan Panjang" }).waitFor();
  const price = dialog.getByRole("textbox", { name: "Harga satuan Logo", exact: true });
  assert.equal((await price.inputValue()).replace(/\D/g, ""), "95000");
  await capture("02-edit-harga");
  await tab("stock").click();
  await dialog.getByText("Belum ada warna.", { exact: true }).waitFor();
  await capture("03-warna-belum-dipetakan");
  await tab("prices").click();
  await price.fill("106500");
  const draft = await save();
  assert.equal(draft.active, false);
  assert.equal(draft.dtfPackages[0].price, 106500);
  assert.deepEqual(draft.dtfStockVariants, []);

  await openEditor();
  await tab("stock").click();
  await dialog.locator("[data-dtf-add-color]").click();
  await dialog.locator("[data-dtf-color]").fill("Hitam");
  await dialog.locator('label:has([data-dtf-size="M"])').click();
  await dialog.locator('label:has([data-dtf-size="XXL"])').click();
  await selectMaterial("M", medium.sku, medium.id);
  const shared = DTF_SHIRT_PRODUCT.dtfStockVariants.find(row => row.color === "Hitam" && row.size === "XXL");
  await selectMaterial("XXL", "KAOS-HIT-XXL", shared.materialId);
  assert.equal(await dialog.locator('[data-shirt-stock-material][data-size="M"]').inputValue(), medium.id);
  await capture("04-warna-sudah-dipetakan");
  await tab("prices").click();
  await dialog.locator('label:has(input[name="active"])').click();
  assert.equal((await save()).active, true);

  await page.locator('[data-view="pos"]').click();
  const openPos = async id => {
    await page.locator("#product-search").fill("Sablon Kaos");
    await page.locator(`[data-search-product="${id}"]`).click();
    await dialog.locator("[data-shirt-quantity]").waitFor();
  };
  const addLine = async () => {
    await add.click();
    await dialog.waitFor({ state: "hidden" });
  };
  await openPos(short);
  await addLine();
  await openPos(short);
  await dialog.locator("[data-shirt-size]").selectOption("XXL");
  await quantity.fill("2");
  await addLine();

  await openPos(long);
  await dialog.getByRole("heading", { name: "Sablon Kaos Lengan Panjang", exact: true }).waitFor();
  await dialog.locator("[data-shirt-size]").selectOption("XXL");
  await dialog.getByText(/Stok Hitam XXL habis/).waitFor();
  assert.equal(await add.isDisabled(), true);
  await dialog.locator("[data-shirt-size]").selectOption("M");
  await quantity.fill("2");
  await dialog.getByText("Tersedia 8 pcs", { exact: true }).waitFor();
  await capture("05-pos-lengan-panjang");
  await addLine();
  assert.deepEqual(await cart.locator(".cart-edit-button").allTextContents(), [
    "Sablon Kaos", "Sablon Kaos", "Sablon Kaos Lengan Panjang"
  ]);
  await cart.getByRole("button", { name: "Edit Sablon Kaos Lengan Panjang", exact: true }).click();
  assert.equal(await quantity.inputValue(), "2");
  await quantity.fill("3");
  await addLine();
  assert.equal(await cart.count(), 3);
  assert.match(await cart.last().innerText(), /Hitam M × 3/);
});
