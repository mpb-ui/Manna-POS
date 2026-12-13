import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { createManagedReleaseOperator, managedOperatorConfig } from '../lib/managed-release-operator.js';
import { protectedTables } from '../lib/migration-data.js';
import { Store } from '../lib/store.js';
import { withRuntimeFixture } from '../scripts/performance/split-fixture.js';

const base={
  MANNA_MANAGED_RELEASE:'1',
  MANNA_OPERATOR_DATABASE_ID:randomUUID(),
  MANNA_OPERATOR_DATABASE_URL:'postgresql://manna_operator:synthetic@stage.invalid/manna_stage',
  MANNA_OPERATOR_TARGET:'stage.invalid/manna_stage'
};

test('managed operator requires the pinned destination and certificate verification',()=>{
  assert.equal(managedOperatorConfig(base).connection.ssl.rejectUnauthorized,true);
  assert.throws(()=>managedOperatorConfig({...base,MANNA_MANAGED_RELEASE:''}),/explicitly selected/);
  assert.throws(()=>managedOperatorConfig({...base,MANNA_OPERATOR_TARGET:'other.invalid/manna_stage'}),/explicitly selected/);
  assert.throws(()=>managedOperatorConfig({...base,MANNA_OPERATOR_DATABASE_URL:base.MANNA_OPERATOR_DATABASE_URL+'?sslmode=disable'}),/explicitly selected/);
});

async function use(url,work) {
  const client=new pg.Client({connectionString:url,connectionTimeoutMillis:3000});
  await client.connect();
  try { return await work(client); }
  finally { await client.end(); }
}

const tlsFixture=process.env.MANNA_TEST_TLS_CA&&process.env.PERF_DATABASE_URL;
test('TLS-bound managed operator enrols dedicated roles and preserves the verified split layout', {
  skip:tlsFixture?false:'Requires disposable TLS PostgreSQL fixture', timeout:100_000
},async()=>{
  const suffix=randomBytes(6).toString('hex');
  const operatorRole='manna_operator_'+suffix;
  const roles=['legacy','split','validation'].map(name=>'manna26_'+suffix+'_'+name);
  const password=randomBytes(24).toString('hex');
  const ca=await readFile(process.env.MANNA_TEST_TLS_CA,'utf8');
  const legacy=protectedTables.filter(name=>!name.startsWith('manna_runtime_'));
  const principals=[operatorRole,...roles];
  try {
    await withRuntimeFixture({orders:8,jobs:2,rehearsal:'migration'},async(url)=>{
      const database=new URL(url);
      await use(url,async client=>{
        for (const role of principals) await client.query(
          'CREATE ROLE '+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
        await client.query('CREATE TABLE IF NOT EXISTS pos_daily_backups(id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL, digest text NOT NULL)');
        for (const table of legacy) await client.query('ALTER TABLE public.'+table+' OWNER TO '+operatorRole);
        await client.query('ALTER DATABASE '+database.pathname.slice(1)+' OWNER TO '+operatorRole);
        await client.query('GRANT CONNECT ON DATABASE '+database.pathname.slice(1)+' TO '+roles.join(','));
      });
      database.hostname='localhost';
      database.username=operatorRole;
      database.password=password;
      const id=randomUUID();
      const env={...base,MANNA_OPERATOR_DATABASE_URL:database.href,MANNA_OPERATOR_DATABASE_ID:id,PG_SSL_CA:ca,
        MANNA_OPERATOR_TARGET:database.host+database.pathname};
      const operator=createManagedReleaseOperator(env);
      assert.equal((await operator.verify()).prepared,false);
      await assert.rejects(()=>createManagedReleaseOperator({...env,PG_SSL_CA:undefined}).verify(),/self.signed|certificate/i);
      await assert.rejects(()=>operator.migration.status(),/policy is missing/);
      await operator.enrol(roles);
      assert.equal((await operator.verify()).prepared,true);
      const wrong=createManagedReleaseOperator({...env,MANNA_OPERATOR_DATABASE_ID:randomUUID()});
      await assert.rejects(()=>wrong.migration.status(),/does not match/);
      await assert.rejects(()=>operator.migration.install(),/require offline/);
      const m=operator.migration;
      assert.deepEqual((await m.preflight()).blockers,[]);
      await m.install({offline:true});
      await m.snapshot();
      while (!(await m.backfill()).done) {}
      while (!(await m.replay()).done) {}
      await m.fence();
      await m.cutover();
      await m.reopen();
      await assert.rejects(()=>operator.admission('open'),/private validation/);
      await operator.admission('validation');
      database.username=roles[2];
      const store=new Store(database.href,{NODE_ENV:'production',PG_SSL_CA:ca,MANNA_STORAGE_MODE:'split',
        MANNA_RELEASE_PROFILE:'controlled',MANNA_RELEASE_DATABASE_ID:id,MANNA_RELEASE_ACCESS:'validation',
        APP_ORIGIN:'http://127.0.0.1:40561'});
      try {
        await store.init();
        const {rows:[counts]}=await store.pool.query("SELECT count(*)::int AS n FROM manna_runtime_records WHERE section='orders'");
        assert.equal(counts.n,10);
        await assert.rejects(()=>store.pool.query("UPDATE manna_release.policy SET admission='open'"),{code:'42501'});
      } finally { await store.pool.end(); }
      assert.equal((await operator.admission('open')).admission,'open');
    });
  } finally {
    await use(process.env.PERF_DATABASE_URL,async client=>{for(const role of principals)await client.query('DROP ROLE IF EXISTS '+role);});
  }
});
