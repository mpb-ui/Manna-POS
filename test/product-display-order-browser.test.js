import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { HOME_FEATURED_GROUP, homeFeaturedMember } from '../public/product-display-order.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_PRODUCT_ORDER_BROWSER || (executablePath ? 'chromium' : '');
const screens = process.env.TEST_PRODUCT_ORDER_SCREENSHOTS;
const a3Screens = process.env.TEST_A3_ORDER_SCREENSHOTS;
const homeScreens = process.env.TEST_HOME_ORDER_SCREENSHOTS;
const catalog = page => page.locator('.category-content');
const dataIds = (node, attribute) => node.locator(`[${attribute}]`).evaluateAll((elements, name) => elements.map(el => el.getAttribute(name)), attribute);
const cards = page => dataIds(catalog(page), 'data-select-product');
const dialogFor = page => page.locator('dialog[open]');

test('Urutan Produk Terlaris tampil lintas sesi, pulih setelah promo WITA dan mempertahankan keranjang', {
  skip: !engine, timeout: 115000
}, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_HOME_ORDER_BROWSER_DATABASE_URL });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji Home', username: 'qa-produk-terlaris', role: 'CASHIER', pin: '6789', briefingProfile: 'none' });
  const cashier = await stockTestLogin(base, 'qa-produk-terlaris', '6789');
  const create = (sku, name, category, extra = {}) => owner.ok('/api/products', 'POST', {
    sku, name, category, saleUnit: 'pcs', price: 12500, productEditorVersion: 1, machineIds: ['mach-digital'], featured: true, ...extra
  });
  const cartProduct = await create('QA-HOME-MUG', 'Mug Uji Home', 'Merchandise');
  const day = 86_400_000;
  const witaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Makassar', dateStyle: 'short' });
  const discount = {
    enabled: true, type: 'nominal', value: 2000,
    startDate: witaDate.format(Date.now() - day), endDate: witaDate.format(Date.now() + day)
  };
  const promo = await create('QA-HOME-PROMO', 'Mousepad Promo Uji', 'Merchandise', { discount });
  const otherPromo = await create('QA-HOME-PROMO-2', 'Spanduk Promo Uji', 'Outdoor', { discount, featured: false });
  const inactive = await create('QA-HOME-INACTIVE', 'Produk Nonaktif Uji', 'Display & Banner', { active: false });
  await owner.ok('/api/home-campaign', 'PUT', { title: 'Produk Pilihan', items: [{ productId: cartProduct.id }] });

  const { data } = await owner.ok('/api/data-refresh?view=master&section=catalog');
  const members = data.allProducts.filter(homeFeaturedMember).map(product => product.id);
  const initial = members.filter(id => id !== promo.id && id !== inactive.id);
  const { [engine]: browserType } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await browserType.launch(executablePath && engine === 'chromium' ? {
    executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage']
  } : {});
  t.after(() => browser.close());
  if (homeScreens) await mkdir(homeScreens, { recursive: true });
  const shot = (target, name) => homeScreens ? target.screenshot({ path: join(homeScreens, `${name}.png`), animations: 'disabled' }) : undefined;
  const admin = await pageFor(browser, base, owner);
  const staff = await pageFor(browser, base, cashier, { fastRevision: true, fastHome: true });
  const errors = [];
  for (const page of [admin, staff]) page.on('pageerror', error => errors.push(error.message));
  const bestSellers = page => catalog(page).locator('.pos-home-products .catalog-section:not(.promo-section)');
  const homeCards = page => dataIds(bestSellers(page), 'data-config-product');
  const promotionSection = catalog(staff).locator('.promo-section');
  const campaignSection = catalog(staff).locator('.home-campaign-section');
  const promoIds = await dataIds(promotionSection, 'data-config-product');
  assert.deepEqual(promoIds, [promo.id, otherPromo.id]);
  assert.deepEqual(await homeCards(staff), initial);
  assert.ok((await bestSellers(staff).locator('.catalog-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)) <= 4);
  assert.deepEqual(await dataIds(campaignSection, 'data-campaign-product'), [cartProduct.id]);
  const campaignHtml = await campaignSection.innerHTML();
  await shot(bestSellers(staff), '06-home-sebelum-diatur');
  await bestSellers(staff).locator(`[data-config-product="${cartProduct.id}"]`).click();
  await dialogFor(staff).locator('#add-item').click();
  const cart = staff.locator('[data-cart-row]');
  await cart.waitFor();
  const cartBefore = await cart.innerText();
  const cartId = await cart.getAttribute('data-cart-row');
  await staff.locator('#checkout [name=customerName]').fill('Pelanggan Uji Home');
  const totalBefore = await staff.locator('[data-cart-total]').textContent();
  let bootstraps = 0;
  staff.on('request', request => { if (new URL(request.url()).pathname === '/api/bootstrap') bootstraps++; });

  await admin.locator('[data-view=master]').click();
  let form = await openOrder(admin);
  const options = () => form.locator('[data-product-order-category]');
  const row = id => form.locator(`[data-product-order-id="${id}"]`);
  const listed = () => dataIds(form, 'data-product-order-id');
  const preview = () => dataIds(form, 'data-product-preview-id');
  assert.equal(await options().locator('option').first().textContent(), HOME_FEATURED_GROUP.label);
  await options().selectOption(HOME_FEATURED_GROUP.id);
  assert.deepEqual(await listed(), members);
  assert.deepEqual(await preview(), initial);
  assert.match(await row(promo.id).innerText(), /Sedang Promo/);
  assert.match(await row(inactive.id).innerText(), /Nonaktif/);
  await shot(dialogFor(admin), '07-dropdown-produk-terlaris');
  await row(members[1]).locator('[data-product-order-move="-1"]').press('Enter');
  await form.getByRole('button', { name: 'Batal', exact: true }).click();
  assert.equal((await owner.ok('/api/data-refresh?view=master&section=catalog')).data.productDisplayOrder[HOME_FEATURED_GROUP.id], undefined);

  form = await openOrder(admin);
  await options().selectOption(HOME_FEATURED_GROUP.id);
  assert.deepEqual(await listed(), members);
  const target = row(members[0]);
  const source = row(members[1]);
  if (engine === 'chromium') await dragFirst(admin, source, target, () => shot(dialogFor(admin), '08-drag-produk-terlaris'));
  else await source.locator('[data-product-order-grip]').dragTo(target, { targetPosition: { x: 40, y: 8 } });
  const ordered = [members[1], members[0], ...members.slice(2)];
  const orderedVisible = ordered.filter(id => id !== promo.id && id !== inactive.id);
  assert.deepEqual(await listed(), ordered);
  assert.deepEqual(await preview(), orderedVisible);
  await options().selectOption('print-a3');
  await options().selectOption(HOME_FEATURED_GROUP.id);
  assert.deepEqual(await preview(), orderedVisible);
  await shot(form.locator('.product-order-preview'), '09-pratinjau-produk-terlaris');
  assert.deepEqual(await homeCards(staff), initial);
  const [save] = await Promise.all([
    admin.waitForResponse(r => new URL(r.url()).pathname === '/api/products/display-order' && r.request().method() === 'PUT'),
    form.getByRole('button', { name: 'Simpan Urutan', exact: true }).click()
  ]);
  assert.equal(save.status(), 200, await save.text());
  assert.deepEqual((await save.json()).productDisplayOrder, { [HOME_FEATURED_GROUP.id]: ordered });
  await form.waitFor({ state: 'hidden' });
  await staff.bringToFront();
  const snackbar = staff.locator('.toast-card[data-state=refresh]').filter({ hasText: /produk|data/i });
  await snackbar.waitFor();
  await shot(staff, '10-sinkronisasi-notifikasi-kasir');
  await snackbar.getByRole('button', { name: 'Refresh', exact: true }).click();
  await bestSellers(staff).locator(`[data-config-product="${orderedVisible[0]}"]:first-child`).waitFor();
  assert.equal(bootstraps, 0);
  assert.deepEqual(await homeCards(staff), orderedVisible);
  assert.equal(await cart.getAttribute('data-cart-row'), cartId);
  assert.equal(await cart.innerText(), cartBefore);
  assert.equal(await staff.locator('[data-cart-total]').textContent(), totalBefore);
  assert.equal(await staff.locator('#checkout [name=customerName]').inputValue(), 'Pelanggan Uji Home');
  assert.equal(await staff.locator('[data-category=all]').getAttribute('aria-selected'), 'true');
  assert.deepEqual(await dataIds(promotionSection, 'data-config-product'), promoIds);
  assert.equal(await campaignSection.innerHTML(), campaignHtml);
  await shot(catalog(staff).locator('[data-home-products]'), '11-home-sesudah-promo-aktif');

  await staff.clock.setFixedTime(new Date(Date.parse(`${discount.endDate}T00:00:00+08:00`) + day));
  await bestSellers(staff).locator(`[data-config-product="${promo.id}"]`).waitFor();
  assert.deepEqual(await homeCards(staff), ordered.filter(id => id !== inactive.id));
  assert.equal(await promotionSection.count(), 0);
  assert.equal(await catalog(staff).locator(`[data-config-product="${promo.id}"]`).count(), 1);
  assert.equal(await cart.innerText(), cartBefore);
  await shot(catalog(staff).locator('[data-home-products]'), '12-home-sesudah-promo-berakhir');
  await admin.reload();
  await selectCategory(admin, 'all');
  assert.deepEqual(await homeCards(admin), orderedVisible);

  const mobile = await pageFor(browser, base, owner, { width: 390, height: 844, mobile: true });
  assert.deepEqual(await homeCards(mobile), orderedVisible);
  await shot(bestSellers(mobile), '13-home-mobile');
  await mobile.locator('#nav-toggle').click();
  await mobile.locator('[data-view=master]').click();
  form = await openOrder(mobile);
  await options().selectOption(HOME_FEATURED_GROUP.id);
  assert.ok(await dialogFor(mobile).evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await row(ordered[1]).locator('[data-product-order-move="-1"]').tap();
  assert.deepEqual(await preview(), initial);
  await shot(dialogFor(mobile), '14-pratinjau-mobile');
  await form.getByRole('button', { name: 'Batal', exact: true }).click();
  assert.deepEqual(await homeCards(staff), ordered.filter(id => id !== inactive.id));
  assert.deepEqual(errors, []);
});

async function selectCategory(page, id) {
  await page.locator('#product-search').waitFor();
  const tab = page.locator(`[data-category="${id}"]`);
  if (!(await tab.isVisible())) await page.locator('.pos-category-toggle').click();
  await tab.click();
}

async function openOrder(page) {
  await page.locator('[data-product-order]').click();
  const form = dialogFor(page).locator('#product-order-form');
  await form.waitFor();
  return form;
}

async function pageFor(browser, base, auth, { width = 1440, height = 1024, mobile = false, fastRevision = false, fastHome = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Makassar', isMobile: mobile, hasTouch: mobile });
  await context.addCookies([{ name: 'manna_session', value: auth.cookie.split('=')[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  if (fastRevision) await page.addInitScript(() => {
    const timer = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => timer(fn, delay >= 25500 && delay <= 34500 ? 700 : delay, ...args);
  });
  if (fastHome) await page.addInitScript(() => {
    const timer = window.setInterval;
    window.setInterval = (fn, delay, ...args) => timer(fn, delay === 30000 ? 700 : delay, ...args);
  });
  await page.goto(base);
  await page.locator('#product-search').waitFor();
  return page;
}

async function screenshot(target, name) {
  if (screens) await target.screenshot({ path: join(screens, name + '.png'), animations: 'disabled' });
}

async function unchangedViews(page) {
  const exceptions = {};
  for (const id of ['print-a3', 'sticker-a3', 'atk', 'akrilik', 'stempel']) {
    await selectCategory(page, id);
    const content = catalog(page);
    exceptions[id] = id.includes('a3')
      ? { options: await content.locator('#a3-product-select option').allTextContents(), quick: await content.locator('.a3-quick-card').allTextContents() }
      : await content.locator('.atk-name').allTextContents();
  }
  await selectCategory(page, 'all');
  const home = await dataIds(catalog(page), 'data-config-product');
  const search = page.locator('#product-search');
  await search.fill('banner');
  await page.locator('[data-search-product="display-x-banner"]').waitFor();
  const hits = await dataIds(page.locator('#pos-search-results'), 'data-search-product');
  await search.fill('');
  return { exceptions, home, hits };
}

async function dragFirst(page, source, target, capture = () => screenshot(dialogFor(page), '03-drag-drop-produk')) {
  const grip = await source.locator('[data-product-order-grip]').boundingBox();
  const row = await target.boundingBox();
  const destination = { x: row.x + 40, y: row.y + 8 };
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(destination.x, destination.y, { steps: 12 });
    await page.mouse.move(destination.x + 1, destination.y);
    await page.locator('[data-product-order-id][data-drop-side=before]').waitFor();
    await capture();
  } finally { await page.mouse.up(); }
}

test('Owner mengurutkan kartu di desktop dan mobile, Kasir memuat ulang tanpa kehilangan Ringkasan Pesanan', {
  skip: !engine, timeout: 115000
}, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_PRODUCT_ORDER_BROWSER_DATABASE_URL });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'Kasir Uji Katalog', username: 'qa-urutan-katalog', role: 'CASHIER', pin: '5678', briefingProfile: 'none' });
  const cashier = await stockTestLogin(base, 'qa-urutan-katalog', '5678');
  const { options } = await owner.ok('/api/categories/products', 'POST', { name: 'Produk Kertas' });
  const paper = options.categoryKeys['Produk Kertas'];
  await owner.ok('/api/categories/products', 'POST', { name: 'DTF' });
  const { options: latest } = await owner.ok('/api/categories/products', 'POST', { name: 'Kategori Kartu Baru' });
  const create = (sku, name, category, extra = {}) => owner.ok('/api/products', 'POST', {
    sku, name, category, saleUnit: 'lbr', price: 12500, productEditorVersion: 1, machineIds: ['mach-digital'], ...extra
  });
  const cartProduct = await create('KARTU-ORDER-QA', 'Kertas Uji Ringkasan', 'Merchandise', { featured: true });
  await create('KARTU-PROMO-QA', 'Kertas Promo Uji', 'Merchandise', {
    featured: true, discount: { enabled: true, type: 'nominal', value: 2000, startDate: '2020-01-01', endDate: '2035-01-01' }
  });
  const firstPaper = await create('KN-ORDER-QA-1', 'Kartu Nama Uji Satu', 'Produk Kertas');
  const secondPaper = await create('KN-ORDER-QA-2', 'Kartu Nama Uji Dua', 'Produk Kertas');
  const firstBrochure = await create('BR-ORDER-QA-1', 'Brosur Uji Satu', 'Produk Kertas');
  const secondBrochure = await create('BR-ORDER-QA-2', 'Brosur Uji Dua', 'Produk Kertas');
  const inactive = await create('KN-ORDER-QA-3', 'Kartu Nama Uji Nonaktif', 'Produk Kertas', { active: false });
  const loose = await create('KN-ORDER-QA-4', 'Lembar Lepas Uji', 'Produk Kertas');

  const engines = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await engines[engine].launch(executablePath && engine === 'chromium' ? {
    executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage']
  } : {});
  t.after(() => browser.close());
  if (screens) await mkdir(screens, { recursive: true });
  const admin = await pageFor(browser, base, owner);
  const staff = await pageFor(browser, base, cashier, { fastRevision: true });
  const errors = [];
  for (const page of [admin, staff]) page.on('pageerror', error => errors.push(error.message));
  const before = await unchangedViews(staff);
  if (process.env.TEST_PRODUCT_ORDER_BASELINE) {
    const baseline = JSON.parse(await readFile(process.env.TEST_PRODUCT_ORDER_BASELINE, 'utf8'));
    assert.deepEqual(before.exceptions, baseline.exceptions);
  }
  assert.ok(before.home.length >= 2);
  await staff.locator('#product-search').fill(cartProduct.name);
  await staff.locator(`[data-search-product="${cartProduct.id}"]`).click();
  // Deliver the native dialog's close notification while the cashier is typing.
  // Windows can schedule this after focus has moved into the checkout.
  await staff.evaluate(() => {
    const dialog = document.querySelector('#order-dialog');
    document.addEventListener('close', function delayNotification(event) {
      if (event.target !== dialog) return;
      document.removeEventListener('close', delayNotification, true);
      event.stopImmediatePropagation();
      dialog.dataset.closePending = '';
    }, true);
  });
  await dialogFor(staff).locator('#add-item').click();
  const cart = staff.locator('[data-cart-row]');
  await cart.waitFor();
  const cartId = await cart.getAttribute('data-cart-row');
  await staff.locator('#checkout [name=customerName]').fill('Pelanggan Uji Keranjang');
  const phone = staff.locator('#checkout [name=phone]');
  await staff.locator('#order-dialog[data-close-pending]').waitFor({ state: 'attached' });
  await phone.pressSequentially('081200');
  await staff.locator('#order-dialog').evaluate(dialog => dialog.dispatchEvent(new Event('close')));
  assert.equal(await phone.evaluate(input => document.activeElement === input), true);
  await staff.keyboard.type('000091');
  await phone.press('Tab');
  assert.equal(await phone.inputValue(), '081200000091');
  await phone.focus();
  await phone.selectText();
  if (engine === 'chromium') {
    await staff.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await staff.evaluate(() => navigator.clipboard.writeText('081200000091'));
    await staff.keyboard.press('ControlOrMeta+V');
    await staff.waitForFunction(() => document.querySelector('#checkout [name=phone]').value === '081200000091');
  } else {
    await staff.keyboard.insertText('081200000091');
  }
  assert.equal(await phone.inputValue(), '081200000091');
  assert.equal(await phone.evaluate(input => document.activeElement === input), true);
  await selectCategory(staff, 'display-banner');
  assert.equal(await phone.inputValue(), '081200000091');
  const baselineDisplay = await cards(staff);
  const moved = baselineDisplay.at(-1);
  const expectedDisplay = [moved, ...baselineDisplay.slice(0, -1)];
  let staffBootstraps = 0, saveRequests = 0, categoryRequests = 0;
  staff.on('request', req => { if (new URL(req.url()).pathname === '/api/bootstrap') staffBootstraps++; });
  admin.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (path === '/api/products/display-order') saveRequests++;
    if (path === '/api/data-refresh' || path === '/api/bootstrap') categoryRequests++;
  });
  await admin.locator('[data-view=master]').click();
  const action = admin.locator('[data-product-order]');
  await action.waitFor();
  await screenshot(admin.locator('.master-panel-head'), '01-button-daftar-produk');

  let form = await openOrder(admin);
  let categories = form.locator('[data-product-order-category]');
  const groupOptions = await categories.locator('option').allTextContents();
  assert.ok(['Outdoor', 'LF Poster', 'LF Sticker', 'Display & Banner', 'Merchandise', 'Produk Kertas', 'DTF', 'Kategori Kartu Baru', 'Print A3+', 'Sticker A3+'].every(label => groupOptions.includes(label)));
  assert.ok(['ATK', 'Akrilik', 'Stempel'].every(label => !groupOptions.includes(label)));
  const previousReads = categoryRequests;
  await categories.selectOption(latest.categoryKeys['Kategori Kartu Baru']);
  assert.equal(await form.locator('[data-product-order-count]').textContent(), '0 produk');
  await categories.selectOption('display-banner');
  assert.equal(await form.locator('[data-product-order-tab]').isVisible(), false);
  const row = (form, id) => form.locator(`[data-product-order-id="${id}"]`);
  const listed = form => dataIds(form, 'data-product-order-id');
  const preview = form => dataIds(form, 'data-product-preview-id');
  assert.deepEqual(await listed(form), baselineDisplay);
  assert.equal(await form.locator('[data-product-order-count]').textContent(), `${baselineDisplay.length} produk`);
  await row(form, baselineDisplay[1]).locator('[data-product-order-move="-1"]').click();
  await form.getByRole('button', { name: 'Batal', exact: true }).click();
  assert.equal(saveRequests, 0);
  assert.equal(categoryRequests, previousReads);

  form = await openOrder(admin);
  categories = form.locator('[data-product-order-category]');
  await categories.selectOption('display-banner');
  assert.deepEqual(await listed(form), baselineDisplay);
  await screenshot(dialogFor(admin), '02-popup-atur-urutan');
  if (engine === 'chromium') await dragFirst(admin, row(form, moved), row(form, baselineDisplay[0]));
  else await row(form, moved).locator('[data-product-order-grip]').dragTo(row(form, baselineDisplay[0]), { targetPosition: { x: 40, y: 8 } });
  assert.deepEqual(await preview(form), expectedDisplay);
  await screenshot(dialogFor(admin), '04-pratinjau-urut-baru');
  assert.deepEqual(await cards(staff), baselineDisplay);

  await categories.selectOption(paper);
  assert.equal(await form.locator('[data-product-order-tab]').count(), 0);
  assert.deepEqual(await listed(form), [firstPaper.id, secondPaper.id, firstBrochure.id, secondBrochure.id, inactive.id, loose.id]);
  assert.deepEqual(await preview(form), [firstPaper.id, secondPaper.id, firstBrochure.id, secondBrochure.id, loose.id]);
  assert.match(await row(form, inactive.id).innerText(), /Nonaktif/);
  await row(form, secondPaper.id).locator('[data-product-order-move="-1"]').press('Enter');
  await row(form, secondBrochure.id).locator('[data-product-order-move="-1"]').click();
  await row(form, secondBrochure.id).locator('[data-product-order-move="-1"]').click();
  const expectedPaper = [secondPaper.id, secondBrochure.id, firstPaper.id, firstBrochure.id, inactive.id, loose.id];
  assert.deepEqual(await listed(form), expectedPaper);
  await categories.selectOption('display-banner');
  assert.deepEqual(await preview(form), expectedDisplay);
  assert.equal(categoryRequests, previousReads);
  assert.equal(saveRequests, 0);
  const [saved] = await Promise.all([
    admin.waitForResponse(res => new URL(res.url()).pathname === '/api/products/display-order' && res.request().method() === 'PUT'),
    form.getByRole('button', { name: 'Simpan Urutan', exact: true }).click()
  ]);
  assert.equal(saved.status(), 200, await saved.text());
  assert.deepEqual((await saved.json()).productDisplayOrder, {
    'display-banner': expectedDisplay, [paper]: expectedPaper
  });
  assert.equal(saveRequests, 1);
  await form.waitFor({ state: 'hidden' });
  const snackbar = staff.locator('.toast-card[data-state=refresh]').filter({ hasText: /produk|data/i });
  await snackbar.waitFor();
  assert.equal(await cart.getAttribute('data-cart-row'), cartId);
  assert.deepEqual(await cards(staff), baselineDisplay);
  await snackbar.getByRole('button', { name: 'Refresh', exact: true }).click();
  await catalog(staff).locator('[data-select-product]').first().filter({ hasText: 'Event Desk' }).waitFor();
  assert.deepEqual(await cards(staff), expectedDisplay);
  assert.equal(await cart.getAttribute('data-cart-row'), cartId);
  assert.match(await staff.locator('[data-cart-total]').textContent(), /12\.500/);
  assert.equal(await staff.locator('#checkout [name=customerName]').inputValue(), 'Pelanggan Uji Keranjang');
  assert.equal(await phone.inputValue(), '081200000091');
  assert.equal(staffBootstraps, 0);
  assert.deepEqual(await unchangedViews(staff), before);

  await admin.locator('[data-view=pos]').click();
  await admin.locator('#product-search').waitFor();
  await selectCategory(admin, 'display-banner');
  assert.deepEqual(await cards(admin), expectedDisplay);
  await screenshot(catalog(admin), 'display-banner-sesudah');
  await admin.reload();
  await admin.locator('#product-search').waitFor();
  await selectCategory(admin, paper);
  assert.equal(await catalog(admin).locator('[data-paper-product-tab]').count(), 0);
  assert.equal(await catalog(admin).locator('.product-grid').count(), 1);
  assert.deepEqual(await cards(admin), expectedPaper.filter(id => id !== inactive.id));
  assert.deepEqual(errors, []);

  const mobile = await pageFor(browser, base, owner, { width: 390, height: 844, mobile: true });
  await selectCategory(mobile, 'display-banner');
  assert.deepEqual(await cards(mobile), expectedDisplay);
  await mobile.locator('#nav-toggle').click();
  await mobile.locator('[data-view=master]').click();
  await mobile.locator('[data-product-order]').waitFor();
  const mobileForm = await openOrder(mobile);
  await mobileForm.locator('[data-product-order-category]').selectOption('display-banner');
  const mobileDialog = dialogFor(mobile);
  assert.ok(await mobileDialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await screenshot(mobile, '05-popup-mobile');
  const waitForFirstPreview = id => mobileForm.locator(`[data-product-order-preview] .choice-card:first-child [data-product-preview-id="${id}"]`).waitFor({ state: 'attached' });
  await row(mobileForm, expectedDisplay[1]).locator('[data-product-order-move="-1"]').tap();
  await waitForFirstPreview(expectedDisplay[1]);
  assert.deepEqual((await preview(mobileForm)).slice(0, 2), [expectedDisplay[1], expectedDisplay[0]]);
  await row(mobileForm, expectedDisplay[1]).locator('[data-product-order-move="1"]').tap();
  await waitForFirstPreview(expectedDisplay[0]);
  assert.deepEqual(await preview(mobileForm), expectedDisplay);
  if (engine === 'chromium') {
    const session = await mobile.context().newCDPSession(mobile);
    const grip = await row(mobileForm, expectedDisplay[1]).locator('[data-product-order-grip]').boundingBox();
    const target = await row(mobileForm, expectedDisplay[0]).boundingBox();
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: target.x + 36, y: target.y + 8 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    await waitForFirstPreview(expectedDisplay[1]);
    assert.deepEqual((await preview(mobileForm)).slice(0, 2), [expectedDisplay[1], expectedDisplay[0]]);
    await mobileForm.locator('[data-product-order-preview]').scrollIntoViewIfNeeded();
    await screenshot(mobile, '06-pratinjau-mobile');
  }
  await mobileForm.getByRole('button', { name: 'Batal', exact: true }).click();
  const persisted = await owner.ok('/api/data-refresh?view=master&section=catalog');
  assert.deepEqual(persisted.data.productDisplayOrder['display-banner'], expectedDisplay);
});

