import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { posCategoryIcon } from '../public/pos-category-icons.js';
import { seedProductCards } from './helpers/product-card-fixtures.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const chrome = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_POS_SIDEBAR_BROWSER || (chrome ? 'chromium' : '');
const screenshots = process.env.TEST_POS_SIDEBAR_SCREENSHOTS;
const widths = [1920, 1440, 1366, 1024, 768, 390, 320];
const icons = [
  ['all', 'home'], ['print-a3', 'print-a3-plus'], ['cat-58268fa0-0d6f-438b-9a97-7663abe5b971', 'produk-kertas'],
  ['sticker-a3', 'sticker-a3-plus'], ['cat-7ef00d71-21b3-4b99-a8e4-a7cf2a57cc0e', 'dokumen'],
  ['outdoor', 'print-outdoor'], ['lf-poster', 'print-indoor'], ['lf-sticker', 'lf-sticker'],
  ['display-banner', 'display-banner'], ['merchandise', 'merchandise-stationary'], ['atk', 'atk'], ['akrilik', 'akrilik'],
  ['stempel', 'stempel'], ['cat-8882d159-5085-43c6-b296-533f95fdea1f', 'print-foto'],
  ['cat-d80cf431-4885-455e-a4c7-85fd11f5fe16', 'frame-foto'], ['cat-97eb8de7-9caf-414a-b573-3f423cc2d325', 'tambahan']
];
const longCategory = 'Kategori baru dengan nama sangat panjang untuk pengujian elipsis label produk';
const barcode = '0012345678905';
const sidebar = page => page.locator('.pos-categories');
const search = page => page.locator('#product-search');
const catalog = page => page.locator('.pos-catalog-panel');
const category = (page, id) => sidebar(page).locator(`[data-category="${id}"]`);
const css = (locator, property) => locator.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
const closeTo = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1, `${label}: ${actual} != ${expected}`);

async function shot(locator, name) {
  if (screenshots) await locator.screenshot({ path: join(screenshots, `${name}.png`), animations: 'disabled' });
}

async function shotSearch(page, name) {
  if (!screenshots) return;
  const bounds = await page.locator('.pos-search-shell').boundingBox();
  const menu = await page.locator('#search-popover').boundingBox();
  const bottom = menu ? menu.y + menu.height : bounds.y + bounds.height;
  await page.screenshot({ path: join(screenshots, `${name}.png`), animations: 'disabled',
    clip: { x: bounds.x - 8, y: bounds.y - 8, width: bounds.width + 16, height: bottom - bounds.y + 20 } });
}

