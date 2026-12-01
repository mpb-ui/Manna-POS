import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { imageMetadata } from './media.js';
import { isR2Image } from './media-references.js';

const buckets = { production: 'manna-pos-production', staging: 'manna-pos-staging' };
const categories = { po: 'purchase-orders', campaign: 'promotions' };
const maximumSize = { po: 2621440, campaign: 96000 };
const keyPattern = /^tenants\/manna-print\/(purchase-orders|promotions)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.webp$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const storageError = (code, message, status = 503) => Object.assign(new Error(message), { code, status });

export function storageConfiguration(env) {
  const provider = env.STORAGE_PROVIDER || 'database';
  const enabled = env.R2_STORAGE_ENABLED || 'false';
  const modeValid = ['database', 'r2'].includes(provider) && ['true', 'false'].includes(enabled) &&
    (enabled !== 'true' || provider === 'r2');
  const writeProvider = modeValid ? enabled === 'true' ? 'r2' : 'database' : null;
  const scope = env.R2_STORAGE_ENVIRONMENT;
  const bucket = env.R2_BUCKET_NAME;
  const account = env.R2_ACCOUNT_ID || '';
  const canonical = `https://${account}.r2.cloudflarestorage.com`;
  const endpoint = env.R2_ENDPOINT?.replace(/\/$/, '') || canonical;
  const credentials = { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY };
  const service = env.RENDER_SERVICE_NAME;
  const eligible = scope === 'production'
    ? env.NODE_ENV === 'production' && (!service || service === 'manna-pos')
    : scope === 'staging' && service !== 'manna-pos';
  const testEndpoint = env.NODE_ENV === 'test' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(endpoint);
  const r2 = eligible && bucket === buckets[scope] && /^[a-f0-9]{32}$/.test(account) &&
    (endpoint === canonical || testEndpoint) &&
    Object.values(credentials).every(value => typeof value === 'string' && /^\S+$/.test(value))
    ? { endpoint, bucket, credentials } : null;
  return { writeProvider, r2 };
}

function unavailable() {
  return storageError('R2_UNAVAILABLE', 'Penyimpanan berkas sementara tidak tersedia. Silakan coba kembali.');
}

function verifyReference(file, purpose) {
  if (file.type !== 'image/webp' || !keyPattern.test(file.objectKey || '') ||
      !file.objectKey.startsWith(`tenants/manna-print/${categories[purpose]}/`) ||
      !Number.isSafeInteger(file.size) || file.size < 1 || file.size > maximumSize[purpose] ||
      !/^[a-f0-9]{64}$/.test(file.checksum || '')) {
    throw storageError('R2_REFERENCE_INVALID', 'Referensi berkas tidak dapat diverifikasi.');
  }
}

async function readBounded(body, size, signal) {
  if (!body?.[Symbol.asyncIterator]) throw unavailable();
  const stop = () => body.destroy?.(unavailable());
  signal.addEventListener('abort', stop, { once: true });
  const chunks = [];
  let length = 0;
  try {
    signal.throwIfAborted();
    for await (const chunk of body) {
      length += chunk.length;
      if (length > size) throw storageError('R2_INTEGRITY', 'Ukuran berkas tidak sesuai metadata.');
      chunks.push(chunk);
    }
    signal.throwIfAborted();
    return Buffer.concat(chunks, length);
  } finally {
    signal.removeEventListener('abort', stop);
    body.destroy?.();
  }
}

