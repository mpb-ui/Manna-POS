import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp,open,readFile,rm,statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { encryptBackup,decryptBackup } from '../../lib/backups.js';
import { barcodeBackupSelect } from '../../lib/pos-barcode-store.js';
import { connectRehearsal,atomic } from '../../lib/migration-data.js';
import { prepareRelease,setReleaseAdmission } from '../../lib/release-rehearsal.js';
import { backupV2,restoreV2 } from '../../lib/split-recovery.js';
import { completeOfflineMigration,rehearsePaidOrder,verifyPaidOrder } from './controlled-release-flow.js';
import { runReadinessWorkload,summarizeRequests } from './readiness-workload.js';
import { withRuntimeFixture } from './split-fixture.js';
import { args,get,integer,login,saveReport,withServer } from './support.js';

const options=args();
const orders=integer(options.orders,1000,1,25000);
const jobs=integer(options.jobs,96,1,400);
const seconds=integer(options['mixed-seconds'],0,0,36000);
const legacyWrites=options['legacy-writes']!=='no';
const archives=await mkdtemp(join(tmpdir(),'manna-controlled-archive-'));
const key={id:'synthetic-controlled-recovery',secret:randomBytes(32)};
const report={state:'Incomplete',profile:{applicationEnforced:false,postgresEnforced:false,operatorEnforced:false},
  conditions:{legacyWrites,hardDiskLimit:false,archive:'separate local directory'},timings:[],physical:[],runtimes:[]};
const exec=promisify(execFile);
let phase='fixture-allocation', activePid, pending;

async function disk(directory) {
  if(!directory)return null;
  try {return Number((await exec('du',['-s','--block-size=1','--',directory],{timeout:3000})).stdout.split(/\s+/)[0]);}
  catch {return null;}
}

async function rss(pid) {
  if(!pid)return null;
  const txt=await readFile('/proc/'+pid+'/status','utf8').catch(()=>null);
  return txt ? Number(txt.match(/^VmRSS:\s+(\d+) kB/m)?.[1])*1024 : null;
}

async function sample() {
  const pgDir=process.env.MANNA_PHASE26_PG_DATA;
  const at=Date.now(), step=phase;
  const [pgDisk,walDisk,tempDisk,archiveDisk,appRss,available]=await Promise.all([
    disk(pgDir),disk(pgDir&&join(pgDir,'pg_wal')),disk(pgDir&&join(pgDir,'base/pgsql_tmp')),
    disk(archives),rss(activePid),statfs(pgDir||tmpdir()).catch(()=>null)
  ]);
  report.physical.push({at,step,pgDisk,walDisk,tempDisk,archiveDisk,appRss,
    operatorRss:process.memoryUsage().rss,freeDisk:available?available.bavail*available.bsize:null});
}

const timer=setInterval(()=>{
  if(!pending)pending=sample().finally(()=>{pending=null;});
},350);
timer.unref();

async function measure(name,work) {
  phase=name;
  const at=performance.now();
  try {
    const value=await work();
    report.timings.push({name,ms:Math.round(performance.now()-at),status:'Passed'});
    return value;
  } catch(error) {
    report.timings.push({name,ms:Math.round(performance.now()-at),status:'Failed',code:error.code??error.name});
    throw error;
  }
}

async function launch(url,config,work) {
  const previous=activePid,started=performance.now();
  return withServer(url,{...config,profiling:false},async app=>{
    activePid=app.pid;
    report.runtimes.push({mode:config.storage??'legacy',access:config.releaseAccess??'public',
      bootMs:Math.round(performance.now()-started)});
    try {return await work(app);} finally {activePid=previous;}
  });
}

async function legacyPoint(url) {
  const client=await connectRehearsal(url,['migration']);
  try {
    return await atomic(client,'ISOLATION LEVEL REPEATABLE READ READ ONLY',async()=>{
      const {rows:[size]}=await client.query(`SELECT octet_length(data::text) AS bytes FROM (${barcodeBackupSelect}) AS source`);
      if(size.bytes>100*1024*1024-4096)throw new Error('Legacy archive exceeds the bounded Backup V1 representation.');
      const {rows:[{data}]}=await client.query(barcodeBackupSelect);
      const passphrase=randomBytes(24).toString('hex'), archive=await encryptBackup(data,passphrase);
      const path=join(archives,'legacy-v1.mannabackup');
      const file=await open(path,'wx',0o600);
      try {await file.writeFile(JSON.stringify(archive));await file.sync();}finally{await file.close();}
      const verified=await decryptBackup(JSON.parse(await readFile(path)),passphrase);
      return {orders:verified.summary.orders,logicalBytes:size.bytes,verified:true};
    });
  } finally {await client.end();}
}

async function mixedWorkload(origin,url,fixture) {
  const mixed={events:[],phases:{},assertions:{}};
  await runReadinessWorkload(origin,url,{...fixture,storage:{...fixture.storage,mode:'split'}},{
    coverage:'extended',runtimeSplitComparison:true,mixedSeconds:seconds,idleSeconds:2,writeIntervalSeconds:18,masterSamples:0
  },mixed);
  const duration=mixed.phases.mixed.endAt-mixed.phases.mixed.startAt;
  const stats=summarizeRequests(mixed.events,'mixed',duration);
  const missed=Object.fromEntries(Object.entries(mixed.scheduleRequired??{}).map(([name,count])=>
    [name,Math.max(0,count-(stats.operations[name]?.attempted??0))]));
  const failures=mixed.events.filter(row=>row.status!=='ok').map(({name,status,code})=>({name,status,code}));
  const a=mixed.assertions;
  report.mixed={seconds,stats,missed,failures,assertions:a};
  assert.ok(!failures.length && !Object.values(missed).some(Boolean) &&
    [a.permissionDenied,a.orders?.reconciled,a.stock?.manual,a.stock?.retail,a.deposit,a.cash,a.invoiceUnique].every(v=>v===true),
    'Mixed workload must finish with no failed or missed transactions.');
}

