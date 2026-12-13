import { createHash } from 'node:crypto';
import { barcodeBackupSelect } from './pos-barcode-store.js';
import { assertStorageLayout, insertSplitRecords, inSplitSnapshot, splitReadState, splitSections } from './split-storage.js';

const maxV1Bytes = 100 * 1024 * 1024;
const maxDailyBytes = 128 * 1024 * 1024;
const recoveryPartBytes = 8 * 1024 * 1024;
const tables = ['manna_runtime_backups', 'manna_runtime_backup_records'];

export const splitBackupSchema = `
  CREATE TABLE ${tables[0]} (
    id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
    core jsonb NOT NULL, revisions jsonb NOT NULL, security_events jsonb NOT NULL,
    metadata jsonb, digest text
  );
  CREATE TABLE ${tables[1]} (
    backup_id text REFERENCES ${tables[0]}(id) ON DELETE CASCADE,
    section text NOT NULL, position bigint NOT NULL, payload jsonb NOT NULL,
    PRIMARY KEY (backup_id, section, position)
  );
`;

export async function splitExportState(store) {
  return inSplitSnapshot(store.pool, async client => {
    const { rows: [sizes] } = await client.query(`
      SELECT COALESCE((SELECT sum(octet_length(payload::text)::bigint + 1) FROM manna_runtime_records), 0) +
        (SELECT octet_length(data::text) FROM (${barcodeBackupSelect}) source) AS bytes
    `);
    if (Number(sizes.bytes) > maxV1Bytes) throw new Error('Snapshot terisolasi terlalu besar untuk ekspor Backup V1.');
    const state = await splitReadState(client);
    const { rows: [row] } = await client.query(barcodeBackupSelect);
    if (row.data.posBarcodeRegistry) state.posBarcodeRegistry = row.data.posBarcodeRegistry;
    return state;
  });
}

async function digestRecords(client, id) {
  const hash = createHash('sha256');
  const counts = Object.fromEntries(splitSections.map(section => [section, 0]));
  let bytes = 0;
  for (const section of splitSections) {
    let last = null;
    for (;;) {
      const { rows } = await client.query(`SELECT position, octet_length(payload::text) AS bytes,
        encode(sha256(convert_to(payload::text, 'UTF8')), 'hex') AS digest
        FROM manna_runtime_backup_records WHERE backup_id = $1 AND section = $2
        AND ($3::bigint IS NULL OR position > $3) ORDER BY position LIMIT 512`, [id, section, last]);
      if (!rows.length) break;
      for (const row of rows) {
        if (row.bytes > recoveryPartBytes) throw new Error('Split recovery record exceeds the synthetic size limit.');
        hash.update(JSON.stringify([section, row.position, row.digest]));
        counts[section]++;
        bytes += row.bytes;
      }
      last = rows.at(-1).position;
    }
  }
  return { counts, bytes, digest: hash.digest('hex') };
}

async function backupHeader(client, id) {
  const { rows: [header] } = await client.query(`SELECT *, encode(sha256(convert_to(
    jsonb_build_array(core, revisions, security_events)::text, 'UTF8')), 'hex') AS header_digest
    FROM manna_runtime_backups WHERE id = $1`, [id]);
  if (!header) throw Object.assign(new Error('Snapshot tidak ditemukan'), { status: 404 });
  return header;
}

function combinedDigest(header, records) {
  return createHash('sha256').update(header.header_digest).update(records.digest).digest('hex');
}

export async function captureSplitBackup(pool, id) {
  const client = await pool.connect();
  try {
    // Serialize competing captures and pin the data and all registries to one snapshot.
    await client.query("SELECT pg_advisory_lock(611469124)");
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const inserted = await client.query(`INSERT INTO manna_runtime_backups (id, core, revisions, security_events)
      SELECT $1, snapshot.data, to_jsonb(r),
        COALESCE((SELECT jsonb_agg(to_jsonb(event) ORDER BY event.created_at, event.id) FROM pos_security_events event), '[]')
      FROM (${barcodeBackupSelect}) snapshot, app_data_revisions r WHERE r.id = 'main'
      ON CONFLICT DO NOTHING`, [id]);
    if (inserted.rowCount) await client.query(`INSERT INTO manna_runtime_backup_records (backup_id, section, position, payload)
      SELECT $1, section, position, payload FROM manna_runtime_records`, [id]);
    const header = await backupHeader(client, id);
    const records = await digestRecords(client, id);
    const digest = combinedDigest(header, records);
    if (inserted.rowCount) {
      await client.query('UPDATE manna_runtime_backups SET digest = $2, metadata = $3::jsonb WHERE id = $1',
        [id, digest, JSON.stringify({ counts: records.counts, bytes: records.bytes + Buffer.byteLength(JSON.stringify(header.core)) })]);
    } else if (digest !== header.digest) throw new Error('Split snapshot checksum does not match.');
    await client.query('COMMIT');
    const summary = { ...records.counts, users: header.core.users.length, products: header.core.products.length,
      inventory: header.core.inventory.length, customers: (header.core.customers || []).length };
    return { lastBackupAt: header.created_at, summary, bytes: records.bytes };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    try { await client.query("SELECT pg_advisory_unlock(611469124)"); }
    finally { client.release(); }
  }
}

