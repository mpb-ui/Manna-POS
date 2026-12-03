import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { generateVAPIDKeys } from 'web-push';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const output = process.env.TEST_CANCELLATION_SCREENSHOTS;
const product = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 };
const requestUrl = order => '/api/orders/' + order.id + '/cancellation-requests';
const decisionUrl = id => '/api/cancellations/' + id + '/decision';
const requestBody = { reasonCategory: 'SPECIFICATION_CHANGE', reason: 'Customer mengganti spesifikasi cetak.' };
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];

test('Chromium menguji pengajuan, badge, lock produksi, approval dan hasil di tiga sesi', {
  skip: !executablePath, timeout: 120_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_CANCELLATION_BROWSER_DATABASE_URL || '' });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/briefing/read', 'POST', { date: (await owner.ok('/api/briefing')).date });
  for (const [username, role] of [['kasir-uji', 'CASHIER'], ['produksi-uji', 'PRINT']]) {
    await owner.ok('/api/users', 'POST', { name: username, username, role, pin: '6789', briefingProfile: 'none' });
  }
  const [cashier, operator] = await Promise.all(['kasir-uji', 'produksi-uji'].map(name => stockTestLogin(base, name, '6789')));
  const customer = await owner.ok('/api/customers', 'POST', {
    requestId: randomUUID(), name: 'Pelanggan Uji Layout', phone: '081299259804'
  });
  const draft = () => cashier.ok('/api/orders', 'POST', { customerName: customer.name, phone: customer.phone, customerId: customer.id, items: [product] });
  const pay = (order, amount, depositAmount) => cashier.ok('/api/orders/' + order.id + '/payments', 'POST', {
    requestId: randomUUID(), amount, method: 'TUNAI', customerId: customer.id, depositAmount
  });
  const order = await draft();
  await pay(order, 30_000);
  await owner.ok('/api/orders/' + order.id + '/items/' + order.items[0].itemId + '/design-pic', 'PATCH', { designPic: 'Gema' });

  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  if (output) await mkdir(output, { recursive: true });
  const pageErrors = [];
  async function pageFor(user, origin = base) {
    const context = await browser.newContext({ viewport: { width: 1432, height: 960 }, timezoneId: 'Asia/Makassar' });
    await context.addCookies([{ name: 'manna_session', value: user.cookie.split('=')[1], url: origin, httpOnly: true }]);
    await context.addInitScript(() => {
      window.cancellationProbe = { activeStreams: 0, maxStreams: 0, bootstraps: 0, timings: [] };
      window.EventSource = class extends EventSource {
        constructor(url, options) {
          super(url, options);
          if (String(url).startsWith('/api/projects/events')) {
            this.probe = true;
            window.cancellationProbe.activeStreams++;
            window.cancellationProbe.maxStreams = Math.max(window.cancellationProbe.activeStreams, window.cancellationProbe.maxStreams);
            this.addEventListener('cancellation.changed', event => { window.cancellationProbe.committedAt = JSON.parse(event.data).committedAt; });
          }
        }
        close() {
          if (this.probe) { this.probe = false; window.cancellationProbe.activeStreams--; }
          super.close();
        }
      };
      const load = window.fetch;
      window.fetch = (url, options) => {
        if (String(url).startsWith('/api/bootstrap')) window.cancellationProbe.bootstraps++;
        return load(url, options);
      };
      window.addEventListener('DOMContentLoaded', () => {
        const badge = document.querySelector('.notification-count');
        if (!badge) return;
        new MutationObserver(() => {
          if (!badge.hidden && badge.textContent === '1') window.cancellationProbe.timings.push({ visible: Date.now(), committedAt: window.cancellationProbe.committedAt });
        }).observe(badge, { attributes: true, childList: true, subtree: true });
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(origin);
    await page.locator('#app-shell').waitFor();
    return page;
  }
  const [ownerPage, cashierPage, operatorPage] = await Promise.all([pageFor(owner), pageFor(cashier), pageFor(operator)]);
  const nav = "[data-view=order-history]";
  const shot = async (page, name, clip) => {
    if (output) await page.screenshot({ path: join(output, 'Manna-POS-' + name + '.png'), animations: 'disabled', ...(clip ? { clip } : {}) });
  };
  const navbar = page => page.locator('.top-navigation').boundingBox();
  const badge = ownerPage.locator('.notification-count');
  const bell = ownerPage.locator('#notification-bell button');
  const center = ownerPage.locator('#notification-center');
  const ownerHeight = (await navbar(ownerPage)).height;

  if (process.env.TEST_CANCELLATION_BASELINE) {
    const baseline = await startStockTestServer(t, { cwd: process.env.TEST_CANCELLATION_BASELINE });
    const oldOwner = await stockTestLogin(baseline);
    await oldOwner.ok('/api/briefing/read', 'POST', { date: (await oldOwner.ok('/api/briefing')).date });
    const oldPage = await pageFor(oldOwner, baseline);
    assert.equal((await navbar(oldPage)).height, ownerHeight);
    await shot(oldPage, 'Notification-Bell-Sebelum', await navbar(oldPage));
  }
  assert.equal(await ownerPage.locator('#notification-bell button').count(), 1);
  assert.equal(await cashierPage.locator('#notification-bell').isVisible(), false);
  assert.equal(await operatorPage.locator('#notification-bell').isVisible(), false);
  assert.equal(await badge.isVisible(), false);
  await bell.click();
  await center.getByText('Belum ada pengajuan.', { exact: true }).waitFor();
  await ownerPage.keyboard.press('Escape');
  assert.equal(await center.isVisible(), false);
  await shot(ownerPage, 'Notification-Bell-Tanpa-Badge', await navbar(ownerPage));

  await cashierPage.locator(nav).click();
  await operatorPage.locator('[data-project-connection=live]').waitFor();
  await cashierPage.locator('[data-history-order="' + order.id + '"]').click();
  await cashierPage.locator('[data-history-action=detail]').click();
  const invoice = cashierPage.locator('.invoice-detail');
  await invoice.getByRole('button', { name: 'Ajukan Pembatalan', exact: true }).waitFor();
  await shot(cashierPage, 'Detail-Ajukan-Pembatalan');
  await invoice.getByRole('button', { name: 'Ajukan Pembatalan', exact: true }).click();
  const requestForm = cashierPage.locator('[data-cancellation-request]');
  await requestForm.locator('[name=reasonCategory]').selectOption('SPECIFICATION_CHANGE');
  await requestForm.locator('[name=reason]').fill(requestBody.reason);
  await shot(cashierPage, 'Modal-Pengajuan');
  const before = await ownerPage.evaluate(() => window.cancellationProbe.bootstraps);
  await requestForm.getByRole('button', { name: 'Ajukan Pembatalan', exact: true }).click();
  await ownerPage.getByText('Pengajuan pembatalan pesanan', { exact: true }).waitFor();
  assert.equal(await badge.textContent(), '1');
  assert.equal(await ownerPage.evaluate(() => window.cancellationProbe.bootstraps), before);
  await shot(ownerPage, 'Snackbar-Pengajuan');
  const row = operatorPage.locator('[data-project-row-item="' + order.items[0].itemId + '"]');
  await row.getByText('Pengajuan Pembatalan').waitFor();
  assert.ok(await row.locator('[data-project-status-item]').isDisabled());
  await shot(operatorPage, 'Production-Lock');
  await invoice.getByText('Pengajuan Pembatalan', { exact: true }).waitFor();
  await cashierPage.getByRole('button', { name: 'Tutup detail order' }).click();
  await cashierPage.locator('[name=status]').selectOption('CANCELLATION_PENDING');
  await cashierPage.locator('[data-history-order="' + order.id + '"]').getByText('Pengajuan Pembatalan', { exact: true }).waitFor();
  await shot(cashierPage, 'Status-Order-Pengajuan');

  const newOrder = await draft();
  await pay(newOrder, 10_000);
  const extra = await cashier.ok(requestUrl(newOrder), 'POST', { ...requestBody, requestId: randomUUID() });
  await badge.filter({ hasText: '2' }).waitFor();
  const positionBefore = await bell.boundingBox();
  await shot(ownerPage, 'Notification-Bell-Aktif', await navbar(ownerPage));
  await bell.click();
  await center.getByText(order.code, { exact: false }).first().waitFor();
  assert.equal(await badge.textContent(), '2');
  assert.equal(await ownerPage.locator('#page-title').textContent(), 'Point of Sale');
  await shot(ownerPage, 'Notification-Center');
  await center.getByRole('button', { name: 'Approval Center', exact: true }).click();
  const approval = ownerPage.getByRole('dialog', { name: 'Approval Center', exact: true });
  await approval.getByText(order.code, { exact: false }).first().waitFor();
  await shot(ownerPage, 'Approval-Center');
  await approval.locator('article').filter({ hasText: order.code }).getByRole('button', { name: 'Review Pengajuan' }).click();
  let review = ownerPage.getByRole('dialog', { name: 'Review Pembatalan Pesanan' });
  await review.getByRole('button', { name: 'Batalkan Pesanan', exact: true }).waitFor();
  await shot(ownerPage, 'Review-Pembatalan');
  await review.getByRole('button', { name: 'Batalkan Pesanan', exact: true }).click();
  await review.getByRole('button', { name: 'Konfirmasi Pembatalan', exact: true }).click();
  await review.getByText('Pesanan Dibatalkan', { exact: true }).waitFor();
  await shot(ownerPage, 'Deposit-Setelah-Pembatalan');
  await row.waitFor({ state: 'detached' });
  await cashierPage.getByText('Pembatalan pesanan disetujui', { exact: true }).waitFor();
  await shot(cashierPage, 'Notifikasi-Persetujuan');
  assert.equal(await badge.textContent(), '1');
  await review.getByRole('button', { name: 'Tutup', exact: true }).click();
  await approval.locator('article').filter({ hasText: newOrder.code }).getByRole('button', { name: 'Review Pengajuan' }).click();
  review = ownerPage.getByRole('dialog', { name: 'Review Pembatalan Pesanan' });
  await review.getByRole('button', { name: 'Tolak Pengajuan' }).click();
  await review.locator('[name=reason]').fill('Customer mempertahankan pesanan.');
  await review.getByRole('button', { name: 'Konfirmasi Penolakan' }).click();
  await cashierPage.getByText('Pengajuan pembatalan ditolak', { exact: true }).waitFor();
  await shot(cashierPage, 'Notifikasi-Penolakan');
  await badge.waitFor({ state: 'hidden' });
  assert.deepEqual(await bell.boundingBox(), positionBefore);
  assert.equal((await navbar(ownerPage)).height, ownerHeight);
  assert.equal((await owner.ok('/api/cancellations/' + extra.id)).request.status, 'REJECTED');
  await review.getByRole('button', { name: 'Tutup', exact: true }).click();
  await approval.getByRole('button', { name: 'Tutup', exact: true }).click();
  await ownerPage.locator('#account-menu summary').click();
  await ownerPage.getByRole('button', { name: 'Pengaturan Notifikasi', exact: true }).click();
  const settings = ownerPage.getByRole('dialog', { name: 'Pengaturan Notifikasi' });
  await settings.getByText('Web Push belum dikonfigurasi pada server.', { exact: true }).waitFor();
  await shot(ownerPage, 'Pengaturan-Notifikasi');
  await settings.getByRole('button', { name: 'Tutup', exact: true }).click();

  const ledger = await owner.ok('/api/customers/' + customer.id);
  assert.equal(ledger.customer.depositBalance, 30_000);
  const replacement = await draft();
  const replaced = await pay(replacement, replacement.total - 30_000, 30_000);
  assert.equal(replaced.paymentStatus, 'LUNAS');
  assert.equal((await owner.ok('/api/customers/' + customer.id)).customer.depositBalance, 0);
  await cashierPage.locator('[name=status]').selectOption('');
  await cashierPage.locator('[data-history-order="' + replaced.id + '"]').click();
  await cashierPage.locator('[data-history-action=detail]').click();
  await invoice.getByText(replaced.code, { exact: true }).waitFor();
  await shot(cashierPage, 'Invoice-Pengganti');

  await ownerPage.locator('[data-view=projects]').click();
  await ownerPage.locator('[data-project-connection=live]').waitFor();
  assert.equal(await ownerPage.evaluate(() => window.cancellationProbe.maxStreams), 1);
  assert.equal(await ownerPage.evaluate(() => window.cancellationProbe.activeStreams), 1);
  for (const width of [1200, 1024, 390]) {
    await ownerPage.setViewportSize({ width, height: 960 });
    assert.ok((await bell.boundingBox()).x >= 0);
    assert.ok(await ownerPage.evaluate(() => document.querySelector('.top-navigation').scrollWidth <= innerWidth));
  }
  await ownerPage.setViewportSize({ width: 1432, height: 960 });

  const timings = [];
  const iterations = Number(process.env.TEST_CANCELLATION_BENCHMARK || 0) || 3;
  for (let i = 0; i < iterations; i++) {
    const invoice = await draft();
    const payAt = performance.now();
    await pay(invoice, 1_000);
    const paymentMs = performance.now() - payAt;
    const started = Date.now();
    const request = await cashier.ok(requestUrl(invoice), 'POST', { ...requestBody, requestId: randomUUID() });
    await badge.filter({ hasText: '1' }).waitFor();
    const sample = await ownerPage.evaluate(() => window.cancellationProbe.timings.at(-1));
    timings.push({ apiToBadge: sample.visible - started, commitToBadge: sample.visible - sample.committedAt, paymentMs });
    await cashier.ok(decisionUrl(request.id), 'POST', { decision: 'WITHDRAWN', reason: 'Selesai pengujian latency.' });
    await badge.waitFor({ state: 'hidden' });
  }
  const p95 = percentile(timings.map(timing => timing.commitToBadge), .95);
  t.diagnostic('Commit-to-visible badge: p50 ' +
    percentile(timings.map(timing => timing.commitToBadge), .50) + ' ms, p95 ' + p95 + ' ms (' + timings.length + ' samples)');
  assert.ok(p95 >= 0 && p95 < 1000);
  if (output) await writeFile(join(output, 'timings.json'), JSON.stringify(timings));
  assert.deepEqual(pageErrors, []);
});

test('pengaturan menangani tiga kondisi izin dan tampilan counter 99+ di Chromium', {
  skip: !executablePath, timeout: 55_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  await owner.ok('/api/briefing/read', 'POST', { date: (await owner.ok('/api/briefing')).date });
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  const publicKey = generateVAPIDKeys().publicKey;
  for (const mode of ['granted', 'denied', 'unsupported']) {
    const context = await browser.newContext();
    try {
      await context.addCookies([{ name: 'manna_session', value: owner.cookie.split('=')[1], url: base, httpOnly: true }]);
      await context.addInitScript(mode => {
        window.permissionPrompts = 0;
        let permission = 'default', subscription;
        Object.defineProperty(Notification, 'permission', { get: () => permission, configurable: true });
        Notification.requestPermission = async () => { window.permissionPrompts++; permission = mode; return permission; };
        if (mode === 'unsupported') window.PushManager = undefined;
        const registration = { pushManager: {
          getSubscription: async () => subscription,
          subscribe: async options => {
            if (!options.userVisibleOnly || !options.applicationServerKey.length) throw new Error('Push options missing');
            subscription = { options, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/send/stage' }),
              unsubscribe: async () => { subscription = undefined; } };
            return subscription;
          }
        } };
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
          getRegistration: async () => registration, register: async () => registration,
          addEventListener() {}, ready: Promise.resolve(registration)
        } });
      }, mode);
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      let devices = [], tests = 0;
      await page.route('**/api/notifications/**', route => {
        const method = route.request().method();
        if (route.request().url().endsWith('/test')) { tests++; return route.fulfill({ json: { queued: true } }); }
        if (method === 'POST') {
          devices = [{ id: 'test-device', name: 'Chromium Uji', active: true, current: true, platform: 'Staging' }];
          return route.fulfill({ json: devices[0] });
        }
        return route.fulfill({ json: { enabled: true, publicKey, devices } });
      });
      await page.route('**/api/cancellations?*', route => route.fulfill({ json: { revision: 1, count: 100, rows: [] } }));
      await page.goto(base);
      const bell = page.locator('#notification-bell button');
      await bell.waitFor();
      await page.locator('.notification-count').filter({ hasText: '99+' }).waitFor();
      await page.locator('#account-menu summary').click();
      await page.getByRole('button', { name: 'Pengaturan Notifikasi' }).click();
      const toggle = page.locator('[name=webPush]');
      await toggle.waitFor();
      assert.equal(await page.evaluate(() => window.permissionPrompts), 0);
      if (mode === 'unsupported') {
        assert.ok(await toggle.isDisabled());
        await page.getByText(/Tambah ke Layar Utama/).waitFor();
      } else {
        await toggle.check();
        if (mode === 'denied') {
          await page.getByText(/Izin ditolak/).waitFor();
          assert.equal(devices.length, 0);
        } else {
          await page.getByText('Notifikasi Aktif', { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Kirim Notifikasi Percobaan', exact: true }).click();
          await page.getByText('Notifikasi percobaan masuk antrean pengiriman.').waitFor();
          assert.equal(tests, 1);
          assert.equal(devices.length, 1);
        }
        assert.equal(await page.evaluate(() => window.permissionPrompts), 1);
      }
    } finally { await context.close(); }
  }
});
