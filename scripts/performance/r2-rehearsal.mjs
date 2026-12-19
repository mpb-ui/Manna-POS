// Fresh synthetic archives only. Runs on a dedicated GitHub Actions branch with
// independent Writer/Reader environments and disposable loopback PostgreSQL.
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { createBackupV2ObjectStore } from '../../lib/backup-v2-object-storage.js';
import { backupV2, restoreV2 } from '../../lib/split-recovery.js';
import { prepareRelease, setReleaseAdmission } from '../../lib/release-rehearsal.js';
import { rehearsePaidOrder, verifyPaidOrder } from './controlled-release-flow.js';
import { withRuntimeFixture } from './split-fixture.js';
import { guardIsolated, databaseTarget, login, withServer } from './support.js';

let stage = 'preflight';
const checkpoint = value => { stage = value; };
const env = process.env;
const MAX_MS = 60 * 60 * 1000;
let store, work, a, b;
function key(name) {
  const encoded = env['MANNA_REHEARSAL_KEY_' + name] || '';
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== 32 || bytes.toString('base64') !== encoded) throw Error('Key configuration invalid');
  return { id: 'manna136-fresh-rehearsal-' + name.toLowerCase(), secret: bytes };
}
function reference(o) { return { id:o.id, total:o.total }; }
async function absent(owner, order) {
  assert.equal((await owner.request('/api/order-history/'+order.id)).status,404);
}
try {
  guardIsolated();
  databaseTarget();
  if (env.MANNA_MIGRATION_REHEARSAL !== '1' || env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_REF !== 'refs/heads/validation/136-r2-e2e') throw Error('Isolation guard');
  if (!['writer','reader'].includes(process.argv[2])) throw Error('Invalid mode');
  const endpoint = new URL(env.MANNA_REHEARSAL_S3_ENDPOINT || '');
  if (endpoint.protocol !== 'https:' || !/^[0-9a-f]{32}(?:\.[a-z]+)?\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname)
      || endpoint.username || endpoint.password || endpoint.port || endpoint.pathname !== '/' || endpoint.search || endpoint.hash)
    throw Error('Explicit verified HTTPS R2 account endpoint required');
  const bucket = env.MANNA_REHEARSAL_S3_BUCKET || '';
  // Require an explicit isolated bucket; never interpret a production bucket as staging.
  if (!/(?:^|[-.])(?:rehearsal|staging|synthetic)(?:$|[-.])/.test(bucket) || /(?:^|[-.])(?:prod|production)(?:$|[-.])/.test(bucket))
    throw Error('Isolated rehearsal bucket required');
  if (!env.MANNA_REHEARSAL_S3_ACCESS_KEY_ID || !env.MANNA_REHEARSAL_S3_SECRET_ACCESS_KEY)
    throw Error('Scoped R2 credentials required');
  a = key('A'); b = key('B');
  if (timingSafeEqual(a.secret,b.secret)) throw Error('Keys must be distinct');
  store=createBackupV2ObjectStore({endpoint:endpoint.href,bucket,
    accessKeyId:env.MANNA_REHEARSAL_S3_ACCESS_KEY_ID,secretAccessKey:env.MANNA_REHEARSAL_S3_SECRET_ACCESS_KEY,region:'auto'});
  work=await mkdtemp(join(tmpdir(),'manna136-r2-'));
  if (process.argv[2]==='writer') {
    const evidence = {schema:1,scope:'fresh synthetic rehearsal archives only',keys:['A','B'],archives:[],orders:[]};
    await withRuntimeFixture({orders:1000,jobs:96,storage:'split',rehearsal:'migration'},async (url,fixture)=>{
      await withServer(url,{storage:'split'},async ({origin})=>{
        const owner=await login(origin);
        for(const [label,k] of [['A',a],['B',b]]) {
          checkpoint('paid-ack-'+label);
          const order=reference(await rehearsePaidOrder(owner,fixture,'manna136-r2-'+env.GITHUB_RUN_ID+'-'+label));
          evidence.orders.push(order);
          const ackAt=new Date().toISOString();
          checkpoint('encrypted-capture-'+label);
          const t=performance.now();
          const local=await backupV2(url,work,k);
          const captureMs=Math.round(performance.now()-t);
          checkpoint('publish-'+label);
          const p=performance.now();
          const published=await store.publish(local.directory,k);
          const publishMs=Math.round(performance.now()-p);
          assert.equal(published.archiveBytes,local.archiveBytes);
          assert.equal(published.archiveId,local.manifest.archiveId);
          await rm(local.directory,{recursive:true});
          evidence.archives.push({label,id:published.archiveId,ackAt,captureMs,publishMs,
            archiveBytes:published.archiveBytes,segments:published.segments,recoveryPoint:published.recoveryPoint});
        }
        checkpoint('post-snapshot-ack');
        evidence.orders.push(reference(await rehearsePaidOrder(owner,fixture,'manna136-r2-'+env.GITHUB_RUN_ID+'-after-B')));
      });
    });
    // No key, credential, endpoint, local plaintext, or archive payload is passed between jobs.
    await writeFile(process.argv[3],JSON.stringify(evidence,null,2),{mode:0o600});
    console.log(JSON.stringify({gate:'writer',status:'PASS',archives:evidence.archives.map(({label,archiveBytes,segments,captureMs,publishMs})=>({label,archiveBytes,segments,captureMs,publishMs}))}));
  } else {
    checkpoint('reader-manifest');
    const manifest=JSON.parse(await readFile(process.argv[3],'utf8'));
    assert.equal(manifest.schema,1);
    assert.deepEqual(manifest.archives.map(x=>x.label),['A','B']);
    assert.equal(new Set(manifest.archives.map(x=>x.id)).size,2);
    assert.equal(manifest.orders.length,3);
    const results=[];
    for(const [index,k] of [[0,a],[1,b]]) {
      const meta=manifest.archives[index];
      checkpoint('wrong-key-rejection-'+meta.label);
      const wrong={id:k.id,secret:index===0?b.secret:a.secret};
      let reachedRestore=false, rejected=false;
      try {
        await store.withArchive(meta.id,wrong,work,()=>{reachedRestore=true;});
      } catch (e) {
        // Exact authentication failure is required; network/authorization/key-id errors are not a PASS.
        if (e?.message !== 'Archive manifest authentication failed.') throw e;
        if (reachedRestore) throw Error('Wrong key reached restore');
        rejected=true;
        console.log(JSON.stringify({checkpoint:'wrong-key-rejection',label:meta.label,status:'PASS'}));
      }
      if (reachedRestore || !rejected) throw Error('Wrong key reached restore');

      checkpoint('restore-'+meta.label);
      const start=performance.now();
      await withRuntimeFixture({orders:0,jobs:0,storage:'split',emptyRecoveryTarget:true,rehearsal:'recovery'},async url=>{
        const result=await store.withArchive(meta.id,k,work,directory=>restoreV2(url,directory,k));
        assert.equal(result.destinationVerified,true);
        const restoreMs=Math.round(performance.now()-start);
        checkpoint('app-ready-and-reconcile-'+meta.label);
        const release=await prepareRelease(url,{recovered:true});
        try {
          await setReleaseAdmission(url,'validation');
          await withServer(release.urls.validation,{storage:'split',releaseAccess:'validation',releaseId:release.id},async ({origin})=>{
            const owner=await login(origin);
            for(let n=0;n<=index;n++) await verifyPaidOrder(owner,manifest.orders[n]);
            for(let n=index+1;n<manifest.orders.length;n++) await absent(owner,manifest.orders[n]);
            const appVerifiedMs=Math.round(performance.now()-start);
            assert.ok(appVerifiedMs<=MAX_MS,'Rehearsal RTO exceeded');
            results.push({label:meta.label,archiveId:meta.id,destinationVerified:true,wrongKeyRejected:true,
              reconciledPaidACKs:index+1,postSnapshotACKsAbsent:manifest.orders.length-index-1,
              restoreMs,appVerifiedMs});
          });
        }finally{await release.close()}
      });
    }
    const result={status:'PASS',scope:'fresh R2 rehearsal with isolated separate disposable targets; not historical recovery or managed service RPO/RTO',archives:results};
    await writeFile(process.argv[4],JSON.stringify(result,null,2),{mode:0o600});
    console.log(JSON.stringify(result));
  }
} catch(e) {
  // Third party SDK errors may include request metadata. Only allowlisted stage and
  // a fixed error class are logged; never emit raw exception, options, or stack.
  const knownCodes = new Set(['AccessDenied','NoSuchKey','NoSuchBucket','InvalidAccessKeyId','SignatureDoesNotMatch','Forbidden','NotFound','InvalidArgument','AuthorizationHeaderMalformed','ExpiredToken','CredentialsProviderError','TimeoutError','AbortError','NetworkingError','ECONNRESET','ENOTFOUND']);
  const knownMessages = new Map([
    ['Archive manifest authentication failed.','MANIFEST_AUTH_FAILED'],
    ['Invalid archive manifest envelope.','MANIFEST_ENVELOPE_INVALID'],
    ['Wrong key reached restore','WRONG_KEY_ACCEPTED_OR_NO_REJECTION'],
    ['Backup V2 object integrity check failed.','OBJECT_INTEGRITY_FAILED'],
    ['Unexpected Backup V2 object size.','OBJECT_SIZE_INVALID'],
    ['Key configuration invalid','KEY_CONFIGURATION_INVALID'],
    ['Keys must be distinct','KEYS_NOT_DISTINCT']
  ]);
  const status=e?.$metadata?.httpStatusCode;
  console.error(JSON.stringify({status:'FAIL',stage,errorType:e instanceof assert.AssertionError?'ASSERTION':'OPERATION_FAILED',safeCode:knownCodes.has(e?.name)?e.name:knownCodes.has(e?.code)?e.code:knownMessages.get(e?.message)||'UNCLASSIFIED',httpStatus:Number.isInteger(status)&&status>=100&&status<=599?status:null}));
  process.exitCode=1;
} finally {
  store?.close();
  a?.secret.fill(0); b?.secret.fill(0);
  if(work) await rm(work,{recursive:true,force:true});
}
