import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';
import { configureDtfWholesaleFixture, shortId, longId, logoA4, xxlMixed } from './helpers/dtf-wholesale-fixture.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_DTF_WHOLESALE_SCREENSHOTS;
const compact = value=>value.replace(/\s/g,'');

test('POS and server agree on package tiers, mixed XXL and separate products in desktop and mobile Chromium',{
  skip:!executablePath,timeout:90_000
},async t=>{
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t,{databaseUrl:process.env.TEST_DTF_WHOLESALE_DATABASE_URL || ''});
  const owner = await stockTestLogin(base);
  await configureDtfWholesaleFixture(owner);
  await owner.ok('/api/briefing/open','POST',{});
  const browser = await chromium.launch({executablePath,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  t.after(()=>browser.close());
  if(screenshots) await mkdir(screenshots,{recursive:true});

  for (const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:width===1440 ? 1120 : 844},reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base);
    await page.locator('#login-username').fill('admin');
    await page.locator('#login-pin').fill('4321');
    await page.getByRole('button',{name:'Masuk',exact:true}).click();
    const dialog = page.locator('#order-dialog');
    const rows = dialog.locator('[data-shirt-row]');
    const panel = dialog.locator('[data-dtf-order-pricing]');
    const table = panel.getByRole('table');
    const active = table.locator('[aria-current="true"]');
    const add = dialog.locator('#add-item');
    const cart = page.locator('[data-cart-row]');
    const quotePath = '/api/orders/check';
    const snap = async (target,name) => {
      if (screenshots) await target.screenshot({path:join(screenshots,`Manna-POS-DTF-${name}.png`),animations:'disabled'});
    };
    const switchPack = id => dialog.locator(`label[for="dtf-package-${id}"]`).click();
    const open = async (id, pack=logoA4) => {
      await page.locator('#product-search').fill('Sablon Kaos');
      await page.locator(`[data-search-product="${id}"]`).click();
      await rows.first().waitFor();
      await switchPack(pack);
    };
    const fill = async variants => {
      for (const [i,variant] of variants.entries()) {
        if (i) await dialog.locator('#add-shirt-row').click();
        await rows.nth(i).locator('[data-shirt-color]').selectOption(variant.color);
        await rows.nth(i).locator('[data-shirt-size]').selectOption(variant.size);
        await rows.nth(i).locator('[data-shirt-quantity]').fill(String(variant.quantity));
      }
    };
    const save = async () => {
      const [response] = await Promise.all([
        page.waitForResponse(response=>{
          if (new URL(response.url()).pathname !== quotePath) return false;
          return response.request().postDataJSON()?.includeItems === true;
        }),add.click()
      ]);
      const body = await response.json();
      assert.ok(response.ok(),JSON.stringify(body));
      await dialog.waitFor({state:'hidden'});
      return body;
    };
    const selectedPrice = pack => dialog.locator(`[data-dtf-package-price="${pack}"]`).textContent();
    const price = async value => assert.equal(compact(await dialog.locator('#item-price').textContent()),value);
    const chooseVariant = (color,size,quantity) => [{color,size,quantity}];
    const verifyBounds = async () => {
      assert.equal(await dialog.evaluate(node=>node.clientWidth>=node.scrollWidth),true);
      assert.equal(await table.evaluate(node=>node.clientWidth>=node.scrollWidth),true);
      const box = await add.boundingBox();
      assert(box && box.y + box.height <= page.viewportSize().height, 'footer stays in the viewport');
    };

    if(width===1440) {
      await page.locator('[data-view="master"]').click();
      await page.locator('[data-master-tab="products"]').click();
      await page.locator(`[data-edit-product="${shortId}"]`).click();
      await dialog.getByText(/Harga grosir dihitung berdasarkan total jumlah kaos dalam paket sablon yang sama/).waitFor();
      const priceRow = dialog.getByRole('row').filter({hasText:'Logo + A4'});
      assert.deepEqual((await priceRow.locator('input').evaluateAll(nodes=>nodes.map(node=>node.value.replace(/\D/g,'')))),[
        '120000','110000','100000','95000'
      ]);
      await snap(dialog,'Master-Data');
      await dialog.getByRole('button',{name:'Batal',exact:true}).click();
      await page.locator('[data-view="pos"]').click();
    }

    await open(shortId);
    await fill(chooseVariant('Hitam','M',24));
    assert.match(await active.textContent(),/10–24 pcs/);
    await dialog.locator('#add-shirt-row').click();
    await rows.last().locator('[data-shirt-quantity]').fill('1');
    assert.match(await active.textContent(),/10–24 pcs/);
    assert.equal(await add.isDisabled(),true);
    await rows.last().locator('[data-remove-shirt]').click();
    await fill(xxlMixed);
    assert.equal(compact(await selectedPrice(logoA4)),'Rp100.000');
    assert.equal(compact(await dialog.locator('[data-dtf-selected-price]').textContent()),'Rp100.000');
    assert.match(await active.textContent(),/25–49 pcs/);
    assert.match(await panel.textContent(),/Total 25 kaos dalam paket Logo \+ A4/);
    assert.match(await panel.textContent(),/Tambah 25 pcs untuk mendapatkan harga Rp\s*95\.000\/pcs/);
    assert.match(compact(await panel.locator('.dtf-size-breakdown').textContent()),/Hargapaket25×Rp100\.000Rp2\.500\.000TambahanXXL5×Rp15\.000Rp75\.000/);
    await price('Rp2.575.000');
    await panel.scrollIntoViewIfNeeded();
    await verifyBounds();
    await snap(dialog,width===1440?'Grosir-Aktif-XXL-Desktop':'Grosir-Aktif-XXL-Mobile');

    const first = await save();
    assert.equal(first.total,2_575_000);
    assert.deepEqual(first.items[0].shirtVariantSubtotals,[1_000_000,1_000_000,575_000]);
    const cartId = await cart.first().getAttribute('data-cart-row');
    const firstRow = cart.filter({has:page.getByRole('button',{name:'Edit Sablon Kaos',exact:true})}).first();
    assert.equal(await firstRow.getAttribute('data-cart-row'),cartId);
    await firstRow.getByRole('button',{name:'Edit Sablon Kaos',exact:true}).click();
    await rows.last().locator('[data-shirt-quantity]').fill('4');
    assert.match(await active.textContent(),/10–24 pcs/);
    assert.equal(compact(await selectedPrice(logoA4)),'Rp110.000');
    assert.match(await panel.textContent(),/Tambah 1 pcs/);
    assert.match(compact(await panel.locator('.dtf-size-breakdown').textContent()),/TambahanXXL4×Rp15\.000Rp60\.000/);
    await price('Rp2.700.000');
    assert.equal((await save()).total,2_700_000);
    assert.equal(await firstRow.getAttribute('data-cart-row'),cartId);
    await open(shortId);
    await fill(chooseVariant('Hitam','S',1));
    await price('Rp100.000');
    assert.match(await panel.textContent(),/Total 25 kaos dalam paket Logo \+ A4/);
    assert.match(compact(await panel.locator('.dtf-package-quantities').textContent()),/Jumlahkaossaatini1pcsSudahadadipesanan24pcs/);
    const together = await save();
    assert.deepEqual(together.items.map(row=>row.subtotal),[2_460_000,100_000]);
    assert.equal(together.total,2_560_000);
    assert.equal(await firstRow.getAttribute('data-cart-row'),cartId);
    if(width===1440) await snap(page,'Ringkasan-Antarbaris');

    await open(shortId,'logo-a3');
    await fill(chooseVariant('Putih','S',5));
    assert.equal(compact(await selectedPrice('logo-a3')),'Rp135.000');
    await price('Rp675.000');
    assert.match(await active.textContent(),/1–9 pcs/);
    const otherPack = await save();
    assert.deepEqual(otherPack.items.map(row=>row.subtotal),[2_460_000,100_000,675_000]);

    await open(longId);
    await fill(chooseVariant('Hitam','M',10));
    await price('Rp1.100.000');
    assert.match(await panel.textContent(),/Total 10 kaos/);
    await rows.first().locator('[data-shirt-quantity]').fill('50');
    assert.match(await active.textContent(),/50\+ pcs/);
    assert.equal(await panel.getByText(/Tambah \d+ pcs untuk/).count(),0);
    await rows.first().locator('[data-shirt-quantity]').fill('10');
    await dialog.getByRole('button',{name:'Tutup konfigurasi',exact:true}).click();

    await open(longId);
    await fill(xxlMixed);
    await price('Rp2.575.000');
    assert.match(await panel.textContent(),/Total 25 kaos/);
    if(width===1440) {
      await panel.scrollIntoViewIfNeeded();
      await snap(dialog,'Grosir-Lengan-Panjang');
    }
    const groups = await save();
    assert.deepEqual(groups.items.map(row=>row.subtotal),[2_460_000,100_000,675_000,2_575_000]);
    const extraId = await cart.nth(1).getAttribute('data-cart-row');
    const extra = cart.filter({has:page.getByRole('button',{name:'Edit Sablon Kaos',exact:true})}).nth(1);
    await extra.getByRole('button',{name:'Edit Sablon Kaos',exact:true}).click();
    await switchPack('logo-a3');
    await price('Rp135.000');
    assert.match(await panel.textContent(),/Total 6 kaos/);
    const moved = await save();
    assert.deepEqual(moved.items.map(row=>row.subtotal),[2_700_000,135_000,675_000,2_575_000]);
    assert.equal(await extra.getAttribute('data-cart-row'),extraId);
    const [removed] = await Promise.all([
      page.waitForResponse(response=>new URL(response.url()).pathname===quotePath && response.request().postDataJSON()?.includeItems===true),
      extra.locator('[data-remove]').click()
    ]);
    assert.deepEqual((await removed.json()).items.map(row=>row.subtotal),[2_700_000,675_000,2_575_000]);
    await page.waitForFunction(()=>document.querySelectorAll('[data-cart-row]').length===3);
    assert.equal(await firstRow.getAttribute('data-cart-row'),cartId);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
