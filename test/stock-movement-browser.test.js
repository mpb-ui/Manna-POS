import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { compareMasterNames } from '../public/master-filters.js';
import { witaDay } from '../public/order-rules.js';
import { stockUpdatedKey } from '../public/stock-scan-rules.js';
import {
  archivedCategory, emptyCategory, invoiceCode, movementDay, nextMovementDay, posterCategory, startStockMovementStage
} from './helpers/stock-movement-fixture.js';
import { stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshotDir = process.env.TEST_STOCK_MOVEMENT_SCREENSHOTS;

test('Mutasi Stok memuat hasil dan mempertahankan ketiga filter tanpa menimpa Daftar Bahan', {
  skip: !executablePath, timeout: 90_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockMovementStage(t, process.env.TEST_SECURITY_DATABASE_URL);
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Gudang Uji', username: 'gudang-filter', role: 'WAREHOUSE', pin: '5678' });
  const warehouse = await stockTestLogin(base, 'gudang-filter', '5678');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, timezoneId: 'America/Los_Angeles' });
  const setSession = async session => {
    await context.clearCookies();
    await context.addCookies([{ name: 'manna_session', value: session.cookie.split('=')[1], url: base, httpOnly: true }]);
  };
  await setSession(owner);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  const panel = page.locator('.stock-movement-panel');
  const list = panel.locator('#stock-movement-list');
  const date = panel.locator('#stock-movement-date');
  const category = panel.locator('#stock-movement-category');
  const search = panel.locator('#stock-movement-search');
  const more = panel.getByRole('button', { name: 'Mutasi lainnya' });
  const stockSearch = page.locator('#stock-search');
  const stockCategory = page.locator('#stock-category');
  const empty = list.getByText('Tidak ada mutasi stok yang sesuai.', { exact: true });
  const rows = () => list.locator('.stock-movement').count();
  const idle = () => panel.locator('#stock-movement-list:not([aria-busy])').waitFor();
  const openStock = async () => {
    await page.locator('[data-view=stock]').waitFor();
    if (!(await panel.isVisible())) await page.locator('[data-view=stock]').click();
    await idle();
  };
  const values = async () => [await date.inputValue(), await category.inputValue(), await search.inputValue()];
  const shot = async name => {
    if (!screenshotDir) return;
    await mkdir(screenshotDir, { recursive: true });
    const options = { path: join(screenshotDir, name + '.png'), animations: 'disabled' };
    await page.evaluate(() => document.activeElement.blur());
    if (name === '01-mutasi-stok-desktop') {
      const viewport = page.viewportSize();
      await page.setViewportSize({ ...viewport, height: 1060 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const clip = await panel.boundingBox();
      await page.screenshot({ ...options, clip: { ...clip, height: Math.min(clip.height, 638) } });
      await page.setViewportSize(viewport);
    } else await panel.locator('.stock-movement-head').screenshot(options);
  };
  await openStock();
  assert.deepEqual(await values(), [witaDay(), '', '']);
  const choices = await category.locator('option').allTextContents();
  assert.equal(choices[0], 'Semua kategori');
  assert.ok(choices.includes(emptyCategory));
  assert.deepEqual(choices.slice(1), choices.slice(1).sort(compareMasterNames));
  assert.equal(await search.getAttribute('placeholder'), 'Cari bahan atau SKU');
  await date.fill(movementDay);
  await idle();
  assert.equal(await rows(), 15);
  const geometry = await panel.evaluate(el => {
    const outer = el.getBoundingClientRect();
    return ['#stock-movement-title', '.stock-movement-date', '.stock-movement-category', '.stock-movement-search']
      .map(selector => {
        const rect = el.querySelector(selector).getBoundingClientRect();
        return [rect.x - outer.x, rect.y - outer.y, rect.width, rect.height];
      });
  });
  assert.deepEqual(geometry.slice(1), [[16, 50, 161.5, 36], [185.5, 50, 153.5, 36], [16, 94, 323, 36]]);
  assert.deepEqual(geometry[0].slice(0, 2), [16, 16]);
  assert.deepEqual(await panel.locator('img').evaluateAll(icons => icons.map(icon => [icon.naturalWidth, icon.naturalHeight])), [[12, 12], [16, 16]]);
  await page.evaluate(() => document.fonts.ready);
  await shot('01-mutasi-stok-desktop');
  await list.getByRole('button', { name: 'Detail pesanan ' + invoiceCode }).first().click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByText(invoiceCode, { exact: true }).first().waitFor();
  await dialog.locator('.invoice-detail-close, .detail-close').first().click();

  let bootstraps = 0;
  const requests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/bootstrap') bootstraps++;
    if (url.pathname === '/api/stock-movements') requests.push(Object.fromEntries(url.searchParams));
  });
  await stockCategory.selectOption('Kertas');
  await stockSearch.fill('Art Paper');
  await stockSearch.evaluate(node => { globalThis.stockListControl = node; });
  await category.selectOption(posterCategory);
  await idle();
  const prior = requests.length;
  await search.pressSequentially('Qa-AlB-BaRU', { delay: 25 });
  await idle();
  assert.equal(requests.length - prior, 1);
  assert.deepEqual(requests.at(-1), { date: movementDay, category: posterCategory, search: 'Qa-AlB-BaRU', offset: '0', limit: '15' });
  assert.equal(await rows(), 15);
  assert.equal(await search.evaluate(input => input === document.activeElement && input.selectionStart === input.value.length), true);
  await more.click();
  await idle();
  assert.equal(await rows(), 18);
  assert.equal(requests.at(-1).offset, '15');
  assert.equal(await more.isVisible(), false);
  await date.fill(nextMovementDay);
  await idle();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'Qa-AlB-BaRU']);
  assert.equal(requests.at(-1).offset, '0');
  assert.equal(await rows(), 1);
  await category.selectOption(emptyCategory);
  await empty.waitFor();
  assert.deepEqual(await values(), [nextMovementDay, emptyCategory, 'Qa-AlB-BaRU']);
  await search.fill('');
  await idle();
  assert.ok(await empty.isVisible());
  assert.deepEqual(await values(), [nextMovementDay, emptyCategory, '']);
  await category.selectOption('');
  await idle();
  assert.equal(await rows(), 1);
  await search.fill('qa-alb');
  await idle();
  await category.selectOption(posterCategory);
  await idle();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'qa-alb']);
  assert.equal(await stockSearch.inputValue(), 'Art Paper');
  assert.equal(await stockCategory.inputValue(), 'Kertas');
  assert.equal(await stockSearch.evaluate(node => globalThis.stockListControl === node), true);
  assert.equal(bootstraps, 0);

  for (const width of [390, 320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await panel.evaluate(el => {
      const outer = el.getBoundingClientRect();
      const controls = [...el.querySelectorAll('.stock-movement-category, .stock-movement-date, .stock-movement-search')];
      return outer.left >= 0 && outer.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1
        && controls.every(node => node.getBoundingClientRect().right <= outer.right);
    }));
    if (width === 390) await shot('02-mutasi-stok-mobile');
  }
  await page.locator('#account-menu summary').click();
  const [refresh] = await Promise.all([
    page.waitForResponse(res => res.url().includes('/api/data-refresh?view=stock&section=inventory')),
    page.locator('#refresh-btn').click()
  ]);
  assert.equal(refresh.status(), 200);
  await idle();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'qa-alb']);
  assert.equal(bootstraps, 0);
  await search.focus();
  await search.evaluate(node => node.setSelectionRange(3, 3));
  await owner.ok('/api/inventory/QA-ALB-BARU', 'PATCH', {
    change: 1, reason: 'Mutasi baru selama filter aktif', movementDate: nextMovementDay
  });
  await page.evaluate(key => window.dispatchEvent(new StorageEvent('storage', { key })), stockUpdatedKey);
  await list.getByText(/Mutasi baru selama filter aktif/).waitFor();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'qa-alb']);
  assert.equal(await search.evaluate(node => node === document.activeElement && node.selectionStart === 3), true);

  await page.locator('[data-view=pos]').click();
  await page.locator('#product-search').waitFor();
  await openStock();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'qa-alb']);
  await page.reload();
  await openStock();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'qa-alb']);
  await setSession(warehouse);
  await page.reload();
  await openStock();
  assert.deepEqual(await values(), [witaDay(), '', '']);
  await date.fill(movementDay);
  await idle();
  await category.selectOption(archivedCategory);
  await idle();
  await search.fill('Kaos');
  await idle();
  assert.deepEqual(await values(), [movementDay, archivedCategory, 'Kaos']);
  await setSession(owner);
  await page.reload();
  await openStock();
  assert.deepEqual(await values(), [nextMovementDay, posterCategory, 'qa-alb']);

  await date.fill(movementDay);
  await idle();
  await category.selectOption('');
  await idle();
  let received, release, finished;
  const outdatedStarted = new Promise(resolve => { received = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const outdatedFinished = new Promise(resolve => { finished = resolve; });
  t.after(release);
  await page.route('**/api/stock-movements?**', async route => {
    if (new URL(route.request().url()).searchParams.get('search') !== 'Albatros Lama') return route.continue();
    try {
      const response = await route.fetch();
      received();
      await gate;
      await route.fulfill({ response });
    } catch { /* The old request may be aborted by Chromium before delivery. */ }
    finally { finished(); }
  });
  await search.fill('Albatros Lama');
  await outdatedStarted;
  await search.fill('Kaos Hitam');
  await idle();
  await list.getByText('Kaos Hitam Uji', { exact: true }).waitFor();
  release();
  await outdatedFinished;
  assert.equal(await rows(), 1);
  assert.equal(await list.getByText('Kaos Hitam Uji', { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});