test('urutan A3 mengatur dropdown dan Sering Dipilih dengan anggota dan varian yang sama', {
  skip: !engine, timeout: 90000
}, async t => {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const engines = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await engines[engine].launch(executablePath && engine === 'chromium' ? {
    executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage']
  } : {});
  t.after(() => browser.close());
  if (a3Screens) await mkdir(a3Screens, { recursive: true });
  const admin = await pageFor(browser, base, owner);
  const { data } = await owner.ok('/api/data-refresh?view=master&section=catalog');
  const categories = [['print-a3', 'HVS'], ['sticker-a3', 'White Matte']].map(([id, family]) => {
    const product = data.allProducts.find(row => row.category === (id === 'print-a3' ? 'Print A3+' : 'Sticker A3+')
      && row.a3Family === family && row.a3Popular);
    assert.ok(product);
    return [id, 'family:' + family, product.id];
  });
  const options = (root, selector) => root.locator(selector + ' option').evaluateAll(nodes => nodes.map(node => node.value));
  const pos = async (page, id) => {
    await selectCategory(page, id);
    return {
      options: await options(catalog(page), '#a3-product-select'),
      quick: await dataIds(catalog(page).locator('.a3-quick-list'), 'data-config-product')
    };
  };
  const initial = new Map();
  for (const [id] of categories) initial.set(id, await pos(admin, id));
  await admin.locator('[data-view=master]').click();
  const form = await openOrder(admin);
  const selector = form.locator('[data-product-order-category]');
  const preview = form.locator('[data-product-order-preview]');
  const getPreview = async () => ({
    options: await options(preview, '#a3-order-preview-select'),
    quick: await dataIds(preview, 'data-product-preview-id')
  });
  const expected = new Map();
  for (const [id, family, productId] of categories) {
    await selector.selectOption(id);
    const before = initial.get(id);
    assert.deepEqual(await getPreview(), before);
    assert.ok(before.quick.includes(productId));
    assert.notEqual(before.quick[0], productId);
    const rows = await dataIds(form, 'data-product-order-id');
    const index = rows.indexOf(productId);
    assert.ok(index > 0);
    const up = form.locator(`[data-product-order-id="${productId}"] [data-product-order-move="-1"]`);
    for (let step = 0; step < index; step++) await up.press('Enter');
    const after = await getPreview();
    assert.equal(after.options[1], family);
    assert.deepEqual(new Set(after.options), new Set(before.options));
    assert.equal(after.options.length, new Set(after.options).size);
    assert.equal(after.quick[0], productId);
    assert.deepEqual(new Set(after.quick), new Set(before.quick));
    assert.ok(after.quick.length <= 4);
    expected.set(id, after);
    if (a3Screens) await dialogFor(admin).screenshot({ path: join(a3Screens, 'atur-urutan-' + id + '-plus.png'), animations: 'disabled' });
  }
  await selector.selectOption('print-a3');
  assert.deepEqual(await getPreview(), expected.get('print-a3'));
  const [response] = await Promise.all([
    admin.waitForResponse(res => new URL(res.url()).pathname === '/api/products/display-order' && res.request().method() === 'PUT'),
    form.getByRole('button', { name: 'Simpan Urutan', exact: true }).click()
  ]);
  assert.equal(response.status(), 200, await response.text());
  assert.deepEqual(Object.keys((await response.json()).productDisplayOrder).sort(), ['print-a3', 'sticker-a3']);
  await form.waitFor({ state: 'hidden' });
  await admin.locator('[data-view=pos]').click();
  for (const [id] of categories) assert.deepEqual(await pos(admin, id), expected.get(id));

  const mobile = await pageFor(browser, base, owner, { width: 390, height: 844, mobile: true });
  for (const [id] of categories) {
    assert.deepEqual(await pos(mobile, id), expected.get(id));
    assert.ok(await catalog(mobile).evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  }
  await selectCategory(mobile, 'print-a3');
  await catalog(mobile).locator('#a3-product-select').selectOption('family:HVS');
  const configurator = dialogFor(mobile);
  await configurator.locator('[data-a3-print-mode="Warna"]').click();
  const sides = configurator.locator('[data-a3-side]:enabled');
  assert.ok(await sides.count() > 0);
  assert.equal(await configurator.locator('[data-a3-print-mode="Warna"]').getAttribute('aria-pressed'), 'true');
  await configurator.getByRole('button', { name: 'Tutup konfigurasi' }).click();
  await mobile.locator('#nav-toggle').click();
  await mobile.locator('[data-view=master]').click();
  const mobileForm = await openOrder(mobile);
  await mobileForm.locator('[data-product-order-category]').selectOption('sticker-a3');
  assert.ok(await dialogFor(mobile).evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await mobileForm.locator('#a3-order-preview-select').scrollIntoViewIfNeeded();
  if (a3Screens) await mobile.screenshot({ path: join(a3Screens, 'atur-urutan-sticker-a3-plus-mobile.png'), animations: 'disabled' });
});

test('dua kartu dengan ID legacy yang sama tetap terlihat dan pengurutan ambigu ditolak', {
  skip: !engine, timeout: 40000
}, async t => {
  const id = 'display-x-banner';
  const preload = 'data:text/javascript,' + encodeURIComponent(`
    import { Store } from ${JSON.stringify(new URL('../lib/store.js', import.meta.url).href)};
    const init = Store.prototype.init;
    Store.prototype.init = async function () {
      await init.call(this);
      const product = this.memory.products.find(row => row.id === ${JSON.stringify(id)});
      this.memory.products.push({ ...structuredClone(product), name: 'X-Banner Uji ID Ganda', sku: 'QA-ID-GANDA' });
    };
  `);
  const base = await startStockTestServer(t, { modules: [preload] });
  const owner = await stockTestLogin(base);
  const engines = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await engines[engine].launch(executablePath && engine === 'chromium' ? {
    executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage']
  } : {});
  t.after(() => browser.close());
  const page = await pageFor(browser, base, owner);
  await selectCategory(page, 'display-banner');
  assert.equal((await cards(page)).filter(rowId => rowId === id).length, 2);
  await page.locator('[data-view=master]').click();
  const form = await openOrder(page);
  await form.locator('[data-product-order-category]').selectOption('display-banner');
  assert.equal(await form.locator(`[data-product-order-id="${id}"]`).count(), 2);
  assert.equal(await form.locator(`[data-product-preview-id="${id}"]`).count(), 2);
  assert.equal(await form.locator('[data-product-order-duplicate]').isVisible(), true);
  assert.equal(await form.locator('[data-product-order-move]:enabled').count(), 0);
  const { data } = await owner.ok('/api/data-refresh?view=master&section=catalog');
  const groups = { 'display-banner': await dataIds(form, 'data-product-order-id') };
  const result = await owner.request('/api/products/display-order', 'PUT', { groups }, {
    headers: { 'X-Manna-Record-Version': data.recordVersions['products/display-order'] }
  });
  assert.equal(result.status, 422);
  assert.equal(result.body.code, 'DUPLICATE_PRODUCT_ID');
});
