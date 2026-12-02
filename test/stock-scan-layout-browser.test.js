import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";
import { stockUpdatedKey } from "../public/stock-scan-rules.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const output = process.env.TEST_STOCK_SCAN_LAYOUT_ARTIFACTS;
const scan = "/api/stock/scan";

test("Stock Scan langsung aktif dan memindahkan daftar yang sama setelah enam SKU", {
  skip: !executablePath, timeout: 90_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  t.after(() => browser.close());
  if (output) await mkdir(output, { recursive: true });

  const rollSpecs = [
    ["Albatros 1,2 meter", 125], ["Albatros 1,5 meter", 152], ["FL 280 Glossy", 110],
    ["FL 280 Glossy", 220], ["FL 280 Glossy", 320], ["Luster HIRES", 152],
    ["White Matte", 110], ["NB Backlite", 220], ["Cloth Banner", 320], ["Canvas", 152]
  ];
  const rollSkus = [];
  for (const [index, [name, width]] of rollSpecs.entries()) {
    const sku = `SCN-ROLL-${index + 1}`;
    await owner.ok("/api/materials", "POST", {
      name: `${name} (${width} cm)`, sku, rollWidthCm: width, stockMethod: "ROLL", unit: "m²", stock: index ? 24 + index : 125
    });
    rollSkus.push(sku);
  }
  await owner.ok("/api/materials", "POST", {
    name: "Art Paper 150 A3+ untuk Buku dan Brosur", sku: "SCN-AP150", stockMethod: "UNIT", unit: "lbr", stock: 100000
  });
  await owner.ok("/api/materials", "POST", {
    name: "Plastik kemasan A3", sku: "SCN-KEMASAN", stockMethod: "UNIT", unit: "pack", stock: 1250
  });
  const { materials, controls } = await owner.ok(scan + "/catalog");
  const bySku = new Map(materials.map(row => [row.sku, row]));
  const staff = (await owner.ok(scan + "/staff")).staff.find(row => row.role === "OWNER");
  const control = (type, value) => controls.find(row => row.type === type && row.value === value).code;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  const requests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) requests.push(url.pathname);
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const list = page.locator("#scan-draft-list");
  const row = sku => list.locator(".scan-row").filter({ has: page.getByText(new RegExp(` · ${sku}$`)) });
  const barcode = sku => bySku.get(sku).barcode;
  const reader = page.locator("#barcode-input");
  const note = page.locator("#scan-note");
  const dialog = page.getByRole("dialog");
  const ready = () => page.locator("#scan-ready").getByText("Siap scan", { exact: true }).waitFor();
  const checkOutgoing = async () => {
    await ready();
    assert.equal(await button("Stok Keluar").getAttribute("aria-pressed"), "true");
    assert.equal(await reader.evaluate(input => input === document.activeElement), true);
  };
  const read = async code => {
    await ready();
    await page.keyboard.type(code);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#scan-ready").textContent !== "Memproses barcode");
  };
  const checkLayout = async (size, expanded) => {
    assert.equal(await list.locator(".scan-row").count(), size);
    assert.deepEqual(await list.locator(".scan-row-index").allTextContents(), Array.from({ length: size }, (_, i) => String(i + 1)));
    assert.equal(await list.evaluate(element => element === window.originalScanList), true);
    assert.equal(await page.getByRole("heading", { name: "Bahan Discan" }).isVisible(), expanded);
    assert.equal(await list.evaluate(element => element.parentElement.id), expanded ? "scan-materials" : "scan-reader");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (expanded) {
      assert.deepEqual(await page.locator(".scan-board").evaluate(element => {
        const [left, right] = [...element.children].map(card => card.getBoundingClientRect());
        return [left.width, right.width, right.left - left.right, right.top - left.top];
      }), [540, 540, 24, 0]);
      assert.ok(await list.evaluate(element => parseFloat(getComputedStyle(element).maxHeight)) > 320);
    }
  };
  const shot = async name => {
    if (output) await page.screenshot({ path: join(output, `${name}.png`), fullPage: true, animations: "disabled" });
  };
  const remove = sku => row(sku).getByRole("button", { name: /Hapus/ }).click();
  const renewSession = async (username, pin) => {
    const login = await context.request.post(base + "/api/login", { data: { username, pin } });
    assert.equal(login.ok(), true);
    const refresh = page.waitForResponse(response => response.url().endsWith("/api/session"));
    await page.evaluate(() => {
      const channel = new BroadcastChannel("manna-pos-security");
      channel.postMessage("account-changed");
      channel.close();
    });
    assert.equal((await refresh).ok(), true);
  };

  await page.goto(base + "/stock/scan");
  assert.equal(await reader.isVisible(), false);
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("PIN", { exact: true }).fill("4321");
  await button("Masuk").click();
  await checkOutgoing();
  assert.equal(await reader.evaluate(input => getComputedStyle(input).borderColor), "rgb(10, 104, 244)");
  await list.evaluate(element => { window.originalScanList = element; });
  await checkLayout(0, false);
  await shot("01-default-stok-keluar");

  const [first] = rollSkus;
  await read(barcode(first));
  await checkLayout(1, false);
  assert.deepEqual(await row(first).locator(".scan-row-index").evaluate(index => {
    const css = getComputedStyle(index);
    return [css.width, css.fontFamily.split(",")[0], css.fontSize, css.fontWeight, css.color, css.textAlign,
      css.fontVariantNumeric, getComputedStyle(index.parentElement).columnGap];
  }), ["24px", "Inter", "14px", "600", "rgb(82, 98, 122)", "center", "tabular-nums", "12px"]);
  await shot("02-satu-bahan");
  const firstQuantity = row(first).getByRole("spinbutton");
  assert.equal(await firstQuantity.inputValue(), "1");
  for (let quantity = 2; quantity <= 6; quantity++) {
    await read(barcode(first));
    assert.equal(await firstQuantity.inputValue(), String(quantity));
  }
  await checkLayout(1, false);
  assert.equal(await row(first).evaluate(element => getComputedStyle(element).backgroundColor), "rgb(237, 244, 255)");
  await read(control("quantity", 100));
  assert.equal(await firstQuantity.inputValue(), "100");
  await read(barcode(first));
  assert.equal(await firstQuantity.inputValue(), "101");
  await read(control("quantity", 100));
  await checkLayout(1, false);
  assert.equal(await firstQuantity.inputValue(), "100");
  // Keep a realistic draft in all layout examples.
  await read(control("quantity", 3));
  await read(staff.barcode);
  await note.fill("Siapkan bahan untuk produksi pagi.");
  await note.focus();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  assert.equal(await note.evaluate(input => input === document.activeElement), true);
  await reader.focus();
  await read("barcode tidak valid");
  await page.locator("#scan-message").getByText(/Barcode tidak dikenal/).waitFor();
  await checkOutgoing();

  for (const sku of rollSkus.slice(1, 5)) await read(barcode(sku));
  await checkLayout(5, false);
  await shot("03-lima-bahan");
  await read(barcode(rollSkus[5]));
  await checkLayout(6, true);
  assert.equal(await page.locator("#scan-reader .scan-row").count(), 0);
  assert.equal(await page.locator(".scan-row.active [data-quantity]").getAttribute("aria-label"), "Jumlah roll Luster HIRES (152 cm)");
  await checkOutgoing();
  await shot("04-enam-bahan");

  for (const sku of rollSkus.slice(6)) await read(barcode(sku));
  await checkLayout(10, true);
  assert.equal(await row(first).getByRole("spinbutton").inputValue(), "3");
  assert.equal(await row(rollSkus[9]).evaluate(element => {
    const list = element.closest("#scan-draft-list");
    return element.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1;
  }), true);
  await shot("05-sepuluh-bahan");
  const beforeResize = requests.length;
  for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await checkLayout(10, true);
  }
  assert.equal(requests.length, beforeResize);
  await page.setViewportSize({ width: 1280, height: 720 });
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const scrollY = await page.evaluate(() => window.scrollY);
  await read(barcode(first));
  assert.equal(await list.evaluate(element => element.scrollTop), 0);
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  assert.equal(await row(first).evaluate(element => element.classList.contains("active")), true);
  assert.equal(await firstQuantity.inputValue(), "4");
  assert.equal(await row(first).locator(".scan-row-index").textContent(), "1");
  await checkOutgoing();
  await checkLayout(10, true);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const sku of rollSkus.slice(6).reverse()) await remove(sku);
  await remove(rollSkus[1]);
  await checkLayout(5, false);
  assert.equal(await row(rollSkus[2]).locator(".scan-row-index").textContent(), "2");
  assert.equal(await row(rollSkus[5]).locator(".scan-row-index").textContent(), "5");
  await checkOutgoing();
  assert.equal(await note.inputValue(), "Siapkan bahan untuk produksi pagi.");
  assert.equal(await page.locator("#scan-staff").textContent(), staff.name);
  await shot("06-kembali-ke-lima-bahan");

  const paper = "SCN-AP150";
  await read(barcode(paper));
  await read(control("reason", "WASTE"));
  await checkLayout(6, true);
  await read(barcode("SCN-KEMASAN"));
  await read(control("reason", "INTERNAL"));
  const quantity = row(paper).getByRole("spinbutton");
  await quantity.fill("99997");
  assert.match(await row(paper).locator(".balance").textContent(), /100\.000 lbr/);
  assert.doesNotMatch(await row(paper).locator(":scope > div").first().textContent(), /\d+ cm/);
  await context.setOffline(true);
  await page.getByText("Koneksi terputus").waitFor();
  await context.setOffline(false);
  await page.getByText("Terhubung", { exact: true }).waitFor();
  assert.equal(await quantity.evaluate(input => input === document.activeElement), true);

  await page.evaluate(key => {
    dispatchEvent(new StorageEvent("storage", { key, newValue: "testing" }));
  }, stockUpdatedKey);
  await renewSession("admin", "4321");
  await checkLayout(7, true);
  assert.equal(await quantity.inputValue(), "99997");
  assert.equal(await quantity.evaluate(input => input === document.activeElement), true);
  const beforeTablet = requests.length;
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForFunction(() => !document.querySelector(".scan-kiosk").classList.contains("is-expanded"));
  await checkLayout(7, false);
  assert.equal(requests.length, beforeTablet);
  assert.equal(await quantity.inputValue(), "99997");
  assert.equal(await quantity.evaluate(input => input === document.activeElement), true);
  await quantity.press("Tab");
  await reader.focus();
  assert.match(await page.locator("#scan-quantity-totals").textContent(), /99\.997 lembar · 1 pack/);
  await read(barcode(paper));
  await shot("08-tablet");
  await page.setViewportSize({ width: 390, height: 844 });
  await checkLayout(7, false);
  await read(barcode(paper));
  assert.ok(await quantity.evaluate(input => input.clientWidth >= 55));
  assert.ok(await row(paper).evaluate(element => {
    const card = element.closest("#scan-draft-list").getBoundingClientRect();
    const row = element.getBoundingClientRect();
    return row.top >= Math.max(0, card.top) - 1 && row.bottom <= Math.min(card.bottom, innerHeight) + 1;
  }));
  await checkOutgoing();
  await shot("09-mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => document.querySelector(".scan-kiosk").classList.contains("is-expanded"));
  await checkLayout(7, true);
  await read(barcode(paper));
  assert.equal(await quantity.inputValue(), "100000");
  assert.match(await row(paper).textContent(), /Gagal Cetak \/ Waste/);
  await shot("07-mixed-unit");
  await button("Selesai Scan").click();
  await dialog.getByLabel(/Alasan pengeluaran Art Paper/).focus();
  await context.setOffline(true);
  await page.getByText("Koneksi terputus").waitFor();
  await context.setOffline(false);
  await page.getByText("Terhubung", { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel(/Alasan pengeluaran Art Paper/).evaluate(select => select === document.activeElement), true);
  assert.equal(await dialog.getByLabel(/Alasan pengeluaran Art Paper/).inputValue(), "WASTE");
  await dialog.getByRole("button", { name: "Ubah draft" }).click();
  await checkOutgoing();
  await checkLayout(7, true);
  assert.equal(await note.inputValue(), "Siapkan bahan untuk produksi pagi.");
  await button("Batalkan").click();
  await checkOutgoing();
  await checkLayout(0, false);

  await button("Stok Masuk").click();
  await ready();
  assert.equal(await button("Stok Masuk").getAttribute("aria-pressed"), "true");
  await read(barcode(first));
  await read(staff.barcode);
  await button("Selesai Scan").click();
  await page.keyboard.press("Escape");
  await checkOutgoing();
  await checkLayout(0, false);

  await read(control("command", "IN"));
  await read(barcode(first));
  await read(staff.barcode);
  await button("Selesai Scan").click();
  await page.route(`**${scan}/commit`, route => route.abort("failed"), { times: 1 });
  await dialog.getByRole("button", { name: "Konfirmasi", exact: true }).click();
  await dialog.getByText(/Hasil penyimpanan belum diketahui/).waitFor();
  await page.reload();
  await dialog.getByRole("heading", { name: "Konfirmasi Stok Masuk" }).waitFor();
  await dialog.getByRole("button", { name: "Cek & ulangi" }).click();
  await page.getByText(/Stok Masuk tersimpan/).waitFor();
  await checkOutgoing();
  assert.equal(await list.locator(".scan-row").count(), 0);

  const other = await owner.ok("/api/users", "POST", {
    name: "Gudang Uji", username: "gudang-qa", pin: "7654", role: "WAREHOUSE", permissions: ["stock.view", "stock.scan"]
  });
  await read(barcode(first));
  await read(staff.barcode);
  await note.fill("Draft akun sebelumnya.");
  await renewSession(other.username, "7654");
  await page.locator("#account-name").getByText(other.name, { exact: true }).waitFor();
  await checkOutgoing();
  assert.equal(await list.locator(".scan-row").count(), 0);
  assert.equal(await note.inputValue(), "");
  assert.equal(await page.locator("#scan-staff.assigned").count(), 0);
  assert.deepEqual(errors, []);
});