export function createMediaStorage({ env = process.env, log = console.warn, timeoutMs = 8000 } = {}) {
  const { writeProvider, r2 } = storageConfiguration(env);
  // Missing or invalid storage configuration must not take down unrelated POS routes.
  if (!writeProvider || (writeProvider === 'r2' || env.R2_BUCKET_NAME) && !r2) {
    log('Media storage configuration invalid', { code: 'R2_CONFIGURATION' });
  }
  const client = r2 && new S3Client({
    endpoint: r2.endpoint, region: 'auto', credentials: r2.credentials, forcePathStyle: true,
    maxAttempts: 2, retryMode: 'standard',
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED'
  });

  function send(command, signal = AbortSignal.timeout(timeoutMs)) {
    if (!client) throw unavailable();
    return client.send(command, { abortSignal: signal });
  }

  async function readR2(file, purpose) {
    verifyReference(file, purpose);
    if (!r2) throw unavailable();
    const signal = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await send(new GetObjectCommand({ Bucket: r2.bucket, Key: file.objectKey }), signal);
    } catch (error) {
      if (error.$metadata?.httpStatusCode === 404) {
        throw storageError('R2_MISSING', 'Berkas tidak ditemukan di penyimpanan.', 404);
      }
      throw unavailable();
    }
    if (response.ContentLength !== file.size || response.ContentType !== file.type ||
        response.Metadata?.sha256 !== file.checksum) {
      response.Body?.destroy?.();
      throw storageError('R2_INTEGRITY', 'Metadata berkas tidak sesuai.');
    }
    const bytes = await readBounded(response.Body, file.size, signal);
    if (bytes.length !== file.size || sha256(bytes) !== file.checksum) {
      throw storageError('R2_INTEGRITY', 'Checksum berkas tidak sesuai.');
    }
    return bytes;
  }

  async function discard(file) {
    try {
      if (!r2 || !isR2Image(file) || !keyPattern.test(file.objectKey || '')) return;
      await send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: file.objectKey }));
    } catch {
      log('R2 media cleanup deferred', { code: 'R2_CLEANUP_FAILED', objectKey: file.objectKey });
    }
  }

  async function upload(image, purpose) {
    if (writeProvider === 'database') return image;
    if (writeProvider !== 'r2' || !r2) throw unavailable();
    const id = randomUUID();
    const file = {
      ...imageMetadata(image), id, storage: 'r2', createdAt: new Date().toISOString(),
      objectKey: `tenants/manna-print/${categories[purpose]}/${id}.webp`
    };
    verifyReference(file, purpose);
    const bytes = Buffer.from(image.dataUrl.split(',')[1], 'base64');
    if (bytes.length !== file.size || sha256(bytes) !== file.checksum) {
      throw storageError('R2_INTEGRITY', 'Checksum berkas upload tidak sesuai.');
    }
    let created = false;
    try {
      await send(new PutObjectCommand({
        Bucket: r2.bucket, Key: file.objectKey, Body: bytes, ContentLength: bytes.length,
        ContentType: file.type, Metadata: { sha256: file.checksum }, IfNoneMatch: '*'
      }));
      created = true;
    } catch (error) {
      // An SDK retry can receive 412 after a previous attempt stored the same key.
      // Read and validate the object before using the reference in that case.
      if (error.$metadata?.httpStatusCode !== 412) {
        log('R2 media upload failed', { code: 'R2_UPLOAD_FAILED', objectKey: file.objectKey });
        throw unavailable();
      }
    }
    try {
      await readR2(file, purpose);
      return file;
    } catch (error) {
      log('R2 newly uploaded media verification failed', { code: error.code || 'R2_UNAVAILABLE', objectKey: file.objectKey });
      if (created) await discard(file);
      throw unavailable();
    }
  }

  async function read(file, purpose) {
    if (!isR2Image(file)) {
      const match = /^data:image\/(?:png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(file?.dataUrl || '');
      if (!match) throw storageError('MEDIA_MISSING', 'Berkas tidak ditemukan.', 404);
      return Buffer.from(match[1], 'base64');
    }
    try {
      return await readR2(file, purpose);
    } catch (error) {
      const safeError = error.status ? error : unavailable();
      log('R2 media download failed', { code: safeError.code, mediaId: file.id });
      throw safeError;
    }
  }

  async function cleanupAfterFailure(files, commitAttempted) {
    if (!files.length) return;
    if (commitAttempted) {
      // A lost COMMIT acknowledgement can still mean the reference is durable.
      log('R2 media cleanup deferred', { code: 'R2_COMMIT_UNCERTAIN', objectKeys: files.map(file => file.objectKey) });
      return;
    }
    await Promise.all(files.map(discard));
  }

  return { upload, read, discard, cleanupAfterFailure };
}
