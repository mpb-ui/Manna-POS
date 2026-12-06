import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';
import {
  askCancellation, cancellationCustomer, cancellationDecisionPath, cancellationDraft, cancellationItem,
  legacyCancellationFixtures, payCancellationDraft
} from './helpers/cancellation-review-fixture.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_CANCELLATION_REVIEW_BROWSER || (executablePath ? 'chromium' : '');
const output = process.env.TEST_CANCELLATION_REVIEW_SCREENSHOTS;
const widths = [1440, 1024, 768, 390, 320];
const longCustomer = 'Toko Arunika Pesisir Barat Layanan Percetakan Pelanggan Grosir Uji';
const closeTo = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);
const css = (locator, property) => locator.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);

async function capture(locator, label) {
  if (output) await locator.screenshot({ path: join(output, label + '.png'), animations: 'disabled' });
}

async function openReview(page, code) {
  await page.locator('#notification-bell button').click();
  await page.locator('#notification-center article').filter({ hasText: code }).getByRole('button', { name: 'Review Pengajuan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review Pembatalan Pesanan' });
  await dialog.getByRole('button', { name: 'Batalkan Pesanan' }).waitFor();
  return dialog;
}

async function checkField(input) {
  assert.equal((await input.boundingBox()).height, 44);
  assert.deepEqual(await input.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.paddingLeft, style.paddingRight, style.borderRadius, style.fontSize, style.fontWeight, style.color];
  }), ['14px', '14px', '8px', '15px', '400', 'rgb(23, 38, 60)']);
  const field = input.locator('xpath=..');
  const label = field.locator('span');
  const box = await label.boundingBox();
  assert.equal(await css(label, 'line-height'), '15px');
  closeTo((await input.boundingBox()).y - box.y - box.height, 6, 'label to input');
}

async function checkLayout(page, dialog) {
  const main = dialog.locator('[data-review-body]');
  const invoice = main.locator('[aria-label="Informasi invoice"]');
  const reason = main.locator('.cancellation-review-reason');
  const money = main.locator('.cancellation-review-amounts');
  const credit = main.locator('.cancellation-review-credit');
  const search = main.locator('[data-customer-search]');
  const result = main.locator('.cancellation-review-option').filter({ hasText: 'Ayana Uji Review' });
  await result.waitFor();
  assert.equal(await dialog.locator('.cancellation-facts').count(), 0);
  assert.equal(await css(dialog, 'border-radius'), '12px');
  assert.equal(await css(main, 'padding'), '20px');
  assert.equal(await css(main, 'gap'), '16px');
  assert.equal(await css(invoice, 'gap'), '8px');
  assert.equal(await css(money, 'gap'), '8px');
  const rows = invoice.locator(':scope > div');
  const first = await rows.nth(0).boundingBox(), second = await rows.nth(1).boundingBox(), invoiceBox = await invoice.boundingBox();
  closeTo(second.y - first.y - first.height, 8, 'invoice row gap');
  closeTo((await reason.boundingBox()).y - invoiceBox.y - invoiceBox.height, 16, 'reason section gap');
  assert.equal(await css(rows.first().locator('dt'), 'font-weight'), '400');
  assert.equal(await css(rows.first().locator('dd'), 'font-weight'), '600');
  assert.equal(await css(money.locator('dd').first(), 'text-align'), 'end');
  assert.equal(await css(money.locator('dd').first(), 'font-variant-numeric'), 'tabular-nums');
  const numbers = (await money.locator('dd').allTextContents()).map(s => s.replace(/^Rp\s*/, ''));
  assert.deepEqual(numbers, ['102.564', '0', '100.000', '0', '2.564', '0']);
  assert.equal((await credit.locator('dd').textContent()).replace(/^Rp\s*/, ''), '100.000');
  assert.equal(await css(credit.locator('dd'), 'font-size'), '18px');
  assert.equal(await css(reason, 'background-color'), 'rgb(241, 243, 245)');
  assert.equal(await css(reason, 'padding'), '12px');
  assert.equal(await css(reason, 'gap'), '6px');
  assert.equal(await css(reason.locator('strong'), 'font-weight'), '700');
  assert.equal(await css(reason.locator('p'), 'font-weight'), '400');
  assert.equal(await reason.locator('p').textContent(), 'Ubah ukuran file');
  assert.equal(await main.locator('.invoice-item').count(), 1);
  assert.equal(await css(main.locator('.invoice-item'), 'padding'), '12px');
  assert.match(await main.locator('.invoice-item-status').textContent(), /Antrian Layout/);
  assert.match(await main.locator('.invoice-item p').textContent(), /A1 · 1 Lembar · Potong Pas Gambar/);
  const history = main.locator('details').filter({ has: page.getByText('Riwayat Pesanan', { exact: true }) });
  assert.equal(await history.getAttribute('open'), null);
  assert.equal(await history.locator('summary').evaluate(node => getComputedStyle(node, '::before').display), 'none');
  await history.locator('summary').click();
  assert.ok(await history.locator('li').first().isVisible());
  await history.locator('summary').click();
  await checkField(search);
  const searchBox = await search.boundingBox();
  const resultsBox = await main.locator('[data-customer-options]').boundingBox();
  closeTo(resultsBox.y - searchBox.y - searchBox.height, 8, 'input to results');
  assert.equal(await css(result, 'padding'), '12px');
  const radio = result.locator('input');
  assert.equal((await radio.boundingBox()).height, 16);
  await radio.check();
  assert.equal(await css(result, 'background-color'), 'rgb(233, 241, 254)');
  await main.locator('summary').filter({ hasText: 'Buat profil pelanggan' }).click();
  const name = main.locator('[name="name"]'), phone = main.locator('[name="phone"]');
  await checkField(name);
  await checkField(phone);
  const nameField = await name.locator('xpath=..').boundingBox(), phoneField = await phone.locator('xpath=..').boundingBox();
  closeTo(phoneField.y - nameField.y - nameField.height, 12, 'form field gap');
  await phone.focus();
  assert.equal(await css(phone, 'border-top-color'), 'rgb(10, 104, 244)');
  assert.match(await css(phone, 'box-shadow'), /rgba\(10, 104, 244, 0\.1\)/);
  const header = dialog.locator('header'), footer = dialog.locator('footer');
  const head = await header.boundingBox(), foot = await footer.boundingBox();
  await main.evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.ok(await main.evaluate(node => node.scrollTop > 0));
  assert.deepEqual(await header.boundingBox(), head);
  assert.deepEqual(await footer.boundingBox(), foot);
  assert.equal(await css(footer, 'padding'), '16px 20px');
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.querySelector('[data-review-body]').scrollWidth <= node.querySelector('[data-review-body]').clientWidth + 1));
  return { dialogWidth: (await dialog.boundingBox()).width, bodyPadding: 20, sectionGap: 16, rowGap: 8, fieldGap: 12,
    inputHeight: (await search.boundingBox()).height, radioHeight: (await radio.boundingBox()).height, creditFontSize: 18 };
}

