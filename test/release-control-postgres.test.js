import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';
import pg from 'pg';
import { SplitMigration } from '../lib/split-migration.js';
import { Store } from '../lib/store.js';
import { prepareRelease,setReleaseAdmission } from '../lib/release-rehearsal.js';
import { releaseConfiguration } from '../lib/release-runtime.js';
import { basket } from '../scripts/performance/generate-fixtures.js';
import { get,login,withServer } from '../scripts/performance/support.js';
import { withRuntimeFixture } from '../scripts/performance/split-fixture.js';

const enabled=process.env.MANNA_PERF_ISOLATED==='1' && process.env.MANNA_MIGRATION_REHEARSAL==='1' && process.env.PERF_DATABASE_URL;
const options={skip:enabled?false:'Requires the isolated rehearsal PostgreSQL cluster',timeout:150_000};
const env = (release,mode,additional={})=>({...process.env,MANNA_RELEASE_PROFILE:'controlled',
  MANNA_RELEASE_DATABASE_ID:release.id,MANNA_STORAGE_MODE:mode,...additional});

async function use(url,work) {
  const client=new pg.Client({connectionString:url,connectionTimeoutMillis:3000});
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

async function buy(cashier,fixture,label) {
  const {id,name,phone}=fixture.customer;
  const res=await cashier.request('/api/orders','POST',{requestId:label,customerId:id,
    customerName:name,phone,items:basket(1),fileReadiness:'READY',confirmed:true});
  assert.equal(res.status,201,res.data?.error);
  const purchase=res.data;
  const paid=await cashier.request('/api/orders/'+purchase.id+'/payments','POST',{
    method:'TUNAI',amount:purchase.total,requestId:label+'-paid'
  });
  assert.equal(paid.status,200,paid.data?.error);
  assert.equal(paid.data.paidAmount,purchase.total);
  return purchase;
}

async function offline(url) {
  const m=new SplitMigration(url);
  assert.deepEqual((await m.preflight()).blockers,[]);
  await m.install({offline:true});
  await m.snapshot();
  while(!(await m.backfill()).done) {}
  while(!(await m.replay()).done) {}
  await m.fence();
  await m.cutover();
  await m.reopen();
  return m;
}

test('controlled configuration needs dedicated credentials, identity and private validation origin',()=>{
  const id=randomUUID(), base='postgres://release:placeholder@db.invalid/manna';
  const settings={MANNA_STORAGE_MODE:'split',MANNA_RELEASE_PROFILE:'controlled',MANNA_RELEASE_DATABASE_ID:id};
  assert.equal(releaseConfiguration(base,{}),null);
  assert.equal(releaseConfiguration(base,settings).identity,id);
  assert.throws(()=>releaseConfiguration(base,{...settings,MANNA_RELEASE_DATABASE_ID:''}),/Invalid controlled/);
  assert.throws(()=>releaseConfiguration(base,{...settings,MANNA_RELEASE_ACCESS:'validation',APP_ORIGIN:'https://manna.invalid'}),/loopback/);
  assert.throws(()=>releaseConfiguration(base+'?sslmode=disable',settings),/Invalid controlled/);
});

test('isolated controlled legacy to split cutover fences public browser, stale role and database writes',options,async()=>{
  await withRuntimeFixture({orders:65,jobs:10,rehearsal:'migration'},async(url,fixture)=>{
    const release=await prepareRelease(url);
    try {
      await setReleaseAdmission(url,'open');
      let before;
      await withServer(release.urls.legacy,{releaseId:release.id},async({origin})=>{
        const admin=await login(origin);
        before=await buy(admin,fixture,'release-legacy-paid');
        await use(release.urls.legacy,async held=>{
          await held.query('BEGIN');
          await held.query("UPDATE pos_security SET data=data WHERE id='main'");
          const closure=setReleaseAdmission(url,'closed');
          // Confirm the closing transaction has actually reached the conflicting advisory lock.
          let waiting=false;
          for(let i=0;i<50&&!waiting;i++){
            waiting=await use(url,async q=>(await q.query(`SELECT count(*)::int AS n FROM pg_locks
              WHERE locktype='advisory' AND classid=214415 AND objid=26 AND NOT granted`)).rows[0].n>0);
            if(!waiting)await sleep(20);
          }
          await held.query('COMMIT');
          await closure;
          assert.equal(waiting,true);
        });
        assert.equal((await admin.request('/api/order-history/'+before.id)).data.code,'MAINTENANCE');
        await assert.rejects(()=>use(release.urls.legacy,c=>c.query("UPDATE pos_security SET data=data WHERE id='main'")),{code:'55000'});
        assert.equal((await get(origin,'/api/health')).status,200);
      });
      const m=await offline(url);
      await assert.rejects(()=>m.rollbackWithoutWrites(),/state|rollback|transition|write/i);
      const mismatched = new Store(release.urls.legacy,env(release,'split'));
      try { await assert.rejects(()=>mismatched.init(),/identity, role or layout/i); }
      finally { await mismatched.pool.end(); }
      await use(release.urls.legacy,async c=>{
        await c.query("SELECT set_config('application_name','manna-split-v1',false)");
        await assert.rejects(()=>c.query("UPDATE app_state SET data=data WHERE id='main'"),{code:'42501'});
        await assert.rejects(()=>c.query("UPDATE manna_release.policy SET admission='open'"),{code:'42501'});
      });
      await use(release.urls.split,async c=>{
        await assert.rejects(()=>c.query("ALTER TABLE app_state DISABLE TRIGGER manna_release_writer"),{code:'42501'});
        await assert.rejects(()=>c.query("UPDATE manna_migration.authority SET fenced=false"),{code:'42501'});
        await assert.rejects(()=>c.query("UPDATE pos_security SET data=data WHERE id='main'"),{code:'55000'});
      });
      await assert.rejects(()=>setReleaseAdmission(url,'open'),/private validation/);
      await setReleaseAdmission(url,'validation');
      await withServer(release.urls.split,{releaseId:release.id,storage:'split'},async(publicOne)=>{
        await withServer(release.urls.split,{releaseId:release.id,storage:'split'},async(publicTwo)=>{
          for(const app of [publicOne,publicTwo]){
            const blocked=await get(app.origin,'/api/login',{method:'POST',body:{}});
            assert.equal(blocked.status,503);
            assert.equal(blocked.data.code,'MAINTENANCE');
          }
          await withServer(release.urls.validation,{releaseId:release.id,releaseAccess:'validation',storage:'split'},async({origin})=>{
            const privateAdmin=await login(origin);
            assert.equal((await privateAdmin.request('/api/order-history/'+before.id)).status,200);
            await buy(privateAdmin,fixture,'release-smoke-paid');
          });
          await setReleaseAdmission(url,'open');
          const [one,two]=await Promise.all([login(publicOne.origin),login(publicTwo.origin)]);
          const purchases=await Promise.all([buy(one,fixture,'release-parallel-1'),buy(two,fixture,'release-parallel-2')]);
          assert.equal(new Set(purchases.map(x=>x.code)).size,2);
          const deposit=await one.request('/api/customers/'+fixture.customer.id+'/deposit','POST',{
            kind:'OPENING',amount:25000,note:'Synthetic release recovery proof',requestId:'release-opening'
          });
          assert.equal(deposit.status,200);
          const backup=await one.request('/api/security/backups/check','POST',{});
          assert.equal(backup.status,200,backup.data?.error);
          assert.equal(backup.data.verified,true);
          await use(release.urls.split,async snapshot=>{
            await snapshot.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
            await snapshot.query('SELECT count(*) FROM manna_runtime_backups');
            await setReleaseAdmission(url,'closed');
            await assert.rejects(()=>snapshot.query('UPDATE manna_runtime_backups SET digest=digest'),{code:'40001'});
            await snapshot.query('ROLLBACK');
          });
          await m.fenceRecovery();
          assert.equal((await one.request('/api/order-history/'+purchases[0].id)).status,503);
          await m.reopen();
          assert.equal((await one.request('/api/order-history/'+purchases[0].id)).status,503);
          await setReleaseAdmission(url,'validation');
          await setReleaseAdmission(url,'open');
          for(const purchase of purchases){
            const receipts=await two.request('/api/orders/'+purchase.id+'/cash-receipts');
            assert.equal(receipts.status,200);
            assert.equal(receipts.data.length,1);
            assert.equal(receipts.data[0].amount,purchase.total);
          }
        });
      });
      await setReleaseAdmission(url,'closed');
      const wrong = new Store(release.urls.split,env(release,'split',{MANNA_RELEASE_DATABASE_ID:randomUUID()}));
      try { await assert.rejects(()=>wrong.init(),/identity, role or layout/); }
      finally { await wrong.pool.end(); }
      await setReleaseAdmission(url,'validation');
      const fallbackSource=process.env.MANNA_PHASE26_FALLBACK_SOURCE;
      await withServer(release.urls.validation,{releaseId:release.id,releaseAccess:'validation',storage:'split',source:fallbackSource},async({origin})=>{
        const admin=await login(origin);
        const detail=await admin.request('/api/order-history/'+before.id);
        assert.equal(detail.status,200);
        const started=await buy(admin,fixture,'release-restart-paid');
        assert.ok(started.id);
      });
    } finally {
      await release.close();
    }
  });
});
