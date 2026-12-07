import {secureFetch as fetch} from './helpers/http.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import net from 'node:net';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';
test('real POS server routes preserve print capability status codes, native access and rate limits',async()=>{
 const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const child=spawn(process.execPath,['server.js'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,DATABASE_URL:'',PORT:String(port),APP_PIN:'1234'},stdio:'ignore'}),base='http://127.0.0.1:'+port;
 try{
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',pin:'1234'})});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const req=async(path,data,auth=true,token)=>{const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'content-type':'application/json',...(auth?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{})},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,body:await r.json()};};
  assert.equal((await req('/api/print-jobs',{kind:'invoice',orderId:'x'},false)).status,401);
  assert.equal((await req('/print-helper/claim',{},false)).status,410);
  const o=(await req('/api/orders',{customerName:'Print API Customer',phone:'1172',items:[{productId:'poster-backlite-film',sizeVariantId:'a3',quantity:1}]})).body;
  const created=await req('/api/print-jobs',{orderId:o.id,kind:'invoice'});assert.equal(created.status,201);
  const token=new URL(created.body.launchUrl).searchParams.get('job');const claimed=await req('/print-helper/claim',{},false,token);assert.equal(claimed.status,200);assert.equal(claimed.body.document.kind,'invoice');assert.equal(claimed.body.document.status,'Belum Lunas');
  assert.equal((await req('/print-helper/claim',{},false,token)).status,410);
  assert.equal((await req('/print-helper/status',{status:'opened'},false,token)).status,200);
  assert.equal((await req('/api/print-jobs/'+created.body.id)).body.status,'opened');
  const results=await Promise.all(Array.from({length:13},()=>req('/api/print-jobs',{orderId:o.id,kind:'invoice'})));
  assert.equal(results.filter(r=>r.status===201).length,11);assert.equal(results.filter(r=>r.status===429).length,2);
 }finally{child.kill();await new Promise(r=>child.once('exit',r));}
});

test('Nota Ulang and historical payment use the original snapshot after catalogue and customer edits', async t => {
  const base = await startStockTestServer(t, { databaseUrl: process.env.TEST_THERMAL_RECEIPT_DATABASE_URL });
  const owner = await stockTestLogin(base);
  const { products, finishings } = await owner.ok('/api/bootstrap');
  const product = products.find(p => p.id === 'a3-paper-art-paper-ap-ap-150-a3-1s');
  const finishing = finishings.find(f => f.id === 'fin-a3-lam-gloss-1');
  const customer = await owner.ok('/api/customers', 'POST', {
    name: 'Pelanggan Thermal Lama', phone: '081200000083', requestId: 'thermal-customer'
  });
  const invoice = await owner.ok('/api/orders', 'POST', {
    customerId: customer.id, customerName: customer.name, phone: customer.phone,
    items: [{ productId: product.id, quantity: 5, finishing: [{ id: finishing.id, unitsPerProduct: 1 }] }]
  });
  const orderPath = `/api/orders/${invoice.id}`;
  await owner.ok(orderPath + '/payments', 'POST', { method: 'QRIS', amount: 10_000, requestId: 'thermal-dp' });
  const paid = await owner.ok(orderPath + '/payments', 'POST', {
    method: 'TUNAI', amount: invoice.total - 10_000, requestId: 'thermal-lunas'
  });
  const paymentId = paid.payments[0].id;
  async function claim(kind, layout) {
    const job = await owner.ok('/api/print-jobs', 'POST', { orderId: invoice.id, kind, ...(kind === 'payment' ? { paymentId } : {}) });
    const token = new URL(job.launchUrl).searchParams.get('job');
    const received = await fetch(base + '/print-helper/claim', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptLayout: layout })
    });
    assert.equal(received.status, 200);
    return (await received.json()).document;
  }
  const before = await claim('invoice', 2);
  const dpBefore = await claim('payment', 2);
  assert.equal(before.items[0].unitPrice, '11.000');
  assert.equal(before.items[0].productSubtotal, '55.000');
  assert.deepEqual(before.items[0].details, [`+ ${finishing.name}`]);
  assert.equal(before.status, 'Lunas');
  assert.equal(dpBefore.status, 'Belum Lunas');
  assert.equal(dpBefore.rows.find(row => row.label === 'Sisa saat transaksi').value.replace(/\s/g, ''), 'Rp45.000');

  await owner.ok(`/api/products/${product.id}`, 'PUT', { ...product, name: 'Produk Thermal Baru', price: 99_000, active: false });
  await owner.ok(`/api/finishings/${finishing.id}`, 'PUT', { ...finishing, name: 'Finishing Thermal Baru', price: 18_000,
    active: false, priceTiers: [{ min: 5, price: 15_000 }] });
  await owner.ok(`/api/customers/${customer.id}`, 'PUT', { ...customer, name: 'Pelanggan Thermal Baru' });
  assert.deepEqual(await claim('invoice', 2), before);
  assert.deepEqual(await claim('payment', 2), dpBefore);
  const legacy = await claim('invoice', undefined);
  assert.equal(legacy.receiptLayout, undefined);
  assert.equal(legacy.items[0].price.replace(/\s/g, ''), 'Rp55.000');
  assert.equal(before.customerName, customer.name);
});
