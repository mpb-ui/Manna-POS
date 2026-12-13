import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { SplitMigration } from '../../lib/split-migration.js';
import { backupV2,restoreV2 } from '../../lib/split-recovery.js';
import { args,integer,login,sampleStats,saveReport,withServer } from './support.js';
import { withRuntimeFixture } from './split-fixture.js';
import { basket } from './generate-fixtures.js';

const options = args();
const type = options.type || 'migration';
if (!['migration','recovery'].includes(type)) throw new Error('Choose migration or recovery.');
const orders = integer(options.orders,1000,1,250000);
const jobs = integer(options.jobs,96,0,400);
const offline = options.mode === 'offline';
const cycles = integer(options.cycles,2,1,10);
const report = { type,offline,cycles,status:'Incomplete',steps:{},requests:[], samples:[] };
const pgPid = Number(process.env.MANNA_PHASE25_PG_PID);
let serverPid = null;
let current = 'setup';
let lastLegacyAck;
const startedAt = performance.now();

async function proc(pid,name,pattern) {
  if (!pid) return null;
  const text = await readFile('/proc/'+pid+'/'+name,'utf8').catch(()=>null);
  return Number(text?.match(pattern)?.[1]) * 1024 || null;
}

async function pgMemory() {
  if (!pgPid) return null;
  const base = '/proc/'+pgPid+'/task/'+pgPid+'/children';
  const childList = await readFile(base,'utf8').catch(()=>null);
  if (childList === null) return null;
  const pids = [pgPid,...childList.trim().split(/\s+/).filter(Boolean)];
  const pss = await Promise.all(pids.map(pid=>proc(pid,'smaps_rollup',/^Pss:\s+(\d+) kB/m)));
  return pss.some(value=>value===null) ? null : pss.reduce((a,b)=>a+b,0);
}

let sampling;
const monitor = setInterval(() => {
  if (sampling) return;
  sampling = Promise.all([proc(serverPid,'status',/^VmRSS:\s+(\d+) kB/m),pgMemory()])
    .then(([appRssBytes,pgPssBytes])=>report.samples.push({
      phase:current,ms:Math.round(performance.now()-startedAt),tool:process.memoryUsage(),appRssBytes,pgPssBytes
    })).finally(()=>{sampling=null;});
},250);
monitor.unref();

async function timed(name,work) {
  current = name;
  const start = performance.now();
  try {
    const value = await work();
    report.steps[name] = { status:'Passed',ms:Math.round(performance.now()-start) };
    return value;
  } catch (error) {
    report.steps[name] = { status:'Failed',ms:Math.round(performance.now()-start),code:error.code ?? null };
    throw error;
  }
}

async function stats(url) {
  const client = new pg.Client({connectionString:url});
  await client.connect();
  try {
    const {rows:[row]} = await client.query(`SELECT pg_current_wal_lsn() AS lsn,
      pg_database_size(current_database())::text AS "databaseBytes",temp_bytes::text AS "temporaryBytes",
      temp_files AS "temporaryFiles",deadlocks,sessions AS "databaseSessions",
      pg_total_relation_size('app_state')::text AS "appStateBytes",
      pg_total_relation_size('pg_toast.' || (SELECT relname FROM pg_class WHERE oid=(
        SELECT reltoastrelid FROM pg_class WHERE oid='app_state'::regclass)))::text AS "appStateToastBytes"
      FROM pg_stat_database WHERE datname=current_database()`);
    const filesystem = await statfs(tmpdir());
    return {...row,localTempFreeBytes:filesystem.bavail*filesystem.bsize};
  } finally { await client.end(); }
}

function deltaStats(a,b) {
  function number(lsn) { return BigInt('0x'+lsn.split('/')[0])*(1n<<32n)+BigInt('0x'+lsn.split('/')[1]); }
  return { walBytes:Number(number(b.lsn)-number(a.lsn)),temporaryBytes:Number(b.temporaryBytes)-Number(a.temporaryBytes),
    databaseGrowthBytes:Number(b.databaseBytes)-Number(a.databaseBytes),deadlocks:Number(b.deadlocks)-Number(a.deadlocks) };
}

