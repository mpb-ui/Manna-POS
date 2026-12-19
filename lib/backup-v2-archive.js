import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { link, mkdir, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const format = 'manna-pos-segmented-backup';
const suite = 'AES-256-GCM/HKDF-SHA-256/HMAC-SHA-256';
export const segmentBytes = 1024 * 1024;
export const maxRecordBytes = 128 * segmentBytes;
const maxSegments = 65536;
export const maxManifestBytes = 24 * segmentBytes;
const maxFrameHeader = 8192;
const idPattern = /^[a-f0-9]{32}$/;
const shaPattern = /^[a-f0-9]{64}$/;
const keyIdPattern = /^[a-zA-Z0-9._-]{1,48}$/;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function keyPair(key, salt) {
  if (!Buffer.isBuffer(key?.secret) || key.secret.length !== 32 || !keyIdPattern.test(key.id ?? '')) {
    throw new Error('Backup V2 requires a named 256-bit recovery key.');
  }
  const derive = purpose => Buffer.from(hkdfSync('sha256', key.secret, Buffer.from(salt,'hex'), 'manna-backup-v2/' + purpose, 32));
  return { encryption: derive('segment'), manifest: derive('manifest') };
}

function nonce(index) {
  const value = Buffer.alloc(12);
  value.writeUInt32BE(index, 8);
  return value;
}

function aad(id, index, bytes) {
  return Buffer.from(JSON.stringify([format, 2, id, index, bytes]));
}

export function archiveSegmentName(index) {
  return 'segment-' + String(index).padStart(6, '0');
}

export function assertArchiveId(id) {
  if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('Invalid Backup V2 archive ID.');
}

async function writeDurable(path, bytes) {
  const file = await open(path, 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); }
  finally { await file.close(); }
}

async function syncDirectory(path) {
  const file = await open(path, 'r');
  try { await file.sync(); } finally { await file.close(); }
}

async function readBounded(path, max, exact = false) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const size = await file.stat();
    if (!size.isFile() || size.size > max || exact && size.size !== max) throw new Error('Invalid archive object size.');
    const bytes = Buffer.allocUnsafe(size.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size.size) throw new Error('Archive object changed while reading.');
    return bytes.subarray(0, offset);
  } finally { await file.close(); }
}

async function openManifest(directory, key, file = 'manifest.json') {
  const bytes = await readBounded(join(directory,file), maxManifestBytes);
  return { ...decodeManifest(bytes,key), bytes };
}

function decodeManifest(bytes, key) {
  const envelope = JSON.parse(bytes);
  if (!idPattern.test(envelope.salt ?? '') || envelope.keyId !== key?.id ||
      typeof envelope.body !== 'string' || !shaPattern.test(envelope.mac ?? '')) throw new Error('Invalid archive manifest envelope.');
  const keys = keyPair(key, envelope.salt);
  const body = Buffer.from(envelope.body, 'base64');
  const mac = createHmac('sha256', keys.manifest).update(body).digest();
  keys.manifest.fill(0);
  if (!timingSafeEqual(mac, Buffer.from(envelope.mac, 'hex'))) throw new Error('Archive manifest authentication failed.');
  const manifest = JSON.parse(body);
  if (manifest.format !== format || manifest.version !== 2 || manifest.suite !== suite || manifest.layout !== 1 ||
      !idPattern.test(manifest.archiveId ?? '') || manifest.salt !== envelope.salt || manifest.keyId !== envelope.keyId ||
      manifest.segmentBytes !== segmentBytes || !Array.isArray(manifest.segments) || !manifest.segments.length ||
      manifest.segments.length > maxSegments || !Number.isSafeInteger(manifest.rows) || manifest.rows < 1 ||
      !Number.isSafeInteger(manifest.logicalBytes) || manifest.logicalBytes < 1 ||
      !shaPattern.test(manifest.contentDigest ?? '') || !shaPattern.test(manifest.reconciliationDigest ?? '') ||
      manifest.segments.some((meta,index) => meta.index !== index || !Number.isSafeInteger(meta.bytes) ||
        meta.bytes < 1 || meta.bytes > segmentBytes || !shaPattern.test(meta.checksum ?? '') ||
        index < manifest.segments.length - 1 && meta.bytes !== segmentBytes)) {
    throw new Error('Unsupported or incomplete Archive V2 manifest.');
  }
  return { manifest, secret: keys.encryption };
}

