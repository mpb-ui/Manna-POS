import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { SplitMigration } from '../lib/split-migration.js';
import { attestFixture, requireRehearsal } from '../lib/migration-data.js';
import { backupV2, restoreV2 } from '../lib/split-recovery.js';
import { encryptBackup } from '../lib/backups.js';
import { barcodeBackupSelect } from '../lib/pos-barcode-store.js';
import { Store } from '../lib/store.js';
import { basket } from '../scripts/performance/generate-fixtures.js';
import { withRuntimeFixture } from '../scripts/performance/split-fixture.js';
import { login, root, withDatabase, withServer } from '../scripts/performance/support.js';

const enabled = process.env.MANNA_PERF_ISOLATED === '1' && process.env.MANNA_MIGRATION_REHEARSAL === '1' && process.env.PERF_DATABASE_URL;
const options = { skip: enabled ? false : 'Requires an explicitly enabled isolated PostgreSQL rehearsal', timeout: 120_000 };

async function connection(url, work, application_name) {
  const client = new pg.Client({ connectionString:url, application_name });
  await client.connect();
  try { return await work(client); }
  finally { await client.end(); }
}

const sql = (url, query, args) => connection(url, client => client.query(query,args));

async function finishBackfill(migration) {
  let batch;
  do { batch = await migration.backfill({ records:37 }); } while (!batch.done);
}

async function catchUp(migration) {
  let replay;
  do { replay = await migration.replay({ transactions:2 }); } while (!replay.done);
}

async function ready(migration, offline = false) {
  await migration.install({ offline });
  await migration.snapshot();
  await finishBackfill(migration);
  await catchUp(migration);
  await migration.fence();
  await catchUp(migration);
}

async function order(client, fixture, requestId) {
  const { id, name, phone } = fixture.customer;
  const res = await client.request('/api/orders','POST',{
    requestId,customerId:id,customerName:name,phone,items:basket(1),fileReadiness:'READY',confirmed:true
  });
  assert.equal(res.status,201);
  return res.data;
}

async function payment(client, purchase, requestId) {
  const res = await client.request('/api/orders/'+purchase.id+'/payments','POST',{
    method:'TUNAI',amount:purchase.total,requestId
  });
  assert.equal(res.status,200);
  assert.equal(res.data.paidAmount,purchase.total);
  return res.data;
}

const coreDigest = async url => (await sql(url,`SELECT md5(data::text) AS digest FROM app_state WHERE id='main'`)).rows[0].digest;

test('rehearsal scope rejects non-loopback and production targets', () => {
  const env = { MANNA_PERF_ISOLATED:'1',MANNA_MIGRATION_REHEARSAL:'1' };
  const named = 'postgres://manna_perf@127.0.0.1:2345/manna_perf_000000000000000000';
  assert.throws(() => requireRehearsal(named,{}), /activation/);
  assert.throws(() => requireRehearsal(named,{ ...env,NODE_ENV:'production' }), /synthetic/);
  assert.throws(() => requireRehearsal(named,{ ...env,RENDER:'true' }), /synthetic/);
  assert.throws(() => requireRehearsal(named.replace('127.0.0.1','example.invalid'),env), /synthetic/);
});

test('read-only preflight detects malformed legacy and requires fixture attestation',options,async () => {
  await withRuntimeFixture({ orders:10 },async url => {
    await assert.rejects(() => new SplitMigration(url).preflight(),/attestation/);
  });
  await withRuntimeFixture({ orders:10,rehearsal:'migration' },async url => {
    await sql(url,`UPDATE app_state SET data=jsonb_set(data,'{orders,0,id}','null') WHERE id='main'`);
    const before = await coreDigest(url);
    const m = new SplitMigration(url);
    assert.ok((await m.preflight()).blockers.includes('invalidOrderIds'));
    await assert.rejects(() => m.install(),/incompatible/);
    assert.equal(await coreDigest(url),before);
    assert.equal((await sql(url,"SELECT to_regnamespace('manna_migration') AS schema")).rows[0].schema,null);
  });
});

