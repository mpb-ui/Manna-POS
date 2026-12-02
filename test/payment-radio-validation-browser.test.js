import assert from 'node:assert/strict';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const missingMessage = 'Kolom tidak boleh kosong';
const price = 42_000;
const laminate = 'fin-a3-laminating-a3';
const number = value => Number(String(value).replace(/\D/g, ''));
const paymentPath = order => `/api/orders/${order.id}/payments`;

test('Validasi pembayaran melalui form native di Chromium', { skip: !executablePath, timeout: 120_000 }, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const product = await owner.ok('/api/products', 'POST', {
    name: 'Cetak Uji Pembayaran', sku: 'QA-PAYMENT-42',
    price, category: 'Print A3+', saleUnit: 'lbr', machineIds: ['mach-digital'],
    finishingIds: [laminate], productEditorVersion: 1
  });
  await owner.ok('/api/briefing/open', 'POST', {});

  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && /^\/api\/orders\/[^/]+\/payments$/.test(path)) {
      requests.push({ path, body: request.postDataJSON() });
    }
  });
  await page.goto(base);
  await page.locator('#login-pin').fill('4321');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await page.locator('#product-search').waitFor();

  const dialog = page.locator('#order-dialog');
  const form = dialog.locator('#payment-form');
  const confirm = dialog.locator('#confirm-payment');
  const received = form.locator('[name=amount]');
  const methodInputs = form.locator('input[name=method]');
  const recorded = order => owner.ok(`/api/order-history/${order.id}`);
  const depositBalance = async order => (await owner.ok(`/api/customers/${order.customerId}/balance`)).customer.depositBalance;
  const attempts = order => requests.filter(({ path }) => path === paymentPath(order));
  const nav = view => page.locator(`[data-view="${view}"]`).click();
  const valueOf = async selector => number(await dialog.locator(selector).textContent());
  const validationMessage = input => input.evaluate(field => field.validationMessage);
  const toggleDeposit = () => form.locator('[data-payment-deposit] label').click();
  const toggleDiscount = () => form.locator('label:has([data-invoice-discount-toggle])').click();
  const discount = form.locator('[name=invoiceDiscountAmount]');
  let sequence = 0;

  async function createOrder(label, { balance = 0, taxRateBps = 0 } = {}) {
    const customerName = `Uji ${label}`;
    const phone = `081200034${String(++sequence).padStart(3, '0')}`;
    const customer = await owner.ok('/api/customers', 'POST', { name: customerName, phone, requestId: crypto.randomUUID() });
    if (balance) await owner.ok(`/api/customers/${customer.id}/deposit`, 'POST', {
      kind: 'OPENING', amount: balance, note: 'Saldo pengujian', requestId: crypto.randomUUID()
    });
    return owner.ok('/api/orders', 'POST', {
      customerId: customer.id, customerName, phone, taxRateBps,
      items: [{ productId: product.id, quantity: 1 }]
    });
  }
  async function openPayment(order) {
    if (await dialog.isVisible()) await page.keyboard.press('Escape');
    await nav('order-history');
    await page.locator(`[data-history-order="${order.id}"]`).click();
    await page.locator('[data-history-action="payment"]').click();
    await dialog.locator('#confirm-payment:enabled').waitFor();
  }
  async function methodState() {
    return methodInputs.evaluateAll(fields => fields.map(field => ({
      value: field.value, checked: field.checked, required: field.required, disabled: field.disabled,
      missing: field.validity.valueMissing, customError: field.validity.customError, message: field.validationMessage
    })));
  }
  async function requireMethod(order) {
    const count = attempts(order).length;
    await confirm.click();
    const fields = await methodState();
    assert.equal(fields.length, 3);
    for (const field of fields) {
      assert.equal(field.checked, false);
      assert.equal(field.required, true);
      assert.equal(field.missing, true);
      assert.equal(field.message, missingMessage);
    }
    assert.equal(attempts(order).length, count);
  }
  async function selectMethod(method) {
    await form.locator(`label[for="pay-method-${method}"]`).click();
    const fields = await methodState();
    assert.deepEqual(fields.filter(field => field.checked).map(field => field.value), [method]);
    assert.deepEqual(fields.filter(field => field.customError).map(field => field.value), [], 'stale custom errors in the method group');
  }
  async function assertOptionalMethods({ disabled = false } = {}) {
    const fields = await methodState();
    assert.equal(fields.length, 3);
    assert.ok(fields.every(field => !field.required && !field.customError && !field.checked && field.disabled === disabled), JSON.stringify(fields));
  }
  async function pay(order, action = () => confirm.click()) {
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === paymentPath(order) && res.request().method() === 'POST'),
      action()
    ]);
    const paid = await response.json();
    assert.ok(response.ok(), JSON.stringify(paid));
    await dialog.locator('.invoice-detail-close').click();
    await dialog.waitFor({ state: 'hidden' });
    return paid;
  }

  await t.test('Tunai Rp42.000 bisa dikonfirmasi setelah error metode dan klik ganda hanya mencatat sekali', async () => {
    const order = await createOrder('Tunai Pas');
    assert.equal(order.total, price);
    await openPayment(order);
    assert.equal(number(await received.inputValue()), price);
    assert.equal(await valueOf('[data-payment-excess-amount]'), 0);
    assert.equal(await valueOf('[data-payment-remaining]'), 0);
    await requireMethod(order);
    await selectMethod('TUNAI');
    const paid = await pay(order, () => confirm.dblclick());
    assert.equal(paid.paidAmount, price);
    assert.equal(paid.paymentStatus, 'LUNAS');
    assert.equal(paid.payments[0].method, 'TUNAI');
    assert.equal(paid.payments[0].changeAmount, 0);
    assert.equal(attempts(order).length, 1);
    assert.equal((await recorded(order)).payments.length, 1);
  });

  for (const method of ['QRIS', 'TRANSFER']) {
    await t.test(`${method} bisa dikonfirmasi setelah error metode`, async () => {
      const order = await createOrder(method);
      await openPayment(order);
      await requireMethod(order);
      if (method === 'TRANSFER') {
        await selectMethod('TUNAI');
        await selectMethod('QRIS');
      }
      await selectMethod(method);
      const paid = await pay(order);
      assert.equal(paid.paidAmount, price);
      assert.equal(paid.payments[0].method, method);
    });
  }

  await t.test('Beralih antara Pembayaran dan PO mengaktifkan validasi yang sesuai', async () => {
    const order = await createOrder('Pembayaran PO');
    await openPayment(order);
    await requireMethod(order);
    const tab = title => form.locator('.payment-tabs').getByText(title, { exact: true }).click();
    const poNumber = form.locator('[name=poNumber]');
    await tab('Pembayaran PO');
    await assertOptionalMethods({ disabled: true });
    assert.equal(await received.isDisabled(), true);
    await confirm.click();
    assert.equal(await validationMessage(poNumber), missingMessage);
    assert.equal(attempts(order).length, 0);
    await tab('Pembayaran');
    assert.equal(await poNumber.evaluate(field => field.required || field.validity.customError), false);
    assert.equal(await received.isEnabled(), true);
    await requireMethod(order);
    await tab('Pembayaran PO');
    await poNumber.fill('PO-UJI-42000');
    const paid = await pay(order);
    assert.equal(paid.payments[0].type, 'PO');
    assert.equal(paid.payments[0].poNumber, 'PO-UJI-42000');
    assert.equal(paid.paidAmount, 0);
    assert.equal(paid.paymentStatus, 'BELUM_LUNAS');
  });

  await t.test('Tunai mencatat kembalian sesuai nominal', async () => {
    const order = await createOrder('Tunai Kembalian');
    await openPayment(order);
    await received.fill('50000');
    await requireMethod(order);
    await selectMethod('TUNAI');
    assert.equal(await valueOf('[data-payment-excess-amount]'), 8_000);
    const paid = await pay(order);
    assert.equal(paid.paidAmount, price);
    assert.equal(paid.payments[0].amountReceived, 50_000);
    assert.equal(paid.payments[0].changeAmount, 8_000);
  });

  for (const method of ['QRIS', 'TRANSFER']) {
    await t.test(`Lebih bayar ${method} tersimpan ke Deposit setelah konfirmasi`, async () => {
      const order = await createOrder(`Lebih Bayar ${method}`);
      await openPayment(order);
      await received.fill('50000');
      await requireMethod(order);
      await selectMethod(method);
      assert.equal(await valueOf('[data-payment-excess-amount]'), 8_000);
      await confirm.click();
      const deposit = page.getByRole('button', { name: 'Simpan ke Deposit', exact: true });
      await deposit.waitFor();
      assert.equal(attempts(order).length, 0);
      const paid = await pay(order, () => deposit.click());
      assert.equal(paid.paidAmount, price);
      assert.equal(paid.payments[0].method, method);
      assert.equal(paid.payments[0].depositAmount, 8_000);
      assert.equal(await depositBalance(order), 8_000);
    });
  }

  await t.test('DP dan pelunasan tetap memerlukan metode untuk masing-masing pembayaran', async () => {
    const order = await createOrder('DP');
    await openPayment(order);
    await received.fill('10000');
    await requireMethod(order);
    await selectMethod('TUNAI');
    const dp = await pay(order);
    assert.equal(dp.paidAmount, 10_000);
    assert.equal(dp.paymentStatus, 'BELUM_LUNAS');

    await openPayment(order);
    assert.equal(number(await received.inputValue()), 32_000);
    await requireMethod(order);
    await selectMethod('TRANSFER');
    const paid = await pay(order);
    assert.equal(paid.paidAmount, price);
    assert.equal(paid.paymentStatus, 'LUNAS');
    assert.deepEqual(paid.payments.map(({ method, amount }) => [method, amount]), [['TUNAI', 10_000], ['TRANSFER', 32_000]]);
  });

  await t.test('Deposit sebagian tetap membutuhkan metode untuk sisa uang yang diterima', async () => {
    const order = await createOrder('Deposit Sebagian', { balance: 10_000 });
    await openPayment(order);
    assert.equal(number(await received.inputValue()), 32_000);
    await requireMethod(order);
    await selectMethod('QRIS');
    const paid = await pay(order);
    assert.equal(paid.paidAmount, price);
    assert.deepEqual(paid.payments.map(({ method, amount }) => [method, amount]), [['DEPOSIT', 10_000], ['QRIS', 32_000]]);
    assert.equal(await depositBalance(order), 0);
  });

  await t.test('Deposit penuh membersihkan error metode dari percobaan bayar tunai', async () => {
    const order = await createOrder('Deposit Penuh', { balance: price });
    await openPayment(order);
    assert.equal(number(await received.inputValue()), 0);
    await toggleDeposit();
    assert.equal(number(await received.inputValue()), price);
    await requireMethod(order);
    await toggleDeposit();
    assert.equal(number(await received.inputValue()), 0);
    await assertOptionalMethods();
    const paid = await pay(order);
    assert.equal(paid.paidAmount, price);
    assert.deepEqual(paid.payments.map(({ type, amount }) => [type, amount]), [['DEPOSIT', price]]);
    assert.equal(await depositBalance(order), 0);
  });

  await t.test('Validasi nominal diskon bertahan saat metode dipilih dan diskon parsial menyesuaikan tagihan', async () => {
    const order = await createOrder('Diskon Parsial');
    await openPayment(order);
    await requireMethod(order);
    await toggleDiscount();
    await discount.fill('43000');
    await selectMethod('TUNAI');
    assert.equal(await validationMessage(discount), 'Diskon tidak boleh melebihi Total Pesanan');
    await confirm.click();
    assert.equal(attempts(order).length, 0);
    await discount.fill('7000');
    assert.equal(number(await received.inputValue()), 35_000);
    const paid = await pay(order);
    assert.equal(paid.invoiceDiscount.amount, 7_000);
    assert.equal(paid.total, 35_000);
    assert.equal(paid.paidAmount, 35_000);
  });

  await t.test('Diskon penuh dapat dikonfirmasi setelah metode sempat diwajibkan', async () => {
    const order = await createOrder('Diskon Penuh');
    await openPayment(order);
    await requireMethod(order);
    await toggleDiscount();
    await discount.fill('42000');
    await assertOptionalMethods();
    const paid = await pay(order);
    assert.equal(paid.invoiceDiscount.amount, price);
    assert.equal(paid.total, 0);
    assert.equal(paid.paymentStatus, 'LUNAS');
    assert.deepEqual(paid.payments, []);
  });

  await t.test('Gross Up Pajak memakai nominal aktual dan menolak potongan melebihi tagihan', async () => {
    const order = await createOrder('Gross Up Pajak', { taxRateBps: 250 });
    assert.equal(order.total, 43_077);
    await openPayment(order);
    await requireMethod(order);
    await form.locator('.payment-tax-details summary').click();
    const withholding = form.locator('[name=taxWithheld]');
    await withholding.fill('50000');
    await selectMethod('TRANSFER');
    assert.match(await validationMessage(withholding), /Potongan pajak harus antara Rp0 dan sisa tagihan/);
    await confirm.click();
    assert.equal(attempts(order).length, 0);
    await withholding.fill('1000');
    assert.equal(number(await received.inputValue()), 42_077);
    const paid = await pay(order);
    assert.equal(paid.paidAmount, order.total);
    assert.equal(paid.payments[0].amount, 42_077);
    assert.equal(paid.payments[0].taxWithheld, 1_000);
  });

  await t.test('Potongan Pajak Aktual yang menutup sisa tagihan membersihkan error metode', async () => {
    const order = await createOrder('Pelunasan Potongan Pajak', { taxRateBps: 250 });
    await owner.ok(paymentPath(order), 'POST', { method: 'TUNAI', amount: price, requestId: crypto.randomUUID() });
    await openPayment(order);
    const withholding = form.locator('[name=taxWithheld]');
    await form.locator('.payment-tax-details summary').click();
    await withholding.fill('0');
    assert.equal(number(await received.inputValue()), 1_077);
    await requireMethod(order);
    await withholding.fill('1077');
    await assertOptionalMethods();
    const paid = await pay(order);
    assert.equal(paid.paymentStatus, 'LUNAS');
    assert.equal(paid.payments.at(-1).amount, 0);
    assert.equal(paid.payments.at(-1).taxWithheld, 1_077);
  });

  await t.test('Radio dalam form yang berbeda dan pesan bisnis pada grup yang sama tetap terisolasi', async () => {
    const result = await page.evaluate(() => {
      const fixture = document.createElement('section');
      fixture.innerHTML = `<form id="validation-a">
        <input type="radio" name="method" id="validation-first" required>
        <input type="radio" name="method" id="validation-business" required>
        <input type="radio" name="branch" id="validation-other-group" required>
        <input type="text" name="method" id="validation-text" required>
      </form>
      <input type="radio" name="method" form="validation-a" id="validation-external" required>
      <form id="validation-b"><input type="radio" name="method" id="validation-other-form" required></form>`;
      document.body.append(fixture);
      const field = name => fixture.querySelector('#validation-' + name);
      field('business').setCustomValidity('Aturan bisnis pengujian');
      field('a').checkValidity();
      field('b').checkValidity();
      field('first').click();
      const messages = ['first', 'business', 'external', 'other-group', 'text', 'other-form'].map(name => field(name).validationMessage);
      fixture.remove();
      return messages;
    });
    assert.deepEqual(result, ['', 'Aturan bisnis pengujian', '', missingMessage, missingMessage, missingMessage]);
  });

  await t.test('Radio konfigurator POS, validasi pelanggan, dan retry pembayaran memakai request yang sama', async () => {
    await owner.ok('/api/pos-barcodes/settings', 'PUT', { enabled: true });
    await nav('pos');
    await page.locator('#product-search').fill(product.name);
    await page.locator(`[data-search-product="${product.id}"]`).click();
    const choice = dialog.locator(`input[data-print-finish][value="${laminate}"]`);
    await dialog.locator(`label:has(input[data-print-finish][value="${laminate}"])`).click();
    assert.equal(await choice.isChecked(), true);
    await dialog.locator('label:has(input[data-print-no-finish])').click();
    assert.equal(await choice.isChecked(), false);
    await dialog.locator('#add-item').click();
    await dialog.waitFor({ state: 'hidden' });

    const checkoutName = page.locator('#checkout-customer-name');
    const checkoutPay = page.locator('#pay-order');
    await checkoutPay.click();
    assert.equal(await validationMessage(checkoutName), missingMessage);
    await checkoutName.fill('Uji Retry Pembayaran');
    await page.locator('#checkout [name=phone]').fill('081200035001');
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST'),
      checkoutPay.click()
    ]);
    const order = await response.json();
    assert.ok(response.ok(), JSON.stringify(order));
    assert.equal(order.total, price);
    await dialog.locator('#confirm-payment:enabled').waitFor();
    assert.equal(await confirm.getAttribute('type'), 'button');
    await requireMethod(order);
    await selectMethod('TUNAI');

    const paymentRoute = '**' + paymentPath(order);
    let originalStatus;
    const loseResponse = async route => {
      originalStatus = (await route.fetch()).status();
      await route.abort('failed');
    };
    await page.route(paymentRoute, loseResponse, { times: 1 });
    await confirm.click();
    const feedback = dialog.locator('[data-payment-error]');
    await feedback.waitFor();
    assert.match(await feedback.textContent(), /Status pembayaran belum pasti/);
    assert.equal(originalStatus, 200);
    assert.equal((await recorded(order)).payments.length, 1);
    await pay(order);
    const submitted = attempts(order);
    assert.equal(submitted.length, 2);
    assert.ok(submitted[0].body.requestId);
    assert.deepEqual(submitted[1].body, submitted[0].body);
    assert.equal((await recorded(order)).payments.length, 1);
  });

  assert.deepEqual(errors, []);
});
