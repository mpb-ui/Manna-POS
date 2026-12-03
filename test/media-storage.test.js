import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { prepareImage } from '../lib/media.js';
import { createMediaStorage, storageConfiguration } from '../lib/media-storage.js';
import { stagingS3 } from './helpers/staging-s3.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('storage flags keep staging and production buckets isolated and default to database', async t => {
  const { env, objects, calls } = await stagingS3(t);
  assert.deepEqual(storageConfiguration({}), { writeProvider: 'database', r2: null });
  assert.equal(storageConfiguration({ ...env, R2_STORAGE_ENABLED: 'false' }).writeProvider, 'database');
  assert.equal(storageConfiguration({ ...env, STORAGE_PROVIDER: 'database' }).writeProvider, null);
  assert.equal(storageConfiguration({ ...env, R2_BUCKET_NAME: 'manna-pos-production' }).r2, null);
  assert.equal(storageConfiguration({ ...env, R2_BUCKET_NAME: 'manna-pos-backups' }).r2, null);
  assert.equal(storageConfiguration({ ...env, RENDER_SERVICE_NAME: 'manna-pos' }).r2, null);
  assert.equal(storageConfiguration({ ...env, NODE_ENV: 'production' }).r2, null);
  assert.equal(storageConfiguration({ ...env, NODE_ENV: 'development' }).r2, null);

  const prod = { ...env, NODE_ENV: 'production', RENDER_SERVICE_NAME: 'manna-pos',
    R2_STORAGE_ENVIRONMENT: 'production', R2_BUCKET_NAME: 'manna-pos-production', R2_ENDPOINT: '' };
  assert.equal(storageConfiguration(prod).r2.bucket, 'manna-pos-production');
  assert.equal(storageConfiguration({ ...prod, RENDER_SERVICE_NAME: 'manna-pos-preview' }).r2, null);
  assert.equal(storageConfiguration({ ...prod, R2_ENDPOINT: 'https://elsewhere.example' }).r2, null);
  assert.equal(storageConfiguration({ ...prod, R2_SECRET_ACCESS_KEY: '' }).r2, null);

  const png = await sharp({ create: { width: 3, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
  const image = await prepareImage({ name: 'uji.png', dataUrl: 'data:image/png;base64,' + png.toString('base64') });
  const storage = createMediaStorage({ env: { ...env, R2_STORAGE_ENABLED: 'false' } });
  assert.equal(await storage.upload(image, 'po'), image);
  assert.equal(digest(await storage.read(image, 'po')), image.checksum);
  assert.equal(objects.size, 0);
  assert.equal(calls.length, 0);
  await assert.rejects(prepareImage({ dataUrl: 'data:image/jpeg;base64,' + png.toString('base64') }), /format tidak sesuai/);
  await assert.rejects(prepareImage({ dataUrl: 'data:image/png;base64,' + 'A'.repeat(3_500_100) }), /maksimal 2,5 MB/);
});

test('S3 upload verifies the stored bytes and handles missing, corrupt, timed-out and denied objects', async t => {
  const { env, objects, faults, calls } = await stagingS3(t);
  const storage = createMediaStorage({ env, log: () => {} });
  const png = await sharp({ create: { width: 12, height: 15, channels: 3, background: 'navy' } }).png().toBuffer();
  const image = await prepareImage({ name: 'uji.png', dataUrl: 'data:image/png;base64,' + png.toString('base64') });
  const file = await storage.upload(image, 'po');
  assert.equal(file.storage, 'r2');
  assert.equal(file.dataUrl, undefined);
  assert.match(file.objectKey, /^tenants\/manna-print\/purchase-orders\/[a-f0-9-]+\.webp$/);
  assert.deepEqual(calls.map(row => row.method), ['PUT', 'GET']);
  assert.equal(digest(await storage.read(file, 'po')), file.checksum);
  const rollback = createMediaStorage({ env: { ...env, R2_STORAGE_ENABLED: 'false' }, log: () => {} });
  assert.equal(digest(await rollback.read(file, 'po')), file.checksum);
  const beforeForeignRead = calls.length;
  await assert.rejects(storage.read(file, 'campaign'), { code: 'R2_REFERENCE_INVALID' });
  assert.equal(calls.length, beforeForeignRead);

  const object = objects.get(file.objectKey);
  const intact = Buffer.from(object.bytes);
  object.bytes[0] ^= 1;
  await assert.rejects(storage.read(file, 'po'), { code: 'R2_INTEGRITY', status: 503 });
  object.bytes = intact;
  await assert.rejects(storage.read({ ...file, objectKey: file.objectKey.replace(file.id, '00000000-0000-0000-0000-00000000000f') }, 'po'),
    { code: 'R2_MISSING', status: 404 });
  const denied = createMediaStorage({ env: { ...env, R2_ACCESS_KEY_ID: 'qa-invalid' }, log: () => {} });
  await assert.rejects(denied.upload(image, 'po'), error => error.status === 503 && !error.message.includes('Upstream-only'));

  faults.set('GET', 'timeout');
  const impatient = createMediaStorage({ env, timeoutMs: 250, log: () => {} });
  await assert.rejects(impatient.read(file, 'po'), { code: 'R2_UNAVAILABLE', status: 503 });
  faults.set('GET', 500);
  await assert.rejects(storage.upload(image, 'po'), { code: 'R2_UNAVAILABLE' });
  assert.equal(objects.size, 1);
  faults.delete('GET');
  await storage.cleanupAfterFailure([file], true);
  assert.equal(objects.has(file.objectKey), true);
  await storage.cleanupAfterFailure([file], false);
  assert.equal(objects.size, 0);
});
