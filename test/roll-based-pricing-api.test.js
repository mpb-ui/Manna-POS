import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { printDocumentData } from '../lib/print-document.js';
import { RECEIPT_LAYOUT } from '../public/receipt-item.js';
import { FL280_ROLL_CALCULATION_VERSION } from '../public/outdoor-sizing.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const pricingInput = {
  productId:'fl-280-glossy',imageWidthCm:460,imageLengthCm:246,allowanceCm:5,quantity:1
};

async function oldOrdersFixture(t) {
  const directory = await mkdtemp(join(tmpdir(),'manna-capped-roll-fixture-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const module = join(directory,'old-roll-orders.mjs');
  const source = path => JSON.stringify(new URL(path,import.meta.url).href);
  await writeFile(module,`
    import { Store } from ${source('../lib/store.js')};
    import { calculateLine } from ${source('../lib/domain.js')};
    import { workflowSnapshot } from ${source('../lib/order-assistance.js')};
    import { initializeOrderItems } from ${source('../public/item-workflow.js')};
    const init = Store.prototype.init;
    Store.prototype.init = async function () {
      await init.call(this);
      const state = await this.read();
      const product = state.products.find(row => row.id === 'fl-280-glossy');
      const current = calculateLine(product, ${JSON.stringify(pricingInput)});
      const legacy = { ...current, rollCalculationVersion:2, billedLength:3,
        rollPlacement:{...current.rollPlacement,billedLength:3,billingUnits:9},
        baseTotal:270000,subtotal:270000,displaySize:'3 × 3 m · 1 Lembar' };
      await this.mutate(state => {
        const at = new Date().toISOString();
        for (const [id, confirmed] of [['roll-old-draft', false], ['roll-old-invoice', true]]) {
          const order = {
            id, code:confirmed ? 'INV-FIXTURE-001' : 'INV-FIXTURE-002',
            status:'MENUNGGU_PEMBAYARAN', statusEnteredAt:at, createdAt:at, updatedAt:at,
            customerName:'Uji Roll', phone:'081200000024', deadline:null, createdById:'roll-fixture-owner',
            total:270000, paidAmount:0, paymentConfirmed:false, confirmed, confirmedAt:confirmed ? at : null,
            payments:[], timeline:[], items:workflowSnapshot([legacy], state.products, state.machines)
          };
          initializeOrderItems(order);
          state.orders.push(order);
        }
      });
    };
  `);
  return module;
}

test('roll quote, checkout, historical receipt and stale draft use authoritative pricing', async t => {
  const base = await startStockTestServer(t,{modules:[await oldOrdersFixture(t)]});
  const owner = await stockTestLogin(base);
  const stale = {...pricingInput,rollCalculationVersion:2,width:2,length:3,billedLength:3,
    capacityCm:220,rollPlacement:{billedLength:3,nominalWidth:2},unitPrice:30_000,previewTotal:270_000};
  const quote = await owner.ok('/api/orders/check','POST',{items:[stale],includeItems:true,includeRevision:true});
  assert.deepEqual([quote.total,quote.items[0].rollCalculationVersion,quote.items[0].billedLength,
    quote.items[0].rollPlacement.capacityCm],[450_000,FL280_ROLL_CALCULATION_VERSION,5,320]);
  const zeroGeometry = await owner.request('/api/orders/check','POST',{items:[{...stale,imageLengthCm:null,imageWidthCm:null}]});
  assert.equal(zeroGeometry.status,400);
  const data = {customerName:'Uji Roll',phone:'081200000024',cartGuard:true};
  const rejected = await owner.request('/api/orders','POST',{...data,items:[stale]});
  assert.equal(rejected.status,409);
  assert.equal(rejected.body.code,'PRICE_CHANGED');
  const current = {...pricingInput,previewTotal:quote.total,unitPrice:quote.items[0].unitPrice,reviewKey:quote.items[0].reviewKey};
  const order = await owner.ok('/api/orders','POST',{...data,items:[current],confirmed:true});
  assert.equal(order.total,450_000);
  assert.equal(order.items[0].rollPlacement.usedArea,15.04);
  const document = printDocumentData(order,'invoice',undefined,[],RECEIPT_LAYOUT);
  assert.equal(document.items[0].unitPrice,'450.000');
  assert.match(document.rows.find(row=>row.label==='Grand Total').value,/450\.000/);
  const work = printDocumentData(order,'work-order');
  assert.match(work.items[0].details.join(' '),/460 × 246 cm.*256 × 470 cm.*320 cm/);
  assert.equal(work.items[0].subtotal,undefined);

  const oldId = 'roll-old-invoice';
  const historical = await owner.ok(`/api/order-history/${oldId}`);
  assert.equal(printDocumentData(historical,'invoice',undefined,[],RECEIPT_LAYOUT).items[0].unitPrice,'270.000');
  const repeat = await owner.ok(`/api/orders/${oldId}/repeat`,'POST',{});
  assert.deepEqual([repeat.total,repeat.items[0].billedLength,repeat.inputs[0].allowanceCm],[450_000,5,5]);
  assert.deepEqual(await owner.ok(`/api/order-history/${oldId}`),historical);
  const issuedPayment = await owner.ok(`/api/orders/${oldId}/payments`,'POST',{method:'TUNAI',amount:270_000});
  assert.deepEqual([issuedPayment.total,issuedPayment.paidAmount],[270_000,270_000]);

  const draftId = 'roll-old-draft';
  const draft = await owner.ok(`/api/order-history/${draftId}`);
  const update = {...stale,itemId:draft.items[0].itemId};
  const unpaid = await owner.request(`/api/orders/${draftId}/payments`,'POST',{method:'TUNAI',amount:270_000});
  assert.equal(unpaid.status,409);
  assert.equal(unpaid.body.code,'PRICE_CHANGED');
  const same = await owner.request(`/api/orders/${draftId}`,'PUT',{...data,items:[update]});
  assert.equal(same.status,409);
  assert.equal(same.body.code,'PRICE_CHANGED');
  assert.deepEqual(await owner.ok(`/api/order-history/${draftId}`),draft);
  const review = await owner.ok('/api/orders/check','POST',{editingOrderId:draftId,review:true,items:[update]});
  assert.equal(review.total,450_000);
  assert.deepEqual(review.invalid,[]);
  const reviewed = {...current,itemId:update.itemId,reviewKey:review.items[0].reviewKey};
  const saved = await owner.ok(`/api/orders/${draftId}`,'PUT',{...data,items:[reviewed]});
  assert.equal(saved.total,450_000);
  assert.equal(saved.items[0].itemId,update.itemId);
  assert.deepEqual([saved.items[0].imageWidthCm,saved.items[0].imageLengthCm,saved.items[0].allowanceCm],[460,246,5]);
  const paid = await owner.ok(`/api/orders/${draftId}/payments`,'POST',{method:'TUNAI',amount:450_000});
  assert.deepEqual([paid.total,paid.paidAmount],[450_000,450_000]);
});


const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const screenshots = process.env.TEST_ROLL_PRICING_SCREENSHOTS;
const money = value => 'Rp' + Number(value).toLocaleString('id-ID');
const compact = value => value.replace(/\s/g,'');

test('POS roll prices, sticky footer, cart edit and draft review agree with the API on desktop and mobile', {
  skip:!executablePath, timeout:90_000
}, async t => {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const base = await startStockTestServer(t,{modules:[await oldOrdersFixture(t)],databaseUrl:process.env.TEST_ROLL_PRICING_DATABASE_URL || ''});
  const owner = await stockTestLogin(base);
  await owner.ok('/api/briefing/open','POST',{});
  const { products } = await owner.ok('/api/bootstrap?view=pos');
  const browser = await chromium.launch({executablePath,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  t.after(() => browser.close());
  if (screenshots) await mkdir(screenshots,{recursive:true});
  const cases = [
    ['fl-280-glossy',460,246,5,320,450_000],
    ['fl-380-matte',460,246,5,320,825_000],
    ['fl-410-glossy',460,246,5,0,null],
    ['fl-440-matte',460,246,5,320,975_000],
    ['nb-backlite-510',460,246,5,320,675_000],
    ['cloth-banner',460,246,5,0,null],
    ['cloth-banner',100,460,0,100,375_000],
    ['poster-albatros',80,460,0,90,621_000],
    ['poster-luster',80,460,0,90,745_200],
    ['poster-canvas',80,460,0,125,1_932_000],
    ['lf-sticker-matte',80,460,0,105,759_000],
    ['lf-sticker-white-glossy',80,460,0,102,759_000],
    ['lf-sticker-transparent',80,460,0,152,1_138_500]
  ];
  for (const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:width===1440 ? 1120 : 844},reducedMotion:'reduce'});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base);
    await page.locator('#login-username').fill('admin');
    await page.locator('#login-pin').fill('4321');
    await page.getByRole('button',{name:'Masuk',exact:true}).click();
    const dialog = page.locator('.product-config-dialog[open]');
    const total = dialog.locator('#item-price');
    const add = dialog.locator('#add-item');
    const plan = dialog.locator('[data-roll-plan]');
    const selected = dialog.locator('[data-print-roll][aria-current="true"]');
    const search = page.locator('#product-search');
    const snap = async (target,name) => {
      if (screenshots) await target.screenshot({path:join(screenshots,`Manna-POS-${name}.png`),animations:'disabled'});
    };
    const close = () => dialog.getByRole('button',{name:'Tutup konfigurasi',exact:true}).click();
    for (const [id,imageWidthCm,imageLengthCm,allowanceCm,capacity,amount] of cases) {
      const product = products.find(row=>row.id===id);
      await search.fill(product.name);
      await page.locator(`[data-search-product="${id}"]`).click();
      await dialog.locator('#image-width').fill(String(imageWidthCm));
      await dialog.locator('#image-length').fill(String(imageLengthCm));
      if (await dialog.locator('#allowance').count()) await dialog.locator('#allowance').fill(String(allowanceCm));
      const request = {productId:id,imageWidthCm,imageLengthCm,allowanceCm,quantity:1};
      const reference = await owner.request('/api/orders/check','POST',{items:[request],includeItems:true});
      assert.equal(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth),true,`${id} at ${width}`);
      if (amount===null) {
        assert.equal(reference.status,400);
        assert.equal(await add.isDisabled(),true);
        assert.match(await dialog.locator('[data-roll-error]').textContent(),/tidak muat/);
        await close();
        continue;
      }
      const label = `${id} at ${width}`;
      assert.equal(reference.body.total,amount,label);
      assert.equal(compact(await total.textContent()),money(amount),label);
      assert.equal(await selected.textContent(),`${capacity} cm`,label);
      if (id!=='fl-280-glossy') {
        await close();
        continue;
      }
      assert.match(await dialog.locator('.configurator-title p').textContent(),/30\.000 \/m²/);
      assert.equal(compact(await dialog.locator('.wholesale-price-unit').textContent()),'/m²');
      await snap(dialog,width===1440 ? 'FL280-Konfigurator-Desktop' : 'FL280-Konfigurator-Mobile');
      await dialog.getByText('Detail perhitungan',{exact:true}).click();
      await plan.waitFor({state:'visible'});
      assert.match(compact(await plan.textContent()),/256×470cm.*5mtertagih.*90\.000\/mlari.*450\.000/);
      assert.match(await plan.textContent(),/Panjang dasar tagihan\s+4,6 m.*Luas tertagih\s+15 m².*Estimasi bahan\s+15,04 m²/s);
      assert.doesNotMatch(await plan.textContent(),/maksimum 3 m/i);
      const footer = dialog.locator('.sticky-quantity-footer');
      const footerBottom = (await footer.boundingBox()).y + (await footer.boundingBox()).height;
      assert(footerBottom <= page.viewportSize().height);
      if (width===1440) await snap(dialog,'FL280-Detail-Perhitungan');
      await dialog.locator('#quantity').fill('2');
      assert.equal(compact(await total.textContent()),'Rp900.000');
      const [posted] = await Promise.all([
        page.waitForResponse(response=>new URL(response.url()).pathname==='/api/orders/check'),add.click()
      ]);
      const quoted = await posted.json();
      assert.equal(quoted.items[0].billedLength,5);
      assert.equal(quoted.total,900_000);
      await dialog.waitFor({state:'hidden'});
      const edit = page.getByRole('button',{name:'Edit FL 280 Glossy',exact:true});
      const row = edit.locator('xpath=ancestor::article');
      assert.match(compact(await row.textContent()),/Rp900\.000/);
      if (width===1440) await snap(page,'FL280-Ringkasan-Pesanan');
      await edit.click();
      for (const [field,value] of [['#image-width','460'],['#image-length','246'],['#allowance','5'],['#quantity','2']]) {
        assert.equal(await dialog.locator(field).inputValue(),value);
      }
      assert.equal(compact(await total.textContent()),'Rp900.000');
      await close();
    }
    if (width===1440) {
      await page.locator('[data-view="order-history"]').click();
      await page.locator('[data-history-order="roll-old-draft"]').click();
      await page.getByRole('button',{name:'Detail',exact:true}).click();
      await page.locator('#edit-order').click();
      const review = page.getByRole('dialog',{name:'Perubahan Harga Produk'});
      await review.waitFor();
      assert.match(compact(await review.textContent()),/Rp270\.000→Rp450\.000/);
      await snap(review,'FL280-Review-Harga-Draft');
      await review.getByRole('button',{name:'Perbarui Harga'}).click();
      const line = page.locator('[data-cart-row]').filter({hasText:'FL 280 Glossy'});
      assert.match(compact(await line.textContent()),/Rp450\.000/);
      assert.equal((await owner.ok('/api/order-history/roll-old-draft')).total,270_000);
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
