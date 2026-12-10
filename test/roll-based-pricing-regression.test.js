import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../lib/store.js';
import { calculateLine, calculateOrder } from '../lib/domain.js';
import { cartLineReviewKey, checkoutQuote } from '../lib/cart-review.js';
import { repeatQuote } from '../lib/order-assistance.js';
import { ROLE_PRESETS } from '../lib/access.js';
import { FL280_ROLL_CALCULATION_VERSION, PRINT_ROLL_VERSION, hasCappedFl280Snapshot, printRollCapacity } from '../public/outdoor-sizing.js';
import { currentRollCalculationVersion, rollPlacements, supportsOutdoorPlacement, supportsRollPlacement } from '../public/roll-placement.js';
import { candidateRollPrice } from '../public/product-pricing.js';
import { productPriceUnitLabel } from '../public/sale-units.js';

const state = await new Store().read();
const get = id => state.products.find(product => product.id === id);
const banner = get('fl-280-glossy');
const input = (imageWidthCm, imageLengthCm, allowanceCm = 0, quantity = 1) => ({
  imageWidthCm, imageLengthCm, allowanceCm, quantity, finishing:[]
});
const FL280_CASES = [
  [100,100,0,30_000], [150,150,0,90_000], [150,150,5,90_000], [150,150,6,120_000],
  [300,200,0,180_000], [300,200,5,180_000],
  [310,310,0,270_000], [310,310,5,270_000], [310,310,6,null],
  [350,250,5,315_000], [400,250,5,360_000], [460,246,5,450_000], [246,460,5,450_000],
  [500,250,5,450_000], [600,300,5,540_000], [1000,300,5,900_000],
  [2000,300,5,1_800_000], [5000,300,5,4_500_000], [350,350,0,null],
  [315,315,0,270_000], [315,315,2.5,270_000], [315,315,3,null], [320,320,0,270_000],
  [320.01,310,0,315_000], [310.01,310,5,315_000], [300,305,5.01,315_000]
];

test('FL 280 charges actual long jobs and limits the square tolerance to a fitting footprint', () => {
  for (const [width,length,allowance,expected] of FL280_CASES) {
    const price = () => calculateLine(banner,input(width,length,allowance)).baseTotal;
    const label = `${width} × ${length} + ${allowance} cm`;
    if (expected === null) assert.throws(price,/tidak muat/,label);
    else assert.equal(price(),expected,label);
  }
  const p = calculateLine(banner,input(460,246,5));
  assert.deepEqual([
    p.rollPlacement.rotated, p.rollPlacement.capacityCm, p.width, p.rollPlacement.imageAcrossCm,
    p.rollPlacement.imageAlongCm, p.rollPlacement.acrossCm, p.rollPlacement.alongCm,
    p.actualLength, p.billedLength, p.rollPlacement.billingUnits, p.rollPlacement.usedArea
  ], [true,320,3,246,460,256,470,4.6,5,15,15.04]);
  for (const quantity of [1,2,3,10]) assert.equal(calculateLine(banner,input(460,246,5,quantity)).baseTotal,450_000*quantity);
  const paidAllowance = calculateLine(banner,input(460,246,6));
  assert.deepEqual([paidAllowance.rollPlacement.acrossCm,paidAllowance.rollPlacement.alongCm,paidAllowance.actualLength,
    paidAllowance.billedLength,paidAllowance.baseTotal], [258,472,4.72,5,450_000]);
});

test('Outdoor cross-product audit uses the configured selling unit and capacity', () => {
  const cases = [
    ['fl-280-glossy',450_000], ['fl-380-matte',825_000], ['fl-410-glossy',null],
    ['fl-440-matte',975_000], ['nb-backlite-510',675_000], ['cloth-banner',null]
  ];
  for (const [id,expected] of cases) {
    const price = () => calculateLine(get(id),input(460,246,5)).baseTotal;
    if (expected === null) assert.throws(price,/tidak muat/,id);
    else assert.equal(price(),expected,id);
  }
  assert.equal(calculateLine(get('cloth-banner'),input(100,460)).baseTotal,375_000);
  assert.equal(calculateLine(get('fl-440-matte'),input(250,460)).baseTotal,975_000);
  assert.equal(productPriceUnitLabel({...banner,unitLabel:'/m lari'}),'/m²');
  assert.equal(productPriceUnitLabel({...get('nb-backlite-510'),unitLabel:'/m²'}),'/m lari');
});

