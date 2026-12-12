import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { canonical } from '../../../lib/canonical-json.js';
import { ensureDataRevisionStorage } from '../../../lib/data-revisions.js';
import { initializePosBarcodes } from '../../../lib/pos-barcode-store.js';
import { assertLayout, createStorage, insertRows, rowFor, sections, transaction } from './database.js';

const format = 'manna-synthetic-history-v2';
const limits = { chunk: 4 * 1024 ** 2, total: 768 * 1024 ** 2, manifest: 2 * 1024 ** 2, rows: 64, chunks: 20000 };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const derive = (key, id, purpose) => hkdfSync('sha256', key, Buffer.from(id, 'hex'), `${format}:${purpose}`, 32);
const tag = (manifest, key) => createHmac('sha256', derive(key, manifest.id, 'manifest')).update(canonical(manifest)).digest();
const part = (directory, index) => join(directory, `segment-${String(index).padStart(6, '0')}.bin`);
const aad = (id, header) => Buffer.from(`${format}:${id}:${canonical(header)}`);

async function readBounded(path, max) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > max) throw new Error('Invalid archive file size');
  const bytes = await readFile(path);
  if (bytes.length > max) throw new Error('Archive file grew during read');
  return bytes;
}

export async function captureArchive(pool, directory, key, onPart) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Expected an ephemeral synthetic archive key');
  await mkdir(directory, { mode: 0o700 });
  const manifest = { format, id: randomBytes(16).toString('hex'), parts: [] };
  const encryption = derive(key, manifest.id, 'segments');
  let bytes = 0, stored = 0;
  async function writePart(kind, value, count) {
    const plaintext = Buffer.from(JSON.stringify(value));
    const header = { index: manifest.parts.length, kind, count, bytes: plaintext.length, digest: sha(plaintext) };
    bytes += header.bytes;
    if (header.bytes > limits.chunk || bytes > limits.total || header.index >= limits.chunks) {
      throw new Error('Synthetic archive exceeds configured size limits');
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryption, iv);
    cipher.setAAD(aad(manifest.id, header));
    const ciphertext = Buffer.concat([cipher.update(gzipSync(plaintext)), cipher.final()]);
    const file = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    await writeFile(part(directory, header.index), file, { flag: 'wx', mode: 0o600 });
    stored += file.length;
    manifest.parts.push(header);
    await onPart?.(header.index);
  }
  await transaction(pool, async client => {
    const layout = await assertLayout(client, 'split');
    const { rows: [core] } = await client.query("SELECT data FROM app_state WHERE id='main'");
    const { rows: [revision] } = await client.query("SELECT * FROM app_data_revisions WHERE id='main'");
    const { rows: barcodes } = await client.query(`SELECT code, product_id AS "productId", target_key AS "targetKey", kind
      FROM pos_product_barcodes ORDER BY code`);
    await writePart('header', { core: core.data, revision, barcodes, sections: layout.sections }, 1);
    await client.query('DECLARE history_archive NO SCROLL CURSOR FOR SELECT section,position,payload FROM perf_history.records ORDER BY section, position');
    for (;;) {
      const { rows } = await client.query(`FETCH FORWARD ${limits.rows} FROM history_archive`);
      if (!rows.length) break;
      await writePart('records', rows, rows.length);
    }
  }, { readOnly: true, timeoutMs: 120000 });
  const output = Buffer.from(JSON.stringify({ manifest, signature: tag(manifest, key).toString('hex') }));
  if (output.length > limits.manifest) throw new Error('Manifest size limit exceeded');
  await writeFile(join(directory, 'manifest.json'), output, { flag: 'wx', mode: 0o600 });
  return { bytes, storedBytes: stored + output.length, parts: manifest.parts.length };
}

