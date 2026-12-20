import { createHash } from 'node:crypto';
import { assertStorageLayout, splitSections } from './split-storage.js';
import { splitStartupVersions } from './store.js';
import { validateStockScanBarcodes } from './stock-scan-barcodes.js';
import { atomic, backupProvenance, canonicalRows, compareRows, connectRehearsal, positionKey, rowColumns,
  sideTables, stageCanonical, summarizeRows } from './migration-data.js';
import { encodeHeader, maxRecordBytes, readArchive, segmentBytes, sha256, writeArchive } from './backup-v2-archive.js';

const batchBytes = 768 * 1024;
const batchRows = 256;
const expected = 'restore_expected';

// The managed source stages TEMP tables before BEGIN READ ONLY; PostgreSQL
// allows INSERT into session-local tables in a read-only transaction, not CREATE.
export async function prepareReadonlyArchiveSnapshot(client) {
  await client.query(`CREATE TEMP TABLE archive_canonical ${rowColumns};
    CREATE TEMP TABLE archive_source (domain text COLLATE "C" NOT NULL,
      key text COLLATE "C" NOT NULL,position bigint NOT NULL,raw bytea NOT NULL,PRIMARY KEY(domain,key))`);
}

async function stageArchiveSource(client, prepared) {
  if (prepared) {
    await client.query(`INSERT INTO pg_temp.archive_source SELECT domain,key,position,
      convert_to(payload::text,'UTF8') FROM pg_temp.archive_canonical`);
  } else {
    await client.query(`CREATE TEMP TABLE archive_source ON COMMIT DROP AS
      SELECT domain COLLATE "C" AS domain,key COLLATE "C" AS key,position,
        convert_to(payload::text,'UTF8') AS raw FROM pg_temp.archive_canonical`);
    await client.query('ALTER TABLE pg_temp.archive_source ADD PRIMARY KEY(domain,key)');
  }
}

async function sourceMetadata(client) {
  const { rows: [row] } = await client.query(`SELECT generation::text,txid_current_snapshot()::text AS snapshot,
    pg_current_wal_lsn()::text AS lsn,clock_timestamp()::text AS "capturedAt",
    to_regclass('manna_migration.authority') IS NOT NULL AS migrated
    FROM app_data_revisions WHERE id='main'`);
  if (!row?.generation) throw new Error('Backup source is missing Data Revision Tracking.');
  const { migrated, ...point } = row;
  const { rows: [authority] } = migrated ? await client.query(`SELECT mode,fenced,watermark::text,
    split_writes::text AS "splitWrites" FROM manna_migration.authority WHERE singleton`) : { rows: [] };
  if (authority && (authority.mode !== 'split' || authority.fenced)) throw new Error('Backup source runtime authority is not open.');
  return { ...point, ...authority };
}

async function streamRows(client, send) {
  let lastDomain = null, lastKey = null, logicalBytes = 0, rows = 0;
  const content = createHash('sha256');
  for (;;) {
    const { rows: batch } = await client.query(`WITH candidates AS MATERIALIZED (
      SELECT domain,key,position,octet_length(raw) AS bytes FROM pg_temp.archive_source
      WHERE $1::text IS NULL OR (domain,key)>($1::text COLLATE "C",$2::text COLLATE "C")
      ORDER BY domain,key LIMIT $3
    ), sized AS (
      SELECT *,sum(bytes) OVER(ORDER BY domain,key) AS cumulative,row_number() OVER(ORDER BY domain,key) AS rank FROM candidates
    ) SELECT src.domain,src.key,src.position::text,sized.bytes,encode(sha256(src.raw),'hex') AS digest,
      CASE WHEN sized.bytes<=$4 THEN src.raw END AS raw
      FROM sized JOIN pg_temp.archive_source src USING(domain,key) WHERE cumulative<=$4 OR rank=1 ORDER BY src.domain,src.key`,
    [lastDomain,lastKey,batchRows,batchBytes]);
    if (!batch.length) break;
    for (const { raw, ...row } of batch) {
      const chunks = async function* () {
        if (raw) { yield raw; return; }
        for (let offset=0; offset<row.bytes; offset+=segmentBytes) {
          const { rows: [part] } = await client.query(`SELECT substring(raw from $3 for $4) AS part
            FROM pg_temp.archive_source WHERE domain=$1 AND key=$2`, [row.domain,row.key,offset+1,segmentBytes]);
          yield part.part;
        }
      };
      content.update(encodeHeader(row));
      await send?.(row,chunks());
      rows++;
      logicalBytes += row.bytes;
      lastDomain = row.domain;
      lastKey = row.key;
    }
  }
  return { rows,logicalBytes,contentDigest:content.digest('hex') };
}

