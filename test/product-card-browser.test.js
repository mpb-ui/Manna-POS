import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { a3Choices } from '../public/a3-selection.js';
import { seedProductCards } from './helpers/product-card-fixtures.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_PRODUCT_CARD_BROWSER || (executablePath ? 'chromium' : '');
const screenshots = process.env.TEST_PRODUCT_CARD_SCREENSHOTS;
const widths = [1920, 1440, 1366, 1024, 768, 390];
const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const catalog = page => page.locator('.category-content');
const liveCard = (page, product) => catalog(page).locator(`[data-select-product="${product.id}"]`);

async function openPage(browser, base, owner, width) {
  const mobile = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 1024 }, timezoneId: 'Asia/Makassar', isMobile: mobile, hasTouch: mobile
  });
  await context.addCookies([{ name: 'manna_session', value: owner.cookie.split('=')[1], url: base, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(base);
  await page.locator('#product-search').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  return page;
}

async function selectCategory(page, id) {
  const category = page.locator(`[data-category="${id}"]`);
  if (!(await category.isVisible())) await page.locator('.pos-category-toggle').click();
  await category.click();
}

async function capture(locator, name) {
  if (screenshots) await locator.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' });
}

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1, `${msg}: ${a} vs ${b}`);

async function checkRupiah(locator, amount) {
  const withoutCurrencySpace = value => value.replace(/^Rp\s*/, 'Rp');
  assert.equal(withoutCurrencySpace(await locator.textContent()), withoutCurrencySpace(rupiah.format(amount)));
}

async function checkCards(grid, height, { featured = false, promo = false } = {}) {
  await grid.page().mouse.move(1, 1);
  await grid.locator('.product-card').evaluateAll(elements => Promise.all(
    elements.flatMap(card => card.getAnimations()).map(animation => animation.finished.catch(() => {}))
  ));
  assert.equal(await grid.evaluate(node => getComputedStyle(node).columnGap), '8px');
  assert.equal(await grid.evaluate(node => getComputedStyle(node).rowGap), '8px');
  const cards = await grid.locator('.product-card').evaluateAll(elements => elements.map(card => {
    const box = node => {
      const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    const inspect = node => {
      const css = getComputedStyle(node);
      return { box: box(node), color: css.color, font: css.fontFamily, size: css.fontSize, weight: css.fontWeight,
        leading: parseFloat(css.lineHeight), clamp: css.webkitLineClamp, whiteSpace: css.whiteSpace,
        numeric: css.fontVariantNumeric, decoration: css.textDecorationLine, overflow: css.textOverflow };
    };
    const css = getComputedStyle(card);
    const name = card.querySelector('.product-card-name');
    const amount = card.querySelector('.product-card-amount');
    const range = document.createRange();
    range.selectNodeContents(amount);
    const unit = card.querySelector('.product-card-unit');
    const original = card.querySelector('.product-card-original-price');
    const badge = card.querySelector('.product-card-discount-label');
    return {
      title: card.title, box: box(card), padding: [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft],
      border: css.borderTopWidth, radius: css.borderTopLeftRadius, sizing: css.boxSizing,
      background: css.backgroundColor, borderColor: css.borderTopColor, shadow: css.boxShadow,
      name: inspect(name), priceGroup: box(card.querySelector('.product-card-price-group')), amount: inspect(amount),
      glyphs: Array.from(range.getClientRects(), ({ left, right, top, bottom }) => ({ left, right, top, bottom })),
      unit: unit ? { ...inspect(unit), title: unit.title, text: unit.textContent } : null,
      original: original && inspect(original), badge: badge && inspect(badge)
    };
  }));
  assert.ok(cards.length, 'grid has cards');
  for (const card of cards) {
    near(card.box.height, height, card.title + ' card height');
    near(card.box.width, cards[0].box.width, card.title + ' uniform width');
    assert.deepEqual(card.padding, ['10px', '12px', '10px', '12px'], card.title);
    assert.equal(card.border, '1px');
    assert.equal(card.radius, '12px');
    assert.equal(card.sizing, 'border-box');
    assert.equal(card.name.size, '14px');
    assert.equal(card.name.weight, '700');
    assert.match(card.name.font, /Inter/);
    assert.ok(card.name.box.height <= card.name.leading * (featured ? 1 : 2) + 1, card.title + ' name clamp');
    assert.equal(card.name.color, 'rgb(23, 38, 60)');
    assert.equal(card.amount.size, promo ? '14px' : featured ? '13px' : '12px');
    assert.equal(card.amount.weight, card.original ? '700' : '600');
    assert.equal(card.amount.color, card.original ? 'rgb(214, 90, 37)' : 'rgb(23, 38, 60)');
    assert.equal(card.amount.numeric, 'tabular-nums');
    assert.ok(card.name.box.bottom <= card.priceGroup.y + 1, card.title + ' name overlaps price');
    if (!featured) near(card.priceGroup.bottom, card.box.bottom - 11, card.title + ' bottom aligned');
    assert.ok(card.glyphs.length > 0);
    for (const text of card.glyphs) {
      assert.ok(text.left >= card.box.x + 12 && text.right <= card.box.right - 12,
        `${card.title} price horizontally clipped: ${JSON.stringify(text)} in ${JSON.stringify(card.box)}`);
      assert.ok(text.top >= card.name.box.bottom - 1 && text.bottom <= card.box.bottom - 9, card.title + ' price vertically clipped');
    }
    if (card.unit) {
      assert.equal(card.unit.size, '12px');
      assert.equal(card.unit.weight, '400');
      assert.equal(card.unit.color, 'rgb(104, 116, 132)');
      assert.equal(card.unit.title, card.unit.text);
      assert.equal(card.unit.overflow, 'ellipsis');
    }
    if (card.original) {
      assert.equal(card.original.size, '11px');
      assert.equal(card.original.weight, '400');
      assert.equal(card.original.color, 'rgb(147, 155, 165)');
      assert.equal(card.original.decoration, 'line-through');
      assert.equal(card.badge.size, promo ? '10px' : '9px');
      assert.equal(card.badge.weight, '700');
      assert.equal(card.badge.color, 'rgb(182, 93, 8)');
    }
    if (!featured && !promo) {
      assert.equal(card.background, 'rgb(255, 255, 255)');
      assert.equal(card.borderColor, 'rgb(217, 221, 227)');
      assert.equal(card.shadow, 'none');
    }
  }
  return { count: cards.length, height: cards[0].box.height, width: cards[0].box.width, radius: cards[0].radius,
    padding: cards[0].padding, nameSize: cards[0].name.size, nameWeight: cards[0].name.weight, priceSize: cards[0].amount.size };
}

async function checkSelection(page, card, fixture) {
  const dimensions = await card.boundingBox();
  await card.hover();
  await page.waitForFunction(id => getComputedStyle(document.querySelector(`[data-select-product="${id}"]`)).borderColor === 'rgb(169, 197, 239)', fixture.id);
  assert.equal(await card.evaluate(node => getComputedStyle(node).cursor), 'pointer');
  assert.deepEqual(await card.boundingBox(), dimensions);
  await page.keyboard.press('Tab');
  await card.focus();
  assert.equal(await card.evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  await card.press('Enter');
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('heading', { name: fixture.name, exact: true }).waitFor();
  await dialog.locator('#add-item').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('[data-cart-row]').filter({ hasText: fixture.name }).waitFor();
  assert.equal(await card.getAttribute('aria-pressed'), 'true');
  assert.equal(await card.locator('.product-card-name').evaluate(node => getComputedStyle(node).color), 'rgb(10, 104, 244)');
  assert.equal(await card.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(232, 241, 255)');
  assert.deepEqual(await card.boundingBox(), dimensions);
}

test('dimensi, tipografi, dan interaksi seluruh kartu POS konsisten pada enam viewport', {
  skip: !engine, timeout: 130000
}, async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_PRODUCT_CARD_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const fixture = await seedProductCards(owner);
  const { products } = await owner.ok('/api/bootstrap?view=pos');
  const playwright = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const launch = engine === 'chromium' && executablePath ? { executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {};
  const browser = await playwright[engine].launch(launch);
  t.after(() => browser.close());
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const report = {};

  for (const width of widths) {
    const page = await openPage(browser, base, owner, width);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sizes = report[width] = {};
    const sectionGrid = name => catalog(page).locator('.catalog-section')
      .filter({ has: page.getByRole('heading', { name, exact: true }) }).locator('.catalog-grid');
    const featured = catalog(page).locator('.campaign-product-grid');
    sizes.featured = await checkCards(featured, 90, { featured: true });
    assert.equal(await featured.locator('.campaign-product-category').first().textContent(), 'Produk Kertas');
    assert.match(await featured.locator('.campaign-product-recommendation').first().textContent(), /Produk pilihan/);
    assert.equal(await featured.locator('.product-card-name').first().evaluate(node => getComputedStyle(node).whiteSpace), 'nowrap');
    await checkRupiah(featured.locator(`[data-campaign-product="${fixture.campaignLong.id}"] .product-card-amount`), 2250000);
    assert.ok(await featured.locator('.product-card-prefix').evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)));
    sizes.promo = await checkCards(sectionGrid('Produk Sedang Promo'), 110, { promo: true });
    assert.match(await sectionGrid('Produk Sedang Promo').textContent(), /Diskon Rp\s*180\.000/);
    assert.match(await sectionGrid('Produk Sedang Promo').textContent(), /Diskon 12%/);
    sizes.bestSeller = await checkCards(sectionGrid('Produk Terlaris'), 96);
    assert.equal(await sectionGrid('Produk Terlaris').locator(`[data-config-product="${fixture.nominal.id}"]`).count(), 0);
    if (width === 1440 || width === 390) await capture(catalog(page).locator('.pos-home'), `home-${width}`);

    await selectCategory(page, fixture.paperId);
    sizes.regular = await checkCards(catalog(page).locator('.product-grid'), 96);
    assert.equal(await catalog(page).locator('.product-card').count(), 6);
    const long = liveCard(page, fixture.nominal);
    assert.equal(await long.getAttribute('title'), fixture.nominal.name);
    assert.equal(await long.locator('.product-card-unit').getAttribute('title'), fixture.nominal.unitLabel);
    await checkRupiah(long.locator('.product-card-amount'), 6170000);
    assert.equal(await liveCard(page, fixture.special).locator('.product-card-name').textContent(), fixture.special.name);
    await checkRupiah(liveCard(page, fixture.short).locator('.product-card-amount'), 15000);
    await checkRupiah(liveCard(page, fixture.special).locator('.product-card-amount'), 500);
    if (width === 1440 || width === 390) {
      await capture(catalog(page), 'produk-kertas-sesudah-' + (width === 390 ? 'mobile' : 'desktop'));
      if (width === 390) await capture(long, 'nama-diskon-dan-satuan-panjang');
    }

    if (width === 1440) {
      await checkSelection(page, liveCard(page, fixture.special), fixture.special);
      for (const category of ['outdoor', 'lf-poster', 'lf-sticker', 'display-banner', 'merchandise']) {
        await selectCategory(page, category);
        await checkCards(catalog(page).locator('.product-grid'), 96);
      }
      await selectCategory(page, 'display-banner');
      assert.equal(await liveCard(page, fixture.xBanner).locator('.product-card-prefix').textContent(), 'Mulai dari');
      for (const category of ['atk', 'akrilik', 'stempel']) {
        await selectCategory(page, category);
        assert.ok(await catalog(page).locator('.atk-row').count() > 0);
        assert.equal(await catalog(page).locator('.product-card').count(), 0);
      }
      await page.locator('#product-search').fill('Tent Card <A5>');
      const result = page.locator(`[data-search-product="${fixture.special.id}"]`);
      await result.waitFor();
      assert.match(await result.getAttribute('class'), /search-result/);
      assert.equal(await result.locator('.product-card-name').count(), 0);
      await page.keyboard.press('ArrowDown');
      assert.equal(await result.getAttribute('aria-selected'), 'true');
      await page.keyboard.press('Escape');
    }

    for (const [id, quick] of [['print-a3', fixture.printQuick], ['sticker-a3', fixture.stickerQuick]]) {
      await selectCategory(page, id);
      sizes[id] = await checkCards(catalog(page).locator('.a3-quick-list'), 96);
      const options = catalog(page).locator('#a3-product-select option');
      const values = await options.evaluateAll(nodes => nodes.map(node => node.value));
      assert.deepEqual(values, ['', ...a3Choices(products.filter(product => product.category === quick.category)).map(choice => choice.value)]);
      if (width === 1440 || width === 390) await capture(catalog(page), `sering-dipilih-${id}-${width}`);
      if (width === 1440) {
        await catalog(page).locator(`.a3-quick-card[data-config-product="${quick.id}"]`).click();
        const dialog = page.locator('dialog[open]');
        await dialog.getByRole('heading', { name: quick.name, exact: true }).waitFor();
        await dialog.getByRole('button', { name: 'Tutup konfigurasi' }).click();
      }
    }

    const master = page.locator('[data-view=master]');
    if (!(await master.isVisible())) await page.locator('#nav-toggle').click();
    await master.click();
    await page.locator('[data-product-order]').click();
    const form = page.locator('#product-order-form');
    const categoryInput = form.locator('[data-product-order-category]');
    await categoryInput.selectOption(fixture.paperId);
    const preview = form.locator('[data-product-order-preview]');
    sizes.preview = await checkCards(preview, 96);
    await checkRupiah(preview.locator('.product-card-original-price').first(), 6350000);
    if (width === 1440 || width === 390) await capture(form.locator('.product-order-preview'), `pratinjau-pos-${width}`);
    for (const id of ['print-a3', 'sticker-a3']) {
      await categoryInput.selectOption(id);
      await checkCards(preview.locator('.a3-quick-list'), 96);
      assert.equal(await preview.locator('#a3-order-preview-select').isVisible(), true);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
    await page.context().close();
  }
  const quote = await owner.ok('/api/orders/check', 'POST', { items: [{ productId: fixture.nominal.id, quantity: 1 }] });
  assert.equal(quote.total, 6170000);
  if (screenshots) await writeFile(join(screenshots, 'computed-styles.json'), JSON.stringify({ engine, viewports: report }, null, 2) + '\n');
});
