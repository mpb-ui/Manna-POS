import assert from 'node:assert/strict';
import { SplitMigration } from '../../lib/split-migration.js';
import { basket } from './generate-fixtures.js';

export async function completeOfflineMigration(url, observe = (_step,work)=>work()) {
  const migration = new SplitMigration(url);
  assert.deepEqual((await observe('preflight',()=>migration.preflight())).blockers,[]);
  await observe('install',()=>migration.install({offline:true}));
  const snapshot = await observe('snapshot',()=>migration.snapshot());
  const batches = await observe('backfill',async()=>{
    let count=0, batch;
    do {
      batch=await migration.backfill({records:512});
      count++;
    } while(!batch.done);
    return count;
  });
  assert.equal((await observe('replay',()=>migration.replay())).done,true,'offline migration must have no unmatched source writes');
  await observe('fence',()=>migration.fence());
  const reconciliation=await observe('cutover',()=>migration.cutover());
  await observe('split-database-reopen',()=>migration.reopen());
  return {migration,snapshot,batches,reconciliation};
}

export async function rehearsePaidOrder(session,fixture,requestId) {
  const customer=fixture.customer;
  const checkout=await session.request('/api/orders','POST',{
    requestId,customerId:customer.id,customerName:customer.name,phone:customer.phone,
    items:basket(1),fileReadiness:'READY',confirmed:true
  });
  assert.equal(checkout.status,201,'order must commit');
  const order=checkout.data;
  const payment=await session.request('/api/orders/'+order.id+'/payments','POST',{
    method:'TUNAI',amount:order.total,requestId:requestId+'-payment'
  });
  assert.equal(payment.status,200,'payment must commit');
  assert.equal(payment.data.paidAmount,order.total);
  return order;
}

export async function verifyPaidOrder(session,order) {
  assert.equal((await session.request('/api/order-history/'+order.id)).status,200);
  const receipt=await session.request('/api/orders/'+order.id+'/cash-receipts');
  assert.equal(receipt.status,200);
  assert.equal(receipt.data.length,1);
  assert.equal(receipt.data[0].amount,order.total);
}
