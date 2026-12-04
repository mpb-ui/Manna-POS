import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { STICKER_A3_CALCULATOR } from '../public/sticker-a3-calculator.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_STICKER_A3_BROWSER || (executablePath ? 'chromium' : '');
const screenshots = process.env.TEST_STICKER_A3_SCREENSHOTS;

async function pageFor(browser, base, owner, width, height, touch = false) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, timezoneId: 'Asia/Makassar' });
  await context.addCookies([{ name: 'manna_session', value: owner.cookie.split('=')[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(base);
  await page.locator('#product-search').waitFor();
  return page;
}

async function openProduct(page, product) {
  await page.locator('#product-search').fill(product.name);
  await page.locator(`[data-search-product="${product.id}"]`).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('heading', { name: product.name, exact: true }).waitFor();
  return dialog;
}

async function setDimensions(panel, width, length, rotation = true) {
  await panel.locator('#sheet-width').fill(String(width));
  await panel.locator('#sheet-length').fill(String(length));
  await panel.locator('#sheet-rotation').setChecked(rotation);
}

async function screenshot(target, name) {
  if (screenshots) await target.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' });
}

async function assertPreview(panel, capacity, expectedRows) {
  assert.equal(await panel.locator('#sheet-result strong').textContent(), `${capacity.toLocaleString('id-ID')} pcs`);
  const svg = panel.locator('#sheet-paper');
  await svg.locator('.sheet-sticker-mark').first().waitFor({ state: 'attached' });
  assert.equal(await svg.getAttribute('viewBox'), '0 0 325 485');
  assert.equal(await svg.locator('.sheet-sticker-mark').count(), 4);
  assert.equal(await svg.locator('.sheet-sticker-corner').count(), 4);
  const rows = await svg.locator('[data-sheet-columns]').evaluateAll(elements => elements.map(el => Number(el.dataset.sheetColumns)));
  assert.equal(rows.reduce((total, count) => total + count, 0), capacity);
  assert.deepEqual(rows, [...rows].reverse());
  if (expectedRows) assert.deepEqual(rows, expectedRows);
}

async function openDraft(page, order) {
  await page.locator('[data-view=order-history]').click();
  const row = page.locator(`[data-history-order="${order.id}"]`);
  await row.locator('[data-label="Pelanggan"]').click();
  await page.getByRole('button', { name: 'Edit Pesanan', exact: true }).click();
  await page.locator('[data-cart-row] .cart-edit-button').waitFor();
  await page.locator('[data-cart-row] .cart-edit-button').click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#sheet-toggle').waitFor();
  return dialog;
}

test('POS Sticker A3+ memakai media tetap di desktop dan mobile serta memulihkan edit keranjang dan draft', {
  skip: !engine, timeout: 110_000
}, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_STICKER_A3_BROWSER_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const { products } = await owner.ok('/api/bootstrap');
  const sticker = products.find(product => product.a3Kind === 'sticker' && product.a3Family === 'White Matte');
  const roll = products.find(product => product.category === 'LF Sticker' && product.active !== false);
  const legacyDraft = await owner.ok('/api/orders', 'POST', {
    customerName: 'Pelanggan Uji Draft Lama', phone: '081200000082', confirmed: false,
    items: [{ productId: sticker.id, quantity: 2,
      sheetCalculation: { shape: 'rectangle', requestedQuantity: 60, widthCm: 5, lengthCm: 5, allowRotation: true } }]
  });
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const launch = engine === 'chromium' && executablePath ? { executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {};
  const browser = await playwright[engine].launch(launch);
  t.after(() => browser.close());
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const page = await pageFor(browser, base, owner, 1440, 1280);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let checks = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/orders/check') checks++;
  });
  const dialog = await openProduct(page, sticker);
  const panel = dialog.locator('#sheet-calculator');
  await dialog.locator('#sheet-toggle').click();
  assert.equal(await panel.locator('#sheet-area').textContent(), 'Sticker 32,5 × 48,5 cm');
  assert.deepEqual(await panel.locator('select option').allTextContents(), ['3 mm — Standar', '2 mm — Minimum']);
  assert.equal(await panel.locator('#sheet-gap').inputValue(), '3');
  assert.equal(await panel.locator('#sheet-rotation').isChecked(), true);
  const initialPrice = await dialog.locator('#item-price').innerText();
  await panel.locator('summary').click();

  await setDimensions(panel, 5, 5);
  await assertPreview(panel, 52, [5, 6, 6, 6, 6, 6, 6, 6, 5]);
  await screenshot(panel, 'sticker-5x5-52-desktop');
  await screenshot(dialog, 'sticker-5x5-konfigurator-desktop');
  await setDimensions(panel, '7,5', '7.5');
  await assertPreview(panel, 22, [3, 4, 4, 4, 4, 3]);
  await screenshot(panel, 'sticker-7-5x7-5-22');
  await setDimensions(panel, 3, 3);
  await assertPreview(panel, 126, Array(14).fill(9));
  await screenshot(panel, 'sticker-3x3-126');

  for (const [width, length, normal, rotated] of [[4, 6, 49, 53], [5, 7, 36, 38], [5, 10, 24, 25], [10, 15, 9, 9], [15, 20, 4, 4]]) {
    await setDimensions(panel, width, length, false);
    await assertPreview(panel, normal);
    assert.equal(await panel.locator('[data-sheet-rotated=true]').count(), 0);
    if (width === 5 && length === 7) await screenshot(panel, 'sticker-5x7-rotasi-nonaktif');
    await panel.locator('#sheet-rotation').check();
    await assertPreview(panel, rotated);
    if (width === 5 && length === 7) {
      assert.equal(await panel.locator('#sheet-grid').innerText(), '7 baris · Orientasi campuran');
      assert.equal(await panel.locator('.sheet-sticker-rotated').count(), 2);
      await screenshot(panel, 'sticker-5x7-rotasi-campuran');
    }
  }
  await setDimensions(panel, '', 5);
  await assertPreview(panel, 0);
  assert.match(await panel.locator('#sheet-error').innerText(), /angka lebih dari 0/);
  await setDimensions(panel, 50, 50);
  await assertPreview(panel, 0);
  assert.match(await panel.locator('#sheet-error').innerText(), /tidak muat/);
  await setDimensions(panel, '0.0001', '0.0002');
  await panel.locator('#sheet-gap').selectOption('2');
  assert.ok(await panel.locator('#sheet-paper *').count() < 800);
  await setDimensions(panel, '6,1', '4,2', false);
  await assertPreview(panel, 50);
  await panel.locator('#sheet-gap').selectOption('3');
  await assertPreview(panel, 40);
  assert.equal(await dialog.locator('#quantity').inputValue(), '1');
  assert.equal(await dialog.locator('#item-price').innerText(), initialPrice);
  assert.equal(checks, 0);

  await panel.locator('#sheet-gap').selectOption('2');
  await dialog.locator('#quantity').fill('3');
  await dialog.locator('#add-item').click();
  const cart = page.locator('[data-cart-row]');
  await cart.waitFor();
  assert.match(await cart.innerText(), /50 pcs\/lembar.*Jarak 2 mm/);
  await cart.locator('.cart-edit-button').click();
  await dialog.locator('#sheet-toggle').click();
  assert.equal(await panel.locator('#sheet-gap').inputValue(), '2');
  assert.equal(await panel.locator('#sheet-rotation').isChecked(), false);
  assert.equal(await dialog.locator('#quantity').inputValue(), '3');
  await dialog.getByRole('button', { name: 'Simpan Perubahan', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('#checkout-customer-name').fill('Pelanggan Uji Draft Sticker');
  await page.locator('#checkout [name=phone]').fill('081200000083');
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST'),
    page.locator('[data-save-pos-draft]').click()
  ]);
  assert.equal(response.status(), 201);
  const draft = await response.json();
  assert.equal(draft.items[0].quantity, 3);
  assert.equal(draft.items[0].sheetCalculation.calculator, STICKER_A3_CALCULATOR);
  assert.equal(draft.items[0].sheetCalculation.gapMm, 2);
  await page.locator(`[data-history-order="${draft.id}"]`).waitFor();
  await openDraft(page, draft);
  await dialog.locator('#sheet-toggle').click();
  assert.equal(await panel.locator('#sheet-width').inputValue(), '6.1');
  assert.equal(await panel.locator('#sheet-gap').inputValue(), '2');
  assert.equal(await panel.locator('#sheet-rotation').isChecked(), false);
  assert.equal(await dialog.locator('#quantity').inputValue(), '3');
  await dialog.locator('.detail-close').click();
  await page.locator('#cancel-edit').click();

  await openDraft(page, legacyDraft);
  assert.match(await cart.innerText(), /60 pcs · 40 pcs\/lembar/);
  await dialog.locator('#quantity').fill('4');
  await dialog.getByRole('button', { name: 'Simpan Perubahan', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.match(await cart.innerText(), /40 pcs\/lembar/);
  await cart.locator('.cart-edit-button').click();
  await dialog.locator('#sheet-toggle').click();
  assert.equal(await panel.locator('#sheet-result strong').innerText(), '52 pcs');
  await dialog.getByRole('button', { name: 'Simpan Perubahan', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.match(await cart.innerText(), /52 pcs\/lembar/);
  await page.locator('#cancel-edit').click();
  await openProduct(page, roll);
  assert.equal(await dialog.locator('#sheet-toggle').count(), 0);
  assert.equal(await dialog.locator('#sheet-calculator').count(), 0);
  await dialog.locator('.detail-close').click();
  await page.locator('[data-view=master]').click();
  await page.locator('[data-master-tab=categories]').click();
  const paperProfiles = page.locator('tr').filter({ has: page.getByText('Print A3+', { exact: true }) }).locator('[data-sheet-profiles]');
  assert.equal(await page.locator('tr').filter({ has: page.getByText('Sticker A3+', { exact: true }) }).locator('[data-sheet-profiles]').count(), 0);
  await paperProfiles.click();
  assert.deepEqual(await dialog.locator('.sheet-profiles-list td strong').allTextContents(), ['A3', 'A3+']);
  await screenshot(dialog, 'print-pilihan-profil-a3-dan-a3-plus');
  assert.deepEqual(errors, []);

  for (const width of [320, 390, 768]) {
    const small = await pageFor(browser, base, owner, width, 844, true);
    const config = await openProduct(small, sticker);
    const calc = config.locator('#sheet-calculator');
    await config.locator('#sheet-toggle').click();
    await setDimensions(calc, 5, 5);
    if (width === 390) await screenshot(small, 'sticker-5x5-mobile');
    await calc.locator('summary').click();
    await assertPreview(calc, 52);
    await calc.locator('#sheet-paper').scrollIntoViewIfNeeded();
    assert.ok(await config.evaluate(node => {
      const body = node.querySelector('.configurator-body');
      const panel = node.querySelector('#sheet-calculator').getBoundingClientRect();
      const content = body.getBoundingClientRect();
      const footer = node.querySelector('#add-item').getBoundingClientRect();
      return document.documentElement.scrollWidth <= window.innerWidth + 1 &&
        body.scrollWidth <= body.clientWidth + 1 && panel.left >= content.left - 1 && panel.right <= content.right + 1 &&
        footer.top >= 0 && footer.bottom <= window.innerHeight + 1;
    }), `layout pada viewport ${width}px`);
    if (width === 390) await screenshot(small, 'sticker-preview-mobile');
    await small.context().close();
  }
});
