import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';
import { reportFixturePeriod, reportsDashboardFixture } from './helpers/reports-dashboard-fixtures.js';

const chrome = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_REPORTS_BROWSER || (chrome ? 'chromium' : '');
const baselinePath = process.env.TEST_REPORTS_BASELINE;
const evidence = process.env.TEST_REPORTS_SCREENSHOTS;
const viewport = { width: 1440, height: 900 };
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const now = new Date('2026-12-07T08:30:00Z');
const row = (page, key) => page.locator(`[data-report-select-row="${key}"]`);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tab = (page, name) => page.getByRole('tab', { name, exact: true });

async function startStage(t, cwd) {
  const base = await startStockTestServer(t, { cwd, modules: [reportsDashboardFixture(cwd)] });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/briefing/read', 'POST', { date: (await owner.ok('/api/briefing')).date });
  return { base, owner };
}

async function startBrowser(t) {
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await playwright[engine].launch(engine === 'chromium'
    ? { executablePath: chrome, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {});
  t.after(() => browser.close());
  return browser;
}

async function openReport(browser, { base, owner }, size = viewport, screen = {}) {
  const context = await browser.newContext({ viewport: size, ...screen });
  const split = owner.cookie.indexOf('=');
  await context.addCookies([{ name: owner.cookie.slice(0, split), value: owner.cookie.slice(split + 1), url: base }]);
  await context.addInitScript(() => { window.print = () => { document.body.dataset.reportPrintInvoked = 'true'; }; });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  await page.clock.setFixedTime(now);
  await page.goto(base);
  const nav = page.locator('[data-view="reports"]');
  await page.locator('#app-shell').waitFor();
  if (!await nav.isVisible()) await page.locator('#nav-toggle').click();
  await nav.click();
  await page.getByRole('tab', { name: 'Penjualan', exact: true }).waitFor();
  return page;
}

async function shot(surface, file) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await surface.screenshot({ path: join(evidence, file), animations: 'disabled' });
}

async function choose(page, key, keyboard = false) {
  const invoice = row(page, key).locator('[data-report-order]');
  if (keyboard) await invoice.press('Space');
  else await invoice.click();
  await page.locator('#report-order-panel:not([hidden])').waitFor();
}

async function assertInlineTax(locator) {
  const inline = await locator.evaluate(node => {
    const tax = node.querySelector('.report-tax-badge').getBoundingClientRect();
    const invoice = node.querySelector('.report-invoice-number').getBoundingClientRect();
    const cell = node.cells[1].getBoundingClientRect();
    return {
      gap: tax.left - invoice.right,
      verticalDelta: Math.abs((tax.top + tax.bottom) / 2 - (invoice.top + invoice.bottom) / 2),
      fits: tax.right <= cell.right && invoice.left >= cell.left
    };
  });
  assert.ok(Math.abs(inline.gap - 6) <= 1 && inline.verticalDelta <= 1 && inline.fits, JSON.stringify(inline));
}

async function assertSticky(page) {
  await page.locator('.report-table-wrap').evaluate(wrap => {
    const top = wrap.getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, top + 165);
    wrap.scrollLeft = 90;
  });
  await page.waitForFunction(() => {
    const head = document.querySelector('.report-table thead').getBoundingClientRect();
    const nav = document.querySelector('.top-navigation').getBoundingClientRect();
    return Math.abs(head.top - nav.bottom) <= 1;
  });
  assert.ok(await page.locator('.report-table').evaluate(table => {
    const headers = table.tHead.rows[0].cells;
    return [...headers].every((th, i) => Math.abs(th.getBoundingClientRect().left -
      table.tBodies[0].rows[0].cells[i].getBoundingClientRect().left) <= 1);
  }));
}

