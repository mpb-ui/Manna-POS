import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceReceiptHtml, workOrderHtml } from '../public/thermal-documents.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_FINISHING_BROWSER || 'chromium';
const browserTest = {skip:engine === 'chromium' && !executablePath, timeout:90_000};
const lamA3 = 'fin-a3-laminating-a3', lamA4 = 'fin-a3-laminating-a4';
const baseProduct = {productEditorVersion:1, category:'Print A3+', saleUnit:'lbr', price:8000, machineIds:['mach-digital']};
const currency = text => Number(text.replace(/\D/g, ''));

async function startPos(t) {
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const engines = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await engines[engine].launch(engine === 'chromium' ? {
    executablePath, args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']
  } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(12000);
  const dialog = page.getByRole('dialog');
  const choice = id => dialog.locator(`input[data-print-finish][value="${id}"]`);
  const select = id => dialog.locator(`label:has(input[data-print-finish][value="${id}"])`).click();
  const detail = id => dialog.locator(`[data-print-finish-detail="${id}"]`);
  const login = async () => {
    await page.goto(base);
    await page.locator('#login-username').fill('admin');
    await page.locator('#login-pin').fill('4321');
    await page.getByRole('button',{name:'Masuk',exact:true}).click();
    await page.locator('#product-search').waitFor();
  };
  const open = async (product) => {
    await page.locator('#product-search').fill(product.name);
    await page.locator(`[data-search-product="${product.id}"]`).click();
    await dialog.getByRole('heading',{name:product.name,exact:true}).waitFor();
  };
  const button = label => dialog.getByRole('button',{name:label,exact:true});
  const add = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/orders/check' && res.request().method() === 'POST'
        && res.request().postDataJSON()?.includeItems === true),
      dialog.locator('#add-item').click()
    ]);
    const quote = await response.json();
    assert.ok(response.ok(), JSON.stringify(quote));
    await dialog.waitFor({state:'hidden'});
    return quote;
  };
  const rate = async id => currency(await detail(id).locator('[data-print-rate]').textContent());
  const price = async () => currency(await dialog.locator('#item-price').textContent());
  return {owner,page,dialog,choice,select,detail,login,open,button,add,rate,price};
}

function totalInputs(dialog) {
  return dialog.getByRole('spinbutton',{name:'Jumlah produk',exact:true});
}

