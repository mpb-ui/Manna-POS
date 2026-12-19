import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import pg from 'pg';
import { backupV2 } from '../../lib/split-recovery.js';
import { rehearsePaidOrder, verifyPaidOrder } from './controlled-release-flow.js';
import { withRuntimeFixture } from './split-fixture.js';
import { args, guardIsolated, integer, login, saveReport, withServer } from './support.js';

guardIsolated();
if (process.env.MANNA_MIGRATION_REHEARSAL !== '1') throw new Error('Enable the isolated migration rehearsal.');
const options = args();
if (!options['pg-bin']) throw new Error('Pass --pg-bin with PostgreSQL initdb and pg_ctl for a disposable local cluster.');

const root = await mkdtemp(join(tmpdir(),'manna-pitr-'));
const source = join(root,'source');
const recovery = join(root,'restored');
const wal = join(root,'wal-archive');
const passwordFile = join(root,'init-password');
const sourceLog = join(root,'source.log');
const recoveryLog = join(root,'recovery.log');
const pgBin = resolve(options['pg-bin']);
const execute = promisify(execFile);
const archiveKey = { id:'synthetic-pitr-point',secret:randomBytes(32) };
const orders = integer(options.orders,1000,1,2500);
const report = { state:'Incomplete', fixture:'Manna POS synthetic split storage', point:'named local WAL restore point', timings:[] };
const previousDatabase = process.env.PERF_DATABASE_URL;
let runningDirectory;
let stage = 'initialize';

const shellPath = value => "'" + value.replaceAll("'","'\\''") + "'";
const configText = value => "'" + value.replaceAll("'","''") + "'";
const command = (name, args) => execute(join(pgBin,name),args,{timeout:60_000});

async function measure(label, work) {
  stage = label;
  const started = performance.now();
  const value = await work();
  report.timings.push({ name:label,ms:Math.round(performance.now()-started) });
  return value;
}

async function localPort() {
  const server = createServer();
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const { port } = server.address();
  await new Promise(resolve=>server.close(resolve));
  return port;
}

async function start(directory, log) {
  runningDirectory = directory;
  await command('pg_ctl',['-D',directory,'-l',log,'-t','45','-w','start']);
}

async function stop() {
  if (!runningDirectory) return;
  await command('pg_ctl',['-D',runningDirectory,'-m','fast','-t','30','-w','stop']);
  runningDirectory = undefined;
}

async function query(url, text) {
  const client = new pg.Client({ connectionString:url,application_name:'manna-synthetic-pitr',connectionTimeoutMillis:4000 });
  await client.connect();
  try { return await client.query(text); }
  finally { await client.end(); }
}

async function verifyArchived(url, segment) {
  assert.match(segment,/^[0-9A-F]{24}$/);
  for (let attempt=0;attempt<120;attempt++) {
    const archived = await stat(join(wal,segment)).catch(()=>null);
    if (archived?.size === 16*1024*1024) return;
    await sleep(250);
  }
  const {rows:[stats]} = await query(url,'SELECT failed_count::text FROM pg_stat_archiver');
  throw new Error('Required WAL did not archive. Archiver failures '+stats.failed_count);
}

