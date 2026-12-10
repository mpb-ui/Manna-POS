import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../lib/store.js';
import { calculateLine, calculateOrder } from '../lib/domain.js';
import { receiptItemData } from '../public/receipt-item.js';
import { thermalItemData } from '../public/thermal-documents.js';
import { dtfLinePrice } from '../public/dtf-variants.js';
import { longId, shortId, shirtProducts, shirtLine, logoA4, regularMixed, xxlMixed, wholesaleTiers } from './helpers/dtf-wholesale-fixture.js';

const state = await new Store().read();
const short = state.products.find(row=>row.id===shortId);
const products = shirtProducts.map(id => ({
  ...state.products.find(row=>row.id===id),
  dtfPackages:short.dtfPackages, dtfWholesaleTiers:wholesaleTiers(short.dtfPackages),
  dtfSizeSurcharges:[{size:'XXL',amount:15_000}], wholesaleEnabled:true,
  dtfStockVariants:short.dtfStockVariants.map(row=>id===shortId ? row :
    {...row,materialId:'lp-'+row.materialId,sku:'LP-'+row.sku})
}));
const shirt = (quantity,color='Hitam',size='M') => ({color,size,quantity});
const totals = quote => quote.items.map(item=>item.subtotal);

for (const product of products) {
  test(`${product.name}: every threshold counts mixed variant and cart quantities, including XXL`,()=>{
    for (const [quantity,price] of [
      [1,120_000],[9,120_000],[10,110_000],[11,110_000],[24,110_000],[25,100_000],
      [26,100_000],[49,100_000],[50,95_000],[51,95_000],[100,95_000]
    ]) {
      const label = `${product.id} · ${quantity} pcs`;
      assert.equal(calculateLine(product,shirtLine(product.id,[shirt(quantity)])).unitPrice,price,label);
      const xxl = calculateLine(product,shirtLine(product.id,[shirt(quantity,'Hitam','XXL')]));
      assert.equal(xxl.subtotal,quantity*(price+15_000),label);
      if (quantity===1) continue;
      const part = Math.floor(quantity/2), rest = quantity-part;
      for (const second of [shirt(rest,'Putih','M'),shirt(rest,'Hitam','L'),shirt(rest,'Putih','XXL')]) {
        const first = shirt(part);
        const fee = second.size==='XXL' ? 15_000 : 0;
        const single = calculateLine(product,shirtLine(product.id,[first,second]));
        assert.equal(single.unitPrice,price,label);
        assert.deepEqual(single.shirtVariantSubtotals,[part*price,rest*(price+fee)],label);
        const split = calculateOrder([product],[
          shirtLine(product.id,[first],{productionNote:'Catatan A'}),
          shirtLine(product.id,[second],{productionNote:'Catatan B'})
        ]);
        assert.deepEqual(totals(split),single.shirtVariantSubtotals,label);
        assert.equal(split.total,single.subtotal,label);
      }
    }
  });

  test(`${product.name}: wholesale base and full size charges reconcile in receipts and stock snapshots`,()=>{
    const regular = calculateLine(product,shirtLine(product.id,regularMixed));
    assert.equal(regular.subtotal,2_500_000);
    assert.deepEqual(regular.shirtVariantSubtotals,[300_000,500_000,400_000,800_000,500_000]);
    const mixed = calculateLine(product,shirtLine(product.id,xxlMixed,{productionNote:'Letakkan logo di depan'}));
    assert.deepEqual([mixed.quantity,mixed.unitPrice,mixed.subtotal],[25,100_000,2_575_000]);
    assert.deepEqual(mixed.shirtVariantSubtotals,[1_000_000,1_000_000,575_000]);
    assert.deepEqual(mixed.materials.map(row=>[row.materialId,row.units]),xxlMixed.map(row=>[
      product.dtfStockVariants.find(variant=>variant.color===row.color && variant.size===row.size).materialId,row.quantity
    ]));
    const printed = receiptItemData(mixed);
    assert.equal(printed.unitPrice,'—');
    assert.equal(printed.productSubtotal,'2.575.000');
    assert.deepEqual(printed.details,[
      'Logo + A4','Hitam · M × 10 pcs · Rp1.000.000','Putih · L × 10 pcs · Rp1.000.000','Hitam · XXL × 5 pcs · Rp575.000'
    ]);
    assert.deepEqual(thermalItemData(mixed,{work:true}).details,[
      'Logo + A4','Hitam · M × 10 pcs','Putih · L × 10 pcs','Hitam · XXL × 5 pcs'
    ]);
    assert.equal(thermalItemData(mixed,{work:true}).note,'Letakkan logo di depan');
    const stale = {...mixed,shirtVariantSubtotals:[1_000_000,1_000_000,500_000]};
    assert.equal(receiptItemData(stale).productSubtotal,'2.575.000');
    assert.equal(receiptItemData(stale).details.at(-1),'Hitam · XXL × 5 pcs');
  });
}