test('verified online cutover keeps concurrent HTTP orders, payment and committed split writes',options,async () => {
  await withRuntimeFixture({ orders:75,rehearsal:'migration' },async (url,fixture) => {
    const m = new SplitMigration(url);
    let recorded;
    await withServer(url,{},async one => withServer(url,{},async two => {
      const a = await login(one.origin);
      const b = await login(two.origin);
      await m.install();
      const [created,snapshot] = await Promise.all([order(a,fixture,'phase25-before-boundary'),m.snapshot()]);
      assert.ok(snapshot.records > 0);
      const first = await m.backfill({ records:9 });
      assert.ok(first.records);
      const initial = await m.status();
      // Simulate an aborted batch after the snapshot and resume in a fresh operator connection.
      await sql(url,`CREATE FUNCTION manna_migration.reject_batch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          RAISE EXCEPTION 'Synthetic failure' USING ERRCODE='53100'; END $$;
        CREATE TRIGGER reject_batch BEFORE INSERT ON manna_migration.target_rows
          FOR EACH ROW EXECUTE FUNCTION manna_migration.reject_batch()`);
      await assert.rejects(() => m.backfill({ records:7 }),{ code:'53100' });
      assert.equal((await m.status()).processed_records,initial.processed_records);
      await sql(url,'DROP TRIGGER reject_batch ON manna_migration.target_rows');
      [recorded] = await Promise.all([payment(b,created,'phase25-pay-boundary'),finishBackfill(new SplitMigration(url))]);
      await catchUp(m);
      await connection(url,async held => {
        await held.query('BEGIN');
        await held.query(`UPDATE app_state SET data=jsonb_set(data,'{phase25FenceProbe}','true') WHERE id='main'`);
        const fencing = m.fence();
        let blocked = false;
        for (let attempts=0; attempts<100 && !blocked; attempts++) {
          await held.query('SELECT pg_stat_clear_snapshot()');
          const { rows:[check] } = await held.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
            WHERE datname=current_database() AND wait_event_type='Lock'
              AND query LIKE 'UPDATE manna_migration.authority SET fenced=true%') AS blocked`);
          blocked = check.blocked;
          if (!blocked) await sleep(15);
        }
        await held.query('COMMIT');
        await fencing;
        assert.ok(blocked,'existing writer held the fence until commit');
      });
      await assert.rejects(() => sql(url,"UPDATE pos_security SET data=data WHERE id='main'"),{ code:'55000' });
      await assert.rejects(() => m.cutover(),/watermark/);
    }));
    await catchUp(m);
    const before = await coreDigest(url);
    // Force failure after the legacy data update and before completing the split schema.
    await sql(url,'CREATE INDEX runtime_order_id ON app_state(id)');
    await assert.rejects(() => m.cutover(),{ code:'42P07' });
    assert.equal(await coreDigest(url),before);
    assert.equal((await m.status()).mode,'legacy');
    assert.equal((await m.status()).fenced,true);
    await sql(url,'DROP INDEX runtime_order_id');
    const result = await m.cutover();
    assert.ok(result.domains.find(row=>row.domain==='cashReceipts').records>0);
    assert.equal((await m.status()).reconciled,true);
    await m.reopen();
    await assert.rejects(() => sql(url,"UPDATE app_state SET data=data WHERE id='main'"),{ code:'55000' });
    let committed;
    await withServer(url,{storage:'split'},async ({origin}) => {
      const admin = await login(origin);
      assert.equal((await admin.request('/api/order-history/'+recorded.id)).status,200);
      committed = await payment(admin,await order(admin,fixture,'phase25-after-switch'),'phase25-post-pay');
    });
    await m.fenceRecovery();
    await assert.rejects(() => m.rollbackWithoutWrites(),/state/);
    await m.reopen();
    const source = process.env.MANNA_PHASE25_REFERENCE_SOURCE;
    await withServer(url,{ storage:'split',compatibleSplit:true,source },async ({origin}) => {
      const admin = await login(origin);
      assert.equal((await admin.request('/api/order-history/'+committed.id)).status,200);
      const { rows:[entry] } = await sql(url,`SELECT payload->'paidAmount' AS paid,payload->>'code' AS invoice
        FROM manna_runtime_records WHERE section='orders' AND record_id=$1`,[committed.id]);
      assert.deepEqual(entry,{paid:committed.total,invoice:committed.code});
    });
  });
});

test('replay rejects missing or modified deltas and a lost operator connection is resumable',options,async () => {
  await withRuntimeFixture({ orders:15,rehearsal:'migration' },async url => {
    const m = new SplitMigration(url);
    await m.install();
    await m.snapshot();
    await finishBackfill(m);
    await connection(url,async client => {
      const { rows:[{ pid }] } = await client.query('SELECT pg_backend_pid() AS pid');
      client.on('error',()=>{});
      await client.query('BEGIN');
      await client.query("UPDATE app_state SET data=jsonb_set(data,'{phase25Kill}','true') WHERE id='main'");
      await sql(url,'SELECT pg_terminate_backend($1)',[pid]);
    });
    assert.equal((await m.status()).watermark,'0');
    await sql(url,"UPDATE app_state SET data=jsonb_set(data,'{phase25Committed}','true') WHERE id='main'");
    await sql(url,"UPDATE manna_migration.delta SET payload='false' WHERE sequence=1");
    await assert.rejects(() => m.replay(),/payload verification/);
    assert.equal((await m.status()).replay_watermark,'0');
    await sql(url,"UPDATE manna_migration.delta SET payload='true' WHERE sequence=1");
    await sql(url,'INSERT INTO manna_migration.event SELECT 2,xid,version,entries,digest,envelope,created_at FROM manna_migration.event WHERE sequence=1');
    await assert.rejects(() => m.replay(),/watermark/);
    await sql(url,'DELETE FROM manna_migration.event WHERE sequence=2');
    await catchUp(m);
    assert.equal((await m.status()).replay_watermark,'1');
    await sql(url,'UPDATE manna_migration.authority SET watermark=2 WHERE singleton');
    await assert.rejects(() => m.replay(),/Missing committed delta/);
    await m.rollbackWithoutWrites();
    assert.equal((await m.status()).state,'ROLLED_BACK');
  });
});

test('offline cutover can restore an exact legacy before-image before reopening split',options,async () => {
  await withRuntimeFixture({ orders:25,rehearsal:'migration' },async url => {
    const m = new SplitMigration(url);
    const before = await coreDigest(url);
    await ready(m,true);
    await m.cutover();
    assert.equal((await m.status()).mode,'split');
    await m.rollbackWithoutWrites();
    assert.equal(await coreDigest(url),before);
    assert.equal((await m.status()).fenced,false);
    const {rows:[row]} = await sql(url,`SELECT to_regclass('manna_runtime_layout') AS layout`);
    assert.equal(row.layout,null);
  });
});

test('Backup V2 restores verified large records, invalidates sessions and holds pending notifications',options,async () => {
  const directory = await mkdtemp('/tmp/manna-v2-');
  const key = { id:'synthetic-test',secret:randomBytes(32) };
  try {
    await withRuntimeFixture({orders:40,storage:'split',rehearsal:'migration'},async (source,fixture) => {
      const device = randomUUID(), pending = randomUUID(), live = randomUUID();
      let persistedInventory, paid;
      await withServer(source,{storage:'split'},async ({origin})=>{
        const admin = await login(origin);
        const deposit = await admin.request('/api/customers/'+fixture.customer.id+'/deposit','POST',{
          kind:'OPENING',amount:20000,note:'Synthetic recovery deposit',requestId:'phase25-backup-deposit'
        });
        assert.equal(deposit.status,200);
        paid = await payment(admin,await order(admin,fixture,'phase25-backup-order'),'phase25-backup-payment');
        const stock = await admin.request('/api/stock-balances');
        assert.equal(stock.status,200);
        persistedInventory = stock.data.inventory;
      });
      await sql(source,`UPDATE app_state SET data=jsonb_set(data,'{phase25SyntheticMedia}',to_jsonb(repeat('buatan',680000)))
        WHERE id='main'`);
      await sql(source,`UPDATE manna_runtime_records SET payload=payload||jsonb_build_object('payments',
        COALESCE(payload->'payments','[]') || jsonb_build_array(jsonb_build_object(
          'id','synthetic-po','type','PO','amount',0,'poAttachment',
          jsonb_build_object('name','synthetic.pdf','dataUrl','data:application/pdf;base64,'||repeat('QUJD',640000))
        ))) WHERE section='orders' AND record_id=$1`,[fixture.latestId]);
      await sql(source,`UPDATE pos_security SET data=jsonb_set(data,'{sessions}',jsonb_build_object($1::text,'{}'::jsonb))
        WHERE id='main'`,[live]);
      await sql(source,`INSERT INTO notification_push_devices(id,endpoint,keys,user_id,session_id,device_name,platform)
        VALUES($1,'https://example.invalid/synthetic','{}','Synthetic',$2,'Synthetic','Test')`,[device,live]);
      await sql(source,`INSERT INTO notification_push_outbox(notification_id,request_id,device_id,device_revision,status,lease_id,lease_until)
        VALUES('synthetic-approval',$1,$2,1,'sending',$3,now()+interval '1 hour')`,[pending,device,randomUUID()]);
      await assert.rejects(() => backupV2(source,directory,key,{beforePublish(){ throw new Error('synthetic publication interruption'); }}),/interruption/);
      const [abandoned] = await readdir(directory);
      assert.ok(!(await readdir(directory+'/'+abandoned)).includes('manifest.json'));
      const archive = await backupV2(source,directory,key);
      assert.ok(archive.manifest.segments.length>=4);
      await withRuntimeFixture({orders:0,jobs:0,storage:'split',emptyRecoveryTarget:true,rehearsal:'recovery'},async target => {
        await assert.rejects(() => sql(target,"UPDATE app_state SET data=data WHERE id='main'"),{code:'55000'});
        const premature = new Store(target,{ ...process.env,MANNA_STORAGE_MODE:'split' });
        try { await assert.rejects(() => premature.init(),/not been verified/); }
        finally { await premature.pool.end(); }
        await assert.rejects(() => restoreV2(target,archive.directory,{...key,secret:randomBytes(32)}),/authentication/);
        const manifestPath = archive.directory+'/manifest.json';
        const original = await readFile(manifestPath);
        await writeFile(manifestPath,'{}');
        await assert.rejects(() => restoreV2(target,archive.directory,key),/manifest/);
        await writeFile(manifestPath,original);
        const last = archive.directory+'/segment-'+String(archive.manifest.segments.length-1).padStart(6,'0');
        await rename(last,last+'.missing');
        await assert.rejects(() => restoreV2(target,archive.directory,key),{code:'ENOENT'});
        await rename(last+'.missing',last);
        const data = await readFile(last);
        const corrupted = Buffer.from(data);
        corrupted[0] ^= 1;
        await writeFile(last,corrupted);
        await assert.rejects(() => restoreV2(target,archive.directory,key),/integrity/);
        await writeFile(last,data);
        assert.equal((await sql(target,'SELECT used FROM manna_rehearsal_target')).rows[0].used,false);
        assert.equal((await sql(target,'SELECT count(*)::int AS n FROM manna_runtime_records')).rows[0].n,0);
        const result = await restoreV2(target,archive.directory,key);
        assert.ok(result.destinationVerified);
        assert.equal(result.summary.semantic.depositNet,'20000');
        await assert.rejects(() => sql(target,"UPDATE app_state SET data=data WHERE id='main'"),{code:'55000'});
        assert.deepEqual(result.policy,{sessions:1,devices:1,pendingNotifications:1});
        assert.ok((await restoreV2(target,archive.directory,key)).previouslyRestored);
        const {rows:[job]} = await sql(target,"SELECT request_id,status,lease_id FROM notification_push_outbox WHERE notification_id='synthetic-approval'");
        assert.deepEqual(job,{request_id:pending,status:'recovery_hold',lease_id:null});
        assert.equal((await sql(target,"SELECT data->'sessions' AS sessions FROM pos_security")).rows[0].sessions[live],undefined);
        const body = await sql(target,`SELECT octet_length(data->>'phase25SyntheticMedia') AS bytes FROM app_state WHERE id='main'`);
        assert.equal(body.rows[0].bytes,4080000);
        const {rows:[attachment]} = await sql(target,`SELECT octet_length(
          payload->'payments'->-1->'poAttachment'->>'dataUrl') AS bytes
          FROM manna_runtime_records WHERE section='orders' AND record_id=$1`,[fixture.latestId]);
        assert.equal(attachment.bytes,2560000+'data:application/pdf;base64,'.length);
        await withServer(target,{ storage:'split',compatibleSplit:true,source:process.env.MANNA_PHASE25_REFERENCE_SOURCE },async ({origin}) => {
          const admin = await login(origin);
          assert.equal((await admin.request('/api/order-history/'+fixture.oldestId)).status,200);
          const paymentRow = await admin.request('/api/orders/'+paid.id+'/cash-receipts');
          assert.equal(paymentRow.status,200);
          assert.equal(paymentRow.data.length,1);
          assert.equal(paymentRow.data[0].amount,paid.total);
          const stock = await admin.request('/api/stock-balances');
          assert.equal(stock.status,200);
          assert.deepEqual(stock.data.inventory,persistedInventory);
          const operator = await login(origin,'perf-01');
          assert.equal((await operator.request('/api/security/backups')).status,403);
        });
      });
    });
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('legacy Backup V1 restores through the existing CLI and then migrates to split',options,async () => {
  const directory = await mkdtemp('/tmp/manna-v1-');
  const passphrase = randomBytes(24).toString('hex');
  try {
    await withRuntimeFixture({orders:15,rehearsal:'migration'},async (source,fixture) => {
      const {rows:[{data}]} = await sql(source,barcodeBackupSelect);
      assert.ok(data.posBarcodeRegistry.length);
      const file = directory+'/test-v1.json';
      await writeFile(file,JSON.stringify(await encryptBackup(data,passphrase)),{mode:0o600});
      await withDatabase(async destination => {
        await promisify(execFile)(process.execPath,['scripts/restore-backup.js',file],{
          cwd:root,env:{PATH:process.env.PATH,MANNA_RESTORE_DATABASE_URL:destination,
            MANNA_BACKUP_PASSPHRASE:passphrase,MANNA_RESTORE_CONFIRM:'EMPTY_DATABASE'}
        });
        await withServer(destination,{},async ({origin}) => {
          const admin = await login(origin);
          assert.equal((await admin.request('/api/order-history/'+fixture.oldestId)).status,200);
        });
        const {rows:restoredMappings} = await sql(destination,`SELECT code,product_id AS "productId",target_key AS "targetKey",kind
          FROM pos_product_barcodes ORDER BY code`);
        assert.deepEqual(restoredMappings,data.posBarcodeRegistry);
        await connection(destination,client=>attestFixture(client,'migration'));
        const m = new SplitMigration(destination);
        await ready(m,true);
        await m.cutover();
        await m.reopen();
        assert.equal((await sql(destination,'SELECT count(*)::int AS n FROM pos_product_barcodes')).rows[0].n,restoredMappings.length);
        await withServer(destination,{storage:'split'},async ({origin}) => {
          const admin = await login(origin);
          assert.equal((await admin.request('/api/order-history/'+fixture.oldestId)).status,200);
        });
      });
    });
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('database lock timeout aborts a captured write without publishing a delta',options,async () => {
  await withRuntimeFixture({ orders:12,rehearsal:'migration' },async url => {
    const m = new SplitMigration(url);
    await m.install();
    const initial = await m.snapshot();
    await connection(url,async held => {
      await held.query('BEGIN');
      await held.query("UPDATE app_state SET data=jsonb_set(data,'{phase25LockTest}','true') WHERE id='main'");
      await connection(url,async blocked => {
        await blocked.query("BEGIN; SET LOCAL lock_timeout='150ms'");
        await assert.rejects(() => blocked.query("UPDATE pos_security SET data=data WHERE id='main'"),{ code:'55P03' });
        await blocked.query('ROLLBACK');
      });
      await held.query('COMMIT');
    });
    assert.equal((await m.status()).watermark,String(BigInt(initial.watermark)+1n));
    assert.deepEqual(await m.snapshot(),{watermark:initial.watermark,records:initial.records});
    await finishBackfill(m);
    await catchUp(m);
    await m.fence();
    await m.cutover();
    await m.reopen();
  });
});

const postgresService = process.env.MANNA_TEST_PG_SERVICE_ID;
test('migration snapshot and journal resume after an isolated PostgreSQL restart',{
  ...options,skip:options.skip || (!postgresService && 'Requires the isolated PostgreSQL Docker service')
},async () => {
  assert.match(postgresService,/^[a-f0-9]{64}$/);
  const docker = promisify(execFile);
  const {stdout} = await docker('docker',['inspect',postgresService],{timeout:5000});
  const [service] = JSON.parse(stdout);
  assert.equal(service.Config.Image,'postgres:18');
  assert.ok(service.Config.Env.includes('POSTGRES_DB=manna_perf_admin'));
  assert.ok(service.Config.Env.includes('POSTGRES_USER=manna_perf'));
  assert.equal(service.NetworkSettings.Ports['5432/tcp'][0].HostPort,new URL(process.env.PERF_DATABASE_URL).port);
  await withRuntimeFixture({ orders:70,rehearsal:'migration' },async url => {
    const m = new SplitMigration(url);
    await m.install();
    await m.snapshot();
    await m.backfill({records:15});
    await sql(url,"UPDATE app_state SET data=jsonb_set(data,'{phase25AfterRestart}','true') WHERE id='main'");
    const saved = await m.status();
    const {rows:[{started}]} = await sql(url,'SELECT pg_postmaster_start_time() AS started');
    await docker('docker',['restart','--time','5',postgresService],{timeout:25_000});
    let reconnected;
    for (let attempts=0; attempts<60 && !reconnected; attempts++) {
      reconnected = await sql(url,'SELECT pg_postmaster_start_time() AS started').catch(()=>null);
      if (!reconnected) await sleep(200);
    }
    assert.ok(reconnected?.rows[0].started > started);
    const resumed = new SplitMigration(url);
    const status = await resumed.status();
    assert.equal(status.processed_records,saved.processed_records);
    assert.equal(status.watermark,saved.watermark);
    await finishBackfill(resumed);
    await catchUp(resumed);
    await resumed.fence();
    await resumed.cutover();
    await resumed.reopen();
    assert.equal((await sql(url,"SELECT data->'phase25AfterRestart' AS marker FROM app_state WHERE id='main'")).rows[0].marker,true);
  });
});