test('checkout rejects a roll order whose combined total exceeds safe Rupiah arithmetic', () => {
  const line = {productId:banner.id,...input(460,246,5,15_000_000_000)};
  assert.equal(calculateLine(banner,line).subtotal,6_750_000_000_000_000);
  assert.throws(()=>calculateOrder([banner],[line,line]),/terlalu besar/);
});

test('LF long jobs bill the nominal width with their configured 10 cm increment', () => {
  for (const [id,capacity,area,price] of [
    ['poster-albatros',90,4.14,621_000], ['poster-luster',90,4.14,745_200], ['poster-canvas',125,5.52,1_932_000],
    ['lf-sticker-white-glossy',102,4.6,759_000], ['lf-sticker-matte',105,4.6,759_000],
    ['lf-sticker-transparent',152,6.9,1_138_500]
  ]) {
    const line = calculateLine(get(id),input(80,460));
    assert.deepEqual([line.rollPlacement.capacityCm,line.rollPlacement.billingUnits,line.baseTotal],[capacity,area,price],id);
  }
  const albatros = get('poster-albatros');
  assert.equal(calculateLine(albatros,input(1000,150)).rollPlacement.capacityCm,152);
  assert.throws(() => calculateLine(albatros,input(153,200)),/tidak muat/);
  for (const [length,billed] of [[99,1],[100,1],[101,1.1],[120,1.2],[121,1.3],[460,4.6],[461,4.7]]) {
    assert.equal(calculateLine(albatros,input(80,length)).billedLength,billed);
  }
  for (const [length,billed] of [[99,1],[100,1],[101,1.5],[150,1.5],[151,2],[300,3],[301,3.5],[460,5],[500,5],[501,5.5]]) {
    const placement = rollPlacements(get('fl-440-matte'),input(250,length)).find(candidate=>!candidate.rotated);
    assert.equal(placement.billedLength,billed);
  }
});

const customOutdoor = {...get('cloth-banner'),id:'configured-outdoor',name:'Outdoor konfigurasi',billingIncrement:.25};
const customSticker = {...get('lf-sticker-white-glossy'),id:'configured-sticker',name:'LF Sticker konfigurasi',
  widths:[1.5],rollCapacities:{1.5:149},billingIncrement:.2};
const meterProducts = [...state.products.filter(supportsRollPlacement),customOutdoor,customSticker];