test('Review pembatalan responsif, mempertahankan pilihan, dan retry transaksi hanya mengkredit sekali', { skip: !engine, timeout: 130000 }, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_CANCELLATION_REVIEW_DATABASE_URL, modules: [legacyCancellationFixtures({
    'Ayana Uji Review': { order: { customerId: null } },
    'Pasir Kaca': { order: { customerId: null, customerName: longCustomer, phone: 'ARC-935' } }
  })] });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/briefing/read', 'POST', { date: (await owner.ok('/api/briefing')).date });
  await owner.ok('/api/users', 'POST', { name: 'Kasir Fixture', username: 'kasir-review', pin: '6789', role: 'CASHIER' });
  const cashier = await stockTestLogin(base, 'kasir-review', '6789');
  const ayana = await cancellationCustomer(owner, 'Ayana Uji Review', '9364');
  await cancellationCustomer(owner, 'Pelanggan Tandingan', '9364');
  const draft = await cancellationDraft(cashier, ayana, { taxRateBps: 250 });
  const paid = await payCancellationDraft(cashier, draft, { amount: 100_000, taxWithheld: 2_564 });
  assert.equal(paid.total, 102_564);
  const request = await askCancellation(cashier, paid);
  const browsers = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await browsers[engine].launch(engine === 'chromium' && executablePath ? { executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {});
  t.after(() => browser.close());
  if (output) await mkdir(output, { recursive: true });
  const errors = [], styles = {};
  const pageFor = async (width, { holdReview = false } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: width <= 390 ? 700 : 960 }, timezoneId: 'Asia/Makassar',
      isMobile: width <= 390, hasTouch: width <= 390, reducedMotion: 'reduce' });
    await context.addCookies([{ name: 'manna_session', value: owner.cookie.split('=')[1], url: base, httpOnly: true }]);
    // The separate cancellation browser suite covers event-driven refresh. Here exercise the retry UI without that refresh.
    if (holdReview) await context.addInitScript(() => {
      window.EventSource = class extends window.EventSource {
        addEventListener(type, ...args) { if (type !== 'cancellation.changed') super.addEventListener(type, ...args); }
      };
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#notification-bell button').waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    return page;
  };
  for (const width of widths) {
    const page = await pageFor(width);
    const dialog = await openReview(page, paid.code);
    if (width === 1440 || width === 390) await capture(dialog, `review-sesudah-${width}`);
    styles[width] = await checkLayout(page, dialog);
    if (width === 1440) {
      const profile = dialog.locator('.cancellation-review-profile');
      await profile.locator('[name="name"]').fill(ayana.name);
      await profile.locator('[name="phone"]').fill(ayana.phone);
      await profile.getByRole('button', { name: 'Simpan Profil' }).click();
      await profile.getByText('Profil pelanggan sudah tersedia', { exact: false }).waitFor();
      assert.equal(await dialog.locator(`input[name="approval-customer"][value="${ayana.id}"]`).isChecked(), true);
    }
    if (width === 1440 || width === 390) {
      await capture(dialog.locator('.cancellation-review-reason'), `alasan-pembatalan-${width}`);
      await capture(dialog.locator('[aria-label="Ringkasan Pembayaran"]'), `ringkasan-pembayaran-${width}`);
      await capture(dialog.locator('[data-customer-options]'), `hasil-pencarian-${width}`);
      await capture(dialog.locator('.cancellation-review-profile'), `buat-profil-expanded-${width}`);
    }
    await page.context().close();
  }

  const approval = await pageFor(390, { holdReview: true });
  const dialog = await openReview(approval, paid.code);
  const url = cancellationDecisionPath(request);
  const responses = [];
  let hold, release;
  const committed = new Promise(resolve => { hold = resolve; });
  const lostResponse = new Promise(resolve => { release = resolve; });
  await approval.route('**' + url, async route => {
    const response = await route.fetch();
    responses.push(response.status());
    if (responses.length === 2) {
      hold();
      await lostResponse;
      await route.abort();
    } else await route.fulfill({ response });
  });
  const wrong = dialog.locator('.cancellation-review-option').filter({ hasText: 'Pelanggan Tandingan' }).locator('input');
  const right = dialog.locator('.cancellation-review-option').filter({ hasText: 'Ayana Uji Review' }).locator('input');
  await wrong.check();
  await dialog.getByRole('button', { name: 'Batalkan Pesanan', exact: true }).click();
  const confirm = dialog.getByRole('button', { name: 'Konfirmasi Pembatalan', exact: true });
  await capture(dialog.locator('footer'), 'footer-konfirmasi-390');
  await confirm.click();
  const customerFeedback = dialog.locator('[data-review-customer-feedback]');
  await dialog.locator('[data-review-customer-feedback]:not(:empty)').waitFor();
  assert.match(await customerFeedback.textContent(), /Identitas profil pelanggan tidak sesuai dengan pesanan/);
  assert.equal(await wrong.isChecked(), true);
  assert.equal(await css(customerFeedback, 'font-weight'), '500');
  await capture(dialog, 'validasi-identitas-390');
  await right.check();
  await confirm.evaluate(button => { button.click(); button.click(); });
  try {
    await Promise.race([committed, dialog.getByRole('button', { name: 'Memproses…' }).waitFor({ timeout: 9000 }).then(() => committed)]);
    assert.equal(await dialog.getByRole('button', { name: 'Memproses…' }).isEnabled(), false);
    assert.deepEqual(responses, [422, 200]);
  } finally { release(); }
  await dialog.locator('[data-review-transaction-feedback]:not(:empty)').waitFor();
  assert.equal(await right.isChecked(), true);
  await confirm.click();
  await dialog.getByText('Pesanan Dibatalkan', { exact: true }).waitFor();
  assert.deepEqual(responses, [422, 200, 200]);
  const ledger = await owner.ok(`/api/customers/${ayana.id}`);
  assert.equal(ledger.customer.depositBalance, 100_000);
  assert.equal(ledger.ledger.rows.filter(row => row.kind === 'CANCEL_CREDIT').length, 1);
  await approval.context().close();

  const original = await cancellationCustomer(owner, 'Pasir Kaca', '1122');
  const many = Array.from({ length: 10 }, () => cancellationItem);
  const long = await payCancellationDraft(cashier, await cancellationDraft(cashier, original, { items: many }), { amount: 10_000 });
  const longNote = 'Spesifikasi cetak disesuaikan untuk seluruh item berdasarkan konfirmasi terbaru. '.repeat(8).trim();
  await askCancellation(cashier, long, longNote);
  const small = await pageFor(320);
  const manyItems = await openReview(small, long.code);
  assert.equal(await manyItems.locator('.invoice-item').count(), 10);
  assert.equal(await manyItems.locator('.cancellation-review-reason p').textContent(), longNote);
  assert.ok(await manyItems.locator('[data-review-body]').evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await manyItems.getByText('Buat profil pelanggan', { exact: true }).click();
  const newProfile = manyItems.locator('.cancellation-review-profile');
  assert.ok((await manyItems.locator('[aria-label="Informasi invoice"] dd').nth(1).boundingBox()).height > 20);
  await newProfile.locator('[name="name"]').fill(longCustomer);
  await newProfile.locator('[name="phone"]').fill('ARC-935');
  await newProfile.getByRole('button', { name: 'Simpan Profil' }).click();
  const created = manyItems.locator('.cancellation-review-option').filter({ hasText: longCustomer }).locator('input');
  await created.waitFor();
  assert.equal(await created.isChecked(), true);
  await manyItems.getByRole('button', { name: 'Batalkan Pesanan', exact: true }).click();
  await manyItems.getByRole('button', { name: 'Konfirmasi Pembatalan', exact: true }).click();
  await manyItems.getByText('Pesanan Dibatalkan', { exact: true }).waitFor();
  await small.context().close();
  assert.deepEqual(errors, []);
  if (output) await writeFile(join(output, 'computed-styles.json'), JSON.stringify({ engine, viewports: styles }, null, 2) + '\n');
});
