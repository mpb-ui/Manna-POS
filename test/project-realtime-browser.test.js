import { administrativeCancellation } from './helpers/administrative-cancellation.js';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_PROJECT_SCREENSHOTS;
const live = '[data-project-connection="live"]';
const fixture = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1, finishing: [] };
const itemPath = (order, item) => `/api/orders/${order.id}/items/${item.itemId}`;

test('Project Management synchronizes three browser sessions with focused edits, recovery and per-item pickup', {
  skip: !executablePath, timeout: 90_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_PROJECT_BROWSER_DATABASE_URL || '' });
  const owner = await stockTestLogin(base);
  for (const [name, role] of [['Gema', 'MANAGER'], ['Qori', 'MANAGER'], ['Cc', 'PRINT']]) {
    await owner.ok('/api/users', 'POST', { name, username: name.toLowerCase(), pin: '5678', role, briefingProfile: 'none' });
  }
  const actors = await Promise.all(['gema', 'qori', 'cc'].map(name => stockTestLogin(base, name, '5678')));
  assert.equal(new Set(actors.map(actor => actor.user.id)).size, 3);
  await owner.ok('/api/inventory/BHN-BLF', 'PATCH', { change: 30, reason: 'Fixture Project Management real-time' });
  const order = await owner.ok('/api/orders', 'POST', {
    customerName: 'Meruorah Labuan Bajo', phone: '081234501771', deadline: '2026-12-05T15:00:00+08:00',
    items: [{ ...fixture, productionNote: 'Catatan awal' }, fixture, fixture, fixture, fixture, fixture, fixture, fixture, fixture, fixture, fixture, fixture, fixture, fixture]
  });
  await owner.ok('/api/orders/' + order.id + '/payments', 'POST', { amount: order.total, method: 'TUNAI' });
  const [first, second, third, fourth] = order.items;
  for (const item of [first, second, third, fourth]) {
    await owner.ok(itemPath(order, item) + '/design-pic', 'PATCH', { designPic: 'Gema' });
  }

  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const errors = [];
  const clients = [];
  for (const actor of actors) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Makassar' });
    await context.addCookies([{ name: 'manna_session', value: actor.cookie.split('=')[1], url: base, httpOnly: true }]);
    await context.addInitScript(() => {
      const NativeSource = window.EventSource;
      window.projectTest = { streams: [], frames: [], bootstraps: 0, snapshots: 0 };
      window.EventSource = class extends NativeSource {
        constructor(...args) {
          super(...args);
          window.projectTest.streams.push(this);
          this.addEventListener('project.changed', event => window.projectTest.frames.push(JSON.parse(event.data)));
        }
      };
      const nativeFetch = window.fetch;
      window.fetch = (...args) => {
        if (args[0].startsWith('/api/bootstrap')) window.projectTest.bootstraps += 1;
        if (args[0] === '/api/projects/sync') window.projectTest.snapshots += 1;
        return nativeFetch(...args);
      };
      // Advance the fallback interval in this test. Timing on the actual
      // 60-second interval is measured separately in the load comparison.
      const timeout = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) => timeout(callback, delay === 60_000 ? 750 : delay, ...args);
      const interval = window.setInterval;
      window.setInterval = (callback, delay, ...args) => interval(callback, delay === 30_000 ? 250 : delay, ...args);
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.goto(base);
    await page.locator('#app-shell').waitFor();
    await page.locator('[data-view=projects]').click();
    await page.locator(live).waitFor();
    clients.push({ context, page });
  }
  const [a, b, c] = clients.map(client => client.page);
  const shot = async (page, filename) => {
    if (screenshots) await page.screenshot({ path: join(screenshots, filename + '.png'), animations: 'disabled' });
  };
  const row = (page, item) => page.locator(`[data-project-row-item="${item.itemId}"]`);
  const pic = (page, item) => row(page, item).locator('[data-project-pic-item]');
  const status = (page, item) => row(page, item).locator('[data-project-status-item]');
  const inStage = (page, item, stage) => page.locator(`[data-project-stage="${stage}"] [data-project-row-item="${item.itemId}"]`);
  const fieldHasValue = (page, selector, value) => page.waitForFunction(([selector, value]) => document.querySelector(selector)?.value === value, [selector, value]);
  const picValue = (page, item, value) => fieldHasValue(page, `[data-project-pic-item="${item.itemId}"]`, value);

  await c.locator('[data-project-view=kanban]').click();
  const scrollX = await c.locator('.kanban-wrap').evaluate(element => { element.scrollLeft = 35; return element.scrollLeft; });
  await b.locator('#project-search').fill('Meruorah');
  await b.locator('#project-deadline-sort').selectOption('farthest');
  await b.locator('[data-project-group=DESAIN]').click();
  assert.equal(await b.locator('[data-project-group=DESAIN]').getAttribute('aria-expanded'), 'false');
  await a.locator('[data-project-pic-item]').first().waitFor();
  await pic(a, first).selectOption('Qori');
  await row(c, first).getByText('Qori', { exact: true }).waitFor();
  assert.equal(await b.locator('[data-project-group=DESAIN]').getAttribute('aria-expanded'), 'false');
  await b.locator('[data-project-group=DESAIN]').click();
  await picValue(b, first, 'Qori');
  await b.locator('#project-status').selectOption('DESAIN');
  await b.locator('#project-search').focus();
  await owner.ok(itemPath(order, third) + '/hold', 'PATCH', { reason: 'Menunggu approval customer', note: 'Proof tercetak' });
  await row(b, third).getByText('Menunggu ACC', { exact: true }).waitFor();
  assert.equal(await b.locator('#project-search').evaluate(input => input === document.activeElement && input.value === 'Meruorah'), true);
  assert.equal(await b.locator('#project-status').inputValue(), 'DESAIN');
  assert.equal(await b.locator('#project-deadline-sort').inputValue(), 'farthest');
  assert.equal(await c.locator('.kanban-wrap').evaluate(element => element.scrollLeft), scrollX);
  await b.locator('#project-status').selectOption('all');

  await pic(b, first).focus();
  await pic(a, first).selectOption('Cc/Ko');
  await row(c, first).getByText('Cc/Ko', { exact: true }).waitFor();
  assert.equal(await pic(b, first).inputValue(), 'Qori');
  await pic(b, first).selectOption('Gema');
  await b.locator('.toast-title').getByText('Pekerjaan ini telah diperbarui oleh pengguna lain.', { exact: true }).waitFor();
  await picValue(b, first, 'Cc/Ko');

  const neutralScroll = await b.evaluate(() => { window.scrollTo(0, 200); return scrollY; });
  await owner.ok(itemPath(order, fourth) + '/design-pic', 'PATCH', { designPic: 'Qori' });
  await picValue(b, fourth, 'Qori');
  assert.equal(await b.evaluate(() => scrollY), neutralScroll);
  const pics = (await owner.ok('/api/bootstrap?view=master')).pics;
  const currentPic = pics.find(pic => pic.name === 'Cc/Ko');
  await owner.ok('/api/pics/' + currentPic.id, 'PUT', { name: 'Cc/Ko Produksi' });
  await picValue(b, first, 'Cc/Ko Produksi');
  await row(c, first).getByText('Cc/Ko Produksi', { exact: true }).waitFor();
  assert.equal(await row(c, first).locator('.project-pic-gray').count(), 1);
  const beforeBootstraps = await Promise.all(clients.map(({ page }) => page.evaluate(() => window.projectTest.bootstraps)));
  await status(a, second).selectOption('CETAK');
  await inStage(b, second, 'CETAK').waitFor();
  await inStage(c, second, 'CETAK').waitFor();
  await status(a, first).selectOption('SELESAI');
  await inStage(b, first, 'SELESAI').waitFor();
  await inStage(c, first, 'SELESAI').waitFor();
  assert.equal(await row(b, first).getByRole('button', { name: 'Pesanan Diambil' }).count(), 1);
  assert.equal(await row(c, first).getByRole('button', { name: 'Pesanan Diambil' }).count(), 0);
  await b.getByRole('button', { name: 'Tutup notifikasi', exact: true }).evaluateAll(buttons => buttons.forEach(button => button.click()));
  for (const [page, file] of [[a, 'Manna-POS-SSE-A-Live'], [b, 'Manna-POS-SSE-B-List'], [c, 'Manna-POS-SSE-C-Kanban']]) await shot(page, file);

  // Both replayed frames and older revisions must leave the current row alone.
  await b.evaluate(() => {
    const { streams, frames } = window.projectTest;
    const stream = streams.at(-1), last = frames.at(-1);
    for (const data of [last, { ...frames[0], sequence: last.sequence }]) {
      stream.dispatchEvent(new MessageEvent('project.changed', { data: JSON.stringify(data) }));
    }
  });
  assert.equal(await inStage(b, first, 'SELESAI').count(), 1);
  assert.equal(await row(b, first).count(), 1);

  await row(b, third).locator('.project-product-heading strong').click();
  const dialog = b.locator('.project-item-dialog[open]');
  const note = dialog.locator('[name=productionNote]');
  await note.fill('Draft catatan pengguna B');
  const url = 'https://drive.google.com/drive/folders/uji-sse';
  await owner.ok(itemPath(order, third) + '/production-details', 'PATCH', {
    expectedRevision: 0, productionNote: 'Catatan pengguna A', driveUrl: url
  });
  await owner.ok(itemPath(order, second) + '/deadline', 'PATCH', { deadline: '2026-12-04T13:00:00+08:00' });
  await row(c, third).locator(`a[href="${url}"]`).waitFor();
  await b.locator('[data-project-reconcile]').waitFor();
  assert.equal(await note.inputValue(), 'Draft catatan pengguna B');
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click();
  assert.equal(await note.inputValue(), 'Draft catatan pengguna B');
  await dialog.getByRole('button', { name: 'Muat data terbaru' }).click();
  await fieldHasValue(b, '.project-item-dialog [name=driveUrl]', url);
  assert.equal(await note.inputValue(), 'Draft catatan pengguna B');
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await owner.ok(itemPath(order, third) + '/production-details')).item.productionNote, 'Draft catatan pengguna B');

  await row(a, first).getByRole('button', { name: 'Pesanan Diambil', exact: true }).click();
  const pickup = a.getByRole('dialog', { name: 'Pesanan Diambil', exact: true });
  await pickup.locator('[name=pickedUpBy]').fill('Kurir Uji');
  await pickup.getByRole('button', { name: 'Konfirmasi Pengambilan' }).click();
  await row(b, first).waitFor({ state: 'hidden' });
  await row(c, first).waitFor({ state: 'hidden' });
  await row(b, second).waitFor();
  assert.deepEqual(await Promise.all(clients.map(({ page }) => page.evaluate(() => window.projectTest.bootstraps))), beforeBootstraps);

  const extra = await owner.ok('/api/orders', 'POST', {
    customerName: 'Larantuka', phone: '081239000228', items: [fixture]
  });
  await owner.ok('/api/orders/' + extra.id + '/payments', 'POST', { amount: 100, method: 'TUNAI' });
  await row(b, extra.items[0]).waitFor({ state: 'hidden' }); // search still filters this customer
  await b.waitForFunction(() => document.querySelector('#active-count').textContent === '2');
  await row(c, extra.items[0]).waitFor();
  await administrativeCancellation(owner.ok, extra.id, {
    reason: 'Pembatalan fixture SSE', disposition: 'REFUND', method: 'TUNAI', requestId: 'browser-fixture-cancel-sse'
  });
  await row(c, extra.items[0]).waitFor({ state: 'hidden' });
  await b.waitForFunction(() => document.querySelector('#active-count').textContent === '1');

  const target = new Date(Date.now() + 15_000).toISOString();
  await owner.ok(itemPath(order, second) + '/deadline', 'PATCH', { deadline: target });
  await row(c, second).locator('.project-deadline.today').waitFor();
  const beforeTick = await c.evaluate(() => window.projectTest.snapshots);
  await c.evaluate(() => { const now = Date.now; Date.now = () => now() + 25_000; });
  await row(c, second).locator('.project-deadline.late').waitFor();
  assert.equal(await c.evaluate(() => window.projectTest.snapshots), beforeTick);

  // Hold SSE unavailable while REST remains reachable. Confirm recovery of a
  // change made after the initial recovery request through the fallback alone.
  await b.getByRole('button', { name: 'Tutup notifikasi', exact: true }).evaluateAll(buttons => buttons.forEach(button => button.click()));
  const bContext = clients[1].context;
  await b.route('**/api/projects/events', route => route.abort());
  await bContext.setOffline(true);
  await b.locator('[data-project-connection="offline"]').waitFor();
  await bContext.setOffline(false);
  await b.locator('[data-project-connection="reconnecting"]').waitFor();
  await shot(b, 'Manna-POS-SSE-Menghubungkan-Ulang');
  await b.locator('[data-project-connection="fallback"]').waitFor();
  await owner.ok(itemPath(order, fourth) + '/design-pic', 'PATCH', { designPic: 'Cc/Ko Produksi' });
  await picValue(b, fourth, 'Cc/Ko Produksi');
  assert.equal(await b.locator('[data-project-sync-text]').textContent(), 'Sinkronisasi otomatis setiap menit');
  await shot(b, 'Manna-POS-SSE-Fallback');
  await b.unroute('**/api/projects/events');
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await b.locator(live).waitFor();
  await owner.ok(itemPath(order, fourth) + '/design-pic', 'PATCH', { designPic: 'Gema' });
  await picValue(b, fourth, 'Gema');
  const latestStreamCount = await b.evaluate(() => window.projectTest.streams.length);
  await b.evaluate(() => {
    const { streams, frames } = window.projectTest;
    const latest = frames.at(-1);
    streams.at(-1).dispatchEvent(new MessageEvent('project.changed', {
      data: JSON.stringify({ ...latest, sequence: latest.sequence + 2 })
    }));
  });
  await b.waitForFunction(count => window.projectTest.streams.length > count, latestStreamCount);
  await b.locator(live).waitFor();
  await picValue(b, fourth, 'Gema');
  const recovered = await b.evaluate(() => window.projectTest.snapshots);
  await b.waitForTimeout(900);
  assert.equal(await b.evaluate(() => window.projectTest.snapshots), recovered);
  const active = page => page.evaluate(() => window.projectTest.streams.filter(stream => stream.readyState !== 2).length);
  for (let i = 0; i < 2; i++) {
    await b.locator('[data-view=order-history]').click();
    await b.waitForFunction(() => window.projectTest.streams.every(stream => stream.readyState === 2));
    assert.equal(await active(b), 0);
    await b.locator('[data-view=projects]').click();
    await b.locator(live).waitFor();
    assert.equal(await active(b), 1);
  }
  await actors[2].ok('/api/logout', 'POST', {});
  await c.locator('#login-view').waitFor();
  assert.equal(await active(c), 0);
  assert.deepEqual(errors, []);
});
