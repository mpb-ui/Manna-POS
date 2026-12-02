import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { albatrosCases, whiteMatteCases } from './helpers/lf-roll-cases.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_LF_ROLL_SCREENSHOTS;
const money = new Intl.NumberFormat('id-ID', {style:'currency', currency:'IDR', maximumFractionDigits:0});
const compact = value => value.replace(/\s/g, '');

test('POS LF menampilkan roll, rotasi, area dan harga yang sama dengan kalkulasi server', {
  skip: !executablePath, timeout:60_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t, {databaseUrl: process.env.TEST_LF_STAGING_DATABASE_URL || ''});
  const owner = await stockTestLogin(base);
  const { products } = await owner.ok('/api/bootstrap?view=master');
  await owner.ok('/api/briefing/open', 'POST', {});
  const browser = await chromium.launch({executablePath, args:['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440, height:1200}, reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.locator('#login-username').fill('admin');
  await page.locator('#login-pin').fill('4321');
  await page.getByRole('button', {name:'Masuk', exact:true}).click();
  const dialog = page.getByRole('dialog');
  const total = dialog.locator('#item-price');
  const add = dialog.locator('#add-item');
  const chips = dialog.locator('[data-print-roll]');
  const selectedChip = dialog.locator('[data-print-roll][aria-current="true"]');
  const error = dialog.locator('[data-roll-error]');
  const details = () => dialog.getByText('Detail perhitungan', {exact:true}).click();
  const close = () => dialog.getByRole('button', {name:'Tutup konfigurasi', exact:true}).click();
  const size = async (w, h) => {
    await dialog.locator('#image-width').fill(String(w));
    await dialog.locator('#image-length').fill(String(h));
  };
  const open = async product => {
    await page.locator('#product-search').fill(product.name);
    await page.locator(`[data-search-product="${product.id}"]`).click();
    await dialog.locator('#image-width').waitFor();
  };
  const snap = async name => {
    if (!screenshots) return;
    await mkdir(screenshots, {recursive:true});
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await dialog.screenshot({path:join(screenshots, `Manna-POS-LF-${name}.png`), animations:'disabled'});
  };

  for (const [id, widths, cases] of [
    ['poster-albatros', ['90 cm','125 cm','152 cm'], albatrosCases],
    ['lf-sticker-matte', ['105 cm','152 cm'], whiteMatteCases]
  ]) {
    await open(products.find(product => product.id === id));
    assert.deepEqual(await chips.allTextContents(), widths);
    assert.deepEqual(await chips.evaluateAll(nodes => nodes.map(node => node.tagName)), widths.map(() => 'SPAN'));
    for (const [w, h, capacity, , price] of cases) {
      await size(w, h);
      const name = `${id} ${w} × ${h}`;
      if (!capacity) {
        assert.equal(await add.isDisabled(), true, name);
        assert.equal(await selectedChip.count(), 0, name);
        assert.match(await error.textContent(), /tidak muat.*152 cm/);
        continue;
      }
      assert.equal(await selectedChip.textContent(), capacity + ' cm', name);
      assert.equal(compact(await total.textContent()), compact(money.format(price)), name);
      assert.equal(await add.isEnabled(), true, name);
    }
    if (id === 'poster-albatros') {
      for (const [w, h, label] of [[80, 120, 'Albatros-Kapasitas'], [91, 200, 'Albatros-91x200'], [126, 200, 'Albatros-126x200']]) {
        await size(w, h);
        await snap(label);
      }
      await size(120, 80);
      await details();
      const plan = dialog.locator('[data-roll-plan]');
      assert.match(await plan.textContent(), /80 × 120 cm.*Roll 0,9 m \(90 cm\).*Diputar 90°/);
      await plan.getByText('Pratinjau penempatan', {exact:true}).click();
      await plan.getByRole('img', {name:'Gambar 80 kali 120 cm pada roll 90 cm'}).waitFor();
      await snap('Auto-Rotasi');
      await dialog.locator('input[name="size-variant"][value="a1"] + label').click();
      assert.equal(await dialog.locator('[data-size-custom]').isVisible(), false);
      assert.equal(compact(await total.textContent()), 'Rp100.000');
      await close();
      continue;
    }

    await size(80, 120);
    await snap('White-Matte-80x120');
    await details();
    const plan = dialog.locator('[data-roll-plan]');
    assert.match(await plan.textContent(), /Sistem memprioritaskan roll terkecil yang dapat memuat gambar/);
    assert.match(await plan.textContent(), /Estimasi bahan\s+1,26 m²/);
    await plan.getByText('Bandingkan penempatan', {exact:true}).click();
    const selectedPlan = plan.locator('tr.chosen');
    assert.deepEqual((await selectedPlan.locator('td').allTextContents()).map(compact), ['80×120cm·✓', '105cm', '1,26m²', 'Rp198.000']);
    await snap('Detail-Perhitungan');
    await page.setViewportSize({width:390,height:844});
    assert.equal(compact(await total.textContent()), 'Rp198.000');
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await details();

    const finish = products.find(product => product.id === id).finishing.find(item => item.id === 'fin-lf-kiss');
    assert(finish);
    await dialog.locator(`input[data-print-finish][value="${finish.id}"] + span`).click();
    const finishedQuantity = dialog.locator(`[data-print-finish-detail="${finish.id}"] [data-print-calculated]`);
    assert.match(await finishedQuantity.textContent(), /0,96/);
    await size(100, 120);
    assert.match(await finishedQuantity.textContent(), /1,2/);
    await size(80, 120);
    await dialog.locator('#quantity').fill('3');
    assert.match(await finishedQuantity.textContent(), /2,88/);

    const preview = compact(await total.textContent());
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/orders/check'),
      add.click()
    ]);
    const quote = await response.json();
    assert.ok(response.ok(), JSON.stringify(quote));
    assert.equal(quote.items[0].rollPlacement.capacityCm, 105);
    assert.equal(quote.items[0].baseTotal, 594000);
    assert.equal(quote.items[0].finishing[0].units, 2.88);
    assert.equal(compact(money.format(quote.total)), preview);
    await dialog.waitFor({state:'hidden'});
  }

  await open(products.find(product => product.id === 'poster-luster'));
  assert.deepEqual(await chips.allTextContents(), ['90 cm','125 cm','152 cm']);
  await close();
  await open(products.find(product => product.id === 'fl-280-glossy'));
  await size(100,100);
  assert.deepEqual(await chips.allTextContents(), ['110 cm','220 cm','320 cm']);
  await dialog.locator('#allowance').fill('6');
  assert.equal(await selectedChip.textContent(), '220 cm');
});
