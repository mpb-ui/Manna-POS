import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { addAbortSignal } from 'node:stream';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  archiveSegmentName, assertArchiveId, maxManifestBytes, readEncryptedArchiveSegment,
  readVerifiedArchiveManifest, sha256
} from './backup-v2-archive.js';

const manifestName = 'manifest.json';
const objectPrefix = 'manna-pos/backup-v2';
const timeoutMs = 30_000;

function endpointUrl(endpoint) {
  if (!endpoint) throw new Error('An explicit Backup V2 object storage endpoint is required.');
  const url = new URL(endpoint);
  const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTPS S3 origin or a local loopback emulator.');
  }
  return url.origin;
}

// Only the isolated operator loads this module. Credentials are supplied explicitly.
export function createBackupV2ObjectStore({ endpoint, bucket, accessKeyId, secretAccessKey, sessionToken, region = 'auto' }) {
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
      !accessKeyId || !secretAccessKey) {
    throw new Error('A Backup V2 bucket and explicit object storage credentials are required.');
  }
  const client = new S3Client({
    endpoint:endpointUrl(endpoint), region, forcePathStyle:true, maxAttempts:3, retryMode:'standard',
    credentials:{ accessKeyId, secretAccessKey, sessionToken },
    requestChecksumCalculation:'WHEN_REQUIRED', responseChecksumValidation:'WHEN_REQUIRED',
    requestHandler:{ connectionTimeout:5_000, requestTimeout:timeoutMs, throwOnRequestTimeout:true }
  });
  const object = (id, name) => ({ Bucket:bucket, Key:[objectPrefix,id,name].join('/') });

  async function fetchObject(location, limit, exact = false) {
    const signal = AbortSignal.timeout(timeoutMs);
    const result = await client.send(new GetObjectCommand(location), { abortSignal:signal });
    const { Body:stream, ContentLength:length } = result;
    try {
      if (!stream || !Number.isSafeInteger(length) || length < 1 || length > limit || exact && length !== limit) {
        throw new Error('Unexpected Backup V2 object size.');
      }
      const bytes = Buffer.allocUnsafe(length);
      let offset = 0;
      for await (const chunk of addAbortSignal(signal,stream)) {
        if (chunk.length > length-offset) throw new Error('Oversized Backup V2 object.');
        chunk.copy(bytes,offset);
        offset += chunk.length;
      }
      if (offset !== length) throw new Error('Truncated Backup V2 object.');
      return bytes;
    } finally {
      stream?.destroy();
    }
  }

  async function publishObject(location, bytes) {
    try {
      await client.send(new PutObjectCommand({
        ...location, IfNoneMatch:'*', ContentType:'application/octet-stream',
        ContentLength:bytes.length, Body:bytes
      }), { abortSignal:AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const status = error.$metadata?.httpStatusCode;
      // R2 Bucket Lock may evaluate before If-None-Match and return 409.
      // Only this precise collision can proceed to exact authenticated readback.
      if (status !== 412 && !(status === 409 && error.name === 'ObjectLockedByBucketPolicy')) throw error;
    }
    const persisted = await fetchObject(location,bytes.length,true);
    if (!bytes.equals(persisted)) throw new Error('Backup V2 destination verification failed.');
  }

  async function publish(directory, key) {
    const { manifest, bytes } = await readVerifiedArchiveManifest(directory,key);
    if (basename(directory) !== manifest.archiveId) throw new Error('Backup V2 archive ID and directory differ.');
    const id = manifest.archiveId;
    let archiveBytes = bytes.length;
    for (const segment of manifest.segments) {
      const part = await readEncryptedArchiveSegment(directory,segment);
      await publishObject(object(id,archiveSegmentName(segment.index)),part);
      archiveBytes += part.length;
    }
    // A visible marker denotes a complete archive. Each segment was read back byte for byte.
    await publishObject(object(id,manifestName),bytes);
    return { archiveId:id, segments:manifest.segments.length, archiveBytes, recoveryPoint:manifest.recoveryPoint };
  }

  async function withArchive(id, key, workDirectory, receive) {
    assertArchiveId(id);
    const directory = await mkdtemp(join(workDirectory,'manna-v2-'));
    try {
      const envelope = await fetchObject(object(id,manifestName),maxManifestBytes);
      await writeFile(join(directory,manifestName),envelope,{ flag:'wx',mode:0o600 });
      const { manifest } = await readVerifiedArchiveManifest(directory,key);
      if (manifest.archiveId !== id) throw new Error('Backup V2 archive ID does not match the requested object prefix.');
      for (const { index, bytes, checksum } of manifest.segments) {
        const name = archiveSegmentName(index);
        const part = await fetchObject(object(id,name),bytes+16,true);
        if (sha256(part) !== checksum) throw new Error('Backup V2 object integrity check failed.');
        await writeFile(join(directory,name),part,{ flag:'wx',mode:0o600 });
      }
      return await receive(directory);
    } finally {
      await rm(directory,{ recursive:true,force:true });
    }
  }

  return { publish, withArchive, close:()=>client.destroy() };
}