test('POS menyamakan Laminating HVS dan AP150 dari Master Data, serta menandai tarif grosir yang berlaku', browserTest, async t => {
  const {owner,page,dialog,choice,select,detail,login,open,button,rate,price,add} = await startPos(t);
  const master = await owner.ok('/api/bootstrap?view=master');
  if (!master.catalogOptions.categories.includes('Produk Kertas')) {
    await owner.ok('/api/catalog-options/categories','POST',{label:'Produk Kertas'});
  }
  const categories = ['Print A3+', 'Sticker A3+', 'Produk Kertas', 'Merchandise', 'Akrilik'];
  const laminate = master.finishings.find(finish => finish.id === lamA3);
  await owner.ok('/api/finishings/'+lamA3,'PUT',{...laminate,rule:'sheet',quantitySource:'product',categories});
  const lamTier = await owner.ok('/api/finishings','POST',{
    name:'Laminating Grosir Uji',code:'QA-LAM-TIER',type:'LAMINATING',rule:'sheet',quantitySource:'product',
    price:15000,priceTiers:[{min:5,max:9,price:12000},{min:10,max:null,price:11000}],categories
  });
  const testProduct = (name, sku, attrs={}) => owner.ok('/api/products','POST',{
    ...baseProduct,name,sku,finishingIds:[lamA3,lamTier.id],...attrs
  });
  const hvs = await testProduct('Print BW HVS A3 test','QA-LAM-HVS',{price:3000});
  const ap150 = await testProduct('Print A3+ AP150','QA-LAM-AP150');
  const extra = [];
  for (const [index, category] of categories.slice(1).entries()) {
    extra.push(await testProduct(`Produk Uji ${category}`,`QA-LAM-EXTRA-${index}`,{category,productKind:'PRODUCTION'}));
  }
  const noFinish = await testProduct('Kertas Tanpa Finishing Uji','QA-LAM-EMPTY',{finishingIds:[]});
  const legacyFee = await owner.ok('/api/finishings','POST',{
    name:'Jilid Manual Uji',code:'QA-FIN-LEGACY',type:'FINISHING',rule:'free',price:2500,categories:['Produk Kertas']
  });
  const legacy = await testProduct('Buku Jilid Lama Uji','QA-PAPER-LEGACY',{category:'Produk Kertas',finishingIds:[legacyFee.id]});
  // Reproduce the historical HVS record without the A3 presentation flag.
  await page.route(url => url.pathname === '/api/bootstrap', async route => {
    const response = await route.fetch();
    const json = await response.json();
    const old = json.products?.find(product => product.id === hvs.id);
    if (old) old.a3Kind = null;
    await route.fulfill({response,json});
  });
  await login();
  for (const product of [hvs,ap150,...extra]) {
    await open(product);
    const group = dialog.getByRole('radiogroup',{name:'Laminating',exact:true});
    const none = group.getByRole('radio',{name:'Tanpa Laminating',exact:true});
    assert.equal(await none.isChecked(),true);
    assert.equal(await choice(lamA3).getAttribute('type'),'radio');
    assert.equal(await dialog.locator('[data-print-finish-group]').count(),1);

    await select(lamA3);
    assert.equal(await rate(lamA3),15000);
    assert.equal(await detail(lamA3).locator('summary').count(),0);
    assert.equal(await detail(lamA3).locator('[data-finish-qty]').count(),0);
    assert.equal(await currency(await choice(lamA3).locator('+ span [data-print-price]').textContent()),15000);
    assert.doesNotMatch(await choice(lamA3).locator('+ span [data-print-price]').textContent(), /lembar/);
    await button('Tutup konfigurasi').click();
  }

  await open(ap150);
  // Keyboard navigation uses the browser's native radio group.
  await choice(lamA3).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await choice(lamTier.id).isChecked(),true);
  assert.equal(await choice(lamA3).isChecked(),false);
  const tierPanel = detail(lamTier.id);
  await tierPanel.locator('summary').click();
  assert.equal(await tierPanel.locator('tbody tr').count(),3);
  assert.match(await tierPanel.locator('tr[aria-current="true"]').innerText(),/Harga normal/);
  for (const [quantity, expected] of [[5,12000],[10,11000],[4,15000]]) {
    await totalInputs(dialog).fill(String(quantity));
    assert.equal(await rate(lamTier.id),expected);
    assert.equal(await price(),quantity * (ap150.price + expected));
    assert.match(await tierPanel.locator('tr[aria-current="true"]').innerText(),/Berlaku/);
  }
  await dialog.locator('label:has(input[data-print-no-finish])').click();
  assert.equal(await choice(lamTier.id).isChecked(),false);
  assert.equal(await price(),4 * ap150.price);
  await select(lamTier.id);
  await totalInputs(dialog).fill('10');
  const preview = await price();
  const quote = await add();
  assert.equal(quote.items[0].subtotal,preview);
  assert.deepEqual(quote.items[0].finishing.map(({id,units,unitPrice,subtotal})=>[id,units,unitPrice,subtotal]),
    [[lamTier.id,10,11000,110000]]);

  await open(noFinish);
  assert.equal(await dialog.locator('[data-print-finish-group]').count(),0);
  await button('Tutup konfigurasi').click();

  await open(legacy);
  assert.equal(await dialog.locator('.configurator-body #quantity').count(), 0);
  assert.equal(await dialog.locator('.sticky-quantity-footer #quantity').count(), 1);
  assert.deepEqual(await dialog.locator('.config-step').allTextContents(), ['1', '2']);
  assert.deepEqual(await dialog.locator('.config-section h3').allTextContents(), ['1FINISHING']);
  assert.equal(await dialog.locator('#design-enabled').isChecked(), false);
  await select(legacyFee.id);
  assert.equal(await choice(legacyFee.id).getAttribute('type'),'checkbox');
  await detail(legacyFee.id).locator('[data-finish-qty]').fill('3');
  await totalInputs(dialog).fill('2');
  assert.equal(await price(),23500);
  const legacyQuote = await add();
  assert.deepEqual(legacyQuote.items[1].finishing.map(({id,units,unitsPerProduct})=>[id,units,unitsPerProduct]),[[legacyFee.id,3,undefined]]);
});

