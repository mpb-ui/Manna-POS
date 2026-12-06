import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { finishingRecordVersionKey, FINISHING_TYPES } from '../public/finishing-types.js';
import { repairFinishingIdentity } from '../scripts/repair-finishing-identity.js';
import {
  cuttingCode, cuttingName, fixtureMapping, sharedFinishingId, smallCuttingCode, smallCuttingName, startLegacyFinishingStage, stickerProductId
} from './helpers/legacy-finishing.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_FINISHING_FEATURE_BROWSER || (executablePath ? 'chromium' : '');
const screens = process.env.TEST_FINISHING_FEATURE_SCREENSHOTS;
const browserTest = { skip: !engine, timeout: 110_000 };
const currency = value => Number(value.replace(/\D/g, ''));

async function openBrowser(t) {
  const browsers = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const options = executablePath && engine === 'chromium' ? {
    executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage']
  } : {};
  const browser = await browsers[engine].launch(options);
  t.after(() => browser.close());
  if (screens) await mkdir(screens, { recursive: true });
  return browser;
}

async function pageFor(browser, base, auth, { fastRevision = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, timezoneId: 'Asia/Makassar' });
  await context.addCookies([{ name: 'manna_session', value: auth.cookie.split('=')[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  if (fastRevision) await page.addInitScript(() => {
    const timer = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => timer(fn, delay >= 25500 && delay <= 34500 ? 900 : delay, ...args);
  });
  await page.goto(base);
  await page.locator('#product-search').waitFor();
  return page;
}

async function shot(target, name) {
  if (screens) await target.screenshot({ path: join(screens, name + '.png'), animations: 'disabled' });
}

async function openProduct(page, product) {
  await page.locator('#product-search').fill(product.name);
  await page.locator(`[data-search-product="${product.id}"]`).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('heading', { name: product.name, exact: true }).waitFor();
  return dialog;
}

function posCards(dialog, type) {
  return dialog.locator(`[aria-label="${type}"] [data-print-finish]`).evaluateAll(inputs => inputs.map(input => input.value));
}

test('Harga grosir Finishing mengikuti tingkat tersimpan dan memakai tampilan harga Produk', browserTest, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_FINISHING_WHOLESALE_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const tiers = [{ min: 2, max: 4, price: 22_000 }, { min: 5, max: null, price: 18_000 }];
  const create = (name, suffix, priceTiers, active = true) => owner.ok('/api/finishings', 'POST', {
    name: `Uji Grosir ${name}`, code: 'QA-FIN-GROSIR-' + suffix, type: 'FINISHING', categories: ['Merchandise'],
    rule: 'free', quantitySource: 'product', price: 30_000, active, priceTiers
  });
  const empty = await create('Tanpa Tingkat', '0', []);
  const one = await create('Satu Tingkat', '1', [tiers[0]]);
  const several = await create('Dua Tingkat', '2', tiers);
  const inactive = await create('Nonaktif', '3', [tiers[0]], false);
  const product = await owner.ok('/api/products', 'POST', {
    name: 'Produk Uji Grosir', sku: 'QA-PRODUK-GROSIR', category: 'Merchandise', saleUnit: 'pcs',
    machineIds: ['mach-digital'], productEditorVersion: 1, price: 30_000, wholesaleEnabled: true,
    priceTiers: [tiers[0]], finishingIds: [empty.id]
  });
  const browser = await openBrowser(t);
  const page = await pageFor(browser, base, owner);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const table = page.locator('.master-table');
  const priceCell = item => table.locator('tr').filter({ has: page.locator(`[data-edit-finishing="${item.id}"]`) }).locator('td').nth(3);
  const label = cell => cell.locator('small.blue-text', { hasText: 'Harga grosir aktif' });
  const tab = name => page.locator(`[data-master-tab="${name}"]`).click();
  await page.locator('[data-view=master]').click();
  await tab('products');
  await page.locator('#master-search').fill(product.name);
  const productPrice = table.locator('tr').filter({ has: page.locator(`[data-edit-product="${product.id}"]`) }).locator('td').nth(5);
  const styles = cell => cell.evaluate(node => [...node.children].map(child => {
    const css = getComputedStyle(child);
    return [css.fontFamily, css.fontSize, css.fontWeight, css.lineHeight, css.color, css.display, css.marginTop];
  }));
  await label(productPrice).waitFor();
  const productStyle = await styles(productPrice);
  await shot(table, 'harga-grosir-produk');

  await tab('finishings');
  await page.locator('#master-search').fill('Uji Grosir');
  await priceCell(empty).waitFor();
  assert.equal(await label(priceCell(empty)).count(), 0);
  for (const item of [one, several, inactive]) await label(priceCell(item)).waitFor();
  const finishingPrice = priceCell(one), amount = finishingPrice.locator('strong');
  assert.equal(currency(await amount.textContent()), 30_000);
  assert.deepEqual(await styles(finishingPrice), productStyle);
  const amountBox = await amount.boundingBox(), labelBox = await label(finishingPrice).boundingBox();
  assert.ok(labelBox.y >= amountBox.y + amountBox.height - 1);
  assert.ok(Math.abs(labelBox.x - amountBox.x) < 1);
  assert.match(await priceCell(inactive).locator('xpath=..').textContent(), /NONAKTIF/);
  await shot(table, 'harga-grosir-finishing-dengan-dan-tanpa-tingkat');

  const form = page.locator('#finishing-form');
  const edit = async () => {
    await page.locator(`[data-edit-finishing="${empty.id}"]`).click();
    await form.waitFor();
  };
  const save = async () => {
    const [write] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/finishings/${empty.id}`),
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/bootstrap' && new URL(response.url()).searchParams.get('view') === 'master'),
      form.getByRole('button', { name: 'Simpan Finishing' }).click()
    ]);
    assert.ok(write.ok(), await write.text());
    await form.waitFor({ state: 'hidden' });
    return write.json();
  };
  const quote = async quantity => (await owner.ok('/api/orders/check', 'POST', {
    items: [{ productId: product.id, quantity, finishing: [{ id: empty.id }] }], includeItems: true
  })).items[0].finishingTotal;
  assert.equal(await quote(2), 60_000);
  await edit();
  for (const tier of tiers) {
    await form.getByRole('button', { name: '+ Tingkat Grosir', exact: true }).click();
    const fields = form.locator('[data-finishing-tier]').last();
    await fields.locator('[data-finishing-min]').fill(String(tier.min));
    if (tier.max !== null) await fields.locator('[data-finishing-max]').fill(String(tier.max));
    await fields.locator('[data-finishing-tier-price]').fill(String(tier.price));
  }
  assert.deepEqual((await save()).priceTiers, tiers);
  await label(priceCell(empty)).waitFor();
  assert.deepEqual(await Promise.all([quote(1), quote(2), quote(5)]), [30_000, 44_000, 90_000]);
  await edit();
  await form.getByRole('button', { name: 'Hapus tingkat grosir' }).last().click();
  assert.deepEqual((await save()).priceTiers, [tiers[0]]);
  await label(priceCell(empty)).waitFor();
  assert.deepEqual(await Promise.all([quote(2), quote(5)]), [44_000, 150_000]);
  await edit();
  await form.getByRole('button', { name: 'Hapus tingkat grosir' }).click();
  assert.deepEqual((await save()).priceTiers, []);
  await label(priceCell(empty)).waitFor({ state: 'detached' });
  assert.equal(await quote(2), 60_000);

  await page.reload();
  await page.locator('[data-view=master]').click();
  await tab('finishings');
  await page.setViewportSize({ width: 390, height: 844 });
  await priceCell(empty).waitFor();
  assert.equal(await label(priceCell(empty)).count(), 0);
  await label(priceCell(several)).waitFor();
  await label(priceCell(inactive)).waitFor();

  await page.route(url => url.pathname === '/api/bootstrap' && url.searchParams.get('view') === 'master', async route => {
    const response = await route.fetch();
    const data = await response.json();
    delete data.finishings.find(item => item.id === empty.id).priceTiers;
    data.finishings.find(item => item.id === one.id).priceTiers = null;
    await route.fulfill({ response, json: data });
  });
  await page.reload();
  await page.locator('#nav-toggle').click();
  await page.locator('[data-view=master]').click();
  await tab('finishings');
  await label(priceCell(several)).waitFor();
  assert.equal(await label(priceCell(empty)).count(), 0);
  assert.equal(await label(priceCell(one)).count(), 0);
});

test('Master Data mengurutkan tiga tipe, pratinjau langsung, dan katalog Kasir mengikuti refresh', browserTest, async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  await owner.ok('/api/briefing/open', 'POST', {});
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji', username: 'kasir-finish', role: 'CASHIER', pin: '5678', briefingProfile: 'none' });
  const cashier = await stockTestLogin(base, 'kasir-finish', '5678');
  const create = (name, code, type, price, active = true) => owner.ok('/api/finishings', 'POST', {
    name, code: 'URUT-' + code, type, price, active, rule: 'free', quantitySource: 'product', categories: ['Print A3+']
  });
  const half = await create('Cutting 1/2 Putus', 'C1', 'CUTTING', 2000);
  const full = await create('Cutting Putus', 'C2', 'CUTTING', 4000);
  const small = await create('Cutting 1/2 Putus <3CM', 'C3', 'CUTTING', 3000);
  const knife8 = await create('Cutting Pisau max.8PCS', 'C4', 'CUTTING', 4500);
  const knife36 = await create('Cutting Pisau max.36PCS', 'C5', 'CUTTING', 6500);
  const lam1 = await create('Laminating Glossy Uji', 'L1', 'LAMINATING', 6000);
  const lam2 = await create('Laminating Doff Uji', 'L2', 'LAMINATING', 7000);
  const fin1 = await create('Jilid Uji', 'F1', 'FINISHING', 8000);
  const fin2 = await create('Lipatan Uji', 'F2', 'FINISHING', 9000);
  const inactive = await create('Jilid Nonaktif Uji', 'F3', 'FINISHING', 5000, false);
  const initialCutting = [half, full, small, knife8, knife36].map(item => item.id);
  const savedCutting = [half, small, full, knife8, knife36].map(item => item.id);
  const { data: master } = await owner.ok('/api/data-refresh?view=master&section=catalog');
  const prefix = (type, ids) => [...ids, ...master.finishingDisplayOrder[type].filter(id => !ids.includes(id))];
  await owner.ok('/api/finishings/display-order', 'PUT', { groups: {
    CUTTING: prefix('CUTTING', initialCutting),
    LAMINATING: prefix('LAMINATING', [lam1.id, lam2.id]),
    FINISHING: prefix('FINISHING', [fin1.id, fin2.id, inactive.id])
  } }, { headers: { 'X-Manna-Record-Version': master.recordVersions['finishings/display-order'] } });
  const product = (name, sku, finishingIds) => owner.ok('/api/products', 'POST', {
    name, sku, finishingIds, category: 'Print A3+', saleUnit: 'lbr', price: 10000, machineIds: ['mach-digital'], productEditorVersion: 1
  });
  const main = await product('Print Art Paper A3+', 'URUT-P1', [...initialCutting, lam1.id, lam2.id, fin1.id, fin2.id]);
  const partial = await product('Print Kartu Nama Uji', 'URUT-P2', [full.id, small.id]);

  const browser = await openBrowser(t);
  const admin = await pageFor(browser, base, owner);
  const staff = await pageFor(browser, base, cashier, { fastRevision: true });
  const errors = [];
  admin.on('pageerror', error => errors.push(error.message));
  staff.on('pageerror', error => errors.push(error.message));
  let staffBootstraps = 0, orderRequests = 0;
  staff.on('request', request => { if (new URL(request.url()).pathname === '/api/bootstrap') staffBootstraps++; });
  admin.on('request', request => { if (new URL(request.url()).pathname === '/api/finishings/display-order') orderRequests++; });
  const posBefore = await openProduct(staff, main);
  assert.deepEqual(await posCards(posBefore, 'Cutting'), initialCutting);
  await shot(staff, '04-pos-cutting-before');
  await posBefore.locator(`label:has(input[value="${small.id}"][data-print-finish])`).click();
  const lineTotal = currency(await posBefore.locator('#item-price').textContent());
  await posBefore.locator('#add-item').click();
  const cart = staff.locator('[data-cart-row]');
  await cart.waitFor();
  const cartId = await cart.getAttribute('data-cart-row');

  await admin.locator('[data-view=master]').click();
  await admin.locator('[data-master-tab=finishings]').click();
  const openOrderForm = admin.getByRole('button', { name: 'Atur Urutan POS', exact: true });
  await openOrderForm.waitFor();
  await shot(admin, '01-master-data-finishing');
  const form = admin.locator('dialog[open]');
  const row = id => form.locator(`[data-finishing-order-id="${id}"]`);
  const preview = form.locator('[data-finishing-order-preview]');
  const previewIds = () => preview.locator('[data-finishing-preview-id]').evaluateAll(cards => cards.map(card => card.dataset.finishingPreviewId));
  const isInMain = id => initialCutting.includes(id);
  const dragBefore = async (moving, target) => {
    await row(moving).locator('[data-finishing-order-grip]').dragTo(row(target), { targetPosition: { x: 10, y: 8 } });
  };
  await openOrderForm.click();
  assert.equal(await form.getByRole('heading', { name: 'Atur Urutan POS' }).count(), 1);
  await form.getByRole('button', { name: 'Naikkan Cutting 1/2 Putus <3CM', exact: true }).press('Enter');
  assert.deepEqual((await previewIds()).filter(isInMain), savedCutting);
  await form.getByRole('button', { name: 'Batal', exact: true }).click();
  assert.equal(orderRequests, 0);
  await openOrderForm.click();
  assert.deepEqual((await previewIds()).filter(isInMain), initialCutting);
  await dragBefore(small.id, full.id);
  assert.deepEqual((await previewIds()).filter(isInMain), savedCutting);
  assert.equal(await preview.locator('.print-finish-option').first().innerText(), 'Tanpa Cutting');
  await shot(admin, '02-atur-urutan-pos');
  await shot(form.locator('.finishing-order-preview'), '03-pratinjau-pos');
  await form.getByRole('tab', { name: 'Laminating', exact: true }).click();
  await dragBefore(lam2.id, lam1.id);
  assert.deepEqual((await previewIds()).filter(id => [lam1.id, lam2.id].includes(id)), [lam2.id, lam1.id]);
  await form.getByRole('tab', { name: 'Finishing', exact: true }).click();
  await dragBefore(fin2.id, fin1.id);
  assert.deepEqual((await previewIds()).filter(id => [fin1.id, fin2.id, inactive.id].includes(id)), [fin2.id, fin1.id]);
  assert.match(await row(inactive.id).innerText(), /Nonaktif/);
  const [saved] = await Promise.all([
    admin.waitForResponse(res => new URL(res.url()).pathname === '/api/finishings/display-order'),
    form.getByRole('button', { name: 'Simpan Urutan', exact: true }).click()
  ]);
  assert.equal(saved.status(), 200, await saved.text());
  await form.waitFor({ state: 'hidden' });
  assert.equal(orderRequests, 1);

  const snackbar = staff.locator('.toast-card[data-state=refresh]').filter({ hasText: /Pembaruan data|Data finishing|Finishing/i });
  await snackbar.waitFor();
  await snackbar.getByRole('button', { name: 'Refresh', exact: true }).click();
  await snackbar.waitFor({ state: 'hidden' });
  assert.equal(staffBootstraps, 0);
  assert.equal(await cart.getAttribute('data-cart-row'), cartId);
  await cart.getByRole('button', { name: `Edit ${main.name}` }).click();
  const staffDialog = staff.locator('dialog[open]');
  await staffDialog.locator('#item-price').waitFor();
  assert.equal(await staffDialog.locator(`[data-print-finish][value="${small.id}"]`).isChecked(), true);
  assert.equal(currency(await staffDialog.locator('#item-price').textContent()), lineTotal);
  assert.deepEqual(await posCards(staffDialog, 'Cutting'), savedCutting);
  await staffDialog.getByRole('button', { name: 'Tutup konfigurasi' }).click();

  await openProduct(staff, main);
  const cutting = staffDialog.getByRole('radiogroup', { name: 'Cutting', exact: true });
  assert.equal(await cutting.getByRole('radio').first().getAttribute('data-print-no-finish'), '');
  assert.deepEqual(await posCards(staffDialog, 'Cutting'), savedCutting);
  assert.deepEqual(await posCards(staffDialog, 'Laminating'), [lam2.id, lam1.id]);
  assert.deepEqual(await posCards(staffDialog, 'Finishing'), [fin2.id, fin1.id]);
  await shot(staff, '05-pos-cutting-after');
  await staff.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await posCards(staffDialog, 'Cutting'), savedCutting);
  const bounds = await staffDialog.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.width <= 390);
  await shot(staff, '06-pos-cutting-mobile');
  await staffDialog.getByRole('button', { name: 'Tutup konfigurasi' }).click();
  await openProduct(staff, partial);
  assert.deepEqual(await posCards(staffDialog, 'Cutting'), [small.id, full.id]);

  await admin.locator('[data-master-tab=products]').click();
  await admin.locator(`[data-edit-product="${main.id}"]`).click();
  await form.getByRole('tab', { name: 'Kebutuhan Produksi' }).click();
  for (const [type, expected] of [['CUTTING', savedCutting], ['LAMINATING', [lam2.id, lam1.id]], ['FINISHING', [fin2.id, fin1.id]]]) {
    const chosen = form.locator(`[data-finishing-type="${type}"] input:checked`);
    assert.deepEqual(await chosen.evaluateAll(inputs => inputs.map(input => input.value)), expected);
  }
  assert.deepEqual(errors, []);
});

test('katalog legacy menampilkan kedua record dan menyimpan kode dari versi saat form dibuka', browserTest, async t => {
  const { base, pool } = await startLegacyFinishingStage(t, process.env.TEST_SECURITY_DATABASE_URL);
  const owner = await stockTestLogin(base);
  const other = await stockTestLogin(base);
  const getCatalog = async () => (await owner.ok('/api/data-refresh?view=master&section=catalog')).data;
  const initial = await getCatalog();
  const product = initial.allProducts.find(row => row.id === stickerProductId);
  const browser = await openBrowser(t);
  const page = await pageFor(browser, base, owner, { fastRevision: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const dialog = page.locator('dialog[open]');
  const verifyPos = async () => {
    const pos = await openProduct(page, product);
    const cutting = pos.getByRole('radiogroup', { name: 'Cutting', exact: true });
    assert.equal(await cutting.getByText(cuttingName, { exact: true }).count(), 1);
    assert.equal(await cutting.getByText(smallCuttingName, { exact: true }).count(), 0);
    const card = cutting.locator(`label:has(input[value="${sharedFinishingId}"])`);
    assert.match(await card.innerText(), /5[.\s]200/);
    await pos.getByRole('button', { name: 'Tutup konfigurasi' }).click();
  };
  await verifyPos();

  await page.locator('[data-view=master]').click();
  const editProduct = async () => {
    await page.locator('[data-master-tab=products]').click();
    await page.locator(`[data-edit-product="${product.id}"]`).click();
    await dialog.getByRole('tab', { name: 'Kebutuhan Produksi' }).click();
    const main = dialog.locator('.finishing-master-option').filter({ has: page.getByText(cuttingName, { exact: true }) });
    const smaller = dialog.locator('.finishing-master-option').filter({ has: page.getByText(smallCuttingName, { exact: true }) });
    assert.ok(await main.locator('input').isChecked());
    assert.equal(await smaller.locator('input').isChecked(), false);
    return smaller.locator('input');
  };
  assert.ok(await (await editProduct()).isDisabled());
  await dialog.locator('.detail-close').click();
  await page.locator('[data-master-tab=finishings]').click();
  const openOrder = () => page.getByRole('button', { name: 'Atur Urutan POS', exact: true }).click();
  const list = dialog.locator('.finishing-order-rows');
  const preview = dialog.locator('[data-finishing-order-preview]');
  const byCode = code => list.locator(`[data-finishing-order-code="${code}"]`);
  const previewCards = preview.locator('[data-finishing-preview-code]');
  const visibleCodes = () => previewCards.evaluateAll(cards => cards.map(card => card.dataset.finishingPreviewCode));
  const correctPreview = async data => {
    for (const { id, label } of FINISHING_TYPES) {
      const rows = data.finishings.filter(row => row.type === id);
      const tab = dialog.getByRole('tab', { name: label, exact: true });
      await tab.click();
      assert.equal(await tab.locator('[data-finishing-tab-count]').textContent(), String(rows.length));
      assert.equal(await list.locator('[data-finishing-order-id]').count(), rows.length);
      const active = rows.filter(row => row.active !== false).map(row => row.code).sort();
      assert.deepEqual((await visibleCodes()).sort(), active);
      assert.equal(await dialog.locator('[data-finishing-preview-count]').textContent(), `${active.length} aktif`);
      assert.equal(await preview.locator('.print-finish-option').first().innerText(), 'Tanpa ' + label);
    }
    await dialog.getByRole('tab', { name: 'Cutting', exact: true }).click();
  };
  await openOrder();
  await correctPreview(initial);
  assert.match(await byCode(cuttingCode).innerText(), /ID duplikat/);
  assert.match(await byCode(smallCuttingCode).innerText(), /ID duplikat/);
  assert.match(await byCode('QA-CUT-INACTIVE').innerText(), /Nonaktif/);
  assert.equal(await byCode('QA-CUT-ARCHIVED').count(), 0);
  await shot(dialog, '08-identitas-finishing-legacy');
  await byCode(cuttingCode).getByRole('button', { name: 'Naikkan ' + cuttingName, exact: true }).click();
  assert.deepEqual((await visibleCodes()).slice(0, 2), [cuttingCode, smallCuttingCode]);
  const [orderSaved] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/api/finishings/display-order'),
    dialog.getByRole('button', { name: 'Simpan Urutan', exact: true }).click()
  ]);
  assert.equal(orderSaved.status(), 200);
  await dialog.waitFor({ state: 'hidden' });

  const openEdit = async code => {
    await page.locator(`[data-finishing-edit-code="${code}"]`).click();
    assert.equal(await dialog.locator('input[name=code]').inputValue(), code);
  };
  const submit = code => Promise.all([
    page.waitForResponse(res => res.request().method() === 'PUT' && new URL(res.url()).searchParams.get('originalFinishingCode') === code),
    dialog.getByRole('button', { name: 'Simpan Finishing', exact: true }).click()
  ]).then(([response]) => response);
  await openEdit(smallCuttingCode);
  assert.equal(currency(await dialog.locator('input[name=price]').inputValue()), 7100);
  await dialog.locator('.detail-close').click();
  await openEdit(cuttingCode);
  assert.equal(currency(await dialog.locator('input[name=price]').inputValue()), 5200);
  const renamedCode = cuttingCode + '-EDIT';
  await dialog.locator('input[name=code]').fill(renamedCode);
  const edited = await submit(cuttingCode);
  assert.equal(edited.status(), 200, await edited.text());
  const editedBody = await edited.json();
  assert.equal(editedBody.id, sharedFinishingId);
  assert.equal(editedBody.code, renamedCode);
  await page.locator(`[data-finishing-edit-code="${renamedCode}"]`).waitFor();
  await page.locator('#toast').getByText('Finishing berhasil disimpan', { exact: true }).waitFor();
  await page.locator('#master-search').fill(renamedCode);
  await shot(page, '09-edit-kode-berhasil');
  await page.locator('#master-search').fill('');
  await openEdit(renamedCode);
  await dialog.locator('input[name=code]').fill(cuttingCode);
  assert.equal((await submit(renamedCode)).status(), 200);
  await page.locator(`[data-finishing-edit-code="${cuttingCode}"]`).waitFor();

  if (pool) {
    // Persist the restored fixture's product snapshots through the normal catalog transaction.
    const restored = await getCatalog();
    await owner.ok('/api/finishings/display-order', 'PUT', { groups: restored.finishingDisplayOrder }, {
      headers: { 'X-Manna-Record-Version': restored.recordVersions['finishings/display-order'] }
    });
    const { status, linkedProducts } = await repairFinishingIdentity(pool, fixtureMapping, { apply: true });
    assert.deepEqual({ status, linkedProducts }, { status: 'applied', linkedProducts: fixtureMapping.expectedLinkedProducts });
    const notice = page.locator('.toast-card[data-state=refresh]');
    await notice.getByRole('button', { name: 'Refresh', exact: true }).click();
    await notice.waitFor({ state: 'hidden' });
    const secondary = await editProduct();
    assert.ok(await secondary.isEnabled());
    assert.notEqual(await secondary.getAttribute('value'), sharedFinishingId);
    await dialog.locator('.detail-close').click();
    await page.locator('[data-master-tab=finishings]').click();
  }
  const current = await getCatalog();
  const currentProduct = current.allProducts.find(row => row.id === product.id);
  assert.deepEqual(currentProduct.finishingIds, product.finishingIds);
  await openOrder();
  await correctPreview(current);
  assert.deepEqual((await visibleCodes()).slice(0, 2), [cuttingCode, smallCuttingCode]);
  assert.equal(await byCode(cuttingCode).getAttribute('data-finishing-order-id'), sharedFinishingId);
  if (pool) assert.doesNotMatch(await byCode(smallCuttingCode).innerText(), /ID duplikat/);
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width > 768 ? 940 : 844 });
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
    for (const region of [list, preview]) {
      const size = await region.evaluate(el => ({
        width: el.clientWidth, height: el.clientHeight, scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight
      }));
      const detail = `Viewport ${width} px, ${region === list ? 'daftar' : 'pratinjau'} ${JSON.stringify(size)}`;
      assert.ok(size.scrollWidth <= size.width + 1, detail);
      if (region === list || width <= 390) assert.ok(size.scrollHeight > size.height, detail);
      const last = region.locator(':scope > *').last();
      await last.scrollIntoViewIfNeeded();
      assert.ok(await last.evaluate(el => {
        const row = el.getBoundingClientRect(), container = el.parentElement.getBoundingClientRect();
        return row.top >= container.top - 1 && row.bottom <= container.bottom + 1;
      }), detail);
      await region.evaluate(el => { el.scrollTop = 0; });
    }
    if (width === 1440) await shot(dialog, '10-pratinjau-pos-desktop');
    if (width === 390) {
      await dialog.locator('.finishing-order-preview-heading').scrollIntoViewIfNeeded();
      await shot(dialog.locator('.finishing-order-preview'), '11-pratinjau-pos-mobile');
    }
  }
  await dialog.getByRole('button', { name: 'Batal', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 940 });
  const currentRow = current.finishings.find(row => row.code === cuttingCode);
  const openedVersion = current.recordVersions[finishingRecordVersionKey(currentRow)];
  const beforeRevision = (await owner.ok('/api/data-revisions?view=master')).counters.finishings;
  await openEdit(cuttingCode);
  await dialog.locator('input[name=code]').fill(renamedCode);
  const observed = page.waitForResponse(async res => new URL(res.url()).pathname === '/api/data-revisions'
    && (await res.json()).counters.finishings > beforeRevision);
  const changedName = cuttingName + ' Revisi';
  await other.ok(`/api/finishings/${sharedFinishingId}?originalFinishingCode=${cuttingCode}`, 'PUT', {
    ...currentRow, name: changedName
  }, { headers: { 'X-Manna-Record-Version': openedVersion } });
  await observed;
  assert.equal(await dialog.locator('input[name=code]').inputValue(), renamedCode);
  const conflict = await submit(cuttingCode);
  assert.equal(conflict.status(), 409);
  assert.equal(conflict.request().headers()['x-manna-record-version'], openedVersion);
  assert.equal((await conflict.json()).code, 'STALE_MASTER_DATA');
  await page.locator('#toast').getByText('Data ini telah diperbarui oleh pengguna lain. Periksa perubahan sebelum menyimpan.', { exact: true }).waitFor();
  assert.equal(await dialog.locator('input[name=code]').inputValue(), renamedCode);
  await shot(page, '12-proteksi-edit-bersamaan');
  await dialog.locator('.detail-close').click();
  const pending = page.locator('.toast-card[data-state=refresh]');
  await pending.getByRole('button', { name: 'Refresh', exact: true }).click();
  await pending.waitFor({ state: 'hidden' });
  await page.getByText(changedName, { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('klik ganda Status Order membuka Detail yang sama tanpa mengganti pilihan dan filter', browserTest, async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const order = (name, phone) => owner.ok('/api/orders', 'POST', { customerName: name, phone,
    items: [{ productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 }] });
  const first = await order('Pelanggan Uji Detail Satu', '081200000042');
  const other = await order('Pelanggan Uji Detail Dua', '081200000043');
  const browser = await openBrowser(t);
  const page = await pageFor(browser, base, owner);
  await page.locator('[data-view=order-history]').click();
  const selected = id => page.locator(`[data-history-order="${id}"]`);
  const row = selected(first.id);
  const detailButton = page.getByRole('button', { name: 'Detail', exact: true });
  const detail = page.locator(`dialog[open] .invoice-detail[data-order-id="${first.id}"]`);
  await row.locator('[data-label="Pelanggan"]').click();
  await page.locator('#history-selection-status').getByText(first.code, { exact: false }).waitFor();
  assert.equal(await row.getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await detailButton.click();
  await detail.waitFor();
  await detail.locator('.invoice-detail-close').click();

  const nested = selected(other.id).locator('[data-label="Pelanggan"]');
  await nested.evaluate(cell => { const button = document.createElement('button'); button.textContent = 'Aksi uji'; cell.append(button); });
  await nested.getByRole('button', { name: 'Aksi uji' }).dblclick();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await row.getAttribute('aria-selected'), 'true');

  const search = page.locator('#history-filters [name=q]');
  await search.fill(first.code);
  await selected(other.id).waitFor({ state: 'hidden' });
  const firstCell = row.locator('[data-label="Status pesanan"]');
  let requests = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === `/api/order-history/${first.id}`) requests++; });
  await firstCell.dblclick();
  await detail.waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 1);
  assert.equal(requests, 2);
  assert.equal(await search.inputValue(), first.code);
  assert.equal(await row.getAttribute('aria-selected'), 'true');
  await shot(page, '07-status-order-double-click');
  await detail.locator('.invoice-detail-close').click();
  await page.locator('#account-menu summary').click();
  await page.locator('#refresh-btn').click();
  await page.locator('#history-selection-status').getByText(first.code, { exact: false }).waitFor();
  await firstCell.dblclick();
  await detail.waitFor();
  await detail.locator('.invoice-detail-close').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await detailButton.click();
  await detail.waitFor();
  assert.equal(await search.inputValue(), first.code);
});
