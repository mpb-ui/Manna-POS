import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const out = process.env.TEST_DESIGN_QUEUE_SCREENSHOTS;
const itemPath = (order, item) => `/api/orders/${order.id}/items/${item.itemId}`;
const data = (page, item, name) => page.locator(`[data-project-${name}-item="${item.itemId}"]`);
const job = (page, item, stage) => page.locator(`[data-project-stage="${stage}"] [data-project-row-item="${item.itemId}"]`);

test('List dan Kanban menyinkronkan Antrian Design serta Layout tanpa reload', {
  skip: !executablePath, timeout: 80_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_DESIGN_QUEUE_BROWSER_DATABASE_URL || '' });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Operator Uji Design', username: 'operator-uji-design', role: 'DESIGN', pin: '5678', briefingProfile: 'none' });
  const operator = await stockTestLogin(base, 'operator-uji-design', '5678');
  assert.notEqual(owner.user.id, operator.user.id);

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 2 * 86_400_000));
  const deadline = `${day}T14:45:00+08:00`;
  const print = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 };
  const archive = await owner.ok('/api/orders', 'POST', {
    customerName: 'Studio Cetak Uji', phone: '081299258012', deadline, items: [print, print, print]
  });
  await owner.ok('/api/inventory/BHN-BLF', 'PATCH', { change: 40, reason: 'Saldo staging Antrian' });
  await owner.ok(`/api/orders/${archive.id}/payments`, 'POST', { amount: archive.total, method: 'TUNAI' });
  for (const [index, status] of ['CETAK', 'FINISHING', 'SELESAI'].entries()) {
    const path = itemPath(archive, archive.items[index]);
    await owner.ok(path + '/design-pic', 'PATCH', { designPic: 'Cc/Ko' });
    await owner.ok(path + '/project-status', 'PATCH', { expectedStatus: 'DESAIN', status });
  }
  const driveUrl = 'https://drive.google.com/drive/folders/uji-antrian-design';
  await owner.ok(itemPath(archive, archive.items[0]) + '/production-details', 'PATCH', {
    expectedRevision: 0, productionNote: '', driveUrl
  });
  await owner.ok('/api/briefing/open', 'POST', {});

  const outdoor = (await owner.ok('/api/bootstrap?view=pos')).products.find(product => product.id === 'fl-280-glossy');
  const cut = outdoor.finishing.find(item => item.name === 'Potong Pas Gambar');
  const fl = { productId: outdoor.id, imageWidthCm: 100, imageLengthCm: 200, finishing: [{ id: cut.id }] };
  const mixed = await owner.ok('/api/orders', 'POST', {
    customerName: 'Nusa Kreatif Uji', phone: '081299258013', deadline, items: [
      { ...fl, quantity: 3, fileServiceId: 'READY' },
      { ...fl, quantity: 2, fileServiceId: 'DESIGN_A', fileServiceQuantity: 1 },
      { productId: 'poster-albatros', sizeVariantId: 'a1', quantity: 2, fileServiceId: 'DESIGN_D' },
      { productId: 'spanduk-template', width: 1.5, length: 1, quantity: 1, templateDesign: 'SB-01' }
    ]
  });
  const [ready, design, albatros, banner] = mixed.items;

  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  if (out) await mkdir(out, { recursive: true });
  const errors = [];
  async function board(actor) {
    const context = await browser.newContext({ viewport: { width: 1422, height: 970 }, timezoneId: 'Asia/Makassar' });
    await context.addCookies([{ name: 'manna_session', value: actor.cookie.split('=')[1], url: base, httpOnly: true }]);
    await context.addInitScript(() => {
      window.queueRequests = { streams: 0, bootstrap: 0, sync: 0 };
      window.EventSource = class extends EventSource {
        constructor(url, options) {
          super(url, options);
          if (url === '/api/projects/events') window.queueRequests.streams++;
        }
      };
      const fetch = window.fetch;
      window.fetch = (url, options) => {
        if (String(url).startsWith('/api/bootstrap')) window.queueRequests.bootstrap++;
        if (url === '/api/projects/sync') window.queueRequests.sync++;
        return fetch(url, options);
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#app-shell').waitFor();
    const nav = page.locator('[data-view=projects]');
    if ((await nav.getAttribute('aria-current')) !== 'page') await nav.click();
    await page.locator('[data-project-connection=live]').waitFor();
    return page;
  }
  const list = await board(owner);
  const kanban = await board(operator);
  await kanban.locator('[data-project-view=kanban]').click();
  const shot = async (page, name, options = { fullPage: true }) => {
    if (out) await page.screenshot({ path: join(out, `Manna-POS-Antrian-${name}.png`), animations: 'disabled', ...options });
  };
  const pages = [list, kanban];
  const requests = () => Promise.all(pages.map(page => page.evaluate(() => window.queueRequests)));
  const before = await requests();
  assert.ok(before.every(count => count.streams === 1 && count.sync === 1));
  assert.equal(await data(list, design, 'status').count(), 0);
  const countBefore = Number(await list.locator('#active-count').textContent());
  const started = performance.now();
  await owner.ok(`/api/orders/${mixed.id}/payments`, 'POST', { amount: 10_000, method: 'TUNAI', requestId: 'staging-browser-queue-dp' });
  await Promise.all(pages.flatMap(page => [job(page, design, 'ANTRIAN_DESAIN').waitFor(), job(page, ready, 'DESAIN').waitFor()]));
  t.diagnostic(`Konfirmasi ke dua tampilan SSE: ${Math.round(performance.now() - started)} ms`);
  assert.equal(Number(await list.locator('#active-count').textContent()), countBefore + 1);
  assert.equal(await list.locator('#active-count').textContent(), await kanban.locator('#active-count').textContent());

  const status = (item, page = list) => data(page, item, 'status');
  const pic = (item, page = list) => data(page, item, 'pic');
  for (const [item, assigned] of [[design, 'Gema'], [albatros, 'Qori'], [ready, 'Cc/Ko'], [banner, 'Gema']]) {
    await pic(item).selectOption(assigned);
  }
  await job(kanban, albatros, 'ANTRIAN_DESAIN').getByText('Qori', { exact: true }).waitFor();
  await owner.ok(itemPath(mixed, ready) + '/hold', 'PATCH', { reason: 'Menunggu approval customer', note: 'Menunggu ACC file siap cetak' });
  await job(list, ready, 'DESAIN').getByText('Menunggu ACC', { exact: true }).waitFor();
  await job(list, design, 'ANTRIAN_DESAIN').getByText(/Design A$/).waitFor();
  await job(kanban, albatros, 'ANTRIAN_DESAIN').getByText(/Design D$/).waitFor();
  await job(list, banner, 'ANTRIAN_DESAIN').getByText(/Design Template SB-01$/).waitFor();
  assert.equal(await status(ready).locator('option:checked').textContent(), 'Antrian Layout');
  assert.equal(await status(design).locator('option:checked').textContent(), 'Antrian Design');
  assert.equal(await list.locator('[data-project-group]').first().textContent(), 'Antrian Design');
  assert.deepEqual(await status(design).locator('option').allTextContents(), ['Antrian Design', 'Antrian Layout', 'Proses Cetak', 'Finishing', 'Siap Diambil']);
  const red = job(list, design, 'ANTRIAN_DESAIN');
  assert.equal(await red.locator('.project-status-dot').evaluate(dot => getComputedStyle(dot).backgroundColor), 'rgb(255, 41, 27)');
  assert.equal(await list.locator('[data-project-group=ANTRIAN_DESAIN] .project-stage-label').evaluate(ribbon => getComputedStyle(ribbon).backgroundColor), 'rgb(255, 41, 27)');
  await list.evaluate(async () => { await document.fonts.ready; });
  for (const item of [design, banner]) {
    const spec = job(list, item, 'ANTRIAN_DESAIN').locator('.project-product-summary > span');
    assert.equal(await spec.evaluate(span => span.getClientRects().length), 1);
  }
  const driveLink = job(list, archive.items[0], 'CETAK').getByRole('link', { name: /Buka file Google Drive/ });
  assert.equal(await driveLink.getAttribute('href'), driveUrl);
  assert.ok(await driveLink.isVisible());

  const selectionFits = select => select.evaluate(element => {
    const style = getComputedStyle(element);
    const measure = document.createElement('canvas').getContext('2d');
    measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return [...element.options].every(option => measure.measureText(option.label).width <= available);
  });
  const pickupRow = job(list, archive.items[2], 'SELESAI');
  for (const width of [1422, 1050, 390]) {
    await list.setViewportSize({ width, height: 970 });
    assert.ok(await selectionFits(status(design)), `Teks status terpotong pada ${width}px`);
    const dropdown = await pickupRow.locator('.project-status-control').boundingBox();
    const button = await pickupRow.getByRole('button', { name: 'Pesanan Diambil' }).boundingBox();
    assert.ok(dropdown && button && dropdown.x + dropdown.width <= button.x && Math.abs(dropdown.y - button.y) < 7, `Aksi pickup terpisah pada ${width}px`);
    if (width > 900) assert.ok(Math.abs(dropdown.width - 140) <= 1);
  }
  await list.setViewportSize({ width: 1422, height: 970 });
  await list.getByRole('button', { name: 'Tutup notifikasi', exact: true }).evaluateAll(buttons => buttons.forEach(button => button.click()));
  await shot(list, 'List');
  await shot(kanban, 'Kanban');
  const table = await list.locator('.project-table').boundingBox();
  const actions = await pickupRow.locator('.project-status-cell').boundingBox();
  await shot(list, 'Dropdown', { clip: { x: Math.ceil(actions.x), y: Math.floor(table.y), width: Math.floor(actions.width), height: Math.floor(table.height) } });
  await list.locator('#project-search').fill('Spanduk Template');
  await job(list, banner, 'ANTRIAN_DESAIN').waitFor();
  assert.equal(await list.locator('[data-project-row-item]').count(), 1);
  await shot(list, 'Spanduk-Template');
  await list.locator('#project-search').fill('');

  const movedAt = performance.now();
  await status(design).selectOption('DESAIN');
  await job(kanban, design, 'DESAIN').getByText(/Design A$/).waitFor();
  await job(list, design, 'DESAIN').waitFor();
  t.diagnostic(`Perpindahan Design → Layout ke kedua tampilan: ${Math.round(performance.now() - movedAt)} ms`);
  await status(ready).selectOption('CETAK');
  await job(kanban, ready, 'CETAK').waitFor();
  await job(list, albatros, 'ANTRIAN_DESAIN').waitFor();
  assert.deepEqual(await requests(), before);

  await list.locator('[data-view=order-history]').click();
  await list.locator('[name=status] option[value=ANTRIAN_DESAIN]').waitFor({ state: 'attached' });
  await Promise.all([
    list.waitForResponse(response => new URL(response.url()).searchParams.get('status') === 'ANTRIAN_DESAIN' && response.ok()),
    list.locator('[name=status]').selectOption('ANTRIAN_DESAIN')
  ]);
  await list.locator(`[data-history-order="${mixed.id}"]`).click();
  await list.locator('[data-history-action=detail]').click();
  const detail = list.locator('.invoice-detail');
  await detail.getByText('Antrian Design', { exact: true }).first().waitFor();
  await detail.getByText('Antrian Layout', { exact: true }).first().waitFor();
  await shot(list, 'Invoice-Campuran');
  assert.deepEqual(errors, []);
});