// Shared engine: callers MUST establish their respective verified connection
// and a stable snapshot transaction. The rehearsal wrapper remains isolated.
export async function captureConnectedV2(client,directory,key,{beforePublish,prepared=false,sourceReleaseId} = {}) {
  const recoveryPoint = {...await sourceMetadata(client),...(sourceReleaseId ? {sourceReleaseId} : {})};
  if (prepared) await client.query(`INSERT INTO pg_temp.archive_canonical ${canonicalRows('split')}`);
  else await stageCanonical(client,'split','archive_canonical');
  const summary = await summarizeRows(client,'pg_temp.archive_canonical');
  await stageArchiveSource(client,prepared);
  return writeArchive(directory,key,{
    recoveryPoint,counts:Object.fromEntries(summary.domains.map(({domain,records})=>[domain,records])),
    backupProvenance:await backupProvenance(client),
    reconciliationDigest:sha256(JSON.stringify(summary))
  },send=>streamRows(client,send),beforePublish);
}

export async function backupV2(databaseUrl,directory,key,{ beforePublish } = {}) {
  const client = await connectRehearsal(databaseUrl,['migration','recovery']);
  try {
    return await atomic(client,'ISOLATION LEVEL REPEATABLE READ',async () => {
      await assertStorageLayout(client,'split');
      return captureConnectedV2(client,directory,key,{beforePublish});
    });
  } finally { await client.end(); }
}

async function stageArchive(client,directory,key) {
  await client.query(`CREATE TEMP TABLE ${expected} ${rowColumns} ON COMMIT DROP;
    CREATE TEMP TABLE archive_fragments(piece integer PRIMARY KEY,raw bytea NOT NULL) ON COMMIT DROP`);
  let pending = [], bytes = 0;
  async function flush() {
    if (!pending.length) return;
    await client.query(`INSERT INTO ${expected}
      SELECT domain,key,position,convert_from(raw,'UTF8')::jsonb
      FROM unnest($1::text[],$2::text[],$3::bigint[],$4::bytea[]) AS r(domain,key,position,raw)`,
    [pending.map(row=>row.domain),pending.map(row=>row.key),pending.map(row=>row.position),pending.map(row=>row.raw)]);
    pending = []; bytes = 0;
  }
  const expectedDomains = new Set(['core',...splitSections,...Object.keys(sideTables)]);
  const manifest = await readArchive(directory,key,async (row,parts) => {
    if (!expectedDomains.has(row.domain)) throw new Error('Archive domain is unsupported.');
    if (row.bytes <= batchBytes) {
      if (pending.length === batchRows || row.bytes+bytes > batchBytes) await flush();
      const chunks = [];
      for await (const part of parts) chunks.push(part);
      pending.push({...row,raw:Buffer.concat(chunks,row.bytes)});
      bytes += row.bytes;
    } else {
      await flush();
      let piece = 0;
      for await (const part of parts) {
        await client.query('INSERT INTO archive_fragments VALUES($1,$2)',[piece++,part]);
      }
      await client.query(`INSERT INTO ${expected}(domain,key,position,payload)
        SELECT $1,$2,$3,convert_from(string_agg(raw,''::bytea ORDER BY piece),'UTF8')::jsonb FROM archive_fragments`,
      [row.domain,row.key,row.position]);
      await client.query('DELETE FROM archive_fragments');
    }
  });
  await flush();
  return manifest;
}

