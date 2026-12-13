import { assertReleaseOffline, closeControlledAdmission, installVerifiedSplitRelease, releaseLegacyAfterAbort } from './release-rehearsal.js';
import { randomUUID } from 'node:crypto';
import { assertSplitLayoutVersion, assertStorageLayout, splitSchema, splitSections } from './split-storage.js';
import { splitBackupSchema } from './split-backups.js';
import { Store, splitStartupVersions, verifyPreparedRuntime } from './store.js';
import { validateStockScanBarcodes } from './stock-scan-barcodes.js';
import { atomic, backupProvenance, canonicalRows, compareRows, connectRehearsal, migrationVersion, payloadHash,
  protectedTables, sectionsSql, sideTables, stageCanonical, summarizeRows } from './migration-data.js';
import { eventEnvelope, installGuards, journalSchema } from './migration-journal.js';

const progressTable = 'manna_migration.progress';
const authorityTable = 'manna_migration.authority';
const before = 'manna_migration.before_rows';
const target = 'manna_migration.target_rows';
const boundary = 'manna_migration.final_legacy';
const MAX_BATCH_BYTES = 64 * 1024 * 1024;

function batchLimit(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid migration batch limit.');
  return value;
}

async function sourceChecks(client) {
  await assertStorageLayout(client, 'legacy');
  const required = ['app_state', 'app_state_backups', ...Object.keys(sideTables)];
  const { rows: missing } = await client.query(`SELECT name FROM unnest($1::text[]) name
    WHERE to_regclass('public.'||name) IS NULL`, [required]);
  if (missing.length) return { blockers: ['Required tables missing'], missing: missing.map(row => row.name) };
  const { rows: [core] } = await client.query(`SELECT
    (SELECT count(*)::int FROM app_state) AS "stateRows",
    (SELECT generation FROM app_data_revisions WHERE id='main') AS generation,
    (SELECT count(*)::int FROM pos_security WHERE id='main') AS "securityRows",
    pg_column_size(data) AS "storedBytes", octet_length(data::text) AS "logicalBytes",
    pg_database_size(current_database())::text AS "databaseBytes",
    current_setting('server_version') AS postgres, current_setting('server_encoding') AS encoding,
    (SELECT COALESCE(jsonb_object_agg(key,data->key),'{}'::jsonb) FROM unnest($1::text[]) key) AS versions,
    to_regnamespace('manna_migration') IS NOT NULL AS "installed",
    (SELECT array_agg(section) FROM unnest(${sectionsSql}) section
      WHERE data ? section AND jsonb_typeof(data->section)<>'array') AS "invalidArrays",
    (SELECT jsonb_object_agg(section,COALESCE(CASE WHEN jsonb_typeof(data->section)='array'
      THEN jsonb_array_length(data->section) END,0)) FROM unnest(${sectionsSql}) section) AS counts,
    data->'stockScanBarcodes' AS "stockScanBarcodes", jsonb_typeof(data->'pics')='array' AS "validPics",
    jsonb_typeof(data->'nextOrderNumber')='number' AND (data->>'nextOrderNumber') ~ '^[0-9]{1,15}$' AS "validOrderNumber"
    FROM app_state WHERE id='main'`, [Object.keys(splitStartupVersions)]);
  if (!core) return { blockers: ['Main state row is missing'] };
  const { stockScanBarcodes, ...result } = core;
  const blockers = [];
  if (core.stateRows !== 1 || core.securityRows !== 1 || !core.generation) blockers.push('Required singleton or generation is invalid');
  if (core.encoding !== 'UTF8') blockers.push('UTF8 PostgreSQL database required');
  if (Object.entries(splitStartupVersions).some(([key, version]) => core.versions[key] !== version) ||
      !core.validPics || !core.validOrderNumber) blockers.push('Runtime normalization markers or operational core are incompatible');
  try {
    if (!stockScanBarcodes) throw new Error();
    validateStockScanBarcodes(stockScanBarcodes);
  } catch { blockers.push('Stock scan barcode registry is incompatible'); }
  if (core.invalidArrays?.length) return { ...result, blockers: [...blockers, 'Historical section is not an array'] };
  const { rows: [issues] } = await client.query(`WITH
    docs AS MATERIALIZED (SELECT data FROM app_state WHERE id='main'),
    orders AS MATERIALIZED (SELECT value AS payload FROM docs,
      jsonb_array_elements(COALESCE(data->'orders','[]'))),
    invalid AS (SELECT section, count(*)::int AS records FROM docs, unnest(${sectionsSql}) section,
      jsonb_array_elements(COALESCE(data->section,'[]')) WHERE jsonb_typeof(value)<>'object' GROUP BY section)
    SELECT (SELECT COALESCE(jsonb_object_agg(section,records),'{}'::jsonb) FROM invalid) AS "nonObjects",
      (SELECT count(*)::int FROM orders WHERE jsonb_typeof(payload->'id') IS DISTINCT FROM 'string'
        OR nullif(payload->>'id','') IS NULL) AS "invalidOrderIds",
      (SELECT count(*)::int FROM (SELECT payload->>'id' FROM orders GROUP BY 1 HAVING count(*)>1) a) AS "duplicateOrderIds",
      (SELECT count(*)::int FROM (SELECT payload->>'code' FROM orders
        WHERE nullif(payload->>'code','') IS NOT NULL GROUP BY 1 HAVING count(*)>1) a) AS "duplicateInvoices",
      (SELECT count(*)::int FROM orders WHERE payload->>'code' ~ '^MP-[0-9]{8}-[0-9]+$') AS "legacyInvoices"`);
  for (const [key, count] of Object.entries(issues)) {
    if (typeof count === 'number' ? count > 0 : Object.keys(count).length > 0) blockers.push(key);
  }
  return { ...result, issues, blockers, backups: await backupProvenance(client) };
}