test('Laporan memakai workspace responsif, label Pajak sebaris, dan header tetap sejajar saat scroll', {
  skip: !engine, timeout: 120_000
}, async t => {
  const stage = await startStage(t);
  const browser = await startBrowser(t);
  const report = await stage.owner.ok('/api/reports?' + new URLSearchParams(reportFixturePeriod));
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 800], [1024, 768], [390, 844]]) {
    const mobile = width === 390;
    const page = await openReport(browser, stage, { width, height }, mobile ? { isMobile: true, hasTouch: true } : {});
    const table = page.locator('.report-table');
    const panel = page.locator('#report-order-panel');
    const bounds = await page.locator('.report-data').boundingBox();
    assert.equal(await page.getByRole('heading', { name: 'Laporan', exact: true }).count(), 1);
    assert.equal(await panel.isVisible(), false);
    assert.ok(Math.abs(bounds.width - (width - (mobile ? 24 : 48))) <= 2, JSON.stringify(bounds));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const cards = page.locator('.report-summary-card');
    assert.deepEqual(await cards.locator(':scope > span').allTextContents(), ['Omzet', 'Uang Masuk', 'Transaksi']);
    const values = await cards.locator('strong > span').allTextContents();
    assert.deepEqual(values, ['sales', 'paid', 'orders'].map(key => number.format(Math.abs(report.summary[key]))));
    const cardStyle = await cards.evaluateAll(nodes => nodes.map(node => ({
      width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
      fill: getComputedStyle(node).backgroundColor, image: getComputedStyle(node).backgroundImage,
      numeric: getComputedStyle(node.querySelector('strong')).fontVariantNumeric,
      textFits: node.scrollWidth <= node.clientWidth + 1
    })));
    for (const card of cardStyle) {
      assert.ok(Math.abs(card.width - cardStyle[0].width) <= 1 && Math.abs(card.height - cardStyle[0].height) <= 1);
      assert.equal(card.fill, 'rgb(255, 255, 255)');
      assert.equal(card.image, 'none');
      assert.equal(card.numeric, 'tabular-nums');
      assert.ok(card.textFits);
    }
    assert.equal(await page.locator('.report-inventory-notice strong').textContent(), 'Inventory Testing Mode');
    await assertInlineTax(row(page, 'tax-report:SALE'));
    await assertInlineTax(row(page, 'tax-cancel-report:SALE'));
    await assertInlineTax(row(page, 'tax-cancel-report:CANCELLATION'));
    assert.equal(await row(page, 'original-report:SALE').locator('.report-tax-badge').count(), 0);
    const numeric = table.getByRole('columnheader', { name: 'Total', exact: true });
    assert.equal(await numeric.evaluate(node => getComputedStyle(node).textAlign), 'right');
    assert.equal(await row(page, 'tax-report:SALE').locator('td.report-number').first().evaluate(node => getComputedStyle(node).fontWeight), '600');
    await shot(page, `sesudah-${width}x${height}.png`);
    if (width === 1440) await shot(page.locator('.report-summary-line'), 'kartu-ringkasan.png');
    if (!mobile) {
      const plain = row(page, 'original-report:SALE');
      await plain.hover();
      assert.equal(await plain.locator('td').first().evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(247, 249, 252)');
    }

    await choose(page, 'tax-report:SALE');
    await panel.locator('.report-order-items li').first().waitFor();
    const selected = row(page, 'tax-report:SALE');
    await assertInlineTax(selected);
    assert.equal(await selected.locator('td').first().evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(233, 241, 254)');
    assert.match(await selected.locator('td').first().evaluate(node => getComputedStyle(node).boxShadow), /rgb\(10, 104, 244\).*3px/);
    assert.equal(await selected.locator('[data-report-order]').getAttribute('aria-pressed'), 'true');
    assert.match(await panel.locator('.report-order-total').innerText(), /Total pesanan/);
    const shrunk = await page.locator('.report-data').boundingBox();
    const detail = await panel.boundingBox();
    if (width >= 1280) {
      assert.ok(detail.width >= 320 && detail.width <= 360 && detail.x >= shrunk.x + shrunk.width + 15);
      assert.ok(Math.abs(detail.y - shrunk.y) <= 1);
    } else {
      assert.ok(detail.y >= shrunk.y + shrunk.height + 15);
      await page.locator('[data-report-selection-jump]').click();
      assert.ok(await panel.evaluate(node => node.getBoundingClientRect().top >= document.querySelector('.top-navigation').offsetHeight));
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    if (width === 1440) await shot(page, 'detail-satu-transaksi-dan-pilihan-biru.png');
    if (width === 1024 || mobile) {
      await assertSticky(page);
      await shot(page, `header-sticky-${width}.png`);
    }
    await page.context().close();
  }
});

test('pilihan, pembatalan, DP, PO, filter, pagination dan izin Laporan terjaga', {
  skip: !engine, timeout: 120_000
}, async t => {
  const stage = await startStage(t);
  const browser = await startBrowser(t);
  const page = await openReport(browser, stage);
  const panel = page.locator('#report-order-panel');
  const taxSale = row(page, 'tax-cancel-report:SALE');
  const taxCorrection = row(page, 'tax-cancel-report:CANCELLATION');
  const cancellation = row(page, 'cancel-report:CANCELLATION');
  assert.equal(await taxSale.locator('.report-correction').textContent(), 'Dibatalkan');
  assert.equal(await taxCorrection.locator('.report-correction').textContent(), 'Pembatalan');
  assert.equal(await cancellation.locator('.report-correction').textContent(), 'Pembatalan');
  const untaxedSale = row(page, 'cancel-report:SALE');
  assert.equal(await untaxedSale.locator('.report-correction').textContent(), 'Dibatalkan');
  for (const element of [untaxedSale, cancellation]) assert.equal(await element.locator('.report-tax-badge').count(), 0);
  assert.equal(await taxCorrection.locator('.report-payment-status').textContent(), 'Lunas');
  assert.equal(await taxSale.locator('td.report-number').first().evaluate(node => getComputedStyle(node).color), 'rgb(23, 38, 60)');
  assert.equal(await taxCorrection.locator('.report-negative').evaluate(node => getComputedStyle(node).color), 'rgb(180, 35, 24)');
  assert.equal(await taxSale.locator('time').getAttribute('datetime'), '2026-12-06T07:41:00.000Z');
  assert.equal(await taxCorrection.locator('time').getAttribute('datetime'), '2026-12-07T06:41:00.000Z');
  await shot(taxSale, 'invoice-dibatalkan-dengan-pajak.png');
  await shot(taxCorrection, 'invoice-pembatalan-dengan-pajak.png');

  await choose(page, 'tax-cancel-report:CANCELLATION', true);
  await panel.locator('.report-order-items li').first().waitFor();
  assert.equal(await panel.locator('.report-order-total > span').textContent(), 'Koreksi omzet');
  assert.equal(await panel.locator('.report-order-total > strong').textContent(), await taxCorrection.locator('.report-negative').textContent());
  assert.equal(await panel.locator('.report-item-price').count(), 0);
  assert.equal(await taxCorrection.locator('.report-negative').evaluate(node => getComputedStyle(node).color), 'rgb(180, 35, 24)');
  await choose(page, 'tax-cancel-report:SALE');
  assert.equal(await panel.locator('[data-report-selection-count]').textContent(), '2 baris dipilih');
  assert.equal(await panel.locator('.report-order-meta').count(), 0);
  assert.equal(await panel.locator('.report-picked-orders li').count(), 2);
  assert.deepEqual(await panel.locator('.report-picked-amount').allTextContents(), [
    await taxCorrection.locator('.report-negative').textContent(), await taxSale.locator('td.report-number').first().textContent()
  ]);
  await shot(page, 'detail-beberapa-event.png');
  await page.locator('#report-next').click();
  assert.equal(await panel.locator('[data-report-selection-count]').textContent(), '2 baris dipilih');
  assert.ok(await page.locator('.report-table tbody tr').count() < 25);
  await page.locator('#report-prev').click();
  assert.equal(await page.locator('tr[data-selected]').count(), 2);
  await taxSale.locator('[data-report-order]').press('Space');
  assert.equal(await page.locator('tr[data-selected]').count(), 1);
  await button(panel, 'Hapus pilihan').click();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await taxCorrection.locator('[data-report-order]').getAttribute('aria-pressed'), 'false');

  await row(page, 'original-report:SALE').locator('[data-report-order]').dblclick();
  const invoice = page.locator('dialog[open] .invoice-detail[data-order-id="original-report"]');
  await invoice.waitFor();
  await invoice.locator('.invoice-detail-close').click();
  await button(panel, 'Hapus pilihan').click();

  await choose(page, 'dp-report:SALE');
  await panel.locator('.report-order-items li').nth(9).waitFor();
  assert.match(await panel.locator('.report-order-customer').textContent(), /Koperasi Karyawan/);
  assert.equal(await panel.locator('.report-payment-status').textContent(), 'Belum Lunas');
  assert.ok(await panel.locator('.report-order-body').evaluate(node => node.scrollHeight > node.clientHeight));
  assert.match(await panel.locator('.report-order-total').textContent(), /Piutang/);
  await shot(page, 'detail-dp-daftar-produk-panjang.png');
  await button(panel, 'Tutup Detail Pesanan').press('Enter');
  assert.equal(await panel.isVisible(), false);

  const extra = page.locator('#report-other');
  await extra.selectOption('po');
  await page.locator('.report-data').getByRole('table', { name: 'Dokumen PO' }).waitFor();
  await page.locator('.report-table [data-report-order="po-report"]').click();
  await panel.getByText('PO-71/2026', { exact: true }).waitFor();
  await extra.selectOption('returns');
  await page.getByText('RET-120726-001', { exact: true }).waitFor();
  await page.locator('.report-ranking [data-report-order="original-report"]').click();
  await panel.getByText('Pelanggan Tunai', { exact: true }).waitFor();

  for (const [name, file] of [
    ['Mutasi Kas', 'mutasi-kas.png'], ['Kategori', 'ranking-kategori.png'], ['Produk', 'ranking-produk.png'], ['Mesin', 'ranking-mesin.png']
  ]) {
    await tab(page, name).click();
    await page.getByRole('table', { name, exact: true }).waitFor();
    if (name === 'Mutasi Kas') {
      await choose(page, 'settled-report-payment');
      await choose(page, 'settled-transfer');
      assert.equal(await page.locator('tr[data-selected]').count(), 2);
      assert.equal(await panel.locator('.report-picked-orders li').count(), 2);
      await button(panel, 'Hapus pilihan').click();
    } else {
      const sort = page.getByLabel('Urutkan ranking');
      await sort.selectOption('label');
      assert.equal(await sort.inputValue(), 'label');
      assert.equal(await page.locator('.report-table thead th.report-number').count(), 4);
    }
    await shot(page, file);
  }
  await tab(page, 'Penjualan').click();
  await page.locator('#report-payment').selectOption('LUNAS');
  await page.waitForFunction(() => !document.querySelector('#view-root').hasAttribute('aria-busy'));
  await page.locator('#report-method').selectOption('QRIS');
  await page.waitForFunction(() => !document.querySelector('#view-root').hasAttribute('aria-busy'));
  assert.equal(await page.locator('#report-payment').inputValue(), 'LUNAS');
  assert.equal(await page.locator('#report-method').inputValue(), 'QRIS');
  assert.equal(await page.locator('tr[data-selected]').count(), 0);
  assert.equal(await panel.isVisible(), false);
  await page.locator('#report-range').click();
  await button(page.getByRole('dialog', { name: 'Pilih periode laporan WITA' }), 'Kemarin').click();
  await button(page.getByRole('dialog', { name: 'Pilih periode laporan WITA' }), 'Selesai').click();
  await page.waitForFunction(() => !document.querySelector('#view-root').hasAttribute('aria-busy'));
  assert.match(await page.locator('#report-range').innerText(), /6 Des 2026/);
  assert.equal(await page.locator('#report-method').inputValue(), 'QRIS');
  assert.equal(await page.locator('#report-payment').inputValue(), 'LUNAS');
  await page.context().close();

  await stage.owner.ok('/api/users', 'POST', { name: 'Laporan terbatas', username: 'laporan-terbatas',
    pin: '5678', role: 'WAREHOUSE', permissions: ['reports.view', 'orders.view', 'projects.money'], reportScope: 'all' });
  const viewer = await stockTestLogin(stage.base, 'laporan-terbatas', '5678');
  const limited = await openReport(browser, { base: stage.base, owner: viewer });
  assert.deepEqual(await limited.locator('.report-summary-card > span').allTextContents(), ['Transaksi']);
  assert.equal(await tab(limited, 'Mutasi Kas').count(), 0);
  assert.equal(await limited.locator('#report-payment,#report-method,#report-print,#report-export,.report-tax-badge').count(), 0);
  await choose(limited, 'tax-report:SALE');
  const limitedPanel = limited.locator('#report-order-panel');
  await limitedPanel.locator('.report-order-items li').first().waitFor();
  assert.equal(await limitedPanel.locator('.report-item-price,.report-order-total,.report-payment-status').count(), 0);
  await limited.context().close();

  await stage.owner.ok('/api/users', 'POST', { name: 'Laporan hari ini', username: 'laporan-hari-ini',
    pin: '6789', role: 'WAREHOUSE', permissions: ['reports.view'], reportScope: 'today' });
  const today = await stockTestLogin(stage.base, 'laporan-hari-ini', '6789');
  const locked = await openReport(browser, { base: stage.base, owner: today });
  assert.equal(await locked.locator('#report-range').isDisabled(), true);
  assert.match(await locked.locator('.report-period-note').textContent(), /data hari ini/);
});

