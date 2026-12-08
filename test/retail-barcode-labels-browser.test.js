import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { startStockTestServer, stockTestLogin } from "./helpers/stock-scan-server.js";

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_RETAIL_LABEL_BROWSER || (executablePath ? "chromium" : "");
const evidence = process.env.TEST_RETAIL_LABEL_ARTIFACTS;
const routes = "/api/pos-barcodes";
const fixture = new URL("../scripts/retail-barcode-print-fixture.mjs", import.meta.url).href;

async function createProducts(owner) {
  const create = (sku, name, overrides) => owner.ok("/api/products", "POST", {
    sku, name, category: "ATK", retailAtK: true, productEditorVersion: 1, saleUnit: "pcs", price: 5500, ...overrides
  });
  const mapping = async (product, code, variant = "") => {
    const { rows } = await owner.ok(routes + "/catalog?productId=" + product.id);
    const target = { productId: product.id, targetKey: rows.find(row => row.variant === variant).targetKey };
    if (code) return owner.ok(routes + "/register", "POST", { ...target, code });
    return (await owner.ok(routes + "/generate", "POST", target)).barcode.code;
  };

  const { products } = await owner.ok("/api/bootstrap?view=pos");
  const envelope = products.find(product => product.name === "Amplop Airmail Executive 310");
  const internal = await mapping(envelope);
  assert.equal(internal, "MPP60598507");
  const ean = "0012345678905", ean8 = "01234565", upc = "036000291452", leading = "0000000123";
  const longCode = "ZZ-MANNA-PABRIK-XL-2026-01234567890";
  await mapping(envelope, ean);
  await mapping(envelope, longCode);
  const pen = products.find(product => product.name === "Bolpen Snowman V5 Biru");
  const eraser = await create("QA-LABEL-ERS", "Penghapus Putih Mini");
  const marker = await create("QA-LABEL-MRK", "Spidol Hitam");
  const pencil = await create("QA-LABEL-PCL", "Pensil 2B");
  const notebook = await create("QA-LABEL-NB", "Notebook Mini");
  const quick = [pen, eraser, marker, pencil, notebook];
  for (const product of quick) await mapping(product);
  await mapping(eraser, ean8);
  await mapping(pencil, leading);

  const long = await create("QA-LABEL-LONG", "Notebook Bergaris Sampul Biru Tua dengan Pengikat untuk Perlengkapan Kantor");
  await mapping(long);
  const acrylic = await create("QA-LABEL-AKR", "Akrilik A4", {
    category: "Akrilik", productKind: "MERCHANDISE", retailAtK: false,
    hasMaterialVariants: true, variantType: "Varian Ukuran",
    materialVariants: [
      { id: "portrait", label: "Portrait", price: 35000, materialSources: [] },
      { id: "landscape", label: "Landscape", price: 35000, materialSources: [] }
    ]
  });
  const acrylicInternal = await mapping(acrylic, null, "Portrait");
  await mapping(acrylic, upc, "Portrait");
  return { envelope, internal, ean, ean8, upc, leading, longCode, quick, long, acrylic, acrylicInternal };
}

async function bars(label) {
  return label.locator("svg").evaluate(svg => {
    const view = svg.viewBox.baseVal;
    const rects = [...svg.querySelectorAll("g > rect")].map(rect => ({
      x: rect.x.baseVal.value + rect.parentElement.transform.baseVal.getItem(0).matrix.e,
      width: rect.width.baseVal.value, height: rect.height.baseVal.value
    }));
    const width = parseFloat(svg.getAttribute("width")), height = parseFloat(svg.getAttribute("height"));
    const pitch = width / view.width;
    return {
      pitch, height, left: Math.min(...rects.map(r => r.x)),
      right: view.width - Math.max(...rects.map(r => r.x + r.width)),
      barHeight: Math.max(...rects.map(r => r.height)) * height / view.height,
      width, modules: view.width
    };
  });
}