function checkpoint(prog, states) {
  if (prog?.version !== migrationVersion || prog.source_version !== 0 || prog.target_version !== 1 ||
      !states.includes(prog.state)) throw new Error('Invalid migration state or version for this step.');
}

async function lockedProgress(client, states) {
  const { rows: [row] } = await client.query(`SELECT * FROM ${progressTable} WHERE singleton FOR UPDATE`);
  checkpoint(row, states);
  return row;
}

async function advance(client, state) {
  await client.query(`UPDATE ${progressTable} SET state=$1,updated_at=clock_timestamp() WHERE singleton`, [state]);
}

async function setOperator(client) {
  await client.query(`UPDATE ${authorityTable} SET operator_xid=pg_current_xact_id()::text WHERE singleton AND fenced`);
}

const backfilling = ['SNAPSHOT_CAPTURED', 'BACKFILL_IN_PROGRESS'];
const catchingUp = ['BACKFILL_COMPLETE', 'DELTA_REPLAY', 'READY_FOR_CUTOVER', 'WRITES_FENCED'];

async function verifySplitStartup(databaseUrl) {
  const store = new Store(databaseUrl, { ...process.env, MANNA_STORAGE_MODE: 'split' });
  try { await store.init(); }
  finally { await store.pool.end(); }
}

async function requireBoundary(client, replayWatermark) {
  const { rows: [gate] } = await client.query(`SELECT * FROM ${authorityTable} WHERE singleton`);
  if (!gate.fenced || !gate.capture || gate.mode !== 'legacy' || gate.watermark !== replayWatermark) {
    throw new Error('Fenced legacy watermark has not been replayed.');
  }
}

export class SplitMigration {
  constructor(databaseUrl, { connect = () => connectRehearsal(databaseUrl, ['migration']), managed = false } = {}) {
    this.databaseUrl = databaseUrl;
    this.connect = connect;
    this.managed = managed;
  }

  async run(settings, work) {
    const client = await this.connect();
    try { return await atomic(client, settings, () => work(client)); }
    finally { await client.end(); }
  }

  async preflight() {
    return this.run('ISOLATION LEVEL REPEATABLE READ READ ONLY', async client => {
      const info = await sourceChecks(client);
      const { rows: [profile] } = await client.query(`SELECT current_setting('shared_buffers') AS "sharedBuffers",
        current_setting('work_mem') AS "workMem", current_setting('max_connections')::int AS "maxConnections",
        current_setting('temp_file_limit') AS "tempFileLimit"`);
      const dryRun = {
        steps: ['install capture', 'snapshot', 'bounded backfill', 'replay', 'fence', 'reconcile and switch', 'validate', 'reopen'],
        destination: this.managed ? 'in-place shadow storage on the verified release database'
          : 'in-place shadow storage in the attested synthetic database',
        estimatedSnapshotAndShadowLogicalBytes: info.logicalBytes ? info.logicalBytes * 2 : null,
        diskEstimateExcludes: ['target indexes', 'journal growth', 'WAL', 'temporary files', 'retained rollback image'],
        availableDiskBytes: null
      };
      return { ...info, profile, dryRun };
    });
  }

