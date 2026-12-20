import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { databaseTarget, get, openPort } from './support.js';

const exec=promisify(execFile);
export const docker=async (...args)=>(await exec('docker',args,{timeout:45_000})).stdout.trim();
const mib=1024*1024;

export async function releaseCgroup(pid) {
  if(!Number.isInteger(pid)||pid<=0)throw new Error('Release process is not live.');
  const at=(await readFile('/proc/'+pid+'/cgroup','utf8')).match(/^0::(\/.+)$/m)?.[1];
  if(!at)throw new Error('A dedicated cgroup v2 is required.');
  const root=join('/sys/fs/cgroup',at);
  const [memory,swap,peak,events,cpu]=await Promise.all(
    ['memory.max','memory.swap.max','memory.peak','memory.events','cpu.max'].map(file=>readFile(join(root,file),'utf8')));
  const [quota,period]=cpu.trim().split(' ').map(Number);
  return {at,memoryBytes:Number(memory),swapBytes:Number(swap),peakBytes:Number(peak),oomKilled:Number(events.match(/^oom_kill (\d+)$/m)?.[1]),
    cpu:Number.isFinite(quota)?quota/period:null};
}

export function verifyReleaseCgroup(limits,memoryMiB) {
  assert.equal(limits.memoryBytes,memoryMiB*mib);
  assert.equal(limits.swapBytes,0);
  assert.equal(limits.cpu,1);
  assert.equal(limits.oomKilled,0);
}

export async function withCappedReleaseServer(databaseUrl, options, image, work) {
  const db=new URL(databaseUrl);
  const target=databaseTarget();
  assert.equal(db.host,target.host);
  assert.match(db.pathname,/^\/manna_perf_[a-f0-9]{18}$/);
  assert.ok(!db.search&&!db.hash&&options.releaseId);
  assert.match(image,/^manna-phase2a6-(?:candidate|fallback):[a-f0-9]{40}$/);
  const port=await openPort();
  const origin='http://127.0.0.1:'+port;
  const name='manna-offline-'+randomBytes(6).toString('hex');
  const env={NODE_ENV:'test',MANNA_PERF_ISOLATED:'1',MANNA_STORAGE_MODE:options.storage??'legacy',
    MANNA_RELEASE_PROFILE:'controlled',MANNA_RELEASE_DATABASE_ID:options.releaseId,
    MANNA_RELEASE_ACCESS:options.releaseAccess??'public',DATABASE_URL:db.href,PORT:String(port),
    APP_ORIGIN:origin,TZ:'Asia/Makassar',SESSION_SECRET:randomBytes(32).toString('hex')};
  await docker('run','--detach','--pull','never','--name',name,'--network','host',
    '--memory','2g','--memory-swap','2g','--cpus','1','--restart','no',
    ...Object.entries(env).flatMap(([key,value])=>['--env',key+'='+value]),image);
  const state=async()=>JSON.parse(await docker('inspect','--format','{{json .State}}',name));
  try {
    const until=Date.now()+120_000;
    let status;
    for (;;) {
      status=await state();
      if(!status.Running||Date.now()>=until)throw new Error('The capped release image did not become healthy.');
      if((await get(origin,'/api/health',{timeout:2000}).catch(()=>null))?.status===200)break;
      await sleep(150);
    }
    verifyReleaseCgroup(await releaseCgroup(status.Pid),2048);
    const result=await work({origin,pid:status.Pid});
    const end=await state();
    assert.ok(end.Running&&!end.OOMKilled);
    const cgroup=await releaseCgroup(status.Pid);
    verifyReleaseCgroup(cgroup,2048);
    assert.ok(cgroup.peakBytes<=.8*cgroup.memoryBytes,'The app exceeded the verified migration memory margin.');
    return {result,cgroup,image};
  } catch(error) {
    const end=await state().catch(()=>null);
    console.error('Capped synthetic runtime state',JSON.stringify({running:end?.Running,oom:end?.OOMKilled,exit:end?.ExitCode}));
    throw error;
  } finally { await docker('rm','--force',name).catch(()=>{}); }
}