async function session(browser, base, account, width) {
  const mobile = width <= 390;
  const context = await browser.newContext({
    baseURL: base, viewport: { width, height: mobile ? 844 : 1024 }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce', timezoneId: 'Asia/Makassar'
  });
  await context.addCookies([{ name: 'manna_session', value: account.cookie.split('=')[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(base);
  await search(page).waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  return { page, errors };
}

async function showCategoryList(page) {
  const toggle = sidebar(page).locator('.pos-category-toggle');
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}

async function chooseCategory(page, id) {
  await showCategoryList(page);
  await category(page, id).click();
}

async function checkSearchbar(page, width, scan = false) {
  const shell = page.locator('.pos-search-shell');
  const icon = shell.locator('.pos-search-icon');
  const shortcut = shell.locator('kbd');
  const bounds = await shell.boundingBox();
  const iconBounds = await icon.boundingBox();
  const inputBounds = await search(page).boundingBox();
  assert.equal(bounds.height, 60);
  assert.equal(await css(shell, 'border-radius'), '30px');
  assert.equal(await css(shell, 'box-sizing'), 'border-box');
  assert.equal(await css(shell, 'border-top-width'), '0px');
  assert.equal(await css(shell, 'box-shadow'), 'none');
  assert.equal(await css(shell, 'filter'), 'none');
  const layer = await shell.evaluate(node => {
    const style = getComputedStyle(node, '::before');
    return { shadow: style.filter, background: style.backgroundColor };
  });
  assert.match(layer.shadow, /^drop-shadow\(/);
  assert.match(layer.shadow, /0px 3px 4px/);
  assert.match(layer.shadow, /rgba\(82, 98, 122, 0\.13\)/);
  assert.equal(layer.background, 'rgb(255, 255, 255)');
  assert.equal(await css(shell, 'position'), 'sticky');
  assert.equal(await css(shell, 'z-index'), '25');
  assert.equal(await icon.getAttribute('src'), '/assets/icons/search.svg');
  assert.deepEqual(await icon.evaluate(async el => { await el.decode(); return [el.naturalWidth, el.naturalHeight]; }), [40, 40]);
  assert.deepEqual([iconBounds.width, iconBounds.height], [40, 40]);
  const left = iconBounds.x - bounds.x, top = iconBounds.y - bounds.y;
  const bottom = bounds.y + bounds.height - iconBounds.y - iconBounds.height;
  const inputGap = inputBounds.x - iconBounds.x - iconBounds.width;
  closeTo(left, 10, 'effective left padding');
  closeTo(top, 10, 'top padding');
  closeTo(bottom, 10, 'bottom padding');
  closeTo(inputGap, 12, 'icon to input');
  assert.equal(await css(search(page), 'font-size'), '15px');
  assert.equal(await css(search(page), 'font-weight'), '400');
  assert.ok(inputBounds.width > 100, `input width ${inputBounds.width} at ${width}px`);
  assert.equal(await search(page).getAttribute('placeholder'), scan ? 'Cari produk atau scan barcode...' : 'Cari nama produk...');
  assert.deepEqual(await search(page).evaluate(input => {
    const style = getComputedStyle(input, '::placeholder');
    return [style.color, style.opacity];
  }), ['rgb(82, 98, 122)', '1']);
  assert.equal(await shortcut.isVisible(), width > 480);
  if (width > 480) {
    assert.equal(await shortcut.textContent(), await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'));
    assert.equal(await css(shortcut, 'font-size'), '12px');
    assert.equal(await css(shortcut, 'font-weight'), '400');
    assert.equal(await css(shortcut, 'background-color'), 'rgb(242, 242, 247)');
    assert.equal(await css(shortcut, 'line-height'), '16px');
    assert.equal(await css(shortcut, 'padding'), '4px 8px');
    assert.equal(await css(shortcut, 'border-radius'), '8px');
  }
  const trailing = width > 480 ? shortcut : scan ? shell.locator('.pos-barcode-status') : search(page);
  const last = await trailing.boundingBox();
  const right = bounds.x + bounds.width - last.x - last.width;
  closeTo(right, 24, 'effective right padding');
  const panel = await catalog(page).boundingBox();
  closeTo(panel.y - bounds.y - bounds.height, 16, 'searchbar to catalog panel');
  closeTo(panel.width, bounds.width, 'catalog panel width');
  const overflow = await shell.evaluate(node => ({
    viewport: document.documentElement.clientWidth, pageWidth: document.documentElement.scrollWidth, innerWidth,
    shellWidth: node.clientWidth, shellScrollWidth: node.scrollWidth
  }));
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= overflow.viewport + 1, `searchbar exceeds ${width}px viewport`);
  assert.ok(overflow.shellScrollWidth <= overflow.shellWidth + 1, `searchbar content exceeds ${width}px viewport`);
  // The existing account navigation overflows at 320px in WebKit. Keep the searchbar check independent there.
  if (width > 320) assert.ok(overflow.pageWidth <= overflow.innerWidth + 1, `page exceeds ${width}px viewport`);
  return { width: bounds.width, height: bounds.height, radius: await css(shell, 'border-radius'), gap: panel.y - bounds.y - bounds.height,
    icon: iconBounds.width, left, right, top, bottom, inputGap, inputWidth: inputBounds.width, shadow: layer.shadow };
}

async function checkSidebar(page, width) {
  await showCategoryList(page);
  const side = sidebar(page);
  const head = side.locator('.pos-category-heading');
  const tabs = side.locator('.category-tabs');
  const home = category(page, 'all');
  const outdoor = category(page, 'outdoor');
  const sideBox = await side.boundingBox();
  const homeBox = await home.boundingBox();
  if (width >= 768) {
    assert.equal(sideBox.width, width === 768 ? 152 : 176);
    assert.equal((await head.boundingBox()).height, 30);
    closeTo(homeBox.y - (await head.boundingBox()).y - 30, 8, 'header to list');
    closeTo(homeBox.width, (await tabs.boundingBox()).width, 'active row fills list');
    const next = await tabs.locator('[data-category]').nth(1).boundingBox();
    closeTo(next.y - homeBox.y - 32, 4, 'row spacing');
  }
  assert.equal(await css(side, 'border-radius'), '12px');
  assert.equal(await css(side, 'border-top-color'), 'rgb(215, 223, 233)');
  assert.equal(await css(side, 'box-shadow'), 'none');
  assert.equal(await css(tabs, 'gap'), '4px');
  assert.equal(await css(head, 'font-size'), '16px');
  assert.equal(await css(head.locator('strong'), 'font-weight'), '700');
  assert.equal(await css(head.locator('strong'), 'color'), 'rgb(23, 38, 60)');
  const edit = head.locator('#configure-category-tabs');
  const pencil = edit.locator('img');
  assert.equal((await edit.boundingBox()).width, 30);
  assert.equal((await edit.boundingBox()).height, 30);
  assert.equal(await css(edit, 'border-radius'), '8px');
  assert.equal(await pencil.getAttribute('src'), '/assets/icons/edit-category.svg');
  assert.deepEqual(await pencil.evaluate(async el => { await el.decode(); return [el.naturalWidth, el.naturalHeight]; }), [16, 16]);
  for (const [row, active, asset] of [[home, true, 'home'], [outdoor, false, 'print-outdoor']]) {
    const icon = row.locator('img');
    const iconBox = await icon.boundingBox();
    const label = await row.locator('.pos-category-label').boundingBox();
    assert.equal((await row.boundingBox()).height, 32);
    assert.equal(await css(row, 'font-size'), '13px');
    assert.equal(await css(row, 'font-weight'), '600');
    assert.equal(await css(row, 'color'), active ? 'rgb(10, 104, 244)' : 'rgb(23, 38, 60)');
    assert.equal(await css(row, 'background-color'), active ? 'rgb(233, 241, 254)' : 'rgb(255, 255, 255)');
    assert.equal(await css(row, 'box-shadow'), 'none');
    assert.equal(await css(row, 'transition-duration'), '0s');
    assert.equal(await css(row, 'border-radius'), active ? '0px' : '8px');
    assert.deepEqual([iconBox.width, iconBox.height], [16, 16]);
    assert.ok((await icon.getAttribute('src')).endsWith(`/${asset}-${active ? 'active' : 'inactive'}.svg`));
    closeTo(label.x - iconBox.x - 16, 8, 'icon to category label');
  }
  return { width: sideBox.width, radius: await css(side, 'border-radius'), row: homeBox.height, icon: 16 };
}

test('Sidebar dan Searchbar sesuai Figma pada tujuh viewport dan mempertahankan navigasi, barcode, dan akses kategori', {
  skip: !engine, timeout: 145000
}, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_POS_SIDEBAR_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const fixture = await seedProductCards(owner);
  await owner.ok('/api/categories/products/Produk%20Kertas', 'PUT', { name: 'Cetak Kertas Uji' });
  await owner.ok('/api/categories/products/Cetak%20Kertas%20Uji', 'PUT', { name: 'Produk Kertas' });
  const { options } = await owner.ok('/api/categories/products', 'POST', { name: longCategory });
  const customId = options.categoryKeys[longCategory];
  const { campaign } = await owner.ok('/api/home-campaign');
  const { products } = await owner.ok('/api/bootstrap?view=pos');
  const extras = products.filter(p => p.category === 'Outdoor' && p.active !== false).slice(0, 3);
  assert.equal(extras.length, 3);
  await owner.ok('/api/home-campaign', 'PUT', { ...campaign, items: [...campaign.items,
    ...extras.map(p => ({ productId: p.id, enabled: true, startingPrice: p.price }))] });
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const launch = engine === 'chromium' && chrome ? { executablePath: chrome, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {};
  const browser = await playwright[engine].launch(launch);
  t.after(() => browser.close());
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const report = {};

  for (const width of widths) {
    const { page, errors } = await session(browser, base, owner, width);
    const edit = sidebar(page).locator('#configure-category-tabs');
    const guide = page.locator('.campaign-guide-trigger');
    const promo = catalog(page).locator('.promo-section');
    const best = catalog(page).locator('.catalog-section').filter({ has: page.getByRole('heading', { name: 'Produk Terlaris', exact: true }) });
    const campaign = await catalog(page).locator('.home-campaign-section').boundingBox();
    const offers = await promo.boundingBox();
    closeTo(offers.y - campaign.y - campaign.height, 16, 'campaign to promo');
    closeTo((await best.boundingBox()).y - offers.y - offers.height, 16, 'promo to best sellers');
    assert.deepEqual(await guide.evaluate(async node => {
      const faces = await document.fonts.load('650 13px "Inter Guide"', node.textContent);
      const css = getComputedStyle(node);
      return [css.fontSize, css.fontWeight, css.color, faces[0]?.status, faces[0]?.weight];
    }), ['13px', '650', 'rgb(10, 104, 244)', 'loaded', '600 700']);
    assert.equal(await css(page.locator('.campaign-more'), 'font-weight'), '400');
    assert.equal(await css(promo.locator('.catalog-grid'), 'gap'), '8px');
    assert.equal((await promo.locator('.product-card').first().boundingBox()).height, 110);
    assert.equal((await best.locator('.product-card').first().boundingBox()).height, 96);
    assert.equal((await catalog(page).locator('.product-card--featured').first().boundingBox()).height, 90);
    report[width] = { searchbar: await checkSearchbar(page, width), sidebar: await checkSidebar(page, width), guideWeight: 650 };

    if (width === 1440 || width === 390) {
      await shot(sidebar(page), `sidebar-sesudah-${width}`);
      if (width === 390) await sidebar(page).locator('.pos-category-toggle').click();
      await shotSearch(page, `searchbar-sesudah-${width}`);
      await shot(page.locator('.pos-workspace'), `workspace-gap-16-${width}`);
      await shot(catalog(page).locator('.campaign-section-heading'), `panduan-penawaran-${width}`);
      await guide.click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('heading', { name: 'Panduan Penawaran' }).waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }

    await chooseCategory(page, 'outdoor');
    await checkSearchbar(page, width);
    await showCategoryList(page);
    const selected = category(page, 'outdoor');
    assert.equal(await selected.getAttribute('aria-selected'), 'true');
    assert.match(await selected.locator('img').getAttribute('src'), /print-outdoor-active\.svg$/);
    const fallback = category(page, customId);
    assert.equal(await fallback.getAttribute('title'), longCategory);
    assert.match(await fallback.locator('img').getAttribute('src'), /tambahan-inactive\.svg$/);
    assert.match(await category(page, fixture.paperId).locator('img').getAttribute('src'), /produk-kertas-inactive\.svg$/);
    assert.ok(await fallback.locator('.pos-category-label').evaluate(n => n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis'));

    if ([1440, 390, 320].includes(width)) {
      await shot(sidebar(page), `sidebar-print-outdoor-aktif-${width}`);
      if (width <= 390) await sidebar(page).locator('.pos-category-toggle').click();
      const shell = page.locator('.pos-search-shell');
      const initial = await shell.boundingBox();
      const initialCatalog = await catalog(page).boundingBox();
      for (const key of ['Control+k', 'Meta+k']) {
        await page.keyboard.press(key);
        assert.equal(await search(page).evaluate(n => document.activeElement === n), true);
        assert.equal(await css(shell, 'outline-width'), '2px');
        await search(page).press('Escape');
      }
      await search(page).fill('Tent Card <A5>');
      const popover = page.locator('#search-popover');
      const result = popover.locator(`[data-search-product="${fixture.special.id}"]`);
      await result.waitFor();
      assert.deepEqual(await shell.boundingBox(), initial);
      assert.deepEqual(await catalog(page).boundingBox(), initialCatalog);
      assert.equal(await css(shell, 'border-radius'), '30px 30px 0px 0px');
      assert.equal(await shell.evaluate(node => getComputedStyle(node, '::before').filter), 'none');
      assert.equal(await css(popover, 'box-shadow'), 'none');
      const menu = await popover.boundingBox();
      closeTo(menu.x, initial.x, 'dropdown starts at searchbar edge');
      closeTo(menu.y, initial.y + initial.height, 'dropdown attached below searchbar');
      closeTo(menu.width, initial.width, 'dropdown width');
      assert.ok(await popover.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await search(page).press('ArrowDown');
      assert.equal(await result.getAttribute('aria-selected'), 'true');
      await shotSearch(page, `searchbar-dropdown-${width}`);
      await search(page).press('Enter');
      await page.getByRole('dialog').getByRole('heading', { name: fixture.special.name, exact: true }).waitFor();
      await page.keyboard.press('Escape');
    }

    if (width === 1440) {
      for (const [position, id] of ['print-a3', 'sticker-a3', 'display-banner', fixture.paperId, customId].entries()) {
        const row = category(page, id);
        const originalLabel = await row.locator('.pos-category-label').boundingBox();
        await row.hover();
        assert.match(await row.locator('img').getAttribute('src'), /-inactive\.svg$/);
        await row.click();
        assert.match(await row.locator('img').getAttribute('src'), /-active\.svg$/);
        const currentLabel = await row.locator('.pos-category-label').boundingBox();
        closeTo(currentLabel.x, originalLabel.x, 'active text x');
        closeTo(currentLabel.y, originalLabel.y, 'active text y');
        if (position < 4) await shot(sidebar(page), `sidebar-${id === fixture.paperId ? 'produk-kertas' : id}-aktif`);
      }
      await edit.click();
      await page.getByRole('dialog').getByRole('heading', { name: 'Atur Tab Kategori' }).waitFor();
      await page.locator('#category-order-rows [data-direction="-1"]:enabled').first().click();
      await page.getByRole('button', { name: 'Simpan Urutan' }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.deepEqual(await sideIds(page).then(ids => ids.slice(0, 3)), ['all', 'print-a3', 'outdoor']);
      assert.match(await category(page, 'print-a3').locator('img').getAttribute('src'), /print-a3-plus-inactive\.svg$/);
      await checkOriginalAssets(page);
      await page.setViewportSize({ width: 1440, height: 480 });
      assert.ok(await sidebar(page).locator('.category-tabs').evaluate(list => list.scrollHeight > list.clientHeight));
      await category(page, 'all').press('End');
      assert.equal(await fallback.evaluate(el => document.activeElement === el), true);
      assert.equal(await css(fallback, 'outline-style'), 'solid');
      await chooseCategory(page, 'all');
      await page.evaluate(() => window.scrollTo(0, 350));
      closeTo((await page.locator('.pos-search-shell').boundingBox()).y, 74, 'sticky searchbar during scroll');
      const rename = 'Cetak Outdoor dengan nama baru';
      await owner.ok('/api/categories/products/Outdoor', 'PUT', { name: rename });
      await page.reload();
      await search(page).waitFor();
      assert.equal(await category(page, 'outdoor').getAttribute('title'), rename);
      assert.match(await category(page, 'outdoor').locator('img').getAttribute('src'), /print-outdoor-inactive\.svg$/);
      await owner.ok(`/api/categories/products/${encodeURIComponent(rename)}`, 'PUT', { name: 'Outdoor' });
    }
    assert.deepEqual(errors, []);
    await page.context().close();
  }

  const cashierUser = await owner.ok('/api/users', 'POST', { name: 'Kasir Uji', username: 'sidebar-cashier', pin: '7890', role: 'CASHIER' });
  assert.ok(cashierUser);
  const cashier = await stockTestLogin(base, 'sidebar-cashier', '7890');
  const cashierSession = await session(browser, base, cashier, 1440);
  assert.equal(await sidebar(cashierSession.page).locator('#configure-category-tabs').count(), 0);
  assert.equal((await cashier.request('/api/category-order', 'PUT', { categories: options.categories })).status, 403);
  await cashierSession.page.context().close();
  await checkBarcode(browser, base, owner);
  if (screenshots) await writeFile(join(screenshots, 'computed-styles.json'), JSON.stringify({ engine, viewports: report }, null, 2) + '\n');
});

const sideIds = page => sidebar(page).locator('[data-category]').evaluateAll(rows => rows.map(row => row.dataset.category));

async function checkOriginalAssets(page) {
  for (const [id, name] of icons) {
    for (const active of [false, true]) {
      const path = posCategoryIcon(id, active);
      assert.equal(path, `/assets/icons/pos-categories/${name}-${active ? 'active' : 'inactive'}.svg`);
      const asset = await page.request.get(path);
      assert.equal(asset.status(), 200, path);
      const source = await asset.text();
      assert.match(source, /<svg\b[^>]*width="16"[^>]*height="16"[^>]*viewBox="0 0 16 16"/);
      assert.match(source, active ? /#0A68F4/ : /#17263C/);
      assert.deepEqual(await page.evaluate(async src => {
        const icon = new Image();
        icon.src = src;
        await icon.decode();
        return [icon.naturalWidth, icon.naturalHeight];
      }, path), [16, 16]);
    }
  }
}

async function checkBarcode(browser, base, owner) {
  const pen = await owner.ok('/api/products', 'POST', {
    name: 'Pulpen Uji Sidebar', sku: 'QA-SIDEBAR-PEN', category: 'ATK', productEditorVersion: 1,
    saleUnit: 'pcs', retailAtK: true, price: 5000
  });
  await owner.ok(`/api/inventory/${pen.sku}`, 'PATCH', { change: 5, reason: 'Saldo uji' });
  const { rows } = await owner.ok(`/api/pos-barcodes/catalog?productId=${pen.id}`);
  await owner.ok('/api/pos-barcodes/register', 'POST', { productId: pen.id, targetKey: rows[0].targetKey, code: barcode });
  await owner.ok('/api/pos-barcodes/settings', 'PUT', { enabled: true });
  for (const width of [1440, 390, 320]) {
    const { page, errors } = await session(browser, base, owner, width);
    const indicator = page.locator('.pos-barcode-status');
    await indicator.waitFor();
    assert.equal(await indicator.textContent(), 'Scan Aktif');
    await checkSearchbar(page, width, true);
    await shotSearch(page, `searchbar-barcode-aktif-${width}`);
    for (const digit of barcode) await page.keyboard.press(digit);
    await page.keyboard.press('Enter');
    await page.locator('#cart-list').getByText(pen.name, { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await page.context().close();
  }
}
