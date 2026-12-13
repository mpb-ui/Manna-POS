import { coreRows, payloadHash, positionKey, protectedTables, rowColumns, sectionsSql, sideTables, splitWriter } from './migration-data.js';

export const fenceTables = [...protectedTables, 'manna_runtime_records'];

function guard() {
  return `
  CREATE FUNCTION manna_migration.guard_write() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
  DECLARE g manna_migration.authority%ROWTYPE;
  BEGIN
    SELECT * INTO STRICT g FROM manna_migration.authority WHERE singleton FOR UPDATE;
    IF g.operator_xid = pg_current_xact_id_if_assigned()::text THEN RETURN NULL; END IF;
    IF TG_OP='TRUNCATE' OR g.fenced THEN RAISE EXCEPTION 'Manna writer is fenced' USING ERRCODE='55000'; END IF;
    IF g.mode='split' AND current_setting('application_name') <> '${splitWriter}'
       OR g.mode='legacy' AND (TG_TABLE_NAME='manna_runtime_records' OR current_setting('application_name')='${splitWriter}') THEN
      RAISE EXCEPTION 'Manna writer storage mode mismatch' USING ERRCODE='55000';
    END IF;
    RETURN NULL;
  END $$;
  CREATE FUNCTION manna_migration.count_split_write() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
  BEGIN
    UPDATE manna_migration.authority SET split_writes=split_writes+1,last_split_xid=pg_current_xact_id()::text
      WHERE singleton AND mode='split' AND operator_xid IS DISTINCT FROM pg_current_xact_id()::text
      AND last_split_xid IS DISTINCT FROM pg_current_xact_id()::text;
    RETURN NULL;
  END $$;`;
}

export const eventEnvelope = alias => payloadHash(`jsonb_build_array(${alias}.sequence,${alias}.xid,
  ${alias}.version,${alias}.entries,${alias}.digest)`);
const digestEvents = `encode(sha256(convert_to(COALESCE(string_agg(
  jsonb_build_array(domain,key,position,old_hash,new_hash)::text, E'\\n' ORDER BY domain,key),''),'UTF8')),'hex')`;

export const authoritySchema = `
  CREATE SCHEMA manna_migration;
  CREATE TABLE manna_migration.authority (
    singleton boolean PRIMARY KEY CHECK(singleton), mode text NOT NULL CHECK(mode IN ('legacy','split')),
    fenced boolean NOT NULL DEFAULT false, capture boolean NOT NULL DEFAULT false,
    watermark bigint NOT NULL DEFAULT 0, split_writes bigint NOT NULL DEFAULT 0, last_split_xid text, operator_xid text);
  ${guard()}`;