for (const product of meterProducts) {
  test(`roll matrix ${product.name}: capacity, rotation, allowance, quantity and input limits`, () => {
    const version = currentRollCalculationVersion(product);
    const capacities = product.widths.map(width=>printRollCapacity(product,width,version)).sort((a,b)=>a-b);
    const max = capacities.at(-1);
    for (const capacity of capacities) {
      for (const length of [500,1000,2000,5000]) for (const quantity of [1,2,5,10]) {
        const a = calculateLine(product,input(capacity,length,0,quantity));
        const b = calculateLine(product,input(length,capacity,0,quantity));
        assert.equal(a.rollPlacement.capacityCm,capacity);
        assert.equal(a.billedLength,length/100);
        const units = product.priceBasis === 'sqm' ? a.width*a.billedLength : a.billedLength;
        assert.equal(a.baseTotal,Math.round(units*product.price*quantity));
        assert.deepEqual([b.baseTotal,b.billedLength,b.rollPlacement.usedArea],[a.baseTotal,a.billedLength,a.rollPlacement.usedArea]);
        assert.equal(b.rollPlacement.rotated,true);
      }
      const next = capacities.find(value=>value>capacity);
      if (next) assert.equal(calculateLine(product,input(capacity+.01,500)).rollPlacement.capacityCm,next);
    }
    assert.throws(()=>calculateLine(product,input(max+.01,500)),/tidak muat/);
    for (const [width,length] of [[.01,1],[50.5,50.5],[80.15,460.01]]) {
      for (const allowance of [0,3,5,5.01,6,10]) {
        const first = calculateLine(product,input(width,length,allowance));
        const second = calculateLine(product,input(length,width,allowance));
        const placement = first.rollPlacement;
        const makesAllowance = supportsOutdoorPlacement(product) ? allowance : 0;
        assert.equal(placement.acrossCm<=placement.capacityCm,true);
        assert.equal(first.allowanceCm,makesAllowance);
        assert.equal(first.baseTotal,second.baseTotal);
        assert.equal(first.baseTotal>=0,true);
      }
    }
    for (const dimensions of [[0,100],[-10,100],[100,NaN],[Infinity,100],[100,Infinity]]) {
      assert.throws(()=>calculateLine(product,input(...dimensions)),/Ukuran/);
    }
    for (const quantity of [-1,0,1.5,Infinity,2**53]) {
      assert.throws(()=>calculateLine(product,input(80,100,0,quantity)),/Jumlah/);
    }
    assert.throws(()=>calculateLine(product,input(80,1e100)),/terlalu besar/);
  });
}

test('wholesale remains per original sheet for FL 280 and invoice-aggregated for configured Luster', () => {
  const product = {...banner, wholesaleEnabled:true, wholesaleBasis:'quantity',
    priceTiers:[{min:10,max:10,price:25_000}], discount:{enabled:true,type:'percent',value:10}};
  const under = calculateLine(product,input(200,499.99,0,10));
  const at = calculateLine(product,input(200,500,0,1));
  const largeInput = input(460,246,5,2);
  const large = calculateLine(product,largeInput);
  assert.deepEqual([under.wholesaleQuantity,under.unitPrice,at.wholesaleQuantity,at.unitPrice,
    large.wholesaleQuantity,large.unitPrice,large.baseTotal], [9.9998,27_000,10,22_500,11.316,22_500,675_000]);
  assert.equal(candidateRollPrice(product,large,large.rollPlacement),large.baseTotal);
  const small = {...input(200,300,0,10),productId:product.id};
  assert.deepEqual(calculateOrder([product],[small,small]).items.map(line=>line.wholesaleQuantity),[6,6]);
  for (const id of ['poster-albatros','lf-sticker-matte']) {
    const line = calculateLine(get(id),input(80,460,0,2));
    assert.equal(line.wholesaleQuantity,3.68);
  }
  const luster = {...get('poster-luster'),wholesaleEnabled:true,wholesaleBasis:'area',
    priceTiers:[{min:8,max:null,price:150_000}],hasMaterialVariants:true,
    materialVariants:[{id:'one',label:'One'},{id:'two',label:'Two'}]};
  const line = {...input(80,460),productId:luster.id,materialVariantId:'one'};
  const quote = calculateOrder([luster],[line,line]);
  assert.equal(quote.total,1_242_000);
  assert.equal(quote.items[0].wholesaleQuantity,8.28);
  const otherVariants = calculateOrder([luster],[line,{...line,materialVariantId:'two'}]);
  assert.equal(otherVariants.total,1_490_400);
  assert.equal(otherVariants.items[0].wholesaleQuantity,4.14);
});