function request(phase,session) {
  return async (name,path,method,body,expected=200) => {
    const r = await session.request(path,method,body);
    report.requests.push({phase,name,status:r.status,expected,ms:r.elapsedMs,bytes:r.responseBytes});
    assert.equal(r.status,expected,name+' status');
    return r.data;
  };
}

async function workload(phase,session,fixture,n=cycles) {
  const hit = request(phase,session);
  const customer = fixture.customer;
  const items = basket(1);
  let last;
  for (let i=0;i<n;i++) {
    const requestId = 'phase25-'+phase+'-'+i;
    const [,quote] = await Promise.all([
      hit('bootstrap','/api/bootstrap?scope=pos','GET'),
      hit('cart','/api/orders/check','POST',{items,customerId:customer.id})
    ]);
    const order = await hit('create','/api/orders','POST',{
      requestId,customerId:customer.id,customerName:customer.name,phone:customer.phone,
      items,fileReadiness:'READY',confirmed:true
    },201);
    assert.equal(order.total,quote.total,'quote and authoritative create calculation');
    const paid = await hit('payment','/api/orders/'+order.id+'/payments','POST',{
      requestId:requestId+'-paid',amount:order.total,method:'TUNAI'
    });
    assert.equal(paid.paidAmount,order.total,'committed payment equals invoice');
    last = {id:order.id,code:order.code,amount:order.total};
    if (phase!=='split') lastLegacyAck = performance.now();
  }
  return last;
}

async function migrate(url,fixture) {
  const m = new SplitMigration(url);
  let batches = 0,processedRecords = 0,processedBytes = 0,transactions = 0,deltaEntries = 0;
  const backfill = async () => {
    let result;
    do {
      result = await m.backfill({records:512});
      batches++; processedRecords+=result.records; processedBytes+=result.bytes;
    } while (!result.done);
  };
  const replay = async () => {
    let result;
    do {
      result = await m.replay();
      transactions+=result.transactions;deltaEntries+=result.entries;
    } while (!result.done);
  };
  let cutoff,closedAt,switchedAt,baselineLast;
  await timed('preflight',async () => {
    const p = await m.preflight();
    report.preflight = p;
    assert.deepEqual(p.blockers,[]);
  });
  report.before = await stats(url);
  await withServer(url,{source:options.source,profiling:false},async server => {
    serverPid=server.pid;
    const awaitedSession = await login(server.origin);
    if (offline) {
      baselineLast = { id:fixture.oldestId };
      await timed('legacyReadiness',async()=>{
        const hit = request('legacy-readiness',awaitedSession);
        await hit('historical-invoice','/api/order-history/'+baselineLast.id,'GET');
      });
    } else {
      const baselineResources = await stats(url);
      baselineLast = await timed('legacy',()=>workload('legacy',awaitedSession,fixture));
      report.stageResources = { legacy:deltaStats(baselineResources,await stats(url)) };
    }
    async function online(name,work) {
      await timed(name,async () => {
        const before=await stats(url);
        const outcomes = await Promise.allSettled([work(),workload(name,awaitedSession,fixture)]);
        report.stageResources[name]=deltaStats(before,await stats(url));
        for (const result of outcomes) if (result.status==='rejected') throw result.reason;
      });
    }
    async function install() {
      if (offline) cutoff=performance.now();
      await m.install({offline});
    }
    await timed('install',install);
    if (!offline) await online('capture',async()=>{});
    await timed('snapshot',()=>m.snapshot());
    if (offline) await timed('backfill',backfill); else await online('backfill',backfill);
    if (offline) await timed('replay',replay); else await online('replay',replay);
    cutoff ??= performance.now();
    await timed('fence',()=>m.fence());
    closedAt=performance.now();
    await timed('finalReplay',replay);
  });
  serverPid=null;
  report.reconciliation = await timed('cutover',()=>m.cutover());
  await timed('openAuthority',()=>m.reopen());
  switchedAt=performance.now();
  report.storage = await m.status();
  report.after = await stats(url);
  const startup = performance.now();
  await withServer(url,{storage:'split',profiling:false},async server => {
    report.steps.splitStartup = { status:'Passed',ms:Math.round(performance.now()-startup) };
    serverPid=server.pid;
    const session = await login(server.origin);
    await timed('splitSmoke',async()=>{
      assert.equal((await session.request('/api/order-history/'+baselineLast.id)).status,200);
      const created=await workload('split',session,fixture,1);
      assert.notEqual(created.code,baselineLast.code);
      report.downtime = { fenceRequestToDBOpenMs:Math.round(switchedAt-cutoff),
        fenceDrainedToDBOpenMs:Math.round(switchedAt-closedAt),
        fenceRequestToFirstCompletedSplitCycleMs:Math.round(performance.now()-cutoff),
        lastLegacyAckToFirstCompletedSplitCycleMs:lastLegacyAck === undefined ? null
          : Math.round(performance.now()-lastLegacyAck) };
    });
  });
  serverPid=null;
  report.backfill = { batches,processedRecords,processedBytes };
  report.replay = { transactions,deltaEntries };
  report.migrationIO = deltaStats(report.before,report.after);
}