test('only matching product and package lines reprice on add, edit, remove and switch',()=>{
  const a = shirtLine(shortId,[shirt(5),shirt(3,'Putih','L')],{productionNote:'Logo depan'});
  const b = shirtLine(shortId,[shirt(7,'Hitam','XL'),shirt(10,'Putih','XXL')],{productionNote:'Logo belakang'});
  assert.equal(calculateOrder(products,[a]).total,960_000);
  const after = calculateOrder(products,[a,b]);
  assert.deepEqual(totals(after),[800_000,1_850_000]);
  assert.equal(after.total,2_650_000);
  const changed = {...b,shirtVariants:[shirt(7,'Hitam','XL'),shirt(9,'Putih','XXL')]};
  assert.equal(calculateOrder(products,[a,changed]).total,2_775_000);
  const otherPack = shirtLine(shortId,[shirt(5,'Putih','XL')],{dtfPackageId:'logo-a3'});
  const long = shirtLine(longId,[shirt(10)]);
  const combined = calculateOrder(products,[a,b,otherPack,long]);
  assert.deepEqual(totals(combined),[800_000,1_850_000,675_000,1_100_000]);
  const switched = calculateOrder(products,[a,{...b,dtfPackageId:otherPack.dtfPackageId},otherPack,long]);
  assert.deepEqual(switched.items.map(row=>row.unitPrice),[120_000,125_000,125_000,110_000]);
  assert.equal(calculateOrder(products,[a,otherPack,long]).items[0].subtotal,960_000);
  assert.equal(calculateOrder(products,[a]).total,960_000,'new invoice has its own group');

  const first = shirtLine(shortId,[shirt(10)]);
  const edit = shirtLine(shortId,[shirt(20,'Putih','XXL')],{itemId:'line-B'});
  const tier = {min:40,max:49,prices:{[logoA4]:90_000}};
  const scoped = {...products[0],dtfWholesaleTiers:[products[0].dtfWholesaleTiers[0],
    {...products[0].dtfWholesaleTiers[1],max:39},tier,products[0].dtfWholesaleTiers[2]]};
  const quote = calculateOrder([scoped],[first,edit],[],[{...edit,quantity:15}]);
  assert.deepEqual(quote.items.map(item=>item.unitPrice),[100_000,100_000]);
});

test('disabled, missing package and gap tariffs fall back to regular retail with the configured surcharge',()=>{
  const product = products[0], pack = product.dtfPackages.find(pack=>pack.id===logoA4);
  for (const tiers of [[],[{min:25,max:30,prices:{logo:80_000}}],[{min:1,max:24,prices:{[logoA4]:90_000}}]]) {
    const p = {...product,dtfWholesaleTiers:tiers};
    const priced = dtfLinePrice(p,pack,xxlMixed,25);
    assert.equal(priced.wholesaleTier,null);
    assert.equal(priced.subtotal,3_075_000);
    assert.equal(calculateLine(p,shirtLine(p.id,xxlMixed)).subtotal,3_075_000);
  }
  const long = {...products[1],dtfSizeSurcharges:[{size:'XXL',amount:3500}]};
  assert.equal(calculateLine(long,shirtLine(longId,[shirt(25,'Hitam','XXL')])).subtotal,2_587_500);
  const legacy = {...product,dtfSizeSurcharges:undefined};
  assert.equal(calculateLine(legacy,shirtLine(shortId,[shirt(25,'Hitam','XXL')])).subtotal,2_875_000);
});

test('DTF checkout rejects invalid variants, packages and total arithmetic',()=>{
  const product = products[0], line = shirtLine(shortId,[shirt(1)]);
  assert.throws(()=>calculateLine(product,{...line,dtfPackageId:'missing'}),/paket sablon/);
  for (const quantity of [0,-1,1.2,Infinity,2**53]) {
    assert.throws(()=>calculateLine(product,shirtLine(shortId,[shirt(quantity)])),/jumlah kaos tidak valid/);
  }
  assert.throws(()=>calculateLine(product,shirtLine(shortId,[shirt(1,'Biru')])),/tidak valid/);
  assert.throws(()=>calculateLine(product,shirtLine(shortId,[shirt(1),shirt(1)])),/lebih dari sekali/);
  assert.throws(()=>calculateLine(product,shirtLine(shortId,Array.from({length:101},()=>shirt(1)))),/kombinasi/);
  const large = id => shirtLine(id,[shirt(50_000_000_000)]);
  assert.equal(calculateLine(product,large(shortId)).subtotal,4_750_000_000_000_000);
  assert.throws(()=>calculateOrder(products,[large(shortId),large(longId)]),/terlalu besar/);
});