test('Outdoor dan Large Format menjaga pilihan kaidah khusus, jumlah manual, dan hasil ukuran', browserTest, async t => {
  const {owner,page,dialog,choice,select,detail,login,open,button,rate,price,add} = await startPos(t);
  const {products,finishings} = await owner.ok('/api/bootstrap?view=master');
  const banner = products.find(p=>p.id==='fl-280-glossy'), lf = products.find(p=>p.id==='lf-sticker-matte');
  const extra = 'fin-out-extra', trim = 'fin-out-cut', seam = 'fin-out-seaming', eyelet = 'fin-out-eyelet';
  const kiss = 'fin-lf-kiss', manual = 'fin-lf-manual';
  // A free production quantity still uses the manual UI.
  const free = await owner.ok('/api/finishings','POST',{
    name:'Tanda Registrasi Uji',code:'QA-FIN-FREE',type:'FINISHING',rule:'point',quantitySource:'manual',categories:['Outdoor'],price:0,
    priceTiers:[{min:5,max:null,price:0}]
  });
  await owner.ok('/api/products/'+banner.id,'PUT',{...banner,finishingIds:[...banner.finishingIds,free.id]});
  await login();
  await open(banner);
  await dialog.locator('#image-width').fill('100');
  await dialog.locator('#image-length').fill('120');
  await select(trim);
  assert.equal(await choice(trim).getAttribute('type'),'radio');
  await dialog.locator('#allowance').fill('5');
  assert.equal(await choice(extra).isChecked(),true);
  assert.equal(await choice(trim).isChecked(),false);
  await select(trim);
  assert.equal(await dialog.locator('#allowance').inputValue(),'0');
  assert.equal(await choice(extra).isChecked(),false);
  await select(seam);
  await select(eyelet);
  assert.equal(await choice(seam).getAttribute('type'),'checkbox');
  assert.equal(await choice(seam).isChecked(),true);
  assert.equal(await choice(eyelet).isChecked(),true);
  await button('Tanpa Finishing').click();
  assert.equal(await choice(seam).isChecked(),false);
  assert.equal(await choice(eyelet).isChecked(),false);
  assert.equal(await button('Tanpa Finishing').getAttribute('aria-pressed'),'true');
  await select(seam);
  await select(eyelet);
  await select(free.id);
  assert.equal(await detail(free.id).locator('.wholesale-prices,[data-print-subtotal]').count(),0);
  assert.equal(await choice(free.id).locator('+ span [data-print-price]').isVisible(),false);
  await detail(free.id).locator('[data-finish-qty]').fill('5');
  await detail(seam).locator('[data-finish-qty]').fill('5.25');
  await detail(seam).getByRole('button',{name:'Catatan Seaming Lem',exact:true}).click();
  await detail(seam).locator('[data-finish-note]').fill('Lem sisi atas');
  const eyeletInput = detail(eyelet).locator('[data-finish-qty]');
  await eyeletInput.fill('2.5');
  assert.equal(await dialog.locator('#add-item').isDisabled(),true);
  await eyeletInput.fill('4');
  await detail(eyelet).locator('[data-print-step="1"]').click();
  assert.equal(await eyeletInput.inputValue(),'5');
  await totalInputs(dialog).fill('2');
  assert.equal(await rate(seam),finishings.find(f=>f.id===seam).price);
  assert.equal(currency(await detail(seam).locator('[data-print-subtotal]').textContent()),26250);

  await page.setViewportSize({width:390,height:840});
  assert.equal(await detail(seam).locator('.print-finish-units').evaluate(node=>node.scrollWidth <= node.clientWidth),true);
  const bannerPreview = await price();
  const bannerQuote = await add();
  assert.equal(bannerQuote.items[0].subtotal,bannerPreview);
  assert.deepEqual(bannerQuote.items[0].finishing.find(f=>f.id===seam),{
    id:seam,name:'Seaming Lem',rule:'perimeter',quantitySource:'manual',units:10.5,unitsPerProduct:5.25,unitPrice:2500,subtotal:26250,note:'Lem sisi atas'
  });
  assert.equal(bannerQuote.items[0].finishing.find(f=>f.id===free.id).units,10);
  await page.getByRole('button',{name:`Edit ${banner.name}`,exact:true}).click();
  assert.equal(await choice(seam).isChecked(),true);
  assert.equal(await detail(seam).locator('[data-finish-qty]').inputValue(),'5.25');
  assert.equal(await detail(seam).locator('[data-finish-note]').inputValue(),'Lem sisi atas');
  await button('Tutup konfigurasi').click();

  await page.setViewportSize({width:1440,height:960});
  await open(lf);
  await dialog.locator('#image-width').fill('100');
  await dialog.locator('#image-length').fill('123');
  await totalInputs(dialog).fill('2');
  await select(kiss);
  assert.equal(await detail(kiss).locator('[data-finish-qty]').count(),0);
  assert.match(await detail(kiss).locator('[data-print-calculated]').innerText(),/2,46 m²/);
  await dialog.locator('#image-length').fill('150');
  assert.equal(await detail(kiss).locator('[data-print-calculated]').innerText(),'3 m²');
  await select(manual);
  assert.equal(await choice(kiss).isChecked(),false);
  assert.equal(await detail(manual).locator('[data-finish-qty]').inputValue(),'1');
  await detail(manual).locator('[data-finish-qty]').fill('1.25');
  const lfPreview = await price();
  const lfQuote = await add();
  assert.equal(lfQuote.items[1].subtotal,lfPreview);
  assert.deepEqual(lfQuote.items[1].finishing.map(({id,units,subtotal})=>[id,units,subtotal]),[[manual,2.5,112500]]);
});