async function recover(url,fixture) {
  const directory = await mkdtemp(join(tmpdir(),'manna25-recovery-'));
  const key = { id:'synthetic-rehearsal',secret:randomBytes(32) };
  try {
    const client = new pg.Client({connectionString:url});
    await client.connect();
    try {
      await client.query(`UPDATE app_state SET data=jsonb_set(data,'{phase25SyntheticAsset}',to_jsonb(repeat('asset',900000)))
        WHERE id='main'`);
    } finally { await client.end(); }
    report.before = await stats(url);
    const archive = await timed('backup',()=>backupV2(url,directory,key));
    report.archive={logicalBytes:archive.manifest.logicalBytes,size:archive.archiveBytes,segments:archive.manifest.segments.length,
      rows:archive.manifest.rows,sourceGeneration:archive.manifest.recoveryPoint.generation};
    await withRuntimeFixture({orders:0,jobs:0,storage:'split',emptyRecoveryTarget:true,rehearsal:'recovery'},async target=>{
      report.targetBefore = await stats(target);
      const restored = await timed('restore',()=>restoreV2(target,archive.directory,key));
      report.recovery={destinationVerified:restored.destinationVerified,summary:restored.summary,policy:restored.policy};
      report.targetAfter=await stats(target);
      report.restoreIO=deltaStats(report.targetBefore,report.targetAfter);
      await timed('runtimeRecovery',()=>withServer(target,{storage:'split',profiling:false},async server=>{
        serverPid=server.pid;
        const session=await login(server.origin);
        assert.equal((await session.request('/api/order-history/'+fixture.oldestId)).status,200);
        assert.equal((await session.request('/api/bootstrap?scope=pos')).status,200);
      }));
      serverPid=null;
    });
  } finally { await rm(directory,{recursive:true,force:true}); }
}

try {
  await withRuntimeFixture({orders,jobs,rehearsal:'migration',storage:type==='recovery'?'split':'legacy'},async (url,fixture)=>{
    report.fixture = { configuration:fixture.config,counts:fixture.counts,storage:fixture.storage,postgres:fixture.postgres };
    await (type==='recovery'?recover:migrate)(url,fixture);
  });
  report.status='Passed';
} catch (error) {
  report.status = Object.keys(report.steps).length?'Failed':'Incomplete';
  report.failure = { phase:current, code:error.code??null, name:error.name };
  if (error.code?.startsWith('ERR_ASSERTION')) report.failure.check=error.message.slice(0,140);
} finally { clearInterval(monitor); await sampling; }
report.requestsSummary = {};
for (const {phase,name} of report.requests) {
  const key = phase+'/'+name;
  if (Object.hasOwn(report.requestsSummary,key)) continue;
  const samples = report.requests.filter(row=>row.phase===phase&&row.name===name);
  const successes = samples.filter(row=>row.status===row.expected);
  report.requestsSummary[key] = {successes:successes.length,failures:samples.length-successes.length,
    latencyMs:sampleStats(successes.map(row=>row.ms))};
}
await saveReport('phase-2a5-rehearsal',options,report);
if (report.status!=='Passed') process.exitCode=1;