test("label eceran mendukung preset, ukuran desimal, validasi batch dan cetak skala fisik", {
  skip: !engine, timeout: 145_000
}, async t => {
  const { [engine]: browserType } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || "playwright");
  const browser = await browserType.launch(executablePath && engine === "chromium"
    ? { executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] } : {});
  t.after(() => browser.close());
  const base = await startStockTestServer(t, { modules: [fixture] });
  const owner = await stockTestLogin(base);
  const data = await createProducts(owner);
  await owner.ok(routes + "/settings", "PUT", { enabled: true });
  const registry = await owner.ok(routes + "/catalog");
  if (evidence) await mkdir(evidence, { recursive: true });

  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: "id-ID" });
  await page.context().addCookies([{ name: "manna_session", value: owner.cookie.split("=")[1], url: base, httpOnly: true }]);
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const barcodeScript = await page.request.get(base + "/vendor/jsbarcode-retail.min.js");
  assert.equal(barcodeScript.status(), 200);
  assert.match(barcodeScript.headers()["content-type"], /javascript/i);
  await page.goto(base);
  await page.locator("[data-view=master]").click();
  await page.locator("[data-master-tab=barcodes]").click();
  await page.getByLabel("Status registrasi").selectOption("registered");

  const row = product => page.locator("tbody tr").filter({ hasText: product.name });
  const dialog = page.locator(".barcode-print-dialog");
  const print = dialog.getByRole("button", { name: "Cetak Label", exact: true });
  const preset = dialog.getByLabel("Ukuran Label");
  const dimensions = [dialog.getByLabel("Lebar (mm)"), dialog.getByLabel("Tinggi (mm)")];
  const price = dialog.getByLabel("Tampilkan harga jual");
  const choice = dialog.locator('select[name="code0"]');
  const copies = dialog.getByLabel("Jumlah", { exact: true });
  const paper = dialog.locator('select[name="paper"]');
  const warning = dialog.locator(".barcode-error[role=alert]");
  const preview = dialog.locator(".barcode-preview-paper");
  const labels = preview.locator(".barcode-label");
  const capacity = dialog.locator("[data-label-capacity]");
  const count = dialog.locator("[data-label-count]");
  const screenshot = async (name, node = dialog) => { if (evidence) await node.screenshot({ path: join(evidence, name + ".png") }); };
  const ready = async () => {
    try {
      await dialog.locator('button[type="submit"]:enabled').waitFor();
    } catch (error) {
      const feedback = [...await warning.allTextContents(), ...errors].filter(Boolean);
      throw new Error("Label tidak siap. " + feedback.join(" · "), { cause: error });
    }
  };
  const open = async product => { await row(product).getByRole("button", { name: "Cetak Label", exact: true }).click(); await dialog.waitFor(); };
  const close = async () => { await dialog.getByRole("button", { name: "Batal", exact: true }).click(); await dialog.waitFor({ state: "hidden" }); };
  const resize = async (width, height) => { await dimensions[0].fill(width); await dimensions[1].fill(height); };
  const checkGeometry = async (label, width, height, barHeight) => {
    const result = await label.evaluate(node => ({ width: node.offsetWidth, height: node.offsetHeight,
      inside: [...node.children].every(child => {
        const outer = node.getBoundingClientRect(), inner = child.getBoundingClientRect();
        return inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 &&
          inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
      })
    }));
    assert.ok(Math.abs(result.width - width * 96 / 25.4) < 1.1);
    assert.ok(Math.abs(result.height - height * 96 / 25.4) < 1.1);
    assert.ok(result.inside);
    const geometry = await bars(label);
    assert.equal(geometry.left, 12);
    assert.equal(geometry.right, 12);
    if (barHeight) assert.ok(Math.abs(geometry.barHeight - barHeight) < 1e-6);
    return geometry;
  };
  const printPdf = async (name, cells, sheets) => {
    await page.evaluate(() => { window.print = () => {}; });
    await print.click();
    const doc = page.locator(".print-document.barcode-print");
    await doc.waitFor({ state: "attached" });
    assert.equal(await doc.locator(".barcode-label").count(), cells);
    assert.equal(await doc.locator(".barcode-sheet").count(), sheets);
    assert.equal(await doc.evaluate(node => getComputedStyle(node).zoom), "1");
    assert.equal(await doc.locator(".barcode-label").first().innerHTML(), await labels.first().innerHTML());
    if (evidence && engine === "chromium") await page.pdf({
      path: join(evidence, name + ".pdf"), preferCSSPageSize: true, printBackground: true
    });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  };

  await open(data.envelope);
  await ready();
  assert.equal(await preset.inputValue(), "standard");
  assert.equal(await price.isChecked(), false);
  assert.match(await capacity.textContent(), /4 kolom × 8 baris · 32 label/);
  assert.equal(await labels.first().locator("header").textContent(), "Manna Print");
  assert.ok((await checkGeometry(labels.first(), 40, 30)).pitch >= 0.264);
  await printPdf("sample-ean13", 1, 1);
  await choice.selectOption(data.internal);
  await ready();
  await screenshot("01-standard-preset");
  await printPdf("comparison-standard", 1, 1);
  await preset.selectOption("compact");
  await ready();
  assert.deepEqual(await Promise.all(dimensions.map(field => field.inputValue())), ["35", "13,5"]);
  assert.equal(await labels.first().locator("header").count(), 0);
  const compact = await checkGeometry(labels.first(), 35, 13.5, 5);
  assert.equal(compact.modules, 147);
  assert.ok(compact.pitch > 0.22 && compact.pitch < 0.254);
  assert.equal(await labels.first().locator(".barcode-label-name").textContent(), data.envelope.name);
  assert.equal(await labels.first().locator(".barcode-label-code").textContent(), data.internal);
  assert.match(await capacity.textContent(), /35 × 13,5 mm · 5 kolom × 18 baris · 90 label/);
  await screenshot("02-compact-preset");
  await printPdf("comparison-compact", 1, 1);

  await price.check();
  await warning.getByText(/untuk menampilkan harga jual/).waitFor();
  assert.ok(await print.isDisabled());
  await screenshot("03-warning-harga");
  await price.uncheck();
  await resize("32", "15");
  assert.equal(await preset.inputValue(), "custom");
  await warning.getByText(/minimal 34,6 mm/).waitFor();
  await screenshot("04-warning-pitch");
  for (const [width, height] of [["0", "15"], ["40", "-5"], ["40", ""], ["315", "15"], ["10", "3"]]) {
    await resize(width, height);
    await warning.waitFor();
    assert.ok(await print.isDisabled());
  }
  for (const [width, height, w, h] of [["35", "13.5", 35, 13.5], ["35", "15", 35, 15], ["35,25", "15,2", 35.25, 15.2],
    ["40", "20", 40, 20], ["50", "30", 50, 30]]) {
    await resize(width, height);
    await ready();
    assert.ok(await print.isEnabled());
    await checkGeometry(labels.first(), w, h);
  }
  await screenshot("05-custom-50x30");
  await price.check();
  await labels.first().locator(".barcode-label-price").waitFor();
  assert.match(await labels.first().locator(".barcode-label-price").textContent(), /2\.000/);
  await price.uncheck();

  await choice.selectOption(data.longCode);
  await warning.getByText(/minimal 103,8 mm/).waitFor();
  await resize("120", "30");
  await ready();
  assert.equal(await labels.first().locator(".barcode-label-code").textContent(), data.longCode);
  await printPdf("sample-code128-long", 1, 1);
  await choice.selectOption(data.ean);
  await preset.selectOption("compact");
  await warning.getByText(/EAN13 ini membutuhkan label lebih besar/).waitFor();
  await screenshot("06-warning-ean");
  await choice.selectOption(data.internal);
  await ready();
  await copies.fill("2000");
  await count.getByText("2.000 label · Halaman 1/23").waitFor();
  assert.equal(await labels.count(), 90);
  await copies.fill("2001");
  await warning.getByText(/maksimal 2.000 label/).waitFor();
  await copies.fill("91");
  await count.getByText("91 label · Halaman 1/2").waitFor();
  await printPdf("pagination-a4", 91, 2);
  await paper.selectOption("a3plus");
  await copies.fill("241");
  await count.getByText("241 label · Halaman 1/2").waitFor();
  assert.match(await capacity.textContent(), /8 kolom × 30 baris · 240 label/);
  await printPdf("pagination-a3plus", 241, 2);
  await preset.selectOption("standard");
  await ready();
  assert.match(await capacity.textContent(), /7 kolom × 14 baris · 98 label/);
  await close();

  await open(data.long);
  await ready();
  await preset.selectOption("compact");
  await warning.getByText(/Nama produk atau informasi varian tidak muat/).waitFor();
  await resize("40", "20");
  await ready();
  const longName = await labels.first().locator(".barcode-label-name").innerText();
  assert.ok(longName.includes("\n"));
  assert.equal(longName.replaceAll("\n", " "), data.long.name);
  await screenshot("07-nama-panjang");
  await close();

  await open(data.acrylic);
  await ready();
  assert.equal(await choice.inputValue(), data.upc);
  assert.equal(await labels.first().locator(".barcode-label-variant").textContent(), "Portrait");
  await checkGeometry(labels.first(), 40, 30);
  await printPdf("sample-upc", 1, 1);
  await choice.selectOption(data.acrylicInternal);
  await preset.selectOption("compact");
  await warning.getByText(/Nama produk atau informasi varian tidak muat/).waitFor();
  await resize("40", "20");
  await ready();
  await price.check();
  await labels.first().locator(".barcode-label-price").waitFor();
  assert.equal(await labels.first().locator(".barcode-label-variant").textContent(), "Portrait");
  assert.match(await labels.first().locator(".barcode-label-price").textContent(), /35\.000/);
  await screenshot("08-custom-varian-harga");
  await close();

  const [pen, eraser, marker, pencil, notebook] = data.quick;
  await open(eraser);
  await choice.selectOption(data.ean8);
  await ready();
  await printPdf("sample-ean8", 1, 1);
  await close();
  await open(pencil);
  await choice.selectOption(data.leading);
  await ready();
  await printPdf("sample-code128-leading-zero", 1, 1);
  await close();

  for (const product of [data.envelope, pen, eraser, marker, pencil, notebook]) await row(product).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Cetak Label (6)", exact: true }).click();
  await ready();
  await preset.selectOption("compact");
  await warning.getByRole("listitem").first().waitFor();
  assert.ok(await print.isDisabled());
  assert.ok((await warning.getByRole("listitem").allTextContents()).some(text => text.includes(data.ean)));
  for (const product of [data.envelope, eraser, pencil]) {
    const item = dialog.locator(".barcode-print-items section").filter({ hasText: product.name });
    const values = await item.locator("option").evaluateAll(options => options.map(option => option.value));
    await item.getByLabel("Barcode").selectOption(values.find(value => value.startsWith("MPP")));
  }
  await preset.selectOption("standard");
  await ready();
  await printPdf("diagnostic-standard-a4", 6, 1);
  await preset.selectOption("compact");
  await ready();
  await printPdf("diagnostic-compact-a4", 6, 1);
  await resize("35", "15");
  await ready();
  await screenshot("09-custom-35x15");
  await printPdf("diagnostic-custom-a4", 6, 1);
  await paper.selectOption("a3plus");
  await preset.selectOption("compact");
  await ready();
  await printPdf("diagnostic-compact-a3plus", 6, 1);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await screenshot("10-compact-mobile");
  await close();
  assert.deepEqual(await owner.ok(routes + "/catalog"), registry);
  assert.deepEqual(errors, []);
});
