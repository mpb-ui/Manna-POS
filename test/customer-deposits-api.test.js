import { administrativeCancellation } from './helpers/administrative-cancellation.js';
import {secureFetch as fetch} from './helpers/http.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import net from 'node:net';
test('customer API, split payments, real double transfer, idempotency, concurrency, refund, cancellation, stock and restricted roles',async()=>{
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));const child=spawn(process.execPath,['server.js'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,DATABASE_URL:'',PORT:String(port),APP_PIN:'1234'},stdio:'ignore'}),base=`http://127.0.0.1:${port}`;
 try{
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
  const login=async(username)=>{const r=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,pin:'1234'})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};const cookie=await login('admin');
  const req=async(path,method='GET',data,auth=cookie)=>{const r=await fetch(base+path,{method,headers:{'content-type':'application/json',cookie:auth},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,body:await r.json()};};const ok=async(...args)=>{const r=await req(...args);assert(r.status>=200&&r.status<300,JSON.stringify(r));return r.body;};
  await ok('/api/users','POST',{username:'deposit-cashier',name:'Kasir',role:'CASHIER',pin:'1234'});await ok('/api/users','POST',{username:'deposit-printer',name:'Cetak',role:'PRINT',pin:'1234'});const cashier=await login('deposit-cashier'),operator=await login('deposit-printer');
  const c=await ok('/api/customers','POST',{requestId:'customer-c',name:'Customer Deposit',phone:'+62 812-3456-7890'},cashier);assert.equal(c.depositBalance,0);assert.equal((await ok('/api/customers','GET',undefined,cashier)).total,1);
  assert.equal((await req('/api/customers','GET',undefined,operator)).status,403);assert.equal((await req(`/api/customers/${c.id}/deposit`,'POST',{kind:'OPENING',amount:10,note:'bad',requestId:'unauthorized'},cashier)).status,403);
  const catalog=await ok('/api/bootstrap?view=master');assert.equal(catalog.customers,undefined);const cashierBoot=await ok('/api/bootstrap?view=master','GET',undefined,cashier);assert.equal(cashierBoot.allProducts.length,0);assert.equal(cashierBoot.materials.length,0);
  const item={productId:'poster-backlite-film',sizeVariantId:'a3',quantity:1,finishing:[]};
  const create=async(id,linked=true)=>ok('/api/orders','POST',{requestId:'order-'+id,customerName:c.name,phone:c.phone,...linked?{customerId:c.id}:{},items:[item]});
  let a=await create('a');assert.equal(a.total,125000);const originalItems=structuredClone(a.items);
  const payload={requestId:'pay-a',method:'TRANSFER',amount:152000,excessAction:'DEPOSIT',confirmDeposit:true,reference:'BANK-001',customerId:c.id};const results=await Promise.all(Array.from({length:6},()=>ok(`/api/orders/${a.id}/payments`,'POST',payload,cashier)));assert(results.every(r=>r.paidAmount===125000));let info=await ok('/api/customers/'+c.id);assert.equal(info.customer.depositBalance,27000);assert.equal(info.ledger.total,1);assert.equal((await ok(`/api/orders/${a.id}/cash-receipts`)).length,1);const hidden=(await ok('/api/bootstrap?view=projects','GET',undefined,operator)).orders.find(o=>o.id===a.id);assert.equal(hidden.total,undefined);assert.equal(hidden.payments,undefined);assert.equal(hidden.customerId,undefined);assert(!hidden.timeline.some(t=>/Rp|27\.000|152\.000/.test(t.message)));assert.equal((await req(`/api/orders/${a.id}/cash-receipts`,'GET',undefined,operator)).status,403);assert(!(await ok(`/api/orders/${a.id}/assistance`,'GET',undefined,operator)).timeline.some(t=>/Rp|27\.000|152\.000/.test(t.message)));assert.equal((await req(`/api/orders/${a.id}/payments`,'POST',{...payload,amount:153000},cashier)).status,400);
  assert.equal((await req(`/api/orders/${a.id}/payments`,'POST',{...payload,requestId:'new-with-same-reference'},cashier)).status,400);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,27000);
  await ok(`/api/orders/${a.id}/payments`,'POST',{...payload,requestId:'double-transfer',amount:125000,reference:'BANK-002'},cashier);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,152000);assert.equal((await ok(`/api/orders/${a.id}/cash-receipts`)).length,2);
  const rollbackOrder=await create('rollback');assert.equal((await req(`/api/orders/${rollbackOrder.id}/payments`,'POST',{requestId:'rollback-after-use',method:'TRANSFER',amount:100000,depositAmount:25000,reference:'BANK-001',customerId:c.id},cashier)).status,400);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,152000);assert.equal((await ok('/api/order-history/'+rollbackOrder.id)).paidAmount,0);
  const b=await create('b'),d=await create('d');const spends=await Promise.all([b,d].map(o=>req(`/api/orders/${o.id}/payments`,'POST',{requestId:'spend-'+o.id,amount:0,depositAmount:125000,customerId:c.id},cashier)));assert.equal(spends.filter(r=>r.status===200).length,1);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,27000);const spent=spends.find(r=>r.status===200).body;
  const report=await ok('/api/reports?from=2020-01-01&to=2099-12-31');assert.equal(report.summary.paid,277000);assert.equal(report.deposits.used,125000);assert.equal(report.deposits.balance,27000);
  const draft=await create('draft');assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,27000);assert.deepEqual(draft.items.map(i=>i.productId),originalItems.map(i=>i.productId));
  const refund={requestId:'refund-deposit',kind:'REFUND',amount:7000,method:'TRANSFER',note:'Customer terima refund'};await ok(`/api/customers/${c.id}/deposit`,'POST',refund);await ok(`/api/customers/${c.id}/deposit`,'POST',refund);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,20000);assert.equal((await ok('/api/reports?from=2020-01-01&to=2099-12-31')).summary.paid,270000);
  assert.equal((await req(`/api/customers/${c.id}/deposit`,'POST',{...refund,requestId:'over-refund',amount:20001})).status,400);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,20000);
  const stockBefore=(await ok('/api/bootstrap?view=stock')).inventory;const cancel={requestId:'cancel-spent',reason:'Pesanan diganti',disposition:'DEPOSIT'};await administrativeCancellation(ok, spent.id, cancel);await administrativeCancellation(ok, spent.id, cancel);assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,145000);assert.deepEqual((await ok('/api/bootstrap?view=stock')).inventory,stockBefore);assert.equal((await req(`/api/orders/${draft.id}/cancel`,'POST',{...cancel,requestId:'cancel-unpaid-draft'},cashier)).status,200);
  const opening=await ok(`/api/customers/${c.id}/deposit`,'POST',{requestId:'opening',kind:'OPENING',amount:5000,note:'Saldo lama terverifikasi'});await ok(`/api/customers/${c.id}/deposit`,'POST',{requestId:'reverse-opening',kind:'CORRECTION',amount:-5000,reversalOf:opening.movement.id,note:'Koreksi saldo awal'});assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,145000);assert.equal((await req(`/api/customers/${c.id}/deposit`,'POST',{requestId:'reverse-again',kind:'CORRECTION',amount:-5000,reversalOf:opening.movement.id,note:'Duplikat'})).status,400);
  const renamed=await ok('/api/customers/'+c.id,'PUT',{name:'Customer Baru',phone:'081299999999',note:'Nomor diganti'});assert.equal(renamed.depositBalance,145000);assert.equal((await ok('/api/reports?from=2020-01-01&to=2099-12-31')).customers.filter(row=>row.label===renamed.name).length,1);assert.equal((await ok('/api/order-history/'+a.id)).customerName,c.name);assert.equal((await req(`/api/customers/${c.id}`,'PUT',{name:'Tidak boleh',phone:'081299999999'},cashier)).status,403);
  // Full deposit confirms retail sale and decrements physical stock once, even with repeated submissions.
  const retail=catalog.products.find(p=>p.retailAtK),stock=(await ok('/api/bootstrap?view=stock')).inventory.find(r=>r.productId===retail.id);assert(stock);await ok('/api/inventory/'+encodeURIComponent(stock.sku),'PATCH',{change:100,reason:'Stock QA'});const retailOrder=await ok('/api/orders','POST',{customerId:c.id,customerName:renamed.name,phone:renamed.phone,items:[{productId:retail.id,quantity:5,finishing:[]}]});
  await ok(`/api/customers/${c.id}/deposit`,'POST',{requestId:'retail-credit',kind:'OPENING',amount:retailOrder.total,note:'Saldo retail QA'});const retailPay={requestId:'retail-pay',amount:0,depositAmount:retailOrder.total,customerId:c.id};await Promise.all(Array.from({length:4},()=>ok(`/api/orders/${retailOrder.id}/payments`,'POST',retailPay,cashier)));const finalStock=(await ok('/api/bootstrap?view=stock')).inventory.find(r=>r.sku===stock.sku);assert.equal(finalStock.quantity,stock.quantity+95);await administrativeCancellation(ok, retailOrder.id, {requestId:'cancel-retail',reason:'Barang belum dikembalikan',disposition:'DEPOSIT'});assert.equal((await ok('/api/bootstrap?view=stock')).inventory.find(r=>r.sku===stock.sku).quantity,finalStock.quantity);
  const legacy=await ok('/api/orders','POST',{customerName:renamed.name,phone:renamed.phone,items:[item]});await ok(`/api/orders/${legacy.id}/payments`,'POST',{requestId:'legacy-paid',method:'TRANSFER',amount:125000});const beforeLegacy=(await ok('/api/customers/'+c.id)).customer.depositBalance;await administrativeCancellation(ok, legacy.id, {requestId:'legacy-cancel',customerId:c.id,reason:'Pembatalan nota lama',disposition:'DEPOSIT'});assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,beforeLegacy+125000);

  const cashOrder = await ok('/api/orders','POST',{
   customerId:c.id, customerName:renamed.name, phone:renamed.phone, items:[item]
  });
  const payCashOrder = `/api/orders/${cashOrder.id}/payments`;
  const balanceBeforeCash = (await ok('/api/customers/'+c.id)).customer.depositBalance;
  await ok(payCashOrder,'POST',{requestId:'cash-dp',method:'TUNAI',amount:50000,invoiceDiscountAmount:25000},cashier);
  const cash = {
   requestId:'cash-change',method:'TUNAI',amount:70000,invoiceDiscountAmount:25000,
   excessAction:'CHANGE',expectedExcess:20000,customerId:c.id
  };
  const wrongChange = await req(payCashOrder,'POST',{...cash,expectedExcess:19000},cashier);
  assert.equal(wrongChange.status,400);
  assert.match(wrongChange.body.error,/Kelebihan pembayaran berubah/);
  assert.equal((await ok('/api/order-history/'+cashOrder.id)).paidAmount,50000);
  const attempts = await Promise.all([ok(payCashOrder,'POST',cash,cashier),ok(payCashOrder,'POST',cash,cashier)]);
  assert(attempts.every(order => order.paidAmount === 100000 && order.invoiceDiscount.amount === 25000));
  const receipts = await ok(`/api/orders/${cashOrder.id}/cash-receipts`);
  assert.equal(receipts.length,2);
  const change = receipts.find(receipt => receipt.amountReceived === 70000);
  assert.equal(change.changeAmount,20000);
  assert.equal(change.amount,50000);
  assert.equal(change.depositAmount,0);
  assert.equal((await ok('/api/customers/'+c.id)).customer.depositBalance,balanceBeforeCash);
 }finally{child.kill();await new Promise(r=>child.once('exit',r));}
});