test('new FL 280 quotes own the calculation version, draft review and Repeat Order use current prices', () => {
  const item = { productId:banner.id, ...input(460,246,5) };
  const [current] = calculateOrder([banner],[item]).items;
  assert.equal(current.rollCalculationVersion,FL280_ROLL_CALCULATION_VERSION);
  for (const version of [undefined,0,1,2,3,4,999]) {
    const line = calculateLine(banner,{...item,rollCalculationVersion:version,width:1,length:3,billedLength:3,
      rollPlacement:{nominalWidth:1,capacityCm:100},unitPrice:1,baseTotal:1});
    assert.equal(line.baseTotal,450_000);
    assert.equal(line.rollCalculationVersion,FL280_ROLL_CALCULATION_VERSION);
  }
  assert.throws(()=>calculateLine(banner,{productId:banner.id,width:3,length:3,quantity:1,rollPlacement:{billedLength:3}}),/Ukuran/);
  assert.equal(calculateLine(banner,{width:3,length:4.6,quantity:1}).baseTotal,450_000);
  const old = {...current,itemId:'legacy',rollCalculationVersion:PRINT_ROLL_VERSION,
    rollPlacement:{...current.rollPlacement,billedLength:3,billingUnits:9},billedLength:3,
    baseTotal:270_000,subtotal:270_000,displaySize:'3 × 3 m · 1 Lembar'};
  assert(hasCappedFl280Snapshot(old));
  const approved = calculateLine(banner,input(310,310,5));
  assert.equal(hasCappedFl280Snapshot({...approved,rollCalculationVersion:PRINT_ROLL_VERSION}),false);
  const source = {id:'legacy-order',code:'OLD',customerName:'Fixture',phone:'8988',total:270_000,items:[old]};
  const saved = structuredClone(source);
  const stale = {...item,itemId:old.itemId,previewTotal:old.subtotal,unitPrice:old.unitPrice,reviewKey:cartLineReviewKey(old)};
  assert.throws(()=>checkoutQuote(state,{items:[stale],cartGuard:true},[old]),{code:'PRICE_CHANGED'});
  assert.throws(()=>checkoutQuote(state,{items:[stale]},[old]),{code:'PRICE_CHANGED'});
  const reviewed = {...current,itemId:old.itemId,previewTotal:current.subtotal,reviewKey:cartLineReviewKey(current)};
  assert.equal(checkoutQuote(state,{items:[reviewed],cartGuard:true},[old]).total,450_000);
  const cashier = {id:'cashier',role:'CASHIER',permissions:ROLE_PRESETS.CASHIER.permissions};
  const repeated = repeatQuote(state,source,cashier);
  assert.equal(repeated.total,450_000);
  assert.deepEqual([repeated.items[0].imageWidthCm,repeated.items[0].imageLengthCm,repeated.items[0].allowanceCm],[460,246,5]);
  assert.deepEqual(source,saved);
});

test('meteran correction preserves material units and the existing manual finishing and design basis', () => {
  const product = {...banner,productEditorVersion:1,baseCost:1000};
  const line = calculateLine(product,{...input(460,246,5,2),fileServiceId:'DESIGN_A',fileServiceQuantityPerProduct:1,
    finishing:[{id:'fin-out-seaming',unitsPerProduct:4},{id:'fin-out-eyelet',unitsPerProduct:4}]});
  assert.deepEqual([line.baseTotal,line.finishingTotal,line.fileServiceTotal,line.subtotal],[900_000,24_000,50_000,974_000]);
  assert.equal(line.stockConsumption,10);
  assert.equal(line.baseCostTotal,30_000);
  assert.equal(line.materials[0].units,31.5);
  const compact = calculateLine(product,input(310,310,5,2));
  assert.equal(compact.billedLength,3);
  assert.equal(compact.stockConsumption,7);
  assert.equal(compact.baseCostTotal,21_000);
});

test('template, LF A1 and fixed Backlite variants keep their configured price', () => {
  const template = get('spanduk-template');
  const printed = calculateLine(template,{width:3,length:2,quantity:2,templateDesign:'SB-01'});
  assert.deepEqual([printed.baseTotal,printed.templateDesignTotal,printed.rollPlacement],[360_000,70_000,undefined]);
  for (const id of ['poster-albatros','poster-luster','lf-sticker-matte','poster-backlite-film']) {
    const p = get(id);
    for (const variant of p.fixedSizeVariants) {
      const line = calculateLine(p,{sizeVariantId:variant.id,quantity:2});
      assert.deepEqual([line.baseTotal,line.rollPlacement],[variant.price*2,undefined],variant.label);
    }
  }
});