export async function readVerifiedArchiveManifest(directory, key) {
  const { manifest, secret, bytes } = await openManifest(directory,key);
  secret.fill(0);
  return { manifest, bytes };
}

export async function readEncryptedArchiveSegment(directory, { index, bytes, checksum }) {
  const encrypted = await readBounded(join(directory,archiveSegmentName(index)), bytes + 16, true);
  if (sha256(encrypted) !== checksum) throw new Error('Archive segment integrity check failed.');
  return encrypted;
}

async function* plaintextSegments(directory, manifest, secret) {
  for (const { index, bytes, checksum } of manifest.segments) {
    const encrypted = await readEncryptedArchiveSegment(directory,{ index, bytes, checksum });
    const cipher = createDecipheriv('aes-256-gcm', secret, nonce(index));
    cipher.setAAD(aad(manifest.archiveId,index,bytes));
    cipher.setAuthTag(encrypted.subarray(bytes));
    let payload;
    try { payload = Buffer.concat([cipher.update(encrypted.subarray(0,bytes)), cipher.final()], bytes); }
    catch { throw new Error('Archive segment authentication failed.'); }
    yield payload;
  }
}

export function encodeHeader(row) {
  const bytes = Buffer.from(JSON.stringify([row.domain,row.key,row.position,row.bytes,row.digest]));
  if (!bytes.length || bytes.length > maxFrameHeader || !Number.isSafeInteger(row.bytes) ||
      row.bytes < 1 || row.bytes > maxRecordBytes) throw new Error('Archive record exceeds the format bounds.');
  return bytes;
}

export async function writeArchive(directory, key, bounds, source, beforePublish) {
  const id = randomBytes(16).toString('hex');
  const salt = randomBytes(16).toString('hex');
  const keys = keyPair(key,salt);
  await mkdir(directory,{ recursive:true,mode:0o700 });
  const target = join(directory,id);
  await mkdir(target,{mode:0o700});
  const segments = [];
  let filled = 0;
  const pending = Buffer.allocUnsafe(segmentBytes);
  async function flush() {
    if (!filled) return;
    const index = segments.length;
    if (index === maxSegments) throw new Error('Backup exceeds the archive size limit.');
    const cipher = createCipheriv('aes-256-gcm',keys.encryption,nonce(index));
    cipher.setAAD(aad(id,index,filled));
    const encrypted = Buffer.concat([cipher.update(pending.subarray(0,filled)),cipher.final(),cipher.getAuthTag()]);
    await writeDurable(join(target,archiveSegmentName(index)), encrypted);
    segments.push({index,bytes:filled,checksum:sha256(encrypted)});
    filled = 0;
  }
  async function append(bytes) {
    for (let offset=0; offset<bytes.length;) {
      const count = Math.min(bytes.length-offset,segmentBytes-filled);
      bytes.copy(pending,filled,offset,offset+count);
      offset += count;
      filled += count;
      if (filled === segmentBytes) await flush();
    }
  }
  try {
    const { rows, logicalBytes, contentDigest } = await source(async (row, chunks) => {
      const header = encodeHeader(row);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(header.length);
      await append(length);
      await append(header);
      let bytes = 0;
      const hash = createHash('sha256');
      for await (const part of chunks) {
        bytes += part.length;
        if (bytes > row.bytes || part.length > segmentBytes) throw new Error('Invalid record stream length.');
        hash.update(part);
        await append(part);
      }
      if (bytes !== row.bytes || hash.digest('hex') !== row.digest) throw new Error('Record changed during archive capture.');
    });
    await flush();
    const manifest = {
      format,version:2,suite,archiveId:id,keyId:key.id,salt,layout:1,
      ...bounds,segmentBytes,segments,rows,logicalBytes,contentDigest
    };
    const body = Buffer.from(JSON.stringify(manifest));
    const envelope = Buffer.from(JSON.stringify({
      keyId:key.id,salt,body:body.toString('base64'),mac:createHmac('sha256',keys.manifest).update(body).digest('hex')
    }));
    if (envelope.length > maxManifestBytes) throw new Error('Backup manifest exceeds its size limit.');
    const temporary = join(target,'manifest.pending');
    await writeDurable(temporary,envelope);
    // Verify the persisted authenticated objects before publication.
    await readArchive(target,key,async (_row,parts) => { for await (const _part of parts) { /* verify each byte */ } },'manifest.pending');
    await syncDirectory(target);
    await syncDirectory(directory);
    await beforePublish?.();
    await link(temporary,join(target,'manifest.json'));
    await syncDirectory(target);
    await unlink(temporary);
    await syncDirectory(target);
    return { directory:target,manifest,archiveBytes:envelope.length+segments.reduce((total,part)=>total+part.bytes+16,0) };
  } finally {
    pending.fill(0);
    keys.encryption.fill(0);
    keys.manifest.fill(0);
  }
}

