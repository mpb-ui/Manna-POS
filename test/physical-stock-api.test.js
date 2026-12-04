import {secureFetch as fetch} from './helpers/http.js';
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";

test("API stok: roll/opname, ATK, DP/PO, produksi, retry, retur dan izin",async()=>{
 const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
 const child=spawn(process.execPath,['server.js'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,DATABASE_URL:'',PORT:String(port),APP_PIN:'1234'},stdio:'ignore'}),base=`http://127.0.0.1:${port}`;
 try{
  for(let i=0;i<80;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{}await new Promise(r=>setTimeout(r,100));}
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',pin:'1234'})});const cookie=login.headers.get('set-cookie').split(';')[0];
  const req=async(path,method='GET',data,auth=cookie)=>{const r=await fetch(base+path,{method,headers:{cookie:auth,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,body:await r.json()}};
  const ok=async(...args)=>{let r=await req(...args); // These fixtures intentionally use separate customers sharing a phone/name.
      if(r.body?.code==='CUSTOMER_MATCH_REQUIRED'&&args[1]==='POST')r=await req(args[0],args[1],{...args[2],newCustomerConfirmedIds:r.body.matches.map(c=>c.id)},args[3]);assert(r.status>=200&&r.status<300,JSON.stringify(r));return r.body};
  let state=await ok('/api/bootstrap'),roll=state.materials.find(m=>m.id==='mat-flexi-280');const oldStock=state.inventory.find(r=>r.materialId===roll.id),oldBalance=oldStock.quantity;
  assert.equal(roll.stockMethod,'ROLL');assert.equal(oldStock.stockNeedsCount,true);assert.equal(oldStock.unit,'m²');assert.equal((await req('/api/inventory/'+roll.sku,'PATCH',{change:-1,reason:'bad'})).status,400);
  const countPath='/api/inventory/'+roll.sku+'/count';
  const expected=stock=>({expectedQuantity:stock.quantity,expectedUnit:stock.unit,expectedMethod:stock.stockMethod,expectedUpdatedAt:stock.updatedAt});
  const count={...expected(oldStock),unit:'m²',stockMethod:'ROLL',rollWidthCm:110,stockOpeningBalance:10,stockCountReason:'Hitung 10 roll gudang',minStock:1};
  assert.equal((await req('/api/materials/'+roll.id,'PUT',{...roll,confirmStockCount:true,stockOpeningBalance:10})).status,400);
  assert.equal((await req(countPath,'POST',{...count,stockOpeningBalance:''})).status,400);
  assert.equal((await req(countPath,'POST',{...count,stockOpeningBalance:2.5})).status,400);
  const counted=await ok(countPath,'POST',count);
  assert.equal(counted.stock.unit,'roll');assert.equal(counted.movement.previousUnit,'m²');
  assert.equal((await req(countPath,'POST',count)).status,409);
  const created=await ok('/api/materials','POST',{name:'Kertas stok uji',sku:'STOK-OPNAME-UJI',unit:'lbr',stockMethod:'UNIT',stock:3000});
  const physical=(m,s)=>({sku:m.sku,name:m.name,category:m.category,...s});
  const createdStock=(await ok('/api/bootstrap?view=stock')).inventory.find(row=>row.materialId===created.id);
  assert.equal(createdStock.quantity,3000);assert.equal(createdStock.unit,'lbr');assert.equal(createdStock.minStock,0);
  await ok('/api/materials/'+created.id,'PUT',{name:created.name,sku:created.sku,category:created.category,minStock:1000,stock:9999});
  const afterEdit=(await ok('/api/bootstrap?view=stock')).inventory.find(row=>row.materialId===created.id);
  assert.equal(afterEdit.quantity,3000);assert.equal(afterEdit.minStock,1000);
  assert.equal((await req('/api/materials/'+created.id,'PUT',physical(created,{unit:'rim'}))).status,400);
  await ok('/api/materials/'+created.id,'PUT',physical(created,{unit:'lembar'}));
  const aliasStock=(await ok('/api/bootstrap?view=stock')).inventory.find(row=>row.materialId===created.id);
  assert.equal(aliasStock.unit,'lbr');assert.equal(aliasStock.quantity,3000);
  assert.equal((await req('/api/materials/'+created.id,'PUT',physical(created,{...expected(afterEdit),unit:'rim',confirmStockCount:true,stockOpeningBalance:5,stockCountReason:'Perubahan satuan'}))).status,409);
  const recounted=await ok('/api/inventory/'+created.sku+'/count','POST',{...expected(aliasStock),unit:'lembar',stockMethod:'UNIT',stockOpeningBalance:2500,stockCountReason:'Hitung kertas'});
  assert.equal(recounted.stock.quantity,2500);assert.equal(recounted.stock.minStock,1000);assert.equal(recounted.movement.previousBalance,3000);
  await ok('/api/materials/'+created.id,'PUT',physical(created,{...expected(recounted.stock),stockMethod:'ROLL',unit:'m lari',rollWidthCm:110,confirmStockCount:true,stockOpeningBalance:4,stockCountReason:'Bahan dipasok dalam roll'}));
  const converted=await ok('/api/bootstrap?view=stock'),convertedRow=converted.inventory.find(row=>row.materialId===created.id);
  assert.equal(convertedRow.quantity,4);assert.equal(convertedRow.unit,'roll');assert.equal(convertedRow.minStock,0);
  const conversion=converted.stockMovements.find(move=>move.materialId===created.id);
  assert.equal(conversion.previousBalance,2500);assert.equal(conversion.previousUnit,'lembar');assert.equal(conversion.balance,4);
  await ok('/api/inventory/'+roll.sku,'PATCH',{change:-1,reason:'Buka roll',requestId:'roll-out'});await ok('/api/inventory/'+roll.sku,'PATCH',{change:-1,reason:'Buka roll',requestId:'roll-out'});await ok('/api/inventory/'+roll.sku,'PATCH',{change:5,reason:'Masuk 5 roll',requestId:'roll-in'});state=await ok('/api/bootstrap');assert.equal(state.inventory.find(r=>r.materialId===roll.id).quantity,14);assert.equal(state.stockMovements.find(m=>m.type==='METHOD_OPENING'&&m.materialId===roll.id).previousBalance,oldBalance);
  assert.equal((await req('/api/materials/'+roll.id,'PUT',{...roll,stockMethod:'UNIT',stockUnit:'m²'})).status,400);
  const pen=state.products.find(p=>p.retailAtK&&p.saleUnit==='pcs'),paper=state.products.find(p=>p.a3Variant==='AP 260'&&p.a3Side==='1S');assert(pen);assert(paper);
  const penSku=pen.retailStockSku,paperStock=state.inventory.find(r=>r.materialId===paper.materialSources[0].materialId);
  await ok('/api/inventory/'+penSku,'PATCH',{change:100,reason:'Awal pulpen'});await ok('/api/inventory/'+paperStock.sku,'PATCH',{change:1000-paperStock.quantity,reason:'Hitung 1000 lembar'});
  const create=async(items,name='Stok Test',requestId)=>ok('/api/orders','POST',{customerName:name,phone:'081234567890',items,requestId});
  const stock=async sku=>(await ok('/api/bootstrap?view=stock')).inventory.find(r=>r.sku===sku).quantity;
  const backlite=state.materials.find(m=>m.id==='mat-backlite'),backliteStock=state.inventory.find(r=>r.materialId===backlite.id);
  const previousBacklite=await create([{productId:'nb-backlite-510',width:3,length:1,quantity:1}],'Backlite Sebelum');
  const reportRow=async id=>(await ok('/api/reports')).rows.find(row=>row.id===id);
  const previousReport=await reportRow(previousBacklite.id);
  assert(previousReport?.cost>0);
  const movementsBefore=(await ok('/api/bootstrap?view=stock')).stockMovementCount;
  assert.equal((await req('/api/materials/'+backlite.id,'PUT',physical(backlite,{rollWidthCm:-1}))).status,400);
  const editedBacklite=await ok('/api/materials/'+backlite.id,'PUT',physical(backlite,{unit:'m²',cost:12500,rollWidthCm:320}));
  const afterBacklite=await ok('/api/bootstrap?view=stock'),afterBackliteStock=afterBacklite.inventory.find(row=>row.materialId===backlite.id);
  assert.equal(editedBacklite.unit,'m²');assert.equal(afterBackliteStock.rollWidthCm,320);
  for (const key of ['quantity','unit','stockMethod','stockNeedsCount']) assert.equal(afterBackliteStock[key],backliteStock[key],key);
  assert.equal(afterBacklite.stockMovementCount,movementsBefore);
  assert.deepEqual(await reportRow(previousBacklite.id),previousReport);
  const nextBacklite=await create([{productId:'nb-backlite-510',width:3,length:1,quantity:1}],'Backlite Sesudah');
  assert.equal(nextBacklite.total,previousBacklite.total);
  assert.equal(nextBacklite.items[0].materials[0].unit,'m²');assert.equal(nextBacklite.items[0].materials[0].unitCost,12500);
  assert.equal((await req('/api/materials/'+backlite.id,'PUT',physical(backlite,{...expected(afterBackliteStock),unit:'m²',stockMethod:'UNIT',confirmStockCount:true,stockOpeningBalance:100,stockCountReason:'Ubah ke satuan'}))).status,400);
  assert.equal(await stock(backlite.sku),backliteStock.quantity);
  const draft=await create([{productId:pen.id,quantity:5}],'Draft','create-pen');const retry=await create([{productId:pen.id,quantity:5}],'Draft','create-pen');assert.equal(draft.id,retry.id);assert.equal(await stock(penSku),100);
  const paid=await Promise.all([1,2].map(()=>ok(`/api/orders/${draft.id}/payments`,'POST',{method:'TUNAI',amount:draft.total,requestId:'pay-pen'})));assert.equal(paid[0].payments.length,1);assert.equal(paid[0].status,'DIAMBIL');assert.equal(await stock(penSku),95);
  const mixed=await create([{productId:pen.id,quantity:3},{productId:paper.id,quantity:50}]);let o=await ok(`/api/orders/${mixed.id}/payments`,'POST',{method:'TUNAI',amount:1,requestId:'mixed-dp'});assert.equal(o.items[0].status,'SELESAI');assert.equal(o.items[1].status,'DESAIN');assert.equal(o.stockCommitted,false);assert.equal(await stock(penSku),92);assert.equal(await stock(paperStock.sku),1000);
  await ok(`/api/orders/${mixed.id}/items/${o.items[1].itemId}/design-pic`,'PATCH',{designPic:'Gema'});for(const status of ['CETAK','FINISHING'])await ok(`/api/orders/${mixed.id}/items/${o.items[1].itemId}/status`,'PATCH',{status});
  const done=await Promise.all([1,2,3].map(()=>req(`/api/orders/${mixed.id}/items/${o.items[1].itemId}/status`,'PATCH',{status:'SELESAI',expectedStatus:'FINISHING'})));assert.equal(done.filter(r=>r.status===200).length,1);assert.equal(await stock(paperStock.sku),950);assert.equal(await stock(penSku),92);
  const po=await create([{productId:pen.id,quantity:2}]);await ok(`/api/orders/${po.id}/payments`,'POST',{type:'PO',poNumber:'PO-TEST',requestId:'po'});assert.equal(await stock(penSku),90);
  const banner=await create([{productId:'fl-280-glossy',width:1,length:1,quantity:2}]);o=await ok(`/api/orders/${banner.id}/payments`,'POST',{method:'TUNAI',amount:1});await ok(`/api/orders/${banner.id}/items/${o.items[0].itemId}/design-pic`,'PATCH',{designPic:'Gema'});for(const status of ['CETAK','FINISHING','SELESAI'])await ok(`/api/orders/${banner.id}/items/${o.items[0].itemId}/status`,'PATCH',{status});assert.equal(await stock(roll.sku),14);
  state=await ok('/api/bootstrap?view=stock');const original=state.stockMovements.find(m=>m.orderId===draft.id&&m.type==='AUTO_USE');assert(original);
  assert.equal((await req('/api/inventory/'+penSku,'PATCH',{change:2,reason:'Batal',reversalOf:original.id})).status,400);
  const back={change:2,reason:'Barang kembali fisik',reversalOf:original.id,physicalReturned:true,requestId:'return-pen'};await ok('/api/inventory/'+penSku,'PATCH',back);await ok('/api/inventory/'+penSku,'PATCH',back);assert.equal(await stock(penSku),92);
  const pos=await ok('/api/bootstrap?view=pos');assert(!pos.orders.some(o=>o.id===draft.id));assert.equal(pos.allProducts.length,0);assert.equal(pos.inventory.length,0);assert.equal(pos.auditLogs.length,0);assert.equal((await ok(`/api/order-history/${draft.id}`)).payments.length,1);
  const master=await ok('/api/bootstrap?view=master');assert(master.allProducts.length);assert(master.inventory.length);const history=await ok('/api/stock-movements?offset=0&limit=3');assert.equal(history.movements.length,3);assert.equal(history.hasMore,true);
  await ok('/api/users','POST',{name:'Operator',username:'op-stock',pin:'5678',role:'PRINT'});const auth=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'op-stock',pin:'5678'})});const restricted=auth.headers.get('set-cookie').split(';')[0];assert.equal((await req('/api/inventory/'+penSku,'PATCH',{change:1,reason:'no'},restricted)).status,403);assert.equal((await req('/api/stock-movements','GET',undefined,restricted)).status,403);
  assert.equal((await req(countPath,'POST',count,restricted)).status,403);

  await ok('/api/users', 'POST', { name: 'Gudang', username: 'gudang-stock', pin: '5678', role: 'WAREHOUSE' });
  const warehouseLogin = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'gudang-stock', pin: '5678' })
  });
  const warehouse = warehouseLogin.headers.get('set-cookie').split(';')[0];
  const warehouseStock = async sku => (await ok('/api/bootstrap?view=stock', 'GET', undefined, warehouse)).inventory.find(row => row.sku === sku);
  const rollBeforeCount = await warehouseStock(roll.sku);
  const rollCount = { ...expected(rollBeforeCount), stockOpeningBalance: 12, stockCountReason: 'Hitung roll di rak' };
  assert.equal((await req(countPath, 'POST', { ...rollCount, stockOpeningBalance: 12.5 }, warehouse)).status, 400);
  assert.equal((await req(countPath, 'POST', { ...rollCount, stockMethod: 'UNIT', unit: 'pcs' }, warehouse)).status, 403);
  const countedRoll = await ok(countPath, 'POST', rollCount, warehouse);
  assert.equal(countedRoll.stock.quantity, 12);
  assert.equal(countedRoll.stock.unit, 'roll');
  assert.equal(countedRoll.stock.minStock, rollBeforeCount.minStock);
  assert.equal(countedRoll.movement.previousBalance, rollBeforeCount.quantity);
  assert.equal(countedRoll.movement.type, 'METHOD_OPENING');
  assert.equal((await req(countPath, 'POST', rollCount, warehouse)).status, 409);

  const penPath = '/api/inventory/' + penSku;
  const penBeforeCount = await warehouseStock(penSku);
  const penCount = { ...expected(penBeforeCount), stockOpeningBalance: '0', stockCountReason: 'Hitung pulpen di etalase' };
  const penOut = { change: -1, reason: 'Pindah satu pulpen', expectedUnit: penBeforeCount.unit, expectedMethod: penBeforeCount.stockMethod };
  assert.equal((await req(penPath, 'PATCH', { ...penOut, expectedUnit: 'roll' }, warehouse)).status, 409);
  await ok(penPath, 'PATCH', penOut, warehouse);
  assert.equal((await req(penPath + '/count', 'POST', penCount, warehouse)).status, 409);
  const countedPen = await ok(penPath + '/count', 'POST', { ...penCount, ...expected(await warehouseStock(penSku)) }, warehouse);
  assert.equal(countedPen.stock.quantity, 0);
  assert.equal(countedPen.movement.productId, pen.id);
  assert.equal(countedPen.movement.previousBalance, penBeforeCount.quantity - 1);

  const backdated = await ok(penPath, 'PATCH', { change: 1, movementDate: '2026-09-12', reason: 'Stok lama pertama' });
  const otherDay = await ok(penPath, 'PATCH', { change: 1, movementDate: '2026-09-13', reason: 'Stok hari berikutnya' });
  const sameDay = await ok(penPath, 'PATCH', { change: 1, movementDate: '2026-09-12', reason: 'Stok lama kedua' });
  const datePath = '/api/stock-movements?date=2026-09-12&limit=1';
  const firstDatePage = await ok(datePath, 'GET', undefined, warehouse);
  assert.deepEqual(firstDatePage.movements.map(move => move.id), [sameDay.movement.id]);
  assert.equal(firstDatePage.hasMore, true);
  const secondDatePage = await ok(datePath + '&offset=1', 'GET', undefined, warehouse);
  assert.deepEqual(secondDatePage.movements.map(move => move.id), [backdated.movement.id]);
  assert.equal(secondDatePage.hasMore, false);
  assert.deepEqual((await ok('/api/stock-movements?date=2026-09-13')).movements.map(move => move.id), [otherDay.movement.id]);
  assert.deepEqual(await ok('/api/stock-movements?date=2026-09-14'), {
    movements: [], hasMore: false, materialCategories: master.catalogOptions.materialCategories
  });
  assert.equal((await req('/api/stock-movements?date=2026-02-30')).status, 400);
  assert.equal((await req('/api/stock-movements?date=2026-09-12&date=2026-09-13')).status, 400);
 }finally{child.kill();await new Promise(r=>child.once('exit',r));}
});
