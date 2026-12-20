#!/usr/bin/env node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackupV2ObjectStore } from '../../lib/backup-v2-object-storage.js';
import { readArchive, assertArchiveId } from '../../lib/backup-v2-archive.js';
import { authorizeManagedCapture, managedCaptureV2, managedRestoreV2, prepareManagedRecoveryValidation } from './managed-backup-v2-engine.js';

const env=process.env;
function storage() {
  const endpoint=new URL(env.MANNA_BACKUP_V2_S3_ENDPOINT||'https://invalid.invalid');
  if (endpoint.protocol!=='https:' || !/^[a-f0-9]{32}\.(?:(?:eu|fedramp)\.)?r2\.cloudflarestorage\.com$/.test(endpoint.hostname) ||
      endpoint.username||endpoint.password||endpoint.port||endpoint.pathname!=='/'||endpoint.search||endpoint.hash) {
    throw new Error('Explicit R2 HTTPS origin required.');
  }
  const raw=env.MANNA_BACKUP_V2_ARCHIVE_KEY||'';
  const secret=Buffer.from(raw,'base64');
  const keyId=env.MANNA_BACKUP_V2_KEY_ID;
  if (secret.length!==32||secret.toString('base64')!==raw||!(/^[a-zA-Z0-9._-]{1,48}$/).test(keyId||'')) {
    throw new Error('Explicit independent archive key and ID required.');
  }
  return {key:{id:keyId,secret},keyId,store:createBackupV2ObjectStore({endpoint:endpoint.origin,
    bucket:env.MANNA_BACKUP_V2_BUCKET,accessKeyId:env.MANNA_BACKUP_V2_S3_ACCESS_KEY_ID,
    secretAccessKey:env.MANNA_BACKUP_V2_S3_SECRET_ACCESS_KEY})};
}

async function run() {
  const [command,id,...extra]=process.argv.slice(2);
  const access={'authorize-capture':'operator',capture:'writer',verify:'reader',restore:'reader','prepare-validation':'operator'}[command];
  if (!access || env.MANNA_BACKUP_V2_ACCESS!==access || extra.length ||
      ((command==='capture')!==(!id))) throw new Error('Explicit command, access context, and identity required.');
  if(command==='authorize-capture') return authorizeManagedCapture(env,id);
  if(command==='prepare-validation') { assertArchiveId(id); return prepareManagedRecoveryValidation(env,id); }
  if(id) assertArchiveId(id);
  const {key,keyId,store}=storage();
  const root=await mkdtemp(join(tmpdir(),'manna-managed-v2-'));
  try {
    if(command==='capture') {
      const result=await managedCaptureV2(env,root,key,archive=>store.publish(archive.directory,key));
      return {archiveId:result.archiveId,keyId,segments:result.segments,archiveBytes:result.archiveBytes,
        sourceReleaseId:result.recoveryPoint?.sourceReleaseId,capturedAt:result.recoveryPoint?.capturedAt,publishedAt:new Date().toISOString()};
    }
    return await store.withArchive(id,key,root,async directory=>{
      if(command==='restore') {
        const result=await managedRestoreV2(env,directory,key);
        return {archiveId:id,keyId,restored:true,admission:result.admission,fenced:result.fenced,
          previouslyRestored:result.previouslyRestored===true};
      }
      const manifest=await readArchive(directory,key,async (_row,parts)=>{for await (const _part of parts){}});
      if (env.MANNA_MANAGED_BACKUP_V2!=='1'||!env.MANNA_BACKUP_V2_SOURCE_ID||
          manifest.recoveryPoint?.sourceReleaseId!==env.MANNA_BACKUP_V2_SOURCE_ID.toLowerCase()||
          manifest.recoveryPoint?.mode!=='split'||manifest.recoveryPoint?.fenced!==false) throw new Error('Archive source mismatch.');
      return {archiveId:id,keyId,verified:true,sourceReleaseId:manifest.recoveryPoint.sourceReleaseId,
        capturedAt:manifest.recoveryPoint.capturedAt,segments:manifest.segments.length};
    });
  } finally { store.close(); key.secret.fill(0); await rm(root,{recursive:true,force:true}); }
}

const started=Date.now();
try { console.log(JSON.stringify({ok:true,...await run(),elapsedMs:Date.now()-started})); }
catch { console.error(JSON.stringify({ok:false,error:'Managed Backup V2 did not complete; do not admit or reuse an unverified target.'})); process.exitCode=1; }