  async install({ offline = false } = {}) {
    if (this.managed && !offline) throw new Error('Managed releases require offline migration.');
    const inspection = await this.preflight();
    if (inspection.blockers.length) throw new Error('Preflight found incompatible source data.');
    return this.run('', async client => {
      await assertStorageLayout(client, 'legacy');
      await assertReleaseOffline(client,offline);
      const { rows: [found] } = await client.query("SELECT to_regnamespace('manna_migration') IS NOT NULL AS installed");
      if (found.installed) throw new Error('Migration is already installed. Inspect status and resume.');
      // Also fences the table if the legacy backup scheduler had never been started.
      await client.query(`CREATE TABLE IF NOT EXISTS pos_daily_backups(id text PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now(),data jsonb NOT NULL,digest text NOT NULL)`);
      await client.query(journalSchema);
      const migrationId = randomUUID();
      await client.query(`INSERT INTO ${authorityTable}(singleton,mode,capture,fenced)
        VALUES(true,'legacy',true,$1)`, [offline]);
      await client.query(`INSERT INTO ${progressTable}(singleton,migration_id,version,state,source_version,target_version,source_generation)
        SELECT true,$1,$2,'CAPTURING',0,1,generation FROM app_data_revisions WHERE id='main'`,
      [migrationId, migrationVersion]);
      await installGuards(client, protectedTables, true);
      return { migrationId, state: 'CAPTURING', fenced: offline };
    });
  }

  async snapshot() {
    return this.run('ISOLATION LEVEL REPEATABLE READ', async client => {
      const prog = await lockedProgress(client, ['CAPTURING', 'SNAPSHOT_CAPTURED']);
      if (prog.state === 'SNAPSHOT_CAPTURED') return { watermark: prog.snapshot_watermark, records: prog.snapshot_records };
      const { rows: [gate] } = await client.query(`SELECT mode,capture,watermark FROM ${authorityTable} WHERE singleton`);
      const inspection = await sourceChecks(client);
      if (!gate.capture || gate.mode !== 'legacy' || inspection.blockers.length || inspection.generation !== prog.source_generation) {
        throw new Error('Source snapshot is incompatible with the installed migration.');
      }
      await client.query("INSERT INTO manna_migration.initial_legacy SELECT data,updated_at FROM app_state WHERE id='main'");
      await client.query(`INSERT INTO ${before}
        SELECT domain,key,position,payload,octet_length(payload::text) FROM (${canonicalRows('legacy')}) rows`);
      const { rows: [result] } = await client.query(`UPDATE ${progressTable} SET state='SNAPSHOT_CAPTURED',
        snapshot_watermark=$1,replay_watermark=$1,snapshot_records=s.records,snapshot_bytes=s.bytes,snapshot_backups=$2::jsonb,
        updated_at=clock_timestamp()
        FROM (SELECT count(*) AS records,COALESCE(sum(bytes),0) AS bytes FROM ${before}) s WHERE singleton
        RETURNING snapshot_watermark AS watermark,snapshot_records AS records,snapshot_bytes AS bytes`,
      [gate.watermark, JSON.stringify(inspection.backups)]);
      return result;
    });
  }

