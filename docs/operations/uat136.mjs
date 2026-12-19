import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
const e=process.env;
const db=new URL(e.DATABASE_URL);
if(e.RENDER_SERVICE_ID!=='srv-dcfflj0473hc73ah19c0'||db.hostname!=='dpg-dcffl5g473hc73ah01h0-a'||
  !/^\/manna136uat(_[a-z0-9]+)?$/.test(db.pathname)||e.MANNA_STORAGE_MODE!=='legacy'||!/^\d{12}$/.test(e.APP_PIN))throw Error('Wrong device fixture');
const route='lib/print-helper-routes.js';
const handler=(await readFile(route,'utf8')).replace('mannaprint://open','mannaprintuat136://open')
  .replace(/https:\/\/github.com\/mpb-ui\/Manna-POS\/releases\/download\/[^']+/, 'https://github.com/mpb-ui/Manna-POS/actions/runs/49187196292');
assert.ok(handler.includes("launchUrl:'mannaprintuat136://open"));
await writeFile(route,handler);
await import('../../server.js');
const base='http://127.0.0.1:'+Number(e.PORT);
let headers={'Content-Type':'application/json'};
let step='health';
async function call(path,method='GET',payload) {
  step=method+' '+path.split('?')[0];
  const res=await fetch(base+'/api/'+path,{method,headers,redirect:'error',body:JSON.stringify(payload)});
  if(!res.ok) throw Error(String(res.status));
  const data=await res.json();
  if(path==='login')headers={...headers,Cookie:res.headers.get('set-cookie').split(';')[0],'X-Manna-CSRF':data.csrfToken};
  return data;
}
try {
  await delay(500);
  assert.equal((await call('health')).database,'postgres');
  assert.equal((await call('login','POST',{username:'admin',pin:e.APP_PIN})).user.role,'OWNER');
  const sku='UAT136-PEN', code='13600001', name='Pulpen UAT 136';
  const boot=await call('bootstrap?view=pos');
  let pen=boot.products.find(p=>p.sku===sku);
  if(!pen)pen=await call('products','POST',{sku,name,category:'ATK',retailAtK:true,saleUnit:'pcs',price:10000});
  assert.equal(pen.name,name);assert.equal(pen.price,10000);
  const row=(await call('pos-barcodes/catalog?productId='+pen.id)).rows.find(r=>r.productId===pen.id);
  if(!row.barcodes.some(b=>b.code===code))await call('pos-barcodes/register','POST',{productId:pen.id,targetKey:row.targetKey,code});
  const inventory=async()=>(await call('bootstrap?view=stock')).inventory.find(r=>r.sku===sku);
  if((await inventory()).quantity===0 && !boot.posBarcodeEnabled)await call('inventory/'+sku,'PATCH',{change:100,reason:'UAT136 saldo awal sintetis'});
  if(!boot.posBarcodeEnabled)await call('pos-barcodes/settings','PUT',{enabled:true});
  assert.equal((await call('pos-barcodes/lookup?code='+code)).productId,pen.id);
  const materials=(await call('stock/scan/catalog')).materials;
  const m=materials.find(x=>x.stockMethod==='UNIT'&&x.balance>=2)||materials.find(x=>x.stockMethod==='UNIT');
  assert.ok(m);
  const staff=(await call('stock/scan/staff')).staff.find(x=>x.role==='OWNER');
  assert.ok(staff);
  const check=(await call('stock/scan/catalog/'+m.barcode)).material;
  assert.equal(check.sku,m.sku);
  console.log('UAT136 verified',JSON.stringify({sku,code,qty:(await inventory()).quantity,stock:m.name,unit:m.unit,balance:m.balance,material:m.barcode,staff:staff.barcode}));
} catch(err){console.error('UAT136 failed',step,/^\d{3}$/.test(err.message)?err.message:err.name);}
finally{if(headers.Cookie)await call('logout','POST',{}).catch(()=>{});}
