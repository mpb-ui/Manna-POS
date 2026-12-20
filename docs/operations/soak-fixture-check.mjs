import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const {generateFixtures}=await import(pathToFileURL(resolve('scripts/performance/generate-fixtures.js')));
const {state,counts}=await generateFixtures({orders:25000,jobs:96,products:460,materials:230});
assert.equal(counts.orders,25096);
assert.ok(counts.products>=460 && counts.materials>=230 && counts.inventory>=367);
const jobs=state.orders.filter(o=>/^perf-order-\d+$/.test(o.id) && Number(o.id.split('-').at(-1))<=96);
assert.equal(jobs.length,96);
const eligible=new Map([['DESAIN',new Set()],['CETAK',new Set()]]);
for(const o of jobs){
  assert.equal(o.grossTotal,o.items.reduce((sum,item)=>sum+item.subtotal,0));
  for(const item of o.items){
    assert.ok(item.itemId);
    if(item.stockTiming!=='SALE')eligible.get(item.status)?.add(o.id+'/'+item.itemId);
  }
}
const slots=Object.fromEntries([...eligible].map(([k,v])=>[k,v.size]));
console.log(JSON.stringify({counts,slots}));
assert.ok(slots.CETAK>=2000 && slots.DESAIN>=2001);