  async backfill({ records = 256, bytes = 8 * 1024 * 1024 } = {}) {
    batchLimit(records, 1, 8192);
    batchLimit(bytes, 1, MAX_BATCH_BYTES);
    return this.run('', async client => {
      const prog = await lockedProgress(client, [...backfilling, 'BACKFILL_COMPLETE']);
      if (prog.state === 'BACKFILL_COMPLETE') return { done: true, records: 0, bytes: 0 };
      const { rows: [batch] } = await client.query(`WITH candidates AS MATERIALIZED (
          SELECT domain,key,bytes FROM ${before}
          WHERE $1::text IS NULL OR (domain,key)>($1::text COLLATE "C",$2::text COLLATE "C")
          ORDER BY domain,key LIMIT $3
        ), sized AS (
          SELECT *,sum(bytes) OVER(ORDER BY domain,key) AS cumulative FROM candidates
        ), selected AS MATERIALIZED (
          SELECT source.domain,source.key,source.position,source.payload,sized.bytes
          FROM sized JOIN ${before} source USING(domain,key) WHERE cumulative<=$4
        ), inserted AS (
          INSERT INTO ${target} SELECT domain,key,position,payload FROM selected
          RETURNING domain,key,position,payload
        )
        SELECT (SELECT count(*)::int FROM candidates) AS available,
          (SELECT count(*)::int FROM inserted) AS records,(SELECT COALESCE(sum(bytes),0)::int FROM selected) AS bytes,
          (SELECT count(*)::int FROM selected JOIN inserted USING(domain,key)
            WHERE selected.payload IS DISTINCT FROM inserted.payload OR selected.position<>inserted.position) AS differences,
          (SELECT domain FROM inserted ORDER BY domain DESC,key DESC LIMIT 1) AS domain,
          (SELECT key FROM inserted ORDER BY domain DESC,key DESC LIMIT 1) AS key`,
      [prog.cursor_domain, prog.cursor_key, records, bytes]);
      if (batch.available && !batch.records) throw new Error('Next record exceeds the backfill byte limit. Use a validated higher budget.');
      if (batch.differences) throw new Error('Backfill batch did not verify.');
      const { rows: [updated] } = await client.query(`UPDATE ${progressTable} SET
        state=CASE WHEN processed_records+$1=snapshot_records AND processed_bytes+$2=snapshot_bytes
          THEN 'BACKFILL_COMPLETE' ELSE 'BACKFILL_IN_PROGRESS' END,
        processed_records=processed_records+$1,processed_bytes=processed_bytes+$2,
        cursor_domain=COALESCE($3,cursor_domain),cursor_key=COALESCE($4,cursor_key),updated_at=clock_timestamp()
        WHERE singleton RETURNING state`, [batch.records, batch.bytes, batch.domain, batch.key]);
      if (!batch.available && updated.state !== 'BACKFILL_COMPLETE') throw new Error('Backfill checkpoint does not match snapshot.');
      return { done: updated.state === 'BACKFILL_COMPLETE', records: batch.records, bytes: batch.bytes };
    });
  }

  async replay({ transactions = 8 } = {}) {
    batchLimit(transactions, 1, 64);
    return this.run('ISOLATION LEVEL REPEATABLE READ', async client => {
      const prog = await lockedProgress(client, catchingUp);
      const { rows: [gate] } = await client.query(`SELECT watermark,capture FROM ${authorityTable} WHERE singleton`);
      let cursor = BigInt(prog.replay_watermark);
      const watermark = BigInt(gate.watermark);
      if (!gate.capture || cursor < BigInt(prog.snapshot_watermark) || cursor > watermark) throw new Error('Replay checkpoint is invalid.');
      const { rows: [journal] } = await client.query('SELECT max(sequence) AS latest FROM manna_migration.event');
      if (BigInt(journal.latest ?? 0)>watermark) throw new Error('Journal extends beyond the committed source watermark.');
      let processed = 0, entries = 0;
      while (cursor < watermark && processed < transactions) {
        const { rows: [group] } = await client.query('SELECT xid FROM manna_migration.event WHERE sequence=$1', [String(cursor + 1n)]);
        if (!group) throw new Error('Missing committed delta sequence.');
        const { rows: events } = await client.query(`SELECT e.sequence,e.version,
          e.entries,e.digest=evidence.digest AND e.entries=evidence.entries AND envelope=${eventEnvelope('e')} AS valid
          FROM manna_migration.event e CROSS JOIN LATERAL manna_migration.event_integrity(sequence) evidence
          WHERE xid=$1 AND sequence>$2 AND sequence<=$3 ORDER BY sequence LIMIT 8193`,
        [group.xid, String(cursor), String(watermark)]);
        if (!events.length || events.length > 8192) throw new Error('Delta transaction exceeds the replay event limit.');
        for (const event of events) {
          cursor++;
          if (event.sequence !== String(cursor) || event.version !== migrationVersion || event.valid !== true) {
            throw new Error('Delta sequence or integrity verification failed.');
          }
          const { rows: [status] } = await client.query(`SELECT count(*)::int AS violations
            FROM manna_migration.delta d LEFT JOIN ${target} t USING(domain,key)
            WHERE sequence=$1 AND (d.old_hash IS DISTINCT FROM ${payloadHash('t.payload')}
              OR d.new_hash IS DISTINCT FROM ${payloadHash('d.payload')}
              OR t.position IS NOT NULL AND d.position<>t.position)`, [event.sequence]);
          if (status.violations) throw new Error('Delta before-image or payload verification failed.');
          await client.query(`DELETE FROM ${target} t USING manna_migration.delta d
            WHERE sequence=$1 AND d.new_hash IS NULL AND t.domain=d.domain AND t.key=d.key`, [event.sequence]);
          await client.query(`INSERT INTO ${target}(domain,key,position,payload)
            SELECT domain,key,position,payload FROM manna_migration.delta WHERE sequence=$1 AND new_hash IS NOT NULL
            ON CONFLICT(domain,key) DO UPDATE SET position=excluded.position,payload=excluded.payload`, [event.sequence]);
          entries += event.entries;
        }
        processed++;
      }
      const done = cursor === watermark;
      await client.query(`UPDATE ${progressTable} SET state=CASE WHEN state='WRITES_FENCED' THEN state ELSE $1 END,
        replay_watermark=$2,updated_at=clock_timestamp() WHERE singleton`,
      [done ? 'READY_FOR_CUTOVER' : 'DELTA_REPLAY', String(cursor)]);
      return { done, transactions: processed, entries, watermark: String(watermark), cursor: String(cursor) };
    });
  }