async function readExport(page) {
  const pending = page.waitForEvent('download');
  await button(page, 'Download CSV').click();
  const download = await pending;
  return { name: download.suggestedFilename(), csv: await readFile(await download.path(), 'utf8') };
}

async function printReport(page) {
  await button(page, 'Print').click();
  await page.locator('body[data-report-print-invoked="true"] .report-print').waitFor({ state: 'attached' });
  return page.locator('.report-print').innerHTML();
}

async function finishPrint(page) {
  await page.evaluate(() => {
    delete document.body.dataset.reportPrintInvoked;
    window.dispatchEvent(new Event('afterprint'));
  });
}

test('baseline dan kandidat memiliki payload finansial, CSV, dan konten Print yang identik', {
  skip: !engine || !baselinePath, timeout: 150_000
}, async t => {
  const before = await startStage(t, baselinePath);
  const after = await startStage(t);
  const fields = ['summary', 'rows', 'receipts', 'receivables', 'categories', 'products', 'machines', 'goodsReturns', 'purchaseOrders', 'paymentSummary'];
  const comparisons = [];
  for (const query of [reportFixturePeriod, { ...reportFixturePeriod, paymentStatus: 'LUNAS', paymentMethod: 'QRIS' },
    { ...reportFixturePeriod, paymentStatus: 'BELUM_LUNAS' }, { from: '2026-12-06', to: '2026-12-06' }]) {
    const path = '/api/reports?' + new URLSearchParams(query);
    const [baseline, candidate] = await Promise.all([before.owner.ok(path), after.owner.ok(path)]);
    for (const field of fields) assert.deepEqual(candidate[field], baseline[field], `${field} · ${path}`);
    comparisons.push({ query, summary: candidate.summary, identical: fields });
  }
  const browser = await startBrowser(t);
  for (const [width, height] of [[1920, 1080], [1366, 768]]) {
    const page = await openReport(browser, before, { width, height });
    await shot(page, `sebelum-${width}x${height}.png`);
    await page.context().close();
  }
  const original = await openReport(browser, before);
  const candidate = await openReport(browser, after);
  const exports = [];
  for (const name of ['Penjualan', 'Mutasi Kas', 'Kategori', 'Produk', 'Mesin', 'Penjualan terfilter']) {
    const filtered = name.endsWith('terfilter');
    const reportName = filtered ? 'Penjualan' : name;
    for (const page of [original, candidate]) {
      await tab(page, reportName).click();
      await page.getByRole('table', { name: reportName, exact: true }).waitFor();
      if (['Kategori', 'Produk', 'Mesin'].includes(reportName)) await page.getByLabel('Urutkan ranking').selectOption('label');
      if (filtered) {
        await page.locator('#report-method').selectOption('QRIS');
        await page.waitForFunction(() => !document.querySelector('#view-root').hasAttribute('aria-busy'));
      }
    }
    const [first, second] = await Promise.all([readExport(original), readExport(candidate)]);
    assert.deepEqual(second, first, name);
    const count = second.csv.trim().split(/\r?\n/).length - 1;
    if (name === 'Penjualan') assert.ok(count > 25);
    const [printBefore, printAfter] = await Promise.all([printReport(original), printReport(candidate)]);
    assert.equal(printAfter, printBefore, name);
    assert.equal(await candidate.locator('.report-print tbody tr').count(), count);
    if (name === 'Penjualan' && evidence) {
      await mkdir(evidence, { recursive: true });
      await writeFile(join(evidence, second.name), second.csv);
      await candidate.emulateMedia({ media: 'print' });
      const printed = candidate.locator('.report-print');
      assert.match(await printed.textContent(), new RegExp(rupiah.format(0).replace(/[$]/g, '\\$')));
      if (engine === 'chromium') await candidate.pdf({ path: join(evidence, 'laporan-penjualan-print.pdf'), format: 'A4' });
      await candidate.emulateMedia({ media: 'screen' });
    }
    await Promise.all([finishPrint(original), finishPrint(candidate)]);
    exports.push({ report: name, rows: count, csvIdentical: true, printIdentical: true });
  }
  if (evidence) await writeFile(join(evidence, 'perbandingan-finansial.json'), JSON.stringify({ comparisons, exports }, null, 2));
});
