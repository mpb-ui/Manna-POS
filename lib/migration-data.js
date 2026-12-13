import pg from 'pg';
import { splitDatabaseTarget, splitSections } from './split-storage.js';

export const migrationVersion = 1;
export const splitWriter = 'manna-split-v1';
export const legacyLayout = 'legacy';
export const sideTables = {
  app_data_revisions: 'id', pos_product_barcodes: 'code', pos_security: 'id',
  pos_security_events: 'id', notification_push_devices: 'id', notification_push_outbox: 'id'
};
export const backupTables = ['app_state_backups', 'pos_daily_backups', 'manna_runtime_backups', 'manna_runtime_backup_records'];
export const protectedTables = ['app_state', ...Object.keys(sideTables), ...backupTables];
export const sectionsSql = "ARRAY[" + splitSections.map(section => "'" + section + "'").join(',') + "]::text[]";
export const positionKey = position => "lpad((" + position + "::numeric + 9223372036854775808)::text,20,'0')";
export const payloadHash = sql => "encode(sha256(convert_to((" + sql + ")::text,'UTF8')),'hex')";
export const rowColumns = '(domain text COLLATE "C" NOT NULL, key text COLLATE "C" NOT NULL, position bigint NOT NULL, ' +
  'payload jsonb NOT NULL, PRIMARY KEY (domain,key))';

export function requireRehearsal(databaseUrl, env = process.env) {
  if (env.MANNA_MIGRATION_REHEARSAL !== '1') throw new Error('Explicit synthetic migration rehearsal activation is required.');
  return splitDatabaseTarget(databaseUrl, env);
}

// Written only by the fresh synthetic fixture allocator. The operator cannot adopt an existing database.
export async function attestFixture(client, purpose) {
  if (!['migration', 'recovery'].includes(purpose)) throw new Error('Invalid synthetic fixture purpose.');
  await client.query(`CREATE TABLE manna_rehearsal_target (
    singleton boolean PRIMARY KEY CHECK (singleton), version integer NOT NULL,
    database_name text NOT NULL, purpose text NOT NULL, used boolean NOT NULL DEFAULT false, archive_id text)`);
  await client.query('INSERT INTO manna_rehearsal_target VALUES (true,$1,current_database(),$2)', [migrationVersion, purpose]);
}

