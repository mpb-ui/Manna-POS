import test from 'node:test';
import assert from 'node:assert/strict';
import { commitPhysicalStock, initializeStockState } from '../lib/physical-stock.js';
import { exchangeDefectiveGoods } from '../lib/goods-returns.js';
import { materialNeeds, stockReadiness, workflowSnapshot } from '../lib/order-assistance.js';
import { calculateLine } from '../lib/domain.js';
import { cloneFixtureRetail, assertFixtureStockLinks } from '../scripts/performance/fixture-stock.js';

const pen = {id:'pen',sku:'PEN',retailStockSku:'PEN',name:'Pen',productKind:'MERCHANDISE',baseCost:1000,saleUnit:'pcs'};
const inventory = {sku:'PEN',productId:'pen',productName:'Pen',quantity:50000,unit:'pcs',stockMethod:'UNIT',stockNeedsCount:false};
const orderFor = item => ({ id:'order-1',code:'INV-0001',status:'DIAMBIL',items:[item],stockCommitted:false });
const retailItem = () => ({itemId:'line-1',productId:pen.id,productName:'Pen',retailStockSku:'PEN',quantity:4,unitName:'pcs',stockTiming:'SALE',stockCommitted:false,status:'DIAMBIL'});
const exchange = (state, order, requestId='synthetic-01') => exchangeDefectiveGoods(state,order,{requestId,reason:'DEFECT',note:'Synthetic',defectReceived:true,replacementDelivered:true,lines:[{itemId:'line-1',quantity:1}]},{id:'synthetic-user',name:'Synthetic'});
const stateFor = (products, rows=[]) => ({materials:[],inventory:structuredClone(rows),products:structuredClone(products),stockMovements:[],orders:[],goodsReturns:[],nextGoodsReturnNumber:1});

test('fixture clones link distinct SKU/product identities; 400 paid cycles and returns reconcile exactly',()=>{
 const source = cloneFixtureRetail(pen,inventory,'00001');
 const state=stateFor([pen,source.product],[inventory,source.inventory]);
 assertFixtureStockLinks(state);
 initializeStockState(state);
 assertFixtureStockLinks(state);
 const start = state.inventory[0].quantity;
 for (let i=0;i<400;i++){
   const order = orderFor(retailItem()); order.id='order-'+i;
   commitPhysicalStock(state,order,{phase:'SALE'});
   exchange(state,order,'return-'+i);
   exchange(state,order,'return-'+i); // idempotent retry
 }
 assert.equal(state.inventory[0].quantity,start-2000);
 assert.equal(state.inventory[1].quantity,50000);
 assert.equal(state.stockMovements.filter(m=>m.type==='AUTO_USE').length,400);
 assert.equal(state.stockMovements.filter(m=>m.type==='DEFECT_EXCHANGE').length,400);
 assert.ok(state.stockMovements.every(m=>m.sku==='PEN'));
});

test('duplicate fixture link fails fixture guard AND runtime sale / return without stock mutation',()=>{
 const source = cloneFixtureRetail(pen,inventory,'00001');
 const state=stateFor([pen,source.product],[inventory,{...source.inventory,productId:'pen'}]);
 assert.throws(()=>assertFixtureStockLinks(state),/Duplicate synthetic inventory productId/);
 const order=orderFor(retailItem());
 assert.throws(()=>commitPhysicalStock(state,order,{phase:'SALE'}), e=>e.code==='INVENTORY_IDENTITY_AMBIGUOUS');
 order.items[0].stockCommitted=true;
 assert.throws(()=>exchange(state,order),/duplikat/);
 assert.deepEqual(state.inventory.map(r=>r.quantity),[50000,50000]);
 assert.equal(state.stockMovements.length,0);
 assert.equal(state.goodsReturns.length,0);
});