async function validateArchiveRows(client, manifest) {
  const summary = await summarizeRows(client,expected);
  if (manifest.reconciliationDigest !== sha256(JSON.stringify(summary)) ||
      summary.domains.some(({domain,records})=>manifest.counts?.[domain] !== records) ||
      summary.domains.reduce((total,row)=>total+row.records,0) !== manifest.rows) {
    throw new Error('Archive payload and reconciliation metadata differ.');
  }
  const { rows: [row] } = await client.query(`SELECT
    (SELECT payload->>'generation' FROM ${expected} WHERE domain='app_data_revisions' AND key='main') AS generation,
    (SELECT payload FROM ${expected} WHERE domain='core' AND key='stockScanBarcodes') AS "stockScanBarcodes",
    (SELECT jsonb_object_agg(key,payload) FROM ${expected} WHERE domain='core' AND key=ANY($1::text[])) AS versions,
    (SELECT count(*)::int FROM ${expected} WHERE domain='pos_security' AND key='main') AS "securityRows",
    (SELECT count(*)::int FROM ${expected} WHERE domain=ANY($2::text[]) AND key<>${positionKey('position')}) AS "badOrder",
    (SELECT count(*)::int FROM ${expected} WHERE domain='core' AND key=ANY($2::text[])) AS "coreOverlap",
    (SELECT count(*)::int FROM ${expected} WHERE domain='orders' AND payload->>'code' ~ '^MP-[0-9]{8}-[0-9]+$') AS "legacyInvoices",
    (SELECT count(*)::int FROM ${expected} WHERE domain='core' AND (
      key='pics' AND jsonb_typeof(payload)='array' OR
      key='nextOrderNumber' AND jsonb_typeof(payload)='number' AND payload::text ~ '^[0-9]{1,15}$')) AS "coreFields"`,
  [Object.keys(splitStartupVersions),splitSections]);
  if (!row.generation || row.generation !== manifest.recoveryPoint?.generation || row.securityRows !== 1 ||
      row.badOrder || row.coreOverlap || row.legacyInvoices || row.coreFields !== 2 ||
      Object.entries(splitStartupVersions).some(([key,version])=>row.versions?.[key] !== version)) {
    throw new Error('Archive is incompatible with the recovery runtime.');
  }
  if (!row.stockScanBarcodes) throw new Error('Archive stock scan barcode registry is missing.');
  validateStockScanBarcodes(row.stockScanBarcodes);
  return summary;
}

async function installRestore(client) {
  await client.query(`UPDATE app_state SET data=(
      SELECT jsonb_object_agg(key,payload) FROM ${expected} WHERE domain='core'
    ),updated_at=clock_timestamp() WHERE id='main'`);
  await client.query(`INSERT INTO manna_runtime_records(section,position,payload)
    SELECT domain,position,payload FROM ${expected} WHERE domain=ANY($1) ORDER BY domain,position`,[splitSections]);
  await client.query('TRUNCATE ' + Object.keys(sideTables).join(','));
  for (const table of Object.keys(sideTables)) {
    const identity = table === 'notification_push_outbox' ? 'OVERRIDING SYSTEM VALUE' : '';
    await client.query(`INSERT INTO ${table} ${identity} SELECT (jsonb_populate_record(NULL::${table},payload)).*
      FROM ${expected} WHERE domain=$1 ORDER BY key`,[table]);
  }
  const { rows:[{ next }] } = await client.query('SELECT COALESCE(max(id),0)+1 AS next FROM notification_push_outbox');
  await client.query('ALTER TABLE notification_push_outbox ALTER COLUMN id RESTART WITH ' + BigInt(next));
  await client.query('ANALYZE manna_runtime_records');
}