  async fence() {
    return this.run('', async client => {
      await lockedProgress(client, ['READY_FOR_CUTOVER', 'WRITES_FENCED']);
      await client.query(`UPDATE ${authorityTable} SET fenced=true WHERE singleton AND mode='legacy' AND capture`);
      await advance(client, 'WRITES_FENCED');
      const { rows: [gate] } = await client.query(`SELECT watermark,fenced FROM ${authorityTable}`);
      if (!gate.fenced) throw new Error('Legacy fence could not be acquired.');
      return gate;
    });
  }

  async cutover() {
    return this.run('', async client => {
      const prog = await lockedProgress(client, ['WRITES_FENCED', 'CUTOVER_COMPLETE']);
      if (prog.state === 'CUTOVER_COMPLETE') return prog.diagnostics;
      await requireBoundary(client, prog.replay_watermark);
      const inspection = await sourceChecks(client);
      if (inspection.blockers.length || inspection.generation !== prog.source_generation) {
        throw new Error('Fenced source schema or generation no longer matches the migration.');
      }
      await stageCanonical(client, 'legacy', 'fenced_source');
      if (await compareRows(client, 'fenced_source', target)) throw new Error('Fenced source differs from the reconciled shadow.');
      const report = await summarizeRows(client, 'fenced_source');
      await setOperator(client);
      await client.query(`INSERT INTO ${boundary} SELECT data,updated_at FROM app_state WHERE id='main'`);
      await client.query(`UPDATE app_state SET data=data-${sectionsSql} WHERE id='main'`);
      await client.query(splitSchema);
      await client.query(splitBackupSchema);
      await installGuards(client, ['manna_runtime_records', 'manna_runtime_backups', 'manna_runtime_backup_records'], false);
      await client.query(`INSERT INTO manna_runtime_records(section,position,payload)
        SELECT domain,position,payload FROM ${target} WHERE domain=ANY($1) ORDER BY domain,position`, [splitSections]);
      await client.query("INSERT INTO manna_runtime_layout VALUES(true,1,'split')");
      await client.query('ANALYZE manna_runtime_records');
      await client.query(`UPDATE ${authorityTable} SET mode='split',capture=false,operator_xid=NULL WHERE singleton`);
      await client.query(`UPDATE ${progressTable} SET state='CUTOVER_COMPLETE',reconciled=true,diagnostics=$1::jsonb,
        updated_at=clock_timestamp() WHERE singleton`, [JSON.stringify(report)]);
      return report;
    });
  }