export const journalSchema = `
  ${authoritySchema}
  CREATE TABLE manna_migration.progress (
    singleton boolean PRIMARY KEY CHECK(singleton), migration_id uuid NOT NULL, version integer NOT NULL,
    state text NOT NULL, source_version integer NOT NULL, target_version integer NOT NULL,
    source_generation uuid NOT NULL, snapshot_watermark bigint, replay_watermark bigint,
    cursor_domain text COLLATE "C", cursor_key text COLLATE "C", processed_records bigint NOT NULL DEFAULT 0,
    processed_bytes bigint NOT NULL DEFAULT 0, snapshot_records bigint, snapshot_bytes bigint,
    reconciled boolean NOT NULL DEFAULT false, diagnostics jsonb, snapshot_backups jsonb,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz);
  CREATE TABLE manna_migration.before_rows ${rowColumns};
  ALTER TABLE manna_migration.before_rows ADD COLUMN bytes integer NOT NULL;
  CREATE TABLE manna_migration.target_rows ${rowColumns};
  CREATE TABLE manna_migration.initial_legacy (data jsonb NOT NULL, updated_at timestamptz NOT NULL);
  CREATE TABLE manna_migration.final_legacy (data jsonb NOT NULL, updated_at timestamptz NOT NULL);
  CREATE TABLE manna_migration.event (
    sequence bigint PRIMARY KEY, xid text NOT NULL, version integer NOT NULL, entries integer NOT NULL DEFAULT 0,
    digest text, envelope text, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
  CREATE INDEX manna_migration_event_transaction ON manna_migration.event(xid,sequence);
  CREATE TABLE manna_migration.delta (
    sequence bigint NOT NULL REFERENCES manna_migration.event(sequence) ON DELETE CASCADE,
    domain text COLLATE "C" NOT NULL, key text COLLATE "C" NOT NULL, position bigint NOT NULL,
    old_hash text, new_hash text, payload jsonb, PRIMARY KEY(sequence,domain,key),
    CHECK((new_hash IS NULL)=(payload IS NULL)));
  CREATE FUNCTION manna_migration.event_integrity(event_sequence bigint) RETURNS TABLE(entries integer,digest text)
    LANGUAGE sql SET search_path=pg_catalog,public AS $$
      SELECT count(*)::int,${digestEvents} FROM manna_migration.delta WHERE sequence=event_sequence
    $$;
  CREATE FUNCTION manna_migration.capture_write() RETURNS trigger LANGUAGE plpgsql
    SET search_path=pg_catalog,public SET timezone='UTC' AS $$
  DECLARE g manna_migration.authority%ROWTYPE;
    source jsonb; destination jsonb; updated_sections text[]; event_sequence bigint;
  BEGIN
    SELECT * INTO STRICT g FROM manna_migration.authority WHERE singleton;
    IF NOT g.capture OR g.operator_xid=pg_current_xact_id()::text THEN RETURN NULL; END IF;
    IF TG_TABLE_NAME='app_state' THEN
      IF TG_OP <> 'UPDATE' OR NEW.id <> 'main' OR OLD.id <> 'main' THEN
        RAISE EXCEPTION 'Unsupported app_state row change during migration' USING ERRCODE='55000';
      END IF;
      source=OLD.data; destination=NEW.data;
    ELSE
      IF TG_OP<>'INSERT' THEN source=to_jsonb(OLD); END IF;
      IF TG_OP<>'DELETE' THEN destination=to_jsonb(NEW); END IF;
    END IF;
    IF source IS NOT DISTINCT FROM destination THEN RETURN NULL; END IF;
    UPDATE manna_migration.authority SET watermark=watermark+1 WHERE singleton RETURNING watermark INTO event_sequence;
    INSERT INTO manna_migration.event(sequence,xid,version) VALUES(event_sequence,pg_current_xact_id()::text,1);
    IF TG_TABLE_NAME='app_state' THEN
      SELECT array_agg(section) INTO updated_sections FROM unnest(${sectionsSql}) section
        WHERE source->section IS DISTINCT FROM destination->section;
      INSERT INTO manna_migration.delta
      WITH old_rows AS MATERIALIZED (
        ${coreRows('source')}
        UNION ALL SELECT section,${positionKey('(ordinal-1)')},ordinal-1,value
          FROM unnest(updated_sections) section CROSS JOIN LATERAL
          jsonb_array_elements(COALESCE(source->section,'[]')) WITH ORDINALITY x(value,ordinal)
      ), new_rows AS MATERIALIZED (
        ${coreRows('destination')}
        UNION ALL SELECT section,${positionKey('(ordinal-1)')},ordinal-1,value
          FROM unnest(updated_sections) section CROSS JOIN LATERAL
          jsonb_array_elements(COALESCE(destination->section,'[]')) WITH ORDINALITY x(value,ordinal)
      ) SELECT event_sequence,COALESCE(n.domain,o.domain),COALESCE(n.key,o.key),COALESCE(n.position,o.position),
        ${payloadHash('o.payload')},${payloadHash('n.payload')},n.payload FROM old_rows o FULL JOIN new_rows n USING(domain,key)
        WHERE o.payload IS DISTINCT FROM n.payload;
    ELSE
      IF source IS NOT NULL AND destination IS NOT NULL AND source->>TG_ARGV[0] <> destination->>TG_ARGV[0] THEN
        RAISE EXCEPTION 'Identity update during migration is unsupported' USING ERRCODE='55000';
      END IF;
      INSERT INTO manna_migration.delta VALUES(event_sequence,TG_TABLE_NAME,
        COALESCE(destination,source)->>TG_ARGV[0],0,${payloadHash('source')},${payloadHash('destination')},destination);
    END IF;
    UPDATE manna_migration.event e SET (entries,digest)=(SELECT entries,digest FROM manna_migration.event_integrity(event_sequence))
      WHERE e.sequence=event_sequence;
    UPDATE manna_migration.event e SET envelope=${eventEnvelope('e')} WHERE e.sequence=event_sequence;
    RETURN NULL;
  END $$;`;

export async function installGuards(client, tables, capture) {
  const { rows } = await client.query(`SELECT name FROM unnest($1::text[]) name WHERE to_regclass('public.'||name) IS NOT NULL`, [tables]);
  for (const { name } of rows) {
    await client.query(`CREATE TRIGGER manna_writer_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${name}
      FOR EACH STATEMENT EXECUTE FUNCTION manna_migration.guard_write()`);
    if (name === 'manna_runtime_records' || name === 'app_state' || ['app_data_revisions', 'pos_product_barcodes'].includes(name)) {
      await client.query(`CREATE TRIGGER manna_count_split_write AFTER INSERT OR UPDATE OR DELETE ON public.${name}
        FOR EACH ROW EXECUTE FUNCTION manna_migration.count_split_write()`);
    }
    if (capture && (name === 'app_state' || sideTables[name])) {
      await client.query(`CREATE TRIGGER manna_change_capture AFTER INSERT OR UPDATE OR DELETE ON public.${name}
        FOR EACH ROW EXECUTE FUNCTION manna_migration.capture_write('${sideTables[name] || 'id'}')`);
    }
  }
}