export async function restoreArchive(pool, directory, key, onPart) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Expected an ephemeral synthetic archive key');
  const { manifest, signature } = JSON.parse(await readBounded(join(directory, 'manifest.json'), limits.manifest));
  if (manifest?.format !== format || !/^[0-9a-f]{32}$/.test(manifest.id) || !/^[0-9a-f]{64}$/.test(signature) ||
      !timingSafeEqual(tag(manifest, key), Buffer.from(signature, 'hex')) || !Array.isArray(manifest.parts) ||
      !manifest.parts.length || manifest.parts.length > limits.chunks) throw new Error('Invalid archive manifest');
  const encryption = derive(key, manifest.id, 'segments');
  let bytes = 0;
  return transaction(pool, async client => {
    // Table creation and row inserts roll back together. Use a fresh database.
    await client.query('CREATE TABLE app_state (id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT NOW())');
    await createStorage(client);
    await ensureDataRevisionStorage(client);
    let restored = 0, selected;
    for (const [index, header] of manifest.parts.entries()) {
      const isHeader = index === 0;
      if (header.index !== index || header.kind !== (isHeader ? 'header' : 'records') || !Number.isInteger(header.bytes) ||
          header.bytes < 1 || header.bytes > limits.chunk || !Number.isInteger(header.count) ||
          header.count < 1 || header.count > (isHeader ? 1 : limits.rows)) throw new Error('Invalid archive part');
      bytes += header.bytes;
      if (bytes > limits.total) throw new Error('Restore size limit exceeded');
      const encrypted = await readBounded(part(directory, index), limits.chunk + 65536);
      const decipher = createDecipheriv('aes-256-gcm', encryption, encrypted.subarray(0, 12));
      decipher.setAAD(aad(manifest.id, header));
      decipher.setAuthTag(encrypted.subarray(12, 28));
      const compressed = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
      const plaintext = gunzipSync(compressed, { maxOutputLength: header.bytes });
      if (plaintext.length !== header.bytes || sha(plaintext) !== header.digest) throw new Error('Incorrect segment checksum');
      const data = JSON.parse(plaintext);
      if (isHeader) {
        selected = data.sections;
        if (!Array.isArray(selected) || !selected.includes('orders') || new Set(selected).size !== selected.length ||
            selected.some(key => !sections.includes(key) || Object.hasOwn(data.core, key)) ||
            !['products', 'users', 'inventory'].every(key => Array.isArray(data.core[key])) || data.revision.id !== 'main') {
          throw new Error('Invalid archive header');
        }
        await client.query("INSERT INTO app_state(id,data) VALUES ('main',$1)", [JSON.stringify(data.core)]);
        await client.query(`INSERT INTO app_data_revisions(id,generation,counters,principals,promotion_boundaries)
          VALUES('main',$1,$2,$3,$4)`, [data.revision.generation, JSON.stringify(data.revision.counters),
          JSON.stringify(data.revision.principals), JSON.stringify(data.revision.promotion_boundaries)]);
        await initializePosBarcodes(client, data.barcodes);
        await client.query("INSERT INTO perf_history.migration(source_version,sections,layout) VALUES('archive',$1,'split')", [selected]);
      } else {
        if (!Array.isArray(data) || data.length !== header.count || data.some(row => !selected.includes(row.section))) {
          throw new Error('Unexpected archive records');
        }
        await insertRows(client, data.map(({ section, position, payload }) => rowFor(section, position, payload)));
        restored += data.length;
      }
      await onPart?.(index);
    }
    await verifyReferences(client);
    await client.query(`SELECT setval('perf_history.prepend', GREATEST(1, COALESCE(max(-position),0)), COALESCE(max(-position)>0,false))
      FROM perf_history.records`);
    await client.query('ANALYZE perf_history.records');
    return { restored, bytes };
  }, { timeoutMs: 120000 });
}

export async function verifyReferences(client) {
  const { rows: [counts] } = await client.query(`SELECT
    (SELECT count(*)::int FROM perf_history.records WHERE section='orders') AS orders,
    (SELECT count(*)::int FROM perf_history.records WHERE section='cashReceipts') AS receipts,
    (SELECT count(*)::int FROM perf_history.records WHERE section='depositLedger') AS ledger,
    (SELECT count(*)::int FROM perf_history.records WHERE section='stockMovements') AS stock,
    EXISTS (SELECT 1 FROM perf_history.records item LEFT JOIN perf_history.records parent
      ON parent.section='orders' AND parent.identity=item.payload->>'orderId'
      WHERE item.section IN ('stockMovements','cashReceipts','depositLedger') AND item.payload->>'orderId' IS NOT NULL
      AND parent.identity IS NULL) AS orphan_order,
    EXISTS (SELECT 1 FROM perf_history.records parent,
      LATERAL jsonb_array_elements(COALESCE(parent.payload->'payments','[]')) payment
      WHERE parent.section='orders' AND ((payment->>'cashReceiptId' IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM perf_history.records WHERE section='cashReceipts' AND identity=payment->>'cashReceiptId'))
        OR (payment->>'depositMovementId' IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM perf_history.records WHERE section='depositLedger' AND identity=payment->>'depositMovementId')))) AS orphan_payment,
    EXISTS (SELECT 1 FROM perf_history.records receipt WHERE section='cashReceipts' AND
      receipt.payload->>'depositMovementId' IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM perf_history.records WHERE section='depositLedger' AND identity=receipt.payload->>'depositMovementId')) AS orphan_refund`);
  if (counts.orphan_order || counts.orphan_payment || counts.orphan_refund) throw new Error('Restored references failed verification');
  return counts;
}