  async reopen() {
    if (this.managed) {
      await this.run('ISOLATION LEVEL REPEATABLE READ READ ONLY',async client=>{
        await assertSplitLayoutVersion(client);
        await verifyPreparedRuntime(client,{split:true,controlled:true});
      });
    } else await verifySplitStartup(this.databaseUrl);
    return this.run('', async client => {
      const prog = await lockedProgress(client, ['CUTOVER_COMPLETE', 'RECOVERY_FENCED', 'COMPLETED']);
      if (prog.state === 'COMPLETED') return { opened: true };
      if (!prog.reconciled) throw new Error('Cutover reconciliation is missing.');
      if (prog.state === 'CUTOVER_COMPLETE') {
        await stageCanonical(client, 'split', 'installed_split');
        if (await compareRows(client, 'installed_split', target)) throw new Error('Installed split state differs from the shadow.');
      }
      if (prog.state === 'CUTOVER_COMPLETE') await installVerifiedSplitRelease(client);
      const { rowCount } = await client.query(`UPDATE ${authorityTable} SET fenced=false
        WHERE singleton AND mode='split' AND fenced AND NOT capture AND operator_xid IS NULL`);
      if (rowCount !== 1) throw new Error('Split authority has not been installed and fenced.');
      await client.query(`UPDATE ${progressTable} SET state='COMPLETED',completed_at=clock_timestamp(),
        updated_at=clock_timestamp() WHERE singleton`);
      return { opened: true };
    });
  }

  async rollbackWithoutWrites() {
    return this.run('', async client => {
      const prog = await lockedProgress(client, ['CAPTURING', ...backfilling, ...catchingUp, 'CUTOVER_COMPLETE', 'ROLLED_BACK']);
      if (prog.state === 'ROLLED_BACK') return { mode: 'legacy' };
      const { rows: [gate] } = await client.query(`SELECT * FROM ${authorityTable} WHERE singleton FOR UPDATE`);
      if (gate.mode === 'split') {
        if (!gate.fenced || gate.split_writes !== '0') throw new Error('Returning to legacy would discard committed split data.');
        await setOperator(client);
        await client.query('DROP TABLE manna_runtime_backup_records,manna_runtime_backups,manna_runtime_records,manna_runtime_layout');
        await client.query('ALTER TABLE app_state DROP CONSTRAINT split_core_has_no_record_arrays');
        const { rowCount } = await client.query(`UPDATE app_state SET data=b.data,updated_at=b.updated_at
          FROM ${boundary} b WHERE id='main'`);
        if (rowCount !== 1) throw new Error('Verified legacy rollback image is missing.');
      }
      await client.query(`UPDATE ${authorityTable} SET mode='legacy',capture=false,fenced=false,operator_xid=NULL WHERE singleton`);
      await releaseLegacyAfterAbort(client);
      await advance(client, 'ROLLED_BACK');
      return { mode: 'legacy' };
    });
  }

  async fenceRecovery() {
    return this.run('', async client => {
      await lockedProgress(client, ['COMPLETED', 'RECOVERY_FENCED']);
      await closeControlledAdmission(client);
      const { rows: [gate] } = await client.query(`UPDATE ${authorityTable} SET fenced=true
        WHERE singleton AND mode='split' RETURNING split_writes AS "splitWrites"`);
      if (!gate) throw new Error('Split-compatible recovery requires split authority.');
      await advance(client, 'RECOVERY_FENCED');
      return gate;
    });
  }

  async status() {
    return this.run('READ ONLY', async client => {
      const { rows: [status] } = await client.query(`SELECT p.*,a.mode,a.fenced,a.capture,a.watermark,a.split_writes,
        pg_database_size(current_database())::text AS "databaseBytes",
        (pg_total_relation_size('${before}')+pg_total_relation_size('manna_migration.initial_legacy'))::text AS "snapshotStoredBytes",
        pg_total_relation_size('${target}')::text AS "shadowStoredBytes",
        (pg_total_relation_size('manna_migration.event')+pg_total_relation_size('manna_migration.delta'))::text AS "journalStoredBytes",
        pg_total_relation_size('${boundary}')::text AS "rollbackStoredBytes"
        FROM ${progressTable} p JOIN ${authorityTable} a USING(singleton)`);
      return status;
    });
  }
}