async function applyRecoveryPolicy(client) {
  const { rows:[policy] } = await client.query(`SELECT (SELECT count(*)::int FROM ${expected},LATERAL jsonb_each(
      CASE WHEN domain='pos_security' THEN payload->'data'->'sessions' ELSE '{}'::jsonb END)) AS sessions,
    (SELECT count(*)::int FROM ${expected} WHERE domain='notification_push_devices' AND payload->'active'='true') AS devices,
    (SELECT count(*)::int FROM ${expected} WHERE domain='notification_push_outbox'
      AND payload->>'status' IN ('queued','sending')) AS "pendingNotifications"`);
  await client.query(`UPDATE ${expected} SET payload=jsonb_set(payload,'{data,sessions}','{}')
    WHERE domain='pos_security';
    UPDATE ${expected} SET payload=jsonb_set(payload,'{active}','false')
    WHERE domain='notification_push_devices';
    UPDATE ${expected} SET payload=payload||'{"status":"recovery_hold","lease_id":null,"lease_until":null}'
    WHERE domain='notification_push_outbox' AND payload->>'status' IN ('queued','sending')`);
  return policy;
}

// Shared transactional restore engine. Entry points separately validate the
// destination, establish its initial fence and authorize only this transaction.
export async function restoreConnectedV2(client,directory,key,{verifyManifest} = {}) {
  const manifest = await stageArchive(client,directory,key);
  await verifyManifest?.(manifest);
  const summary = await validateArchiveRows(client,manifest);
  const policy = await applyRecoveryPolicy(client);
  await installRestore(client);
  await stageCanonical(client,'split','restored_actual');
  if (await compareRows(client,expected,'restored_actual')) throw new Error('Restored destination differs from the verified snapshot.');
  await client.query('DELETE FROM app_state_backups');
  return { archiveId:manifest.archiveId,rows:manifest.rows,logicalBytes:manifest.logicalBytes,
    summary,policy,recoveryPoint:manifest.recoveryPoint,destinationVerified:true,recordByteLimit:maxRecordBytes };
}

export async function restoreV2(databaseUrl,directory,key) {
  const client = await connectRehearsal(databaseUrl,['recovery']);
  try {
    return await atomic(client,'',async () => {
      const { rows:[fixture] } = await client.query('SELECT used,archive_id FROM manna_rehearsal_target WHERE singleton FOR UPDATE');
      if (fixture.used) {
        const manifest = await readArchive(directory,key,async (_row,parts)=>{ for await (const _part of parts) {} });
        if (fixture.archive_id !== manifest.archiveId) throw new Error('Recovery target has already been used.');
        return { previouslyRestored:true,archiveId:manifest.archiveId };
      }
      const { rows:[layout] } = await client.query(`SELECT version,mode,
        (SELECT count(*)::int FROM manna_runtime_records) AS records,
        to_regclass('manna_migration.progress') IS NOT NULL AS migrating FROM manna_runtime_layout WHERE singleton`);
      if (layout?.mode !== 'split' || layout.version !== 1 || layout.records || layout.migrating) {
        throw new Error('Recovery requires an unused empty split fixture.');
      }
      const { rowCount } = await client.query(`UPDATE manna_migration.authority SET operator_xid=pg_current_xact_id()::text
        WHERE singleton AND mode='split' AND fenced AND NOT capture AND split_writes=0 AND operator_xid IS NULL`);
      if (rowCount !== 1) throw new Error('Recovery target is missing its initial split fence.');
      const result = await restoreConnectedV2(client,directory,key);
      await client.query(`UPDATE manna_rehearsal_target SET used=true,archive_id=$1 WHERE singleton`,[result.archiveId]);
      await client.query('UPDATE manna_migration.authority SET operator_xid=NULL,fenced=false WHERE singleton');
      return result;
    });
  } finally { await client.end(); }
}