test('Edit Pesanan memulihkan beberapa Laminating lama dan menjaga snapshot cetak hingga pengguna memilih pengganti', browserTest, async t => {
  const {owner,page,dialog,choice,detail,login,button,add,select,price} = await startPos(t);
  const product = await owner.ok('/api/products','POST',{
    ...baseProduct,name:'Cetak Edit Finishing Uji',sku:'QA-FIN-DRAFT',finishingIds:[lamA3,lamA4],
    materialSources:[{materialId:'mat-art150',quantity:1}]
  });
  const stock = await owner.ok('/api/stock-balances');
  const order = await owner.ok('/api/orders','POST',{customerName:'Pelanggan Uji',phone:'0812345678',items:[{
    productId:product.id,quantity:2,finishing:[{id:lamA3,units:2,note:'Depan'},{id:lamA4,units:1,note:'Belakang'}]
  }]});
  const item = order.items[0];
  assert.equal(item.materials.find(material=>material.materialId==='mat-art150').units,2);
  await login();
  await page.locator('[data-view="order-history"]').click();
  await page.locator(`[data-history-order="${order.id}"]`).click();
  await page.getByRole('button',{name:'Edit Pesanan',exact:true}).click();
  const editItem = () => page.getByRole('button',{name:`Edit ${product.name}`,exact:true}).click();
  await editItem();
  const keep = dialog.getByRole('radio',{name:/Pertahankan pilihan tersimpan/});
  assert.equal(await keep.isChecked(),true);
  assert.equal(await choice(lamA3).isChecked(),false);
  assert.equal(await choice(lamA4).isChecked(),false);
  assert.equal(await detail(lamA3).locator('[data-finish-note]').inputValue(),'Depan');
  assert.equal(await detail(lamA4).locator('[data-finish-note]').inputValue(),'Belakang');
  assert.equal(await price(),order.total);

  const quoted = await add();
  assert.deepEqual(quoted.items[0].finishing,item.finishing);
  await editItem();
  await select(lamA4);
  assert.equal(await keep.isChecked(),false);
  assert.equal(await detail(lamA3).isVisible(),false);
  assert.equal(await detail(lamA4).isVisible(),true);
  const changed = await add();
  assert.deepEqual(changed.items[0].finishing.map(finish=>finish.id),[lamA4]);

  const unchanged = await owner.ok('/api/order-history/'+order.id);
  assert.deepEqual(unchanged.items[0].finishing,item.finishing);
  assert.match(invoiceReceiptHtml(unchanged),/Laminating A3[\s\S]*Depan/);
  assert.match(workOrderHtml(unchanged),/Laminating A4[\s\S]*Belakang/);
  const [response] = await Promise.all([
    page.waitForResponse(res=>new URL(res.url()).pathname===`/api/orders/${order.id}` && res.request().method()==='PUT'),
    page.getByRole('button',{name:'Simpan Perubahan Draft',exact:true}).click()
  ]);
  const saved = await response.json();
  assert.ok(response.ok(),JSON.stringify(saved));
  assert.deepEqual(saved.items[0].finishing.map(finish=>finish.id),[lamA4]);
  assert.deepEqual(saved.items[0].materials,item.materials);
  assert.deepEqual((await owner.ok('/api/stock-balances')).inventory,stock.inventory);
});
