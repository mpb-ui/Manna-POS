import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const output = process.env.TEST_TOAST_ARTIFACTS;

test('Chromium global toast, native dialog layering and transaction feedback', {
  skip: !executablePath, timeout: 90_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  const product = await owner.ok('/api/products', 'POST', {
    name: 'Paket Alat Tulis', sku: 'TOAST-KIT', saleUnit: 'pcs', price: 275000,
    category: 'ATK', retailAtK: true, productEditorVersion: 1
  });
  await owner.ok('/api/inventory/TOAST-KIT', 'PATCH', { change: 12, reason: 'Saldo pengujian' });
  const draft = await owner.ok('/api/orders', 'POST', {
    customerName: 'Pelanggan Edit Uji', phone: '081234000022', requestId: 'toast-edit-draft',
    items: [{ productId: product.id, quantity: 1, width: 1, length: 1, fileServiceId: 'READY' }]
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (message.text().startsWith('Failed to load resource') &&
        /\/api\/(?:orders(?:\/[^/]+\/payments)?|inventory\/TOAST-KIT\/count)$/.test(message.location().url)) return;
    errors.push(message.text());
  });

  const stack = page.locator('#toast');
  const cards = stack.locator('.toast-card');
  const titles = () => cards.locator('.toast-title').allTextContents();
  const active = page.locator('dialog:modal');
  const notify = options => page.evaluate(async options => {
    const { createToastProvider } = await import('/toast.js');
    return createToastProvider()(options);
  }, options);
  const clear = () => page.evaluate(async () => (await import('/toast.js')).createToastProvider().clear());
  const settle = () => page.waitForFunction(() => !document.querySelector('#toast').getAnimations({ subtree: true }).length);
  const nav = view => page.locator(`[data-view="${view}"]`).click();
  const shot = async name => {
    if (!output) return;
    await mkdir(output, { recursive: true });
    await settle();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(output, `${name}.png`) });
  };
  const assertInFront = async dialog => {
    await settle();
    assert.equal(await cards.first().evaluate((card, selector) => {
      const button = card.querySelector('button');
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return button.contains(hit) && card.closest('dialog:modal')?.matches(selector) &&
        card.parentElement.matches(':popover-open');
    }, dialog), true);
  };
  const title = text => cards.getByText(text, { exact: true });
  const closeToast = () => cards.first().getByRole('button', { name: 'Tutup notifikasi' }).click();

  await page.goto(base);
  await page.locator('#login-pin').fill('4321');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await page.locator('#product-search').waitFor();
  assert.equal(await cards.count(), 0);

  await t.test('tint, motion, stacking, deduplication, navigation and narrow screens', async () => {
    await page.evaluate(() => {
      window.toastMotions = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (this.matches('.toast-card')) window.toastMotions.push({ frames, options });
        return animate.call(this, frames, options);
      };
    });
    await page.locator('#product-search').focus();
    await notify({ title: 'Pesanan berhasil disimpan', description: 'INV-CONTOH-001', key: 'save:1' });
    await settle();
    const geometry = await cards.first().evaluate(card => {
      const css = getComputedStyle(card);
      const box = card.getBoundingClientRect();
      const navBottom = document.querySelector('.top-navigation').getBoundingClientRect().bottom;
      return [box.width, box.y === Math.ceil(navBottom + 8), box.x * 2 + box.width === innerWidth, css.borderRadius,
        card.querySelector('.toast-icon').offsetWidth, css.backgroundColor,
        getComputedStyle(card.querySelector('.toast-title')).fontFamily];
    });
    assert.deepEqual(geometry, [380, true, true, '10px', 36, 'rgb(234, 248, 239)', 'Inter, sans-serif']);
    assert.equal(await page.locator('#product-search').evaluate(input => input === document.activeElement), true);
    await shot('01-success-pos');
    await notify({ type: 'info', title: 'Laporan sedang disiapkan', key: 'report:1' });
    await shot('04-info-pos');
    await notify({ type: 'warning', title: 'Stok hampir habis', description: 'Sisa stok Art Paper 150: 10 lembar.' });
    await notify({ type: 'error', title: 'Stok gagal diperbarui', description: 'Periksa kembali saldo yang tercatat.' });
    assert.deepEqual(await titles(), ['Stok gagal diperbarui', 'Stok hampir habis', 'Laporan sedang disiapkan']);
    await settle();
    const measurements = await cards.evaluateAll(nodes => nodes.map(node => {
      const { y, height } = node.getBoundingClientRect();
      return { y, height, background: getComputedStyle(node).backgroundColor };
    }));
    assert.deepEqual(measurements.map(row => row.background), ['rgb(254, 242, 242)', 'rgb(255, 251, 235)', 'rgb(237, 244, 255)']);
    assert.equal(measurements[1].y - measurements[0].y - measurements[0].height, 8);
    assert.equal(measurements[2].y - measurements[1].y - measurements[1].height, 8);
    await shot('05-stack');
    await closeToast();
    await settle();
    const [enter, exit] = await page.evaluate(() => [window.toastMotions[0], window.toastMotions.at(-1)]);
    assert.equal(enter.options.duration, 200);
    assert.equal(enter.options.easing, 'cubic-bezier(0.2, 0.75, 0.25, 1)');
    assert.deepEqual(enter.frames, [{ transform: 'translateY(-12px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }]);
    assert.equal(exit.options.duration, 180);
    assert.deepEqual(exit.frames.at(-1), { transform: 'translateY(-6px)', opacity: 0 });
    await clear();

    const first = await notify({ title: 'Pesanan berhasil disimpan', key: 'save:1' });
    assert.equal(await notify({ title: 'Pesanan berhasil disimpan', key: 'save:1' }), first);
    assert.notEqual(await notify({ title: 'Pesanan berhasil disimpan', key: 'save:2' }), first);
    await nav('reports');
    assert.equal(await title('Pesanan berhasil disimpan').count(), 2);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV', exact: true }).click();
    assert.match((await download).suggestedFilename(), /^laporan-.*\.csv$/);
    await title('Unduhan CSV dimulai').waitFor();
    await shot('04-info-laporan');
    await page.setViewportSize({ width: 360, height: 720 });
    await notify({ type: 'warning', title: 'Produk tidak ditemukan', description: 'Periksa barcode atau cari produknya di katalog. '.repeat(3) });
    await settle();
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.first().evaluate(card => {
      const box = card.getBoundingClientRect();
      return box.left >= 16 && box.right <= innerWidth - 16 && card.scrollWidth <= card.clientWidth;
    }), true);
    await shot('06-mobile');
    await page.setViewportSize({ width: 1366, height: 900 });
    await clear();
  });

  await t.test('checkout, payment, nested deposit confirmation, order detail, edit and stock', async () => {
    await clear();
    await nav('pos');
    await page.getByRole('tab', { name: 'ATK', exact: true }).click();
    await page.locator(`[data-flat-row="${product.id}"] .atk-pick`).click();
    await page.locator('[data-cart-row]').waitFor();
    assert.equal(await cards.count(), 0);
    await page.locator('#checkout-customer-name').fill('Pelanggan Uji Toast');
    await page.locator('#checkout [name=phone]').fill('081234000011');
    const saveOrder = page.locator('#pay-order');
    await page.route(base + '/api/orders', route => route.fulfill({ status: 503, json: { error: 'INTERNAL_SHOULD_NOT_LEAK' } }), { times: 1 });
    await saveOrder.click();
    await title('Status penyimpanan pesanan belum pasti').waitFor();
    assert.match(await page.locator('[data-checkout-error]').innerText(), /Periksa pesanan di Status Order/);
    await closeToast();
    await settle();
    assert.equal(await page.locator('[data-checkout-error]').isVisible(), true);
    await saveOrder.click();
    const payment = page.locator('dialog.payment-dialog:modal');
    await payment.getByRole('heading', { name: 'Pembayaran', exact: true }).waitFor();
    await title('Pesanan berhasil disimpan').waitFor();
    await assertInFront('.payment-dialog');
    await shot('07-payment-success');
    const confirmation = payment.locator('#confirm-payment');
    await confirmation.focus();
    await page.keyboard.press('Tab');
    assert.equal(await cards.first().locator('button').evaluate(button => document.activeElement === button), true);
    await page.keyboard.press('Enter');
    await settle();
    assert.equal(await payment.count(), 1);
    assert.equal(await confirmation.evaluate(button => document.activeElement === button), true);

    await payment.locator('label[for=pay-method-QRIS]').click();
    const amount = payment.locator('input[name=amount]');
    await amount.fill('300000');
    await confirmation.click();
    const nested = page.locator('.deposit-confirm-dialog:modal');
    await nested.getByText('Simpan sebagai deposit?').waitFor();
    assert.equal(await active.count(), 2);
    await notify({ type: 'warning', title: 'Periksa kelebihan pembayaran', description: 'Pastikan nominal sebelum menyimpan ke deposit.' });
    await assertInFront('.deposit-confirm-dialog');
    await shot('03-warning-konfirmasi-deposit');
    await nested.getByRole('button', { name: 'Cek Kembali' }).click();
    await nested.waitFor({ state: 'detached' });
    await assertInFront('.payment-dialog');
    await clear();

    await payment.locator('label[for=pay-method-TUNAI]').click();
    await amount.fill('275000');
    const paymentPath = '**/api/orders/*/payments';
    await page.route(paymentPath, route => route.fulfill({ status: 422, json: { error: 'Periksa nominal pembayaran.' } }), { times: 1 });
    await confirmation.click();
    await title('Pembayaran gagal').waitFor();
    await assertInFront('.payment-dialog');
    await shot('02-error-pembayaran');
    assert.match(await payment.locator('[data-payment-error]').innerText(), /Periksa nominal pembayaran/);
    await closeToast();
    await settle();
    assert.equal(await payment.locator('[data-payment-error]').isVisible(), true);
    let backendOrder;
    await page.route(paymentPath, async route => {
      const response = await route.fetch();
      backendOrder = await response.json();
      await route.abort();
    }, { times: 1 });
    await confirmation.click();
    await title('Status pembayaran belum pasti').waitFor();
    assert.equal(backendOrder.paidAmount, 275000);
    assert.match(await payment.locator('[data-payment-error]').innerText(), /Periksa riwayat pembayaran di Status Order/);
    assert.equal(await page.locator('.toast-portal [role=alert]').evaluate(region => region.closest('dialog:modal')?.classList.contains('payment-dialog')), true);
    const client = await page.context().newCDPSession(page);
    const { nodes } = await client.send('Accessibility.getFullAXTree');
    assert.ok(nodes.some(node => node.role?.value === 'alert' && !node.ignored &&
      node.properties?.some(property => property.name === 'live' && property.value.value === 'assertive')));
    await client.detach();
    await confirmation.click();
    await title('Pembayaran berhasil').waitFor();
    await assertInFront('#order-dialog:not(.payment-dialog)');
    assert.equal((await owner.ok(`/api/order-history/${backendOrder.id}`)).payments.length, 1);
    await shot('08-detail-pesanan');
    await page.keyboard.press('Escape');
    assert.equal(await active.count(), 0);
    assert.equal(await title('Pembayaran berhasil').isVisible(), true);
    await clear();

    await nav('order-history');
    await page.locator(`[data-history-order="${draft.id}"]`).click();
    await page.getByRole('button', { name: 'Edit Pesanan', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Paket Alat Tulis', exact: true }).click();
    await active.getByRole('button', { name: 'Simpan Perubahan', exact: true }).waitFor();
    await notify({ type: 'info', title: 'Periksa perubahan item', description: 'Pastikan detail produk sebelum menyimpan perubahan.' });
    await assertInFront('.configurator-dialog');
    await shot('09-edit-item-pesanan');
    await page.keyboard.press('Escape');
    await clear();

    await nav('stock');
    await page.locator('#stock-search').fill(product.sku);
    const stockRow = page.locator('tr').filter({ hasText: product.sku });
    await stockRow.getByRole('button', { name: /Stok Masuk/ }).click();
    await active.locator('#stock-entry-form [name=change]').fill('2');
    await notify({ type: 'info', title: 'Periksa jumlah stok', description: 'Pastikan jumlah sesuai dengan barang yang diterima.' });
    await assertInFront('#order-dialog');
    await shot('10-stok-masukkeluar');
    await active.getByRole('button', { name: 'Simpan Mutasi Stok' }).click();
    await title('Stok berhasil ditambahkan').waitFor();
    await stockRow.getByRole('button', { name: 'Stok Opname' }).click();
    await active.locator('#stock-count-form').waitFor();
    await assertInFront('#order-dialog');
    await shot('11-stok-opname');
    await clear();
    await owner.ok('/api/inventory/TOAST-KIT', 'PATCH', { change: 1, reason: 'Uji konflik stok' });
    await active.locator('[name=stockOpeningBalance]').fill('12');
    await active.locator('[name=stockCountReason]').fill('Cek fisik barang');
    await active.getByRole('button', { name: 'Simpan Stok Opname' }).click();
    await title('Perubahan stok gagal disimpan').waitFor();
    assert.equal(await active.locator('[data-stock-form-error]').isVisible(), true);
    await closeToast();
    await settle();
    assert.equal(await active.locator('[data-stock-form-error]').isVisible(), true);
    await page.keyboard.press('Escape');
    await clear();
  });

  await t.test('visible durations, pause, reduced motion and persistent errors', async () => {
    await clear();
    await page.mouse.move(10, 220);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    const tick = ms => page.clock.runFor(ms);
    for (const [state, duration] of [['success', 3500], ['info', 4000], ['warning', 6000], ['error', 8000]]) {
      await notify({ type: state, title: state });
      assert.equal(await cards.first().evaluate(card => card.getAnimations().length), 0);
      await tick(duration - 1);
      assert.equal(await cards.count(), 1);
      await tick(1);
      assert.equal(await cards.count(), 0);
    }

    const options = { type: 'info', title: 'Data uji', key: 'timer:duplicate' };
    const id = await notify(options);
    await tick(2000);
    assert.equal(await notify(options), id);
    await tick(2200);
    assert.equal(await cards.count(), 1);
    await cards.first().hover();
    await tick(9000);
    assert.equal(await cards.count(), 1);
    const close = cards.first().locator('button');
    await close.focus();
    await page.mouse.move(10, 160);
    await tick(9000);
    assert.equal(await cards.count(), 1);
    await close.evaluate(button => button.blur());
    await tick(1799);
    assert.equal(await cards.count(), 1);
    await tick(1);
    assert.equal(await cards.count(), 0);

    await notify({ type: 'error', title: 'Periksa status pembayaran', persistent: true, key: 'critical' });
    for (let index = 0; index < 5; index++) await notify({ title: `Tersimpan ${index}` });
    assert.equal(await cards.count(), 3);
    await tick(25000);
    assert.deepEqual(await titles(), ['Periksa status pembayaran']);
    await closeToast();
    assert.equal(await cards.count(), 0);
  });
  assert.deepEqual(errors, []);
});
