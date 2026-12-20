import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import pg from 'pg';
import { createManagedReleaseOperator } from '../lib/managed-release-operator.js';
import { protectedTables } from '../lib/migration-data.js';
import { Store } from '../lib/store.js';
import { withRuntimeFixture } from '../scripts/performance/split-fixture.js';
import { withDatabase } from '../scripts/performance/support.js';
import { authorizeManagedCapture, managedCaptureV2, managedRestoreV2, prepareManagedRecoveryValidation } from '../scripts/operations/managed-backup-v2-engine.js';

async function use(url,work) {
  const client=new pg.Client({connectionString:url,connectionTimeoutMillis:3000});
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}
const binding=url=>url.host+url.pathname;
const principal=(url,role,password,host='localhost')=>{
  const u=new URL(url); u.hostname=host; u.username=role; u.password=password; return u;
};
const key={id:'synthetic-managed-v2',secret:randomBytes(32)};
test('managed V2: dedicated TLS capture, independent fresh restore, and closed admission', {
  skip:!process.env.MANNA_TEST_TLS_CA||!process.env.PERF_DATABASE_URL,timeout:120_000
},async()=>{
  const suffix=randomBytes(6).toString('hex'), targetSuffix=randomBytes(6).toString('hex');
  const owner='manna_operator_'+suffix, capture='manna_v2_capture_'+suffix, recovery='manna_v2_recovery_'+targetSuffix;
  const roles=['legacy','split','validation'].map(n=>'manna26_'+suffix+'_'+n);
  const targetRoles=['legacy','split','validation'].map(n=>'manna26_'+targetSuffix+'_'+n);
  const principals=[owner,capture,recovery,...roles,...targetRoles];
  const password=randomBytes(24).toString('hex');
  const ca=await readFile(process.env.MANNA_TEST_TLS_CA,'utf8');
  const work=await mkdtemp(join(tmpdir(),'manna-managed-test-'));
  try {
    await withRuntimeFixture({orders:8,jobs:2,rehearsal:'migration'},async sourceUrl=>{
      const sourceId=randomUUID(),sourceOwner=principal(sourceUrl,owner,password);
      await use(sourceUrl,async c=>{
        for(const role of principals) await c.query('CREATE ROLE '+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
        await c.query('CREATE TABLE IF NOT EXISTS pos_daily_backups(id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL, digest text NOT NULL)');
        for(const name of protectedTables.filter(n=>!n.startsWith('manna_runtime_'))) await c.query('ALTER TABLE public.'+name+' OWNER TO '+owner);
        await c.query('ALTER DATABASE '+sourceOwner.pathname.slice(1)+' OWNER TO '+owner);
        await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
        await c.query('GRANT CONNECT ON DATABASE '+sourceOwner.pathname.slice(1)+' TO '+roles.join(','));
      });
      const operator=createManagedReleaseOperator({MANNA_MANAGED_RELEASE:'1',MANNA_OPERATOR_DATABASE_URL:sourceOwner.href,
        MANNA_OPERATOR_DATABASE_ID:sourceId,MANNA_OPERATOR_TARGET:binding(sourceOwner),PG_SSL_CA:ca});
      await operator.enrol(roles);
      const m=operator.migration;
      await m.install({offline:true}); await m.snapshot();
      while(!(await m.backfill()).done){}
      while(!(await m.replay()).done){}
      await m.fence(); await m.cutover(); await m.reopen();
      const captureUrl=principal(sourceUrl,capture,password);
      const env={MANNA_MANAGED_BACKUP_V2:'1',MANNA_BACKUP_V2_SOURCE_ID:sourceId,
        MANNA_BACKUP_V2_SOURCE_TARGET:binding(sourceOwner),MANNA_BACKUP_V2_SOURCE_OPERATOR_URL:sourceOwner.href,
        MANNA_BACKUP_V2_SOURCE_URL:captureUrl.href,PG_SSL_CA:ca};
      await authorizeManagedCapture(env,capture);
      await assert.rejects(()=>managedCaptureV2({...env,PG_SSL_CA:undefined},work,key),/certificate/i);
      await assert.rejects(()=>managedCaptureV2({...env,MANNA_BACKUP_V2_SOURCE_ID:randomUUID()},work,key),/source release/);
      await use(captureUrl.href,async c=>{await assert.rejects(()=>c.query("UPDATE app_state SET data='{}'"),{code:'42501'});});
      const archive=await managedCaptureV2(env,work,key);
      assert.equal(archive.manifest.recoveryPoint.sourceReleaseId,sourceId);
      assert.equal(archive.manifest.counts.orders,10);
      await withDatabase(async targetUrl=>{
        const target=principal(targetUrl,recovery,password,'recovery.localhost');
        const oid=await use(targetUrl,async c=>{
          await c.query('ALTER DATABASE '+target.pathname.slice(1)+' OWNER TO '+recovery);
          await c.query('REVOKE CONNECT ON DATABASE '+target.pathname.slice(1)+' FROM PUBLIC');
          await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
          return (await c.query("SELECT oid::text FROM pg_database WHERE datname=current_database()")).rows[0].oid;
        });
        const id=randomUUID();
        const reader={MANNA_MANAGED_BACKUP_V2:'1',MANNA_BACKUP_V2_SOURCE_ID:sourceId,MANNA_BACKUP_V2_SOURCE_TARGET:binding(sourceOwner),
          MANNA_BACKUP_V2_RECOVERY_URL:target.href,MANNA_BACKUP_V2_RECOVERY_TARGET:binding(target),
          MANNA_BACKUP_V2_RECOVERY_ID:id,MANNA_BACKUP_V2_RECOVERY_DATABASE_OID:oid,MANNA_BACKUP_V2_RECOVERY_ROLES:targetRoles.join(','),PG_SSL_CA:ca};
        await assert.rejects(()=>managedRestoreV2({...reader,MANNA_BACKUP_V2_RECOVERY_DATABASE_OID:String(Number(oid)+1)},archive.directory,key),/OID/);
        await assert.rejects(()=>managedRestoreV2({...reader,MANNA_BACKUP_V2_SOURCE_ID:randomUUID()},archive.directory,key),/source/);
        await assert.rejects(()=>managedRestoreV2(reader,archive.directory,{...key,secret:randomBytes(32)}),/authentication/);
        const restored=await managedRestoreV2(reader,archive.directory,key);
        assert.equal(restored.admission,'closed'); assert.equal(restored.fenced,true);
        assert.equal((await managedRestoreV2(reader,archive.directory,key)).previouslyRestored,true);
        await assert.rejects(()=>prepareManagedRecoveryValidation(reader,'wrong'),/identity mismatch/);
        const evidence=await prepareManagedRecoveryValidation(reader,archive.manifest.archiveId);
        assert.equal(evidence.publicOpen,false);
        const validation=principal(targetUrl,targetRoles[2],password,'recovery.localhost');
        const store=new Store(validation.href,{NODE_ENV:'production',PG_SSL_CA:ca,MANNA_STORAGE_MODE:'split',
          MANNA_RELEASE_PROFILE:'controlled',MANNA_RELEASE_DATABASE_ID:id,MANNA_RELEASE_ACCESS:'validation',APP_ORIGIN:'http://127.0.0.1:40561'});
        try {
          await store.init();
          const {rows:[count]}=await store.pool.query("SELECT count(*)::int AS n FROM manna_runtime_records WHERE section='orders'");
          assert.equal(count.n,10);
          await assert.rejects(()=>store.pool.query("UPDATE manna_release.policy SET admission='open'"),{code:'42501'});
        } finally { await store.pool.end(); }
        await assert.rejects(()=>managedRestoreV2(reader,archive.directory,key),/closed fence/);
      });
    });
  } finally {
    await rm(work,{recursive:true,force:true});
    await use(process.env.PERF_DATABASE_URL,async c=>{for(const role of principals) await c.query('DROP ROLE IF EXISTS '+role);});
  }
});
