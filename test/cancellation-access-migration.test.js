import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { ROLE_PRESETS } from '../lib/access.js';
import { databaseConfig } from '../lib/database-config.js';
import { Store } from '../lib/store.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const testDatabase = process.env.TEST_SECURITY_DATABASE_URL;
const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_CANCELLATION_ACCESS_SCREENSHOTS;
const requestGrants = ['orders.cancellation.request', 'orders.cancellation.withdraw'];
const ownerGrants = ['orders.cancellation.review', 'orders.cancellation.approve', 'orders.cancellation.reject', 'notifications.view', 'notifications.manage'];
const legacyOwnerGrants = ['pos.view', 'orders.view', 'projects.money', 'projects.orders', 'audit.view'];
const legacyCashierGrants = ['pos.view', 'orders.view', 'projects.money', 'pos.payment'];

async function persistedSession(origin, { cookie }) {
  const response = await fetch(origin + '/api/session', { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const session = await response.json();
  assert.equal(session.authenticated, true);
  async function request(path, method = 'GET', body) {
    const result = await fetch(origin + path, {
      method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Manna-CSRF': session.csrfToken },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: result.status, body: await result.json() };
  }
  return {
    user: session.user,
    request,
    async ok(...args) {
      const result = await request(...args);
      assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
      return result.body;
    }
  };
}

test('Migrasi PostgreSQL v1 memperbaiki Owner dan Kasir lama beserta revisi sesi', {
  skip: !testDatabase, timeout: 90_000
}, async t => {
  process.env.WEB_PUSH_ENABLED = 'false';
  const root = new pg.Pool(databaseConfig(testDatabase));
  const schema = 'cancellation_access_' + randomUUID().replaceAll('-', '');
  await root.query('CREATE SCHEMA ' + schema);
  const url = new URL(testDatabase);
  url.searchParams.set('options', '-csearch_path=' + schema);
  const databaseUrl = url.toString();
  const store = new Store(databaseUrl);
  t.after(async () => {
    await store.pool.end();
    await root.query('DROP SCHEMA ' + schema + ' CASCADE');
    await root.end();
  });

  const legacy = await startStockTestServer(t, {
    databaseUrl, cwd: process.env.TEST_CANCELLATION_ACCESS_BASELINE
  });
  const admin = await stockTestLogin(legacy);
  const createUser = (username, name, role, permissions) => admin.ok('/api/users', 'POST', {
    username, name, role, permissions, pin: '6789', briefingProfile: 'none'
  });
  await createUser('owner-lama', 'Owner Manna Uji', 'OWNER', legacyOwnerGrants);
  await createUser('kasir-lama', 'Kasir Uji', 'CASHIER', legacyCashierGrants);
  await createUser('manager-lama', 'Manager Uji', 'MANAGER', [...legacyCashierGrants, ...ownerGrants]);
  const [legacyOwner, legacyCashier, legacyManager] = await Promise.all(
    ['owner-lama', 'kasir-lama', 'manager-lama'].map(username => stockTestLogin(legacy, username, '6789'))
  );
  const order = await admin.ok('/api/orders', 'POST', {
    customerName: 'Pelanggan Uji', phone: '081200000000',
    items: [{ productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 }]
  });
  await admin.ok('/api/orders/' + order.id + '/payments', 'POST', { requestId: randomUUID(), amount: 30000, method: 'TUNAI' });
  await store.pool.query("UPDATE app_state SET data = data - 'cancellationAccessRepairVersion' WHERE id = 'main'");
  const before = await store.readRawInventoryState();
  assert.equal(before.cancellationAccessVersion, 1);
  assert.equal((await legacyOwner.request('/api/notifications/devices')).status, 403);
  assert.deepEqual(legacyOwner.user.permissions, legacyOwnerGrants);
  assert.deepEqual(legacyCashier.user.permissions, legacyCashierGrants);
  const readRevisions = () => store.pool.query("SELECT counters, principals FROM app_data_revisions WHERE id = 'main'").then(({ rows }) => rows[0]);
  const previousRevisions = await readRevisions();

  let ownerPage, pageFor, screenshot;
  if (executablePath) {
    const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
    const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
    t.after(() => browser.close());
    pageFor = async (actor, origin) => {
      const context = await browser.newContext({ viewport: { width: 1432, height: 920 }, timezoneId: 'Asia/Makassar' });
      await context.addCookies([{ name: 'manna_session', value: actor.cookie.split('=')[1], url: origin, httpOnly: true }]);
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      return page;
    };
    ownerPage = await pageFor(legacyOwner, legacy);
    await ownerPage.addInitScript(() => {
      window.cancellationProbe = { ready: false, requests: [] };
      window.EventSource = class extends EventSource {
        constructor(url, options) {
          super(url, options);
          if (!String(url).startsWith('/api/projects/events')) return;
          this.addEventListener('cancellation.ready', () => { window.cancellationProbe.ready = true; });
          this.addEventListener('cancellation.changed', event => {
            window.cancellationProbe.requests.push(JSON.parse(event.data).request.status);
          });
        }
      };
    });
    if (screenshots) await mkdir(screenshots, { recursive: true });
    screenshot = (locator, name) => screenshots ? locator.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' }) : undefined;
    await ownerPage.goto(legacy);
    await ownerPage.locator('#app-shell').waitFor();
    assert.equal(await ownerPage.locator('#notification-bell').isVisible(), false);
    await screenshot(ownerPage.locator('.top-navigation'), 'Sebelum');
  }

  const fixed = await startStockTestServer(t, { databaseUrl });
  const [owner, cashier, manager] = await Promise.all(
    [legacyOwner, legacyCashier, legacyManager].map(actor => persistedSession(fixed, actor))
  );
  assert.deepEqual(owner.user.permissions, [...legacyOwnerGrants, ...requestGrants, ...ownerGrants]);
  assert.deepEqual(cashier.user.permissions, [...legacyCashierGrants, ...requestGrants]);
  assert.deepEqual(manager.user.permissions, legacyCashierGrants);
  assert.deepEqual(await owner.ok('/api/notifications/devices'), { enabled: false, devices: [] });
  assert.equal((await owner.ok('/api/cancellations')).count, 0);
  const updated = await store.readRawInventoryState();
  const expected = structuredClone(before);
  expected.cancellationAccessRepairVersion = 1;
  for (const actor of [owner, cashier]) {
    const user = expected.users.find(user => user.id === actor.user.id);
    user.permissions = actor.user.permissions;
  }
  assert.deepEqual(updated, expected);
  const revisions = await readRevisions();
  assert.equal(revisions.counters.permissions, previousRevisions.counters.permissions + 1);
  assert.deepEqual(revisions.principals[owner.user.id].permissions, owner.user.permissions);
  assert.deepEqual(revisions.principals[cashier.user.id].permissions, cashier.user.permissions);
  assert.ok(Object.hasOwn((await owner.ok('/api/data-revisions?view=pos&notifications=yes')).counters, 'cancellations'));
  await store.init();
  assert.deepEqual(await store.readRawInventoryState(), updated);
  assert.deepEqual(await readRevisions(), revisions);

  const newAdmin = await persistedSession(fixed, admin);
  const newOwner = await newAdmin.ok('/api/users', 'POST', {
    username: 'owner-baru', name: 'Owner Baru', role: 'OWNER', pin: '6789', briefingProfile: 'none'
  });
  assert.deepEqual(newOwner.permissions, ROLE_PRESETS.OWNER.permissions);

  if (ownerPage) {
    await ownerPage.goto(fixed);
    await ownerPage.locator('#app-shell').waitFor();
    await ownerPage.waitForFunction(() => window.cancellationProbe.ready);
    await ownerPage.locator('#notification-bell button').waitFor();
    assert.equal(await ownerPage.locator('.notification-count').isVisible(), false);
    await screenshot(ownerPage.locator('.top-navigation'), 'Sesudah');
    await ownerPage.locator('#account-menu summary').click();
    await ownerPage.getByRole('button', { name: 'Pengaturan Notifikasi' }).click();
    const settings = ownerPage.getByRole('dialog', { name: 'Pengaturan Notifikasi' });
    await settings.getByText('Web Push belum dikonfigurasi pada server.').waitFor();
    assert.equal(await settings.getByRole('checkbox', { name: 'Web Push Notification' }).isDisabled(), true);
    await screenshot(settings, 'Pengaturan-Notifikasi');
    await settings.getByRole('button', { name: 'Tutup', exact: true }).click();
  }

  const requestPath = '/api/orders/' + order.id + '/cancellation-requests';
  const reason = 'Perubahan spesifikasi pada pesanan uji.';
  let request;
  if (pageFor) {
    const cashierPage = await pageFor(legacyCashier, fixed);
    await cashierPage.goto(fixed);
    await cashierPage.locator('[data-view=order-history]').click();
    await cashierPage.locator('[data-history-order="' + order.id + '"]').click();
    await cashierPage.locator('[data-history-action=detail]').click();
    await cashierPage.locator('.invoice-detail').getByRole('button', { name: 'Ajukan Pembatalan', exact: true }).click();
    const form = cashierPage.locator('[data-cancellation-request]');
    await form.locator('[name=reasonCategory]').selectOption('SPECIFICATION_CHANGE');
    await form.locator('[name=reason]').fill(reason);
    const [response] = await Promise.all([
      cashierPage.waitForResponse(result => new URL(result.url()).pathname === requestPath && result.request().method() === 'POST'),
      form.getByRole('button', { name: 'Ajukan Pembatalan', exact: true }).click()
    ]);
    assert.equal(response.status(), 200);
    request = await response.json();
  } else {
    request = await cashier.ok(requestPath, 'POST', { requestId: randomUUID(), reasonCategory: 'SPECIFICATION_CHANGE', reason });
  }
  assert.equal(request.status, 'PENDING');
  assert.equal((await owner.ok('/api/cancellations')).count, 1);
  const decisionPath = '/api/cancellations/' + request.id + '/decision';
  for (const decision of ['APPROVED', 'REJECTED']) {
    assert.equal((await manager.request(decisionPath, 'POST', { decision, reason: 'Keputusan uji.', confirmed: true, expectedDeposit: 30000 })).status, 403);
  }
  if (ownerPage) {
    await ownerPage.waitForFunction(() => window.cancellationProbe.requests.includes('PENDING'));
    const badge = ownerPage.locator('.notification-count');
    await badge.waitFor();
    assert.equal(await badge.textContent(), '1');
    await screenshot(ownerPage.locator('.top-navigation'), 'Badge-Aktif');
    await ownerPage.locator('#notification-bell button').click();
    await ownerPage.getByRole('button', { name: 'Approval Center', exact: true }).click();
    const center = ownerPage.getByRole('dialog', { name: 'Approval Center' });
    await center.getByRole('button', { name: 'Review Pengajuan' }).waitFor();
    await screenshot(center, 'Approval-Center');
    await center.getByRole('button', { name: 'Tutup', exact: true }).click();
  }
  await owner.ok(decisionPath, 'POST', { decision: 'REJECTED', reason: 'Uji migrasi selesai.' });
  assert.equal((await owner.ok('/api/cancellations')).count, 0);
  if (ownerPage) {
    await ownerPage.waitForFunction(() => window.cancellationProbe.requests.includes('REJECTED'));
    await ownerPage.locator('.notification-count').waitFor({ state: 'hidden' });
    assert.equal(await ownerPage.locator('#notification-bell button').isVisible(), true);
  }
});
