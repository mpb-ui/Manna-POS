import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_PRODUCT_DESIGN_BROWSER || (executablePath ? 'chromium' : '');
const screenshots = process.env.TEST_PRODUCT_DESIGN_SCREENSHOTS;
const configurator = page => page.locator('dialog[open].product-config-dialog');
const badges = dialog => dialog.locator('.config-step').allTextContents();
const sectionHeadings = dialog => dialog.locator('.config-section-heading h3').allTextContents();

async function pageFor(browser, base, auth, mobile = false, fastRevision = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1024 },
    isMobile: mobile, hasTouch: mobile, timezoneId: 'Asia/Makassar'
  });
  await context.addCookies([{ name: 'manna_session', value: auth.cookie.split('=')[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  if (fastRevision) await page.addInitScript(() => {
    const timer = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => timer(fn, delay >= 25500 && delay <= 34500 ? 650 : delay, ...args);
  });
  await page.goto(base);
  await page.locator('#product-search').waitFor();
  return page;
}

async function openProduct(page, product) {
  await page.locator('#product-search').fill(product.name);
  await page.locator(`[data-search-product="${product.id}"]`).click();
  const dialog = configurator(page);
  await dialog.getByRole('heading', { name: product.name, exact: true }).waitFor();
  return dialog;
}

async function saveScreenshot(target, name) {
  if (screenshots) await target.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' });
}

async function navigate(page, view) {
  const item = page.locator(`[data-view="${view}"]`);
  if (!(await item.isVisible())) await page.locator('#nav-toggle').click();
  await item.click();
}

async function closeConfig(dialog) {
  await dialog.getByRole('button', { name: 'Tutup konfigurasi' }).click();
}

async function editProduct(page, product) {
  await page.locator('#master-search').fill(product.name);
  await page.locator(`[data-edit-product="${product.id}"]`).click();
  const form = page.locator('dialog[open] #product-form');
  await form.waitFor();
  return form;
}

async function fillDesign(dialog) {
  const toggle = dialog.getByRole('switch', { name: 'Biaya Design' });
  assert.equal(await toggle.isChecked(), false);
  await dialog.locator('label.design-toggle').click();
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await dialog.locator('#design-options input[type=radio]').count(), 4);
  await dialog.locator('label[for="file-DESIGN_C"]').click();
  await dialog.locator('[data-design-plus="DESIGN_C"]').click();
  await dialog.locator('[data-design-note-toggle="DESIGN_C"]').click();
  await dialog.locator('[data-design-note="DESIGN_C"]').fill('Dua alternatif logo');
  assert.match(await dialog.locator('#item-price').textContent(), /220\.000/);
}

test('Informasi Produk dan POS mengikuti pilihan Design di desktop, mobile, dan sesi kasir lain', {
  skip: !engine, timeout: 115000
}, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_PRODUCT_DESIGN_BROWSER_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const pin = String(randomInt(100_000, 1_000_000));
  await owner.ok('/api/users', 'POST', { name: 'Fixture Kasir', username: 'qa-browser-design', role: 'CASHIER', pin, briefingProfile: 'none' });
  const cashier = await stockTestLogin(base, 'qa-browser-design', pin);
  const create = (sku, name, settings) => owner.ok('/api/products', 'POST', {
    sku, name, category: 'Print A3+', price: 1000, saleUnit: 'lbr', machineIds: ['mach-canon-copy'], productEditorVersion: 1, ...settings
  });
  const copy = await create('QA-COPY', 'Fotocopy A4/F4', { price: 500, finishingIds: ['fin-a3-laminating-a4'] });
  const scan = await create('QA-SCAN', 'Scan A4/F4');
  const mug = await create('QA-MUG', 'Mug Custom', { category: 'Merchandise', price: 40000, saleUnit: 'pcs', machineIds: ['mach-mug'], minimumEnabled: true, minimumQuantity: 3 });
  const retail = await create('QA-AKRILIK', 'Akrilik Barang Dagangan Uji', { category: 'Akrilik', productKind: 'MERCHANDISE', saleUnit: 'pcs', machineIds: [] });
  const { allProducts } = await owner.ok('/api/bootstrap?view=master');
  const longSleeve = allProducts.find(row => row.dtfShirt && /Lengan Panjang/.test(row.name));
  const shortSleeve = allProducts.find(row => row.dtfShirt && row.active !== false);
  await owner.ok('/api/products/' + longSleeve.id + '/dtf-packages', 'PUT', {
    active: true, packages: longSleeve.dtfPackages, stockVariants: [shortSleeve.dtfStockVariants.find(row => row.size === 'M')]
  });
  const { products } = await owner.ok('/api/bootstrap?view=pos');
  const paper = products.find(row => row.a3Kind === 'paper' && row.a3Side === '1S' && /AP120/.test(row.name));
  const sticker = products.find(row => row.a3Kind === 'sticker' && row.a3Family === 'White Matte');
  const xBanner = products.find(row => row.id === 'display-x-banner');
  const template = products.find(row => row.templateProduct);
  const shirts = products.filter(row => row.dtfShirt);
  assert.ok(shirts.some(row => /Lengan Panjang/.test(row.name)));
  const draft = await cashier.ok('/api/orders', 'POST', {
    confirmed: false, customerName: 'FIXTURE-DESIGN-DRAFT', phone: 'fixture-draft-contact',
    items: [{ productId: mug.id, quantity: 3, fileServiceId: 'DESIGN_C', fileServiceQuantity: 2, fileServiceNote: 'Dua alternatif logo' }]
  });
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const launch = engine === 'chromium' && executablePath ? { executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {};
  const browser = await playwright[engine].launch(launch);
  t.after(() => browser.close());
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const admin = await pageFor(browser, base, owner);
  const errors = [];
  admin.on('pageerror', error => errors.push(error.message));
  await navigate(admin, 'master');
  await admin.locator('#add-master').click();
  let form = admin.locator('dialog[open] #product-form');
  const designSetting = form => form.getByRole('switch', { name: 'Tersedia Jasa Design', exact: true });
  assert.equal(await designSetting(form).isChecked(), true);
  await form.locator('[name=category]').selectOption('Akrilik');
  await form.locator('[name=productKind]').selectOption('MERCHANDISE');
  assert.equal(await designSetting(form).isDisabled(), true);
  assert.equal(await designSetting(form).isChecked(), false);
  await form.locator('[name=productKind]').selectOption('PRODUCTION');
  assert.equal(await designSetting(form).isEnabled(), true);
  assert.equal(await designSetting(form).isChecked(), true);
  await form.getByRole('button', { name: 'Batal', exact: true }).click();
  for (const product of [copy, scan]) {
    form = await editProduct(admin, product);
    const names = await form.locator('.pe-info-settings input[role=switch]').evaluateAll(nodes => nodes.map(node => node.name));
    assert.deepEqual(names.slice(0, 5), ['minimumEnabled', 'purchaseMultipleEnabled', 'sheetCalculatorEnabled', 'designServiceEnabled', 'featured']);
    await form.getByRole('tab', { name: 'Kebutuhan Produksi' }).click();
    assert.equal(await designSetting(form).isVisible(), false);
    await form.getByRole('tab', { name: 'Informasi Produk' }).click();
    await designSetting(form).uncheck();
    await form.getByRole('button', { name: 'Simpan Produk' }).click();
    await form.waitFor({ state: 'hidden' });
  }
  form = await editProduct(admin, retail);
  assert.equal(await designSetting(form).isDisabled(), true);
  assert.equal(await designSetting(form).isChecked(), false);
  await form.getByRole('button', { name: 'Batal', exact: true }).click();

  const layouts = new Map();
  for (const mobile of [false, true]) {
    const page = await pageFor(browser, base, owner, mobile);
    page.on('pageerror', error => errors.push(error.message));
    const viewport = mobile ? 'mobile' : 'desktop';
    let dialog = await openProduct(page, copy);
    assert.equal(await dialog.locator('.config-design').count(), 0);
    assert.deepEqual(await badges(dialog), ['1']);
    assert.match((await sectionHeadings(dialog))[0], /LAMINATING/i);
    assert.match(await dialog.locator('#item-price').textContent(), /500/);
    assert.equal(await dialog.locator('.sticky-quantity-footer #quantity').count(), 1);
    assert.equal(await dialog.locator('#production-note').isVisible(), true);
    assert.equal(await dialog.locator('.config-production-note').evaluate(node => getComputedStyle(node).backgroundImage), 'none');
    await saveScreenshot(dialog, 'fotocopy-a4-f4-' + viewport);
    await closeConfig(dialog);

    dialog = await openProduct(page, scan);
    assert.deepEqual(await badges(dialog), []);
    assert.equal(await dialog.locator('.config-section,.config-design').count(), 0);
    assert.equal(await dialog.locator('.configurator-body').evaluate(node => node.scrollHeight <= node.clientHeight + 1), true);
    assert.equal(await dialog.locator('.sticky-quantity-footer #quantity').inputValue(), '1');
    await dialog.locator('[data-product-plus]').click();
    assert.equal(await dialog.locator('#quantity').inputValue(), '2');
    assert.match(await dialog.locator('#item-price').textContent(), /2\.000/);
    await saveScreenshot(dialog, 'scan-a4-f4-' + viewport);
    await closeConfig(dialog);

    dialog = await openProduct(page, mug);
    assert.deepEqual(await badges(dialog), ['1']);
    assert.equal(await dialog.locator('#quantity').inputValue(), '3');
    assert.match(await dialog.locator('#item-price').textContent(), /120\.000/);
    await fillDesign(dialog);
    await saveScreenshot(dialog, 'mug-custom-biaya-design-' + viewport);
    await closeConfig(dialog);

    for (const product of [paper, sticker, xBanner, template, ...shirts, retail]) {
      dialog = await openProduct(page, product);
      const regular = [paper, sticker, xBanner].includes(product);
      assert.equal(await dialog.locator('.config-design').count(), regular ? 1 : 0, product.name);
      if (regular) {
        assert.equal(await dialog.locator('#design-enabled').isChecked(), false, product.name);
        layouts.set(product.id, await sectionHeadings(dialog));
      }
      if (product.templateProduct) assert.ok(await dialog.locator('[name=template-design]').count() > 0);
      if (product.dtfShirt) assert.equal(await dialog.locator('[data-shirt-quantity]').count(), 1);
      assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, product.name);
      await closeConfig(dialog);
    }
    await navigate(page, 'master');
    form = await editProduct(page, copy);
    assert.equal(await designSetting(form).isChecked(), false);
    await designSetting(form).scrollIntoViewIfNeeded();
    await saveScreenshot(page.locator('dialog[open]'), 'informasi-produk-toggle-' + viewport);
    await form.getByRole('button', { name: 'Batal', exact: true }).click();
    await page.context().close();
  }

  for (const product of [paper, sticker, xBanner]) {
    await owner.ok('/api/products/' + product.id, 'PUT', { ...product, designServiceEnabled: false });
  }
  const staff = await pageFor(browser, base, cashier, false, true);
  staff.on('pageerror', error => errors.push(error.message));
  for (const product of [paper, sticker, xBanner]) {
    const dialog = await openProduct(staff, product);
    assert.equal(await dialog.locator('.config-design').count(), 0, product.name);
    assert.deepEqual(await sectionHeadings(dialog), layouts.get(product.id));
    const numbers = await badges(dialog);
    assert.deepEqual(numbers, numbers.map((_, index) => String(index + 1)));
    await closeConfig(dialog);
  }

  let dialog = await openProduct(staff, mug);
  await fillDesign(dialog);
  await dialog.locator('#add-item').click();
  await dialog.waitFor({ state: 'hidden' });
  let row = staff.locator('[data-cart-row]').filter({ hasText: mug.name });
  await row.waitFor();
  const cartId = await row.getAttribute('data-cart-row');
  assert.match(await row.textContent(), /Dua alternatif logo/);
  let bootstraps = 0;
  staff.on('request', request => {
    if (new URL(request.url()).pathname === '/api/bootstrap') bootstraps++;
  });
  form = await editProduct(admin, mug);
  await designSetting(form).uncheck();
  await form.getByRole('button', { name: 'Simpan Produk' }).click();
  await form.waitFor({ state: 'hidden' });
  await staff.locator('.toast-card[data-state=refresh]').getByRole('button', { name: 'Refresh', exact: true }).click();
  await row.locator('.cart-refresh-issue').waitFor();
  assert.equal(await row.getAttribute('data-cart-row'), cartId);
  assert.match(await row.textContent(), /220\.000.*Biaya Design C.*Dua alternatif logo/);
  assert.match(await row.locator('.cart-refresh-issue').textContent(), /sudah tidak tersedia/);
  assert.equal(await staff.locator('#pay-order').isDisabled(), true);

  const openCartItem = async () => {
    await row.locator('.cart-edit-button').click();
    const editor = configurator(staff);
    await editor.locator('#add-item').waitFor();
    return editor;
  };
  dialog = await openCartItem();
  assert.equal(await dialog.locator('#design-enabled').count(), 0);
  assert.match(await dialog.getByRole('status').filter({ hasText: 'Jasa design' }).textContent(), /Simpan Tanpa Biaya Design/);
  await closeConfig(dialog);
  assert.match(await row.textContent(), /220\.000.*Dua alternatif logo/);
  dialog = await openCartItem();
  await dialog.getByRole('button', { name: 'Simpan Tanpa Biaya Design' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await row.getAttribute('data-cart-row'), cartId);
  assert.match(await row.textContent(), /120\.000/);
  assert.equal(await row.locator('.cart-refresh-issue').count(), 0);
  assert.equal(bootstraps, 0);

  await navigate(staff, 'order-history');
  await staff.locator(`[data-history-order="${draft.id}"] [data-label="Pelanggan"]`).click();
  await staff.getByRole('button', { name: 'Edit Pesanan', exact: true }).click();
  row = staff.locator('[data-cart-row]').filter({ hasText: mug.name });
  await row.locator('.cart-refresh-issue').waitFor();
  assert.match(await row.textContent(), /220\.000.*Dua alternatif logo/);
  assert.equal(await staff.locator('#pay-order').isDisabled(), true);
  assert.deepEqual(errors, []);
});