try {
  const port = await localPort();
  const password = randomBytes(24).toString('hex');
  await mkdir(wal,{mode:0o700});
  await writeFile(passwordFile,password+'\n',{flag:'wx',mode:0o600});
  await command('initdb',['-D',source,'--username=manna_perf','--auth=scram-sha-256','--pwfile='+passwordFile]);
  await rm(passwordFile);
  const destination = shellPath(join(wal,'%f'));
  const pending = shellPath(join(wal,'%f.pending'));
  const archiveCommand = 'if test -f '+destination+'; then cmp -s "%p" '+destination+
    '; else cp "%p" '+pending+' && mv '+pending+' '+destination+'; fi';
  await appendFile(join(source,'postgresql.conf'),[
    '',"listen_addresses = '127.0.0.1'","unix_socket_directories = ''",'port = '+port,
    "archive_mode = 'on'",'archive_command = '+configText(archiveCommand),''
  ].join('\n'));
  await start(source,sourceLog);
  process.env.PERF_DATABASE_URL = 'postgresql://manna_perf:'+password+'@127.0.0.1:'+port+'/postgres';
  await withRuntimeFixture({orders,jobs:96,storage:'split',rehearsal:'migration'},async (url,fixture)=>{
    report.postgres = fixture.postgres;
    report.fixtureOrders = fixture.counts.orders;
    let beforeSnapshot,afterSnapshot,afterTarget;
    await withServer(url,{storage:'split'},async ({origin})=>{
      const owner = await login(origin);
      beforeSnapshot = await rehearsePaidOrder(owner,fixture,'wal-before-snapshot');
    });
    const snapshot = await measure('backup-v2-snapshot',()=>backupV2(url,join(root,'snapshot'),archiveKey));
    report.snapshotArchiveBytes = snapshot.archiveBytes;
    const snapshotFinished = Date.now();
    // Take an independent, clean physical base before the later transaction.
    await measure('copy-clean-physical-base',async ()=>{
      await stop();
      await cp(source,recovery,{recursive:true});
      await start(source,sourceLog);
    });
    await withServer(url,{storage:'split'},async ({origin})=>{
      const owner = await login(origin);
      afterSnapshot = await rehearsePaidOrder(owner,fixture,'wal-after-snapshot');
      report.snapshotToLaterAcknowledgementMs = Date.now()-snapshotFinished;
      const {rows:[point]} = await query(url,"SELECT pg_create_restore_point('manna_after_payment')::text AS lsn");
      report.targetLsn = point.lsn;
      afterTarget = await rehearsePaidOrder(owner,fixture,'wal-after-recovery-target');
    });
    await measure('flush-and-verify-archived-wal',async ()=>{
      const {rows:[point]} = await query(url,'SELECT pg_walfile_name(pg_current_wal_insert_lsn()) AS segment');
      await query(url,'SELECT pg_switch_wal()');
      await verifyArchived(url,point.segment);
    });
    await stop();
    await rm(source,{recursive:true});
    await appendFile(join(recovery,'postgresql.conf'),[
      '',"archive_mode = 'off'",'restore_command = '+configText('cp '+destination+' "%p"'),
      "recovery_target_name = 'manna_after_payment'","recovery_target_action = 'promote'",''
    ].join('\n'));
    await writeFile(join(recovery,'recovery.signal'),'',{flag:'wx',mode:0o600});

    await measure('replay-independent-wal',async ()=>{
      await start(recovery,recoveryLog);
      const log = await readFile(recoveryLog,'utf8');
      assert.match(log,/recovery stopping at restore point "manna_after_payment"/);
      assert.equal((await query(url,'SELECT pg_is_in_recovery() AS active')).rows[0].active,false);
    });
    await measure('reconcile-restored-orders-and-payments',async ()=>{
      await withServer(url,{storage:'split'},async ({origin})=>{
        const owner = await login(origin);
        await verifyPaidOrder(owner,beforeSnapshot);
        await verifyPaidOrder(owner,afterSnapshot);
        assert.equal((await owner.request('/api/order-history/'+afterTarget.id)).status,404);
      });
    });
    report.recovered = { sourceRemoved:true,beforeSnapshotPaidOrders:1,afterSnapshotPaidOrders:1,afterTargetOrdersExcluded:1 };
  });
  report.state = 'Passed';
} catch (error) {
  report.state = 'Failed';
  report.error = { stage,code:error.code??error.name };
  process.exitCode = 1;
} finally {
  await stop().catch(()=>{ process.exitCode=1; report.cleanup='Incomplete'; });
  if (previousDatabase === undefined) delete process.env.PERF_DATABASE_URL;
  else process.env.PERF_DATABASE_URL = previousDatabase;
  archiveKey.secret.fill(0);
  if (!runningDirectory) await rm(root,{recursive:true,force:true});
  await saveReport('phase-2a6-local-wal-pitr',options,report);
}
