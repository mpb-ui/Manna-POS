import assert from 'node:assert/strict';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';
import { configureDtfWholesaleFixture, shortId, longId, shirtProducts, shirtLine, xxlMixed, logoA4 } from './helpers/dtf-wholesale-fixture.js';
import { printDocumentData } from '../lib/print-document.js';
import { RECEIPT_LAYOUT } from '../public/receipt-item.js';
import { invoiceReceiptHtml } from '../public/thermal-documents.js';

test('DTF keeps authoritative quotes, separate stock and historical amounts across checkout, draft and repeat',async t=>{
  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const products = await configureDtfWholesaleFixture(owner);
  await owner.ok('/api/users','POST',{username:'dtf-grosir-qa',name:'Kasir Uji',role:'CASHIER',pin:'8523',briefingProfile:'none'});
  const cashier = await stockTestLogin(base,'dtf-grosir-qa','8523');
  const { products:cashierProducts } = await cashier.ok('/api/bootstrap?view=pos');
  for (const id of shirtProducts) {
    const p = cashierProducts.find(row=>row.id===id);
    assert.deepEqual(p.dtfWholesaleTiers,products[id].dtfWholesaleTiers);
    assert.deepEqual(p.dtfSizeSurcharges,[{size:'XXL',amount:15_000}]);
    assert.equal(p.dtfPackages.some(pack=>Object.hasOwn(pack,'printCost')),false);
  }
  const input = {customerName:'Pelanggan Uji DTF',phone:'081200000042',cartGuard:true};
  const quote = (items,extra={}) => cashier.ok('/api/orders/check','POST',{items,includeItems:true,includeRevision:true,...extra});
  const pricedInput = (line, priced) => ({...line,previewTotal:priced.subtotal,unitPrice:priced.unitPrice,reviewKey:priced.reviewKey});
  const shirt = (quantity,color='Hitam',size='M')=>({color,size,quantity});
  const crafted = shirtLine(shortId,xxlMixed,{unitPrice:1,packageQuantity:900,wholesaleTier:{min:1},sizeCharges:[],
    subtotal:1,baseTotal:1,shirtVariantSubtotals:[1,1,1]});
  const reference = await quote([crafted]);
  assert.equal(reference.total,2_575_000);
  assert.equal(reference.items[0].unitPrice,100_000);
  assert.equal(reference.items[0].baseCostTotal,undefined);
  assert.deepEqual(reference.items[0].shirtVariantSubtotals,[1_000_000,1_000_000,575_000]);
  const mixed = await quote([
    shirtLine(shortId,[shirt(15)]), shirtLine(shortId,[shirt(5)],{dtfPackageId:'logo-a3'}),
    shirtLine(longId,[shirt(10)])
  ]);
  assert.deepEqual(mixed.items.map(row=>row.unitPrice),[110_000,135_000,110_000]);

  const invalid = await cashier.request('/api/orders/check','POST',{items:[{...crafted,dtfPackageId:'obsolete'}]});
  assert.equal(invalid.status,400);
  const full = await cashier.request('/api/orders','POST',{
    ...input, items:[{...crafted,previewTotal:1}]
  });
  assert.deepEqual([full.status,full.body.code],[409,'PRICE_CHANGED']);
  const oversized = shirtLine(shortId,[shirt(151)]);
  const tooMany = await quote([oversized]);
  assert.equal(tooMany.stock.shortages[0].available,150);
  assert.equal((await cashier.request('/api/orders','POST',{
    ...input,items:[pricedInput(oversized,tooMany.items[0])]
  })).status,409);

  const before = await owner.ok('/api/bootstrap?view=stock');
  const order = await cashier.ok('/api/orders','POST',{
    ...input,confirmed:true, items:[pricedInput(crafted,reference.items[0])]
  });
  assert.equal(order.total,2_575_000);
  const paid = await cashier.ok(`/api/orders/${order.id}/payments`,'POST',{method:'TUNAI',amount:order.total});
  assert.equal(paid.paidAmount,order.total);
  const paidSnapshot = await owner.ok(`/api/order-history/${order.id}`);
  assert.equal(paidSnapshot.items[0].baseCostTotal,745_000);
  const { shirtStock } = await owner.ok('/api/pos/shirt-stock');
  for (const {color,size,quantity} of xxlMixed) {
    assert.equal(shirtStock.find(row=>row.productId===shortId && row.color===color && row.size===size).available,150-quantity);
    assert.equal(shirtStock.find(row=>row.productId===longId && row.color===color && row.size===size).available,150);
  }
  assert.deepEqual((await owner.ok('/api/bootstrap?view=stock')).inventory,before.inventory);

  const draftInput = [
    shirtLine(shortId,[shirt(10),shirt(10,'Putih','L'),shirt(4,'Hitam','XXL')],{productionNote:'Depan'}),
    shirtLine(shortId,[shirt(1,'Hitam','S')],{productionNote:'Belakang'})
  ];
  const draftQuote = await quote(draftInput);
  assert.deepEqual(draftQuote.items.map(item=>item.subtotal),[2_460_000,100_000]);
  const draft = await cashier.ok('/api/orders','POST',{...input,items:draftInput.map((line,i)=>pricedInput(line,draftQuote.items[i]))});
  const savedInputs = draftInput.map((line,i)=>({...pricedInput(line,draftQuote.items[i]),itemId:draft.items[i].itemId}));
  const currentProduct = products[shortId];
  await owner.ok('/api/products/'+shortId+'/dtf-packages','PUT',{
    packages:currentProduct.dtfPackages,wholesaleTiers:[],
    sizeSurcharges:[{size:'XXL',amount:17_000}]
  });
  const noTier = await quote([crafted]);
  assert.equal(noTier.total,3_085_000);
  const draftPath = `/api/orders/${draft.id}`;
  const staleDraft = await cashier.request(draftPath,'PUT',{...input,items:savedInputs});
  assert.deepEqual([staleDraft.status,staleDraft.body.code],[409,'PRICE_CHANGED']);
  assert.equal((await owner.ok(`/api/order-history/${draft.id}`)).total,2_560_000);
  const review = await quote(savedInputs,{editingOrderId:draft.id,review:true});
  assert.equal(review.total,3_068_000);
  const reviewed = await cashier.ok(draftPath,'PUT',{...input,items:savedInputs.map((line,i)=>pricedInput(line,review.items[i]))});
  assert.equal(reviewed.total,3_068_000);
  assert.deepEqual(reviewed.items.map(row=>row.itemId),draft.items.map(row=>row.itemId));
  assert.deepEqual(reviewed.items.map(row=>row.productionNote),['Depan','Belakang']);

  const repeat = await cashier.ok(`/api/orders/${order.id}/repeat`,'POST',{});
  assert.equal(repeat.total,3_085_000);
  assert.deepEqual(repeat.items[0].shirtVariantSubtotals,[1_200_000,1_200_000,685_000]);
  const history = await owner.ok(`/api/order-history/${order.id}`);
  assert.deepEqual(history,paidSnapshot);
  const document = printDocumentData(history,'invoice',undefined,[],RECEIPT_LAYOUT);
  const previousHelper = printDocumentData(history,'invoice');
  const work = printDocumentData(history,'work-order');
  assert.match(invoiceReceiptHtml(history),/Hitam · XXL × 5 pcs · Rp575\.000/);
  assert.match(document.items[0].details.at(-1),/575\.000/);
  assert.match(previousHelper.items[0].details.at(-1),/575\.000/);
  assert.doesNotMatch(work.items[0].details.join(' '),/Rp|575\.000/);
  assert.match(work.items[0].details.join(' '),/Logo \+ A4.*Hitam · XXL × 5 pcs/);

  const path = `/api/orders/${order.id}/items/${history.items[0].itemId}`;
  await owner.ok(path+'/design-pic','PATCH',{designPic:'Gema'});
  await owner.ok(path+'/project-status','PATCH',{status:'CETAK',expectedStatus:'DESAIN'});
  await owner.ok(path+'/project-status','PATCH',{status:'SELESAI',expectedStatus:'CETAK'});
  const stockAfter = await owner.ok('/api/bootstrap?view=stock');
  for (const row of history.items[0].materials) {
    const previous = before.inventory.find(item=>item.materialId===row.materialId);
    assert.equal(stockAfter.inventory.find(item=>item.materialId===row.materialId).quantity,previous.quantity-row.units);
  }
  assert.equal((await owner.ok(`/api/order-history/${order.id}`)).items[0].baseCostTotal,745_000);
});
