import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { archiveSegmentName, encodeHeader, readArchive, segmentBytes, sha256, writeArchive } from '../lib/backup-v2-archive.js';
import { createBackupV2ObjectStore } from '../lib/backup-v2-object-storage.js';
import { prepareRelease, setReleaseAdmission } from '../lib/release-rehearsal.js';
import { backupV2, restoreV2 } from '../lib/split-recovery.js';
import { rehearsePaidOrder, verifyPaidOrder } from '../scripts/performance/controlled-release-flow.js';
import { withRuntimeFixture } from '../scripts/performance/split-fixture.js';
import { login, withServer } from '../scripts/performance/support.js';

const bucket = 'manna-synthetic-backups';
const credentials = { accessKeyId:'synthetic-emulator-key',secretAccessKey:'synthetic-emulator-only' };
const enabled = process.env.MANNA_PERF_ISOLATED === '1' && process.env.MANNA_MIGRATION_REHEARSAL === '1' &&
  Boolean(process.env.PERF_DATABASE_URL);

function respond(res, status, code) {
  res.writeHead(status,{'content-type':'application/xml'});
  res.end('<Error><Code>'+code+'</Code></Error>');
}

async function withEmulator(run) {
  const objects = new Map();
  const requests = [];
  const emulator = { objects,requests,fault:()=>false };
  const server = createServer(async (req,res)=>{
    try {
      const path = new URL(req.url,'http://127.0.0.1').pathname;
      const name = path.split('/').pop();
      requests.push({ method:req.method,path,name });
      if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential='+credentials.accessKeyId+'/')) {
        req.resume();
        respond(res,403,'AccessDenied');
        return;
      }
      if (req.method === 'GET') {
        if (emulator.fault(req,res,name)) return;
        const bytes = objects.get(path);
        if (!bytes) return respond(res,404,'NoSuchKey');
        res.writeHead(200,{'content-length':bytes.length});
        res.end(bytes);
        return;
      }
      assert.equal(req.method,'PUT');
      assert.equal(req.headers['if-none-match'],'*');
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      if (emulator.fault(req,res,name)) return;
      if (objects.has(path)) return respond(res,412,'PreconditionFailed');
      objects.set(path,Buffer.concat(chunks));
      res.writeHead(200).end();
    } catch { respond(res,500,'InternalError'); }
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const endpoint = 'http://127.0.0.1:'+server.address().port;
  const store = createBackupV2ObjectStore({ ...credentials,endpoint,bucket });
  const work = await mkdtemp(join(tmpdir(),'manna-s3-test-'));
  try {
    return await run({ ...emulator,store,endpoint,work,setFault:fn=>{ emulator.fault=fn; } });
  } finally {
    store.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(work,{ recursive:true,force:true });
  }
}

async function fixtureArchive(work, key) {
  const payload=Buffer.alloc(2*segmentBytes+427,120);
  const row={ domain:'core',key:'main',position:'0',bytes:payload.length,digest:sha256(payload) };
  return writeArchive(work,key,{ reconciliationDigest:sha256(Buffer.from('synthetic-only')) },async send=>{
    await send(row,(async function* () {
      for(let offset=0;offset<payload.length;offset+=segmentBytes) yield payload.subarray(offset,offset+segmentBytes);
    })());
    return { rows:1,logicalBytes:payload.length,contentDigest:createHash('sha256').update(encodeHeader(row)).digest('hex') };
  });
}

test('S3 publication resumes interrupted objects and authenticates all bytes before recovery', {timeout:30_000}, async ()=>{
  await withEmulator(async ({store,endpoint,work,objects,requests,setFault})=>{
    const key={id:'s3-fixture',secret:randomBytes(32)};
    const local=await fixtureArchive(work,key);
    const id=local.manifest.archiveId;
    const prefix='/'+bucket+'/manna-pos/backup-v2/'+id+'/';
    const first=archiveSegmentName(0),second=archiveSegmentName(1),third=archiveSegmentName(2);
    const marker=prefix+'manifest.json';

    setFault((req,res,name)=>{
      if (req.method !== 'PUT' || name !== second) return false;
      respond(res,503,'SlowDown');
      return true;
    });
    await assert.rejects(()=>store.publish(local.directory,key),{name:'SlowDown'});
    assert.ok(objects.has(prefix+first));
    assert.equal(objects.has(marker),false);
    assert.equal(requests.filter(r=>r.name===second && r.method==='PUT').length,3);
    await assert.rejects(()=>store.withArchive(id,key,work,()=>assert.fail('Incomplete archive reached restore')), {name:'NoSuchKey'});

    let dropped=false;
    setFault((req,res,name)=>{
      if (req.method !== 'GET' || name !== third || dropped) return false;
      dropped=true;
      respond(res,503,'SlowDown');
      return true;
    });
    const published=await store.publish(local.directory,key);
    assert.equal(published.archiveBytes,local.archiveBytes);
    assert.equal(published.segments,3);
    assert.ok(dropped && objects.has(marker));
    assert.deepEqual(await store.publish(local.directory,key),published);
    assert.equal(objects.size,4);
    setFault((req,res,name)=>{
      if(req.method!=='PUT') return false;
      respond(res,409,'ObjectLockedByBucketPolicy'); return true;
    });
    assert.deepEqual(await store.publish(local.directory,key),published);
    setFault((req,res,name)=>{
      if(req.method!=='PUT') return false;
      respond(res,409,'Conflict'); return true;
    });
    await assert.rejects(()=>store.publish(local.directory,key),{name:'Conflict'});
    setFault(()=>false);

    const badAccess=createBackupV2ObjectStore({ ...credentials,endpoint,bucket,accessKeyId:'synthetic-rejected' });
    try { await assert.rejects(()=>badAccess.publish(local.directory,key),{name:'AccessDenied'}); }
    finally { badAccess.close(); }
    const orderBeforeWrongKey=requests.length;
    await assert.rejects(()=>store.withArchive(id,{...key,secret:randomBytes(32)},work,()=>assert.fail('Wrong key reached restore')),
      /manifest authentication failed/);
    assert.deepEqual(requests.slice(orderBeforeWrongKey).map(r=>r.name),['manifest.json']);

    const original=objects.get(prefix+second);
    objects.delete(prefix+second);
    await assert.rejects(()=>store.withArchive(id,key,work,()=>assert.fail('Missing object reached restore')), {name:'NoSuchKey'});
    const damaged=Buffer.from(original);
    damaged[0]^=1;
    objects.set(prefix+second,damaged);
    await assert.rejects(()=>store.withArchive(id,key,work,()=>assert.fail('Damaged archive reached restore')), /integrity check failed/);
    await assert.rejects(()=>store.publish(local.directory,key),/destination verification failed/);
    assert.deepEqual(objects.get(prefix+second),damaged);
    objects.set(prefix+second,original);

    await store.withArchive(id,key,work,async directory=>{
      let restored=0;
      const authenticated=await readArchive(directory,key,async (_,chunks)=>{
        for await (const bytes of chunks) restored+=bytes.length;
      });
      assert.equal(authenticated.archiveId,id);
      assert.equal(restored,local.manifest.logicalBytes);
    });
    assert.deepEqual(await readdir(work),[id]);
  });
});

test('S3-held Backup V2 restores independently and reports post-snapshot payment as outside its recovery point', {
  timeout:120_000,skip:!enabled && 'Requires disposable PostgreSQL rehearsal'
}, async ()=>{
  await withEmulator(async ({store,work})=>{
    const recoveryKey={id:'synthetic-s3-recovery',secret:randomBytes(32)};
    let prior,later,metadata,archiveId,publishMs,restoreMs,orders;
    await withRuntimeFixture({orders:1000,jobs:96,storage:'split',rehearsal:'migration'},async (url,fixture)=>{
      orders=fixture.counts.orders;
      await withServer(url,{storage:'split'},async ({origin})=>{
        const owner=await login(origin);
        prior=await rehearsePaidOrder(owner,fixture,'synthetic-s3-before-archive');
        const local=await backupV2(url,work,recoveryKey);
        later=await rehearsePaidOrder(owner,fixture,'synthetic-s3-after-archive');
        archiveId=local.manifest.archiveId;
        const start=performance.now();
        metadata=await store.publish(local.directory,recoveryKey);
        publishMs=Math.round(performance.now()-start);
        assert.equal(metadata.archiveBytes,local.archiveBytes);
        await rm(local.directory,{recursive:true});
      });
    });
    assert.deepEqual(await readdir(work),[]);
    // withRuntimeFixture drops the source database before this target is allocated.
    await withRuntimeFixture({orders:0,jobs:0,storage:'split',emptyRecoveryTarget:true,rehearsal:'recovery'},async url=>{
      const start=performance.now();
      const result=await store.withArchive(archiveId,recoveryKey,work,directory=>restoreV2(url,directory,recoveryKey));
      restoreMs=Math.round(performance.now()-start);
      assert.equal(result.destinationVerified,true);
      const release=await prepareRelease(url,{recovered:true});
      try {
        await setReleaseAdmission(url,'validation');
        await withServer(release.urls.validation,{storage:'split',releaseAccess:'validation',releaseId:release.id},async ({origin})=>{
          const owner=await login(origin);
          await verifyPaidOrder(owner,prior);
          assert.equal((await owner.request('/api/order-history/'+later.id)).status,404);
        });
      } finally { await release.close(); }
    });
    console.log(JSON.stringify({ node:process.version,orders,dimensions:'loopback S3 emulator and separate PostgreSQL database',
      archiveBytes:metadata.archiveBytes,segments:metadata.segments,publishMs,downloadAndDatabaseRestoreMs:restoreMs,
      destinationVerified:true,postSnapshotOrdersOutsideArchive:1,postSnapshotPaymentsOutsideArchive:1 }));
  });
});
