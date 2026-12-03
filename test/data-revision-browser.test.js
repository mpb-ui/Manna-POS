import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screens = process.env.TEST_DATA_REVISION_SCREENSHOTS;

test('Owner dan Kasir meninjau perubahan harga tanpa menghapus keranjang, mengulang polling, atau menimpa draft', {
  skip: !executablePath, timeout: 85_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_REVISION_BROWSER_DATABASE_URL || '' });
  const owner = await stockTestLogin(base);
  const cashier = await owner.ok('/api/users', 'POST', {
    name: 'Kasir Anyelir', username: 'kasir-anyelir', role: 'CASHIER', pin: '5678', briefingProfile: 'none'
  });
  const cashierAuth = await stockTestLogin(base, cashier.username, '5678');
  await owner.ok('/api/briefing/open', 'POST', {});
  const product = await owner.ok('/api/products', 'POST', {
    sku: 'QA-AP150-REFRESH', name: 'AP150 Revisi QA', category: 'Print A3+', saleUnit: 'lbr',
    productEditorVersion: 1, price: 10_000, active: true, machineIds: ['mach-digital'], materialSources: []
  });
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox','--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  if (screens) await mkdir(screens, { recursive: true });
  const shot = async (page, name) => {
    if (screens) await page.screenshot({ path: join(screens, name + '.png'), animations: 'disabled' });
  };
  const errors = [];
  async function tab(auth) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Makassar' });
    await context.addCookies([{ name: 'manna_session', value: auth.cookie.split('=')[1], url: base, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      const timer = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => timer(fn, delay >= 25500 && delay <= 34500 ? 900 : delay, ...args);
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#app-shell').waitFor();
    return { context, page };
  }
  const { page: staff, context: staffContext } = await tab(cashierAuth);
  const { page: admin } = await tab(owner);
  let checks = 0, bootstraps = 0, concurrent = 0, maxRequests = 0;
  staff.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (path === '/api/bootstrap') bootstraps++;
    if (path !== '/api/data-revisions') return;
    checks++;
    concurrent++;
    maxRequests = Math.max(concurrent, maxRequests);
  });
  function done(req) { if (new URL(req.url()).pathname === '/api/data-revisions') concurrent--; }
  staff.on('requestfinished', done);
  staff.on('requestfailed', done);

  await staff.locator('#product-search').fill(product.name);
  await staff.locator(`[data-search-product="${product.id}"]`).waitFor();
  await staff.locator('#product-search').press('ArrowDown');
  await staff.locator('#product-search').press('Enter');
  await staff.locator('dialog[open] #add-item').click();
  await staff.locator('[data-cart-row]').waitFor();
  assert.match(await staff.locator('[data-cart-total]').textContent(), /10\.000/);
  await staff.locator('#checkout [name=customerName]').fill('Pembeli Uji Bunga');
  await staff.locator('#checkout [name=phone]').fill('081235553761');
  const original = await staff.locator('[data-cart-row]').getAttribute('data-cart-row');

  await admin.locator('[data-view=master]').click();
  await admin.locator(`[data-edit-product="${product.id}"]`).click();
  await admin.getByRole('tab', { name: 'Kebutuhan Produksi' }).click();
  const price = admin.locator('dialog[open] .money-input input').filter({ visible: true });
  const priceFields = await price.count();
  assert.ok(priceFields > 0);
  const priceInput = admin.locator('dialog[open] label').filter({ hasText: /^Harga Jual/ }).locator('input').first();
  if (await priceInput.count()) await priceInput.fill('12000'); else await price.nth(priceFields - 1).fill('12000');
  const [saved] = await Promise.all([
    admin.waitForResponse(r => new URL(r.url()).pathname === '/api/products/' + product.id && r.request().method() === 'PUT'),
    admin.locator('dialog[open] #product-form button[type=submit]').click()
  ]);
  assert.equal(saved.status(), 200, await saved.text());
  assert.equal((await saved.json()).price, 12_000);
  await admin.locator('dialog[open]').waitFor({ state: 'hidden' });

  const notification = staff.locator('.toast-card[data-state=refresh]').filter({ hasText: /Harga produk|Pembaruan data/ });
  await notification.waitFor();
  assert.match(await staff.locator('[data-cart-total]').textContent(), /10\.000/);
  assert.equal(await staff.locator('[data-cart-row]').getAttribute('data-cart-row'), original);
  await staff.waitForTimeout(4100);
  assert.equal(await notification.count(), 1);
  await shot(staff, 'Manna-POS-Refresh-Snackbar');
  await notification.getByRole('button', { name: 'Tutup notifikasi' }).click();
  await notification.waitFor({ state: 'hidden' });
  await staff.waitForTimeout(1150);
  assert.equal(await notification.count(), 0);
  await staff.locator('#account-menu summary').click();
  await staff.locator('#refresh-btn [data-refresh-indicator]').waitFor();
  assert.equal(await staff.locator('#refresh-btn').getAttribute('title'), 'Pembaruan data tersedia');
  await shot(staff, 'Manna-POS-Refresh-Indikator');

  const failRefresh = route => route.fulfill({ status: 503, json: { error: 'Refresh belum berhasil (uji)' } });
  await staff.route('**/api/orders/check', failRefresh);
  await staff.locator('#refresh-btn').click();
  const retryFeedback = staff.locator('.toast-card').filter({ hasText: 'Layanan sementara tidak tersedia.' });
  await retryFeedback.waitFor();
  assert.equal(await staff.locator('#refresh-btn').getAttribute('title'), 'Pembaruan data tersedia');
  assert.match(await staff.locator('[data-cart-total]').textContent(), /10\.000/);
  await staff.unroute('**/api/orders/check', failRefresh);
  await retryFeedback.getByRole('button', { name: 'Tutup notifikasi' }).click();
  await staff.locator('#account-menu summary').click();
  await staff.locator('#refresh-btn').click();
  const review = staff.getByRole('dialog', { name: 'Perubahan Harga Produk' });
  await review.waitFor();
  assert.match(await review.textContent(), /10\.000/);
  assert.match(await review.textContent(), /12\.000/);
  await shot(staff, 'Manna-POS-Refresh-Tinjauan-Harga');
  await review.getByRole('button', { name: 'Nanti' }).click();
  assert.match(await staff.locator('[data-cart-total]').textContent(), /10\.000/);
  assert.equal(await staff.locator('#pay-order').isDisabled(), true);

  await staff.locator('#account-menu summary').click();
  await staff.locator('#refresh-btn').click();
  await review.getByRole('button', { name: 'Perbarui Harga' }).click();
  assert.match(await staff.locator('[data-cart-total]').textContent(), /12\.000/);
  assert.equal(await staff.locator('#checkout [name=customerName]').inputValue(), 'Pembeli Uji Bunga');
  assert.equal(await staff.locator('#checkout [name=phone]').inputValue(), '081235553761');
  assert.equal(await staff.locator('[data-cart-row]').getAttribute('data-cart-row'), original);
  assert.equal(await staff.locator('#refresh-btn').getAttribute('title'), 'Muat ulang data');
  assert.equal(bootstraps, 0);

  await owner.ok('/api/products/' + product.id, 'PUT', { ...product, price: 12_000, active: false });
  await staff.locator('.toast-action').filter({ hasText: 'Refresh' }).click();
  await staff.locator('.cart-refresh-issue').waitFor();
  assert.equal(await staff.locator('[data-cart-row]').count(), 1);
  assert.equal(await staff.locator('#pay-order').isDisabled(), true);

  await staff.route('**/api/data-revisions*', async route => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, appVersion: 'uji-release-berikutnya' } });
  });
  const update = staff.locator('.toast-card[data-state=refresh]').filter({ hasText: 'Versi baru Manna POS tersedia' });
  await update.waitFor();
  await shot(staff, 'Manna-POS-Refresh-Versi-Baru');
  await update.getByRole('button', { name: 'Update', exact: true }).click();
  const confirmation = staff.getByRole('dialog', { name: 'Perbarui Manna POS?' });
  await confirmation.getByRole('button', { name: 'Nanti' }).click();
  assert.equal(await staff.locator('[data-cart-row]').count(), 1);
  await staff.setViewportSize({ width: 390, height: 844 });
  const updateBounds = await update.boundingBox();
  assert.ok(updateBounds && updateBounds.x >= 0 && updateBounds.x + updateBounds.width <= 390);
  await staff.setViewportSize({ width: 1440, height: 900 });

  await staffContext.setOffline(true);
  await staff.waitForTimeout(120);
  const offline = checks;
  await staff.waitForTimeout(1100);
  assert.equal(checks, offline);
  await staffContext.setOffline(false);
  await staff.waitForResponse(r => new URL(r.url()).pathname === '/api/data-revisions');
  await staff.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const hidden = checks;
  await staff.waitForTimeout(1100);
  assert.equal(checks, hidden);
  const otherTab = await staffContext.newPage();
  try {
    const otherCheck = otherTab.waitForResponse(r => new URL(r.url()).pathname === '/api/data-revisions' && r.ok());
    await otherTab.goto(base);
    await otherCheck;
    assert.equal(checks, hidden);
  } finally { await otherTab.close(); }
  await staff.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(maxRequests, 1);
  await owner.ok('/api/users/' + cashier.id, 'PUT', { ...cashier, permissions: ['orders.view'] });
  await staff.locator('#login-view').waitFor();
  const signedOut = checks;
  await staff.waitForTimeout(1100);
  assert.equal(checks, signedOut);
  assert.deepEqual(errors, []);
});