const service=(id,name,variant='a4')=>({id,name,sku:id,productKind:'PRODUCTION',category:'Print A3+',priceBasis:'unit',price:10000,unitName:'pcs',saleUnit:'pcs',widths:[],materialSources:[],finishing:[],finishingIds:[],fixedSizeVariants:[{id:variant,label:variant,price:10000}],active:true});
function calculatedItem(product,input={}) {
 const line=calculateLine(product,{quantity:2,sizeVariantId:product.fixedSizeVariants[0].id,fileServiceId:'READY',...input});
 const [snapshot]=workflowSnapshot([line],[product]);
 return {...snapshot,itemId:'line-1',status:'CETAK'};
}
for(const [name,variant] of [['Scan','a4'],['Buku Nota NCR','folio-2ply']]) {
 test(name+' (synthetic no-material variant) advances without phantom stock debt',()=>{
  const product=service(name.toLowerCase().replaceAll(' ','-'),name,variant);
  const item=calculatedItem(product);
  const state=stateFor([product]);
  assert.equal(item.stockSku,product.id+'-'+variant);
  assert.deepEqual(item.materials,[]);
  assert.equal(materialNeeds(state,orderFor(item)).size,0);
  assert.deepEqual(stockReadiness(state,{...orderFor(item),status:'CETAK'}).shortages,[]);
  const order={...orderFor(item),status:'CETAK'};
  commitPhysicalStock(state,order);
  assert.equal(item.stockCommitted,true);
  assert.equal(state.stockMovements.length,0);
 });
}
test('existing legacy variant stock remains tracked, decremented and reconciled',()=>{
 const product=service('scan','Scan');const item=calculatedItem(product);
 const state=stateFor([product],[{sku:item.stockSku,quantity:10,unit:'pcs',stockMethod:'UNIT'}]);
 assert.equal(materialNeeds(state,orderFor(item)).size,1);
 commitPhysicalStock(state,orderFor(item));
 assert.equal(state.inventory[0].quantity,8);
 assert.equal(state.stockMovements.length,1);
});
test('explicit missing material, unknown product and arbitrary missing SKU remain errors',()=>{
 const product=service('nota','Buku Nota NCR');const state=stateFor([product]);
 const base=calculatedItem(product);
 for(const item of [
   {...base,materials:[{materialId:'missing',sku:'PAPER',units:2,unit:'pcs'}]},
   {...base,productId:'missing',stockSku:'missing-a4'},
   {...base,stockSku:'arbitrary'},
  ]) {
   assert.throws(()=>commitPhysicalStock(state,orderFor(item)), /tidak ditemukan/);
   assert.equal(item.stockCommitted,false);
 }
 const tracked={...product,materialSources:[{materialId:'required',sku:'REQUIRED',quantity:1,unit:'pcs'}]};
 const trackedState=stateFor([tracked]);
 assert.throws(()=>commitPhysicalStock(trackedState,orderFor({...base})),/tidak ditemukan/);
 assert.throws(()=>commitPhysicalStock(trackedState,orderFor({...base,stockSku:product.id+"-unit",sizeVariantId:""})),/tidak ditemukan/);
 assert.equal(trackedState.stockMovements.length,0);
});
test('explicit tracked SKU resolution preserves shortage checks',()=>{
 const product=service('nota','Buku Nota NCR'); const item={...calculatedItem(product),materials:[{materialId:'paper',sku:'PAPER',units:2,unit:'pcs'}]};
 const state=stateFor([product],[{materialId:'paper',sku:'PAPER',quantity:1,unit:'pcs',stockMethod:'UNIT'}]);
 assert.throws(()=>commitPhysicalStock(state,orderFor(item)),/tidak cukup/);
 assert.equal(state.inventory[0].quantity,1);
 assert.equal(state.stockMovements.length,0);
});

test('duplicate SKU with distinct product identities also fails closed',()=>{
 const source=cloneFixtureRetail(pen,inventory,'00001');
 const state=stateFor([pen,source.product],[inventory,{...source.inventory,sku:'PEN'}]);
 assert.throws(()=>commitPhysicalStock(state,orderFor(retailItem()),{phase:'SALE'}),e=>e.code==='INVENTORY_IDENTITY_AMBIGUOUS');
 assert.equal(state.stockMovements.length,0);
});