try {
  let archive, retained, afterArchive, gapMs;
  await withRuntimeFixture({orders,jobs,rehearsal:'migration'},async(url,fixture)=>{
    report.fixture={config:fixture.config,counts:fixture.counts,postgres:fixture.postgres};
    const profile=await measure('prepare-roles',()=>prepareRelease(url));
    const app={storage:'split',releaseId:profile.id};
    try {
      await setReleaseAdmission(url,'open');
      let acknowledged,closed;
      await launch(profile.urls.legacy,{releaseId:profile.id},async({origin})=>{
        const owner=await login(origin);
        if(legacyWrites){
          retained=await measure('legacy-checkout-and-payment',()=>rehearsePaidOrder(owner,fixture,'release-before-fence'));
          acknowledged=Date.now();
        }else assert.equal((await owner.request('/api/order-history/'+fixture.oldestId)).status,200);
        closed=Date.now();
        await measure('close-public-admission',()=>setReleaseAdmission(url,'closed'));
        assert.equal((await owner.request('/api/bootstrap?view=pos')).data.code,'MAINTENANCE');
      });
      report.legacyRecovery=await measure('fenced-legacy-recovery-point',()=>legacyPoint(url));
      const result=await completeOfflineMigration(url,measure);
      report.migration={batches:result.batches,snapshot:result.snapshot,reconciliation:result.reconciliation};
      await setReleaseAdmission(url,'validation');
      await launch(profile.urls.split,app,async publicApp=>{
        const blocked=await get(publicApp.origin,'/api/login',{method:'POST',body:{}});
        assert.equal(blocked.data.code,'MAINTENANCE');
        await launch(profile.urls.validation,{...app,releaseAccess:'validation'},async({origin})=>{
          const operator=await login(origin);
          if(retained)await verifyPaidOrder(operator,retained);
          await measure('private-validation',()=>rehearsePaidOrder(operator,fixture,'release-private-smoke'));
        });
        await measure('reopen-public-admission',()=>setReleaseAdmission(url,'open'));
        const owner=await login(publicApp.origin);
        retained=await measure('first-public-payment',()=>rehearsePaidOrder(owner,fixture,'release-first-public-paid'));
        report.interruption={fenceToFirstPublicPaidMs:Date.now()-closed,
          lastLegacyAckToFirstPublicPaidMs:acknowledged?Date.now()-acknowledged:null};
        if(seconds)await measure('mixed-workload',()=>mixedWorkload(publicApp.origin,url,fixture));
        archive=await measure('backup-v2',()=>backupV2(url,archives,key));
        const finished=Date.now();
        afterArchive=await rehearsePaidOrder(owner,fixture,'release-after-offsite-snapshot');
        gapMs=Date.now()-finished;
      });
      await result.migration.fenceRecovery();
      await result.migration.reopen();
      await setReleaseAdmission(url,'validation');
      await launch(profile.urls.validation,{...app,releaseAccess:'validation',source:options.fallback},async({origin})=>{
        const owner=await login(origin);
        await verifyPaidOrder(owner,retained);
        await verifyPaidOrder(owner,afterArchive);
      });
      report.fallback={ordersVerified:2,distinctBuild:!!options.fallback};
      await setReleaseAdmission(url,'closed');
    } finally {await profile.close();}
  }); // The fixture allocator drops the original synthetic database before recovery.
  report.archive={bytes:archive.archiveBytes,rows:archive.manifest.rows,segments:archive.manifest.segments.length};
  await withRuntimeFixture({orders:0,jobs:0,storage:'split',emptyRecoveryTarget:true,rehearsal:'recovery'},async(url)=>{
    const restored=await measure('restore-v2',()=>restoreV2(url,archive.directory,key));
    assert.equal(restored.destinationVerified,true);
    const recovered=await prepareRelease(url,{recovered:true});
    try {
      await setReleaseAdmission(url,'validation');
      await launch(recovered.urls.validation,{storage:'split',releaseAccess:'validation',releaseId:recovered.id},async({origin})=>{
        const owner=await login(origin);
        await verifyPaidOrder(owner,retained);
        assert.equal((await owner.request('/api/order-history/'+afterArchive.id)).status,404);
      });
      report.recovery={destinationVerified:true,unrecoveredOrders:1,unrecoveredPayments:1,
        elapsedFromVerifiedArchiveToAcknowledgementMs:gapMs};
    }finally{await recovered.close();}
  });
  report.state='Passed';
} catch(error) {
  report.state='Failed';
  report.error={code:error.code??null,name:error.name,phase,message:error.message.slice(0,180)};
  process.exitCode=1;
}finally{
  clearInterval(timer);
  await pending;
  await sample();
  key.secret.fill(0);
  await rm(archives,{recursive:true,force:true});
}
await saveReport('phase-2a6-local-controlled-release',options,report);