export async function connectRehearsal(databaseUrl, purpose, env = process.env) {
  const url = requireRehearsal(databaseUrl, env);
  const client = new pg.Client({ connectionString: url.href, ssl: false, application_name: 'manna-rehearsal-operator',
    connectionTimeoutMillis: 4000, options: '-c timezone=UTC' });
  client.on('error', () => {}); // The interrupted query must reject. Driver details can contain row values.
  try {
    await client.connect();
    const { rows: [identity] } = await client.query(`SELECT current_database() AS name, current_user AS role,
      to_regclass('public.manna_rehearsal_target') AS marker,
      inet_server_addr()::text AS address`);
    if (identity.name !== url.pathname.slice(1) || identity.role !== 'manna_perf' ||
        identity.address !== '127.0.0.1/32' && identity.address !== '127.0.0.1' || !identity.marker) {
      throw new Error('Synthetic rehearsal fixture attestation is absent.');
    }
    const { rows } = await client.query(`SELECT purpose FROM manna_rehearsal_target
      WHERE singleton AND version=$1 AND database_name=current_database()`, [migrationVersion]);
    if (rows.length !== 1 || !purpose.includes(rows[0].purpose)) throw new Error('Unexpected rehearsal fixture purpose.');
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}

export async function atomic(client, settings, work) {
  await client.query('BEGIN ' + settings);
  try {
    await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'; SET LOCAL idle_in_transaction_session_timeout='120s'");
    const value = await work();
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

export function coreRows(doc) {
  return `SELECT 'core' AS domain, key, 0::bigint AS position, value AS payload
    FROM jsonb_each(${doc} - ${sectionsSql})`;
}

export function legacyRows(doc) {
  return `${coreRows(doc)}
    UNION ALL SELECT section, ${positionKey('(ordinal-1)')}, ordinal-1, value
    FROM unnest(${sectionsSql}) AS section
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(${doc}->section,'[]')) WITH ORDINALITY AS x(value,ordinal)`;
}

export function canonicalRows(mode) {
  const state = mode === legacyLayout
    ? legacyRows("(SELECT data FROM app_state WHERE id='main')")
    : `${coreRows("(SELECT data FROM app_state WHERE id='main')")}
      UNION ALL SELECT section,${positionKey('position')},position,payload FROM manna_runtime_records`;
  return state + Object.entries(sideTables).map(([table, key]) =>
    ` UNION ALL SELECT '${table}', r.${key}::text,0,to_jsonb(r) FROM ${table} r`).join('');
}

export async function stageCanonical(client, mode, name) {
  await client.query(`CREATE TEMP TABLE ${name} ${rowColumns} ON COMMIT DROP`);
  await client.query(`INSERT INTO ${name} ${canonicalRows(mode)}`);
}

export async function compareRows(client, a, b) {
  const { rows: [row] } = await client.query(`SELECT count(*)::int AS differences FROM ${a} source
    FULL JOIN ${b} destination USING(domain,key)
    WHERE source.position IS DISTINCT FROM destination.position OR source.payload IS DISTINCT FROM destination.payload`);
  return row.differences;
}

const number = sql => `COALESCE(CASE WHEN jsonb_typeof(${sql})='number' THEN (${sql})::numeric END,0)`;

export async function summarizeRows(client, table) {
  const { rows } = await client.query(`SELECT domain,count(*)::int AS records,
    COALESCE(sum(octet_length(payload::text)),0)::text AS bytes
    FROM ${table} GROUP BY domain ORDER BY domain`);
  const { rows: [financial] } = await client.query(`SELECT
    COALESCE(sum(${number("payload->'total'")}) FILTER (WHERE domain='orders'),0)::text AS invoices,
    COALESCE(sum(${number("payload->'paidAmount'")}) FILTER (WHERE domain='orders'),0)::text AS paid,
    COALESCE(sum(greatest(0,${number("payload->'total'")}-${number("payload->'paidAmount'")})) FILTER
      (WHERE domain='orders' AND payload->'isCancelled' IS DISTINCT FROM 'true'),0)::text AS outstanding,
    COALESCE(sum(${number("payload->'amount'")}) FILTER (WHERE domain='cashReceipts'),0)::text AS receipts
    FROM ${table} WHERE domain IN ('orders','cashReceipts')`);
  const { rows: [semantic] } = await client.query(`WITH balances AS (
      SELECT payload->>'customerId' AS customer,
        sum(${number("payload->'amount'")}) AS balance
      FROM ${table} WHERE domain='depositLedger' GROUP BY customer
    ), stock AS (
      SELECT domain,key,payload FROM ${table} WHERE domain IN ('stockMovements','goodsReturns')
        OR domain='core' AND key IN ('materials','inventory','inventoryCycles','stockScanBarcodes')
    ) SELECT (SELECT count(*)::int FROM balances) AS "depositAccounts",
      (SELECT COALESCE(sum(balance),0)::text FROM balances) AS "depositNet",
      (SELECT ${payloadHash("COALESCE(jsonb_agg(to_jsonb(balances) ORDER BY customer COLLATE \"C\"),'[]'::jsonb)")} FROM balances) AS "depositDigest",
      (SELECT encode(sha256(convert_to(COALESCE(string_agg(${payloadHash('payload')},'' ORDER BY domain,key),''),'UTF8')),'hex')
        FROM stock) AS "stockDigest",
      (SELECT count(*)::int FROM ${table} WHERE domain='orders' AND payload->'paymentConfirmed'='true'
        AND payload->'stockCommitted' IS DISTINCT FROM 'true') AS "ordersWithConfirmedPaymentAndUncommittedStock"`);
  return { domains: rows, financial, semantic };
}

export async function backupProvenance(client) {
  const { rows } = await client.query(`SELECT name,to_regclass('public.' || name) IS NOT NULL AS exists
    FROM unnest($1::text[]) name`, [backupTables]);
  const result = {};
  for (const { name, exists } of rows) {
    if (!exists) continue;
    const { rows: [counts] } = await client.query(`SELECT count(*)::int AS records FROM ${name}`);
    result[name] = counts.records;
  }
  return result;
}