async function* consume(iterator, state, bytes) {
  while (bytes) {
    if (state.offset === state.buffer.length) {
      const next = await iterator.next();
      if (next.done) throw new Error('Archive record is truncated.');
      state.buffer = next.value;
      state.offset = 0;
    }
    const end = Math.min(state.offset+bytes,state.buffer.length);
    yield state.buffer.subarray(state.offset,end);
    bytes -= end-state.offset;
    state.offset = end;
  }
}

export async function readArchive(directory,key,receive,file) {
  const { manifest,secret } = await openManifest(directory,key,file);
  const segments = plaintextSegments(directory,manifest,secret);
  const state = { buffer:Buffer.alloc(0),offset:0 };
  const content = createHash('sha256');
  const fixed = async bytes => {
    const parts = [];
    for await (const part of consume(segments,state,bytes)) parts.push(part);
    return Buffer.concat(parts,bytes);
  };
  let logicalBytes = 0;
  try {
    for (let index=0; index<manifest.rows; index++) {
      const length = (await fixed(4)).readUInt32BE();
      if (!length || length > maxFrameHeader) throw new Error('Invalid Archive V2 record header.');
      const header = await fixed(length);
      const [domain,key,position,bytes,digest] = JSON.parse(header);
      if (typeof domain !== 'string' || typeof key !== 'string' || !key.length ||
          typeof position !== 'string' || !/^-?\d{1,19}$/.test(position) ||
          !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxRecordBytes || !shaPattern.test(digest ?? '')) {
        throw new Error('Invalid Archive V2 record descriptor.');
      }
      content.update(header);
      const hash = createHash('sha256');
      let consumed = 0;
      const payload = async function* () {
        for await (const part of consume(segments,state,bytes)) {
          hash.update(part);
          consumed += part.length;
          yield part;
        }
      };
      await receive({domain,key,position,bytes,digest},payload());
      if (consumed !== bytes || hash.digest('hex') !== digest) throw new Error('Archive record integrity check failed.');
      logicalBytes += bytes;
      if (logicalBytes > manifest.logicalBytes) throw new Error('Archive logical size does not match the manifest.');
    }
    if (state.offset !== state.buffer.length || !(await segments.next()).done ||
        logicalBytes !== manifest.logicalBytes || content.digest('hex') !== manifest.contentDigest) {
      throw new Error('Archive is incomplete or contains unexpected data.');
    }
    return manifest;
  } finally {
    await segments.return();
    secret.fill(0);
  }
}