export async function retainSplitBackups(pool) {
  await pool.query(`WITH ranked AS (
    SELECT id, created_at, row_number() OVER (ORDER BY created_at DESC, id DESC) AS rank,
      sum((metadata->>'bytes')::bigint) OVER (ORDER BY created_at DESC, id DESC) AS total
    FROM manna_runtime_backups
  )
  DELETE FROM manna_runtime_backups b USING ranked r WHERE b.id = r.id
    AND (r.created_at < now() - interval '30 days' OR (r.rank > 1 AND r.total > $1))`, [maxDailyBytes]);
  const { rows: [row] } = await pool.query(`SELECT count(*) AS count,
    COALESCE(sum((metadata->>'bytes')::bigint), 0) AS bytes FROM manna_runtime_backups`);
  return { bytes: Number(row.bytes), snapshotCount: Number(row.count), maxBytes: maxDailyBytes };
}

export async function readSplitBackup(pool, id) {
  return inSplitSnapshot(pool, async client => {
    const header = await backupHeader(client, id);
    const records = await digestRecords(client, id);
    if (combinedDigest(header, records) !== header.digest) throw new Error('Split snapshot checksum does not match.');
    if (records.bytes + Buffer.byteLength(JSON.stringify(header.core)) > maxV1Bytes) {
      throw new Error('Snapshot terisolasi terlalu besar untuk ekspor Backup V1.');
    }
    for (const section of splitSections) {
      const { rows } = await client.query(`SELECT payload FROM manna_runtime_backup_records
        WHERE backup_id = $1 AND section = $2 ORDER BY position`, [id, section]);
      header.core[section] = rows.map(row => row.payload);
    }
    return header.core;
  });
}

// Both pools must come from guarded synthetic fixture allocations. A complete
// target transaction is promoted only after the source manifest is verified.
export async function restoreSplitBackup(source, destination, id) {
  if (source === destination) throw new Error('Split recovery requires a separate synthetic target.');
  await assertStorageLayout(source, 'split');
  await assertStorageLayout(destination, 'split');
  return inSplitSnapshot(source, async reader => {
    const header = await backupHeader(reader, id);
    const records = await digestRecords(reader, id);
    if (combinedDigest(header, records) !== header.digest) throw new Error('Split snapshot checksum does not match.');
    const client = await destination.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
      if ((await client.query('SELECT 1 FROM manna_runtime_records LIMIT 1')).rowCount) {
        throw new Error('Split recovery requires an empty synthetic target.');
      }
      const { posBarcodeRegistry, ...core } = header.core;
      await client.query("UPDATE app_state SET data = $1::jsonb, updated_at = now() WHERE id = 'main'", [JSON.stringify(core)]);
      await client.query(`UPDATE app_data_revisions r SET generation = saved.generation, counters = saved.counters,
        principals = saved.principals, promotion_boundaries = saved.promotion_boundaries
        FROM jsonb_populate_record(NULL::app_data_revisions, $1) AS saved WHERE r.id = 'main'`, [JSON.stringify(header.revisions)]);
      await client.query('DELETE FROM pos_product_barcodes');
      await client.query(`INSERT INTO pos_product_barcodes (code, product_id, target_key, kind)
        SELECT code, "productId", "targetKey", kind FROM jsonb_to_recordset($1::jsonb)
        AS saved(code text, "productId" text, "targetKey" text, kind text)`, [JSON.stringify(posBarcodeRegistry || [])]);
      await client.query('DELETE FROM pos_security_events');
      await client.query(`INSERT INTO pos_security_events (id, created_at, data)
        SELECT id, created_at, data FROM jsonb_populate_recordset(NULL::pos_security_events, $1)`, [JSON.stringify(header.security_events)]);
      for (const section of splitSections) {
        let last = null;
        for (;;) {
          // Fetch at most a single bounded byte range, even when large records
          // arrive next to small ones. Position is stable within the snapshot.
          const { rows } = await reader.query(`WITH record_window AS (
            SELECT position, payload, sum(octet_length(payload::text)::bigint) OVER (ORDER BY position) AS bytes
            FROM (SELECT position, payload FROM manna_runtime_backup_records
              WHERE backup_id = $1 AND section = $2 AND ($3::bigint IS NULL OR position > $3)
              ORDER BY position LIMIT 128) next
          ) SELECT position, payload FROM record_window WHERE bytes <= $4 ORDER BY position`,
          [id, section, last, recoveryPartBytes]);
          if (!rows.length) break;
          await insertSplitRecords(client, section, rows);
          last = rows.at(-1).position;
        }
      }
      await client.query('COMMIT');
      return records.counts;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });
}

