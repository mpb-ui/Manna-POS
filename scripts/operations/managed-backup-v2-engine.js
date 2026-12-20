// Operator-only managed Backup V2 path. Never imported by the application server.
import pg from 'pg';
import { databaseConfig } from '../../lib/database-config.js';
import { atomic, protectedTables, sideTables, backupTables } from '../../lib/migration-data.js';
import { authoritySchema, fenceTables, installGuards } from '../../lib/migration-journal.js';
import { splitSchema, assertSplitLayoutVersion } from '../../lib/split-storage.js';
import { splitBackupSchema } from '../../lib/split-backups.js';
import { ensureDataRevisionStorage } from '../../lib/data-revisions.js';
import { initializePosBarcodes } from '../../lib/pos-barcode-store.js';
import { SecurityStore } from '../../lib/security-store.js';
import { verifyPreparedRuntime } from '../../lib/store.js';
import { installManagedRecoveredRelease } from '../../lib/release-rehearsal.js';
import { captureConnectedV2, prepareReadonlyArchiveSnapshot, restoreConnectedV2 } from '../../lib/split-recovery.js';
import { readArchive, readVerifiedArchiveManifest } from '../../lib/backup-v2-archive.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const identifier = /^[a-z_][a-z0-9_]{0,62}$/;
const hostname = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const captureRole = /^manna_v2_capture_[a-f0-9]{12}$/;
const recoveryRole = /^manna_v2_recovery_[a-f0-9]{12}$/;
const recoveryRuntimeRole = /^manna26_[a-f0-9]{12}_(?:legacy|split|validation)$/;
const releaseLock = '214415,26'; // same as the controlled release policy
const captureLock = '214415,27'; // separate, held across capture and publication
const sourceRelations = [...protectedTables,'manna_runtime_layout','manna_runtime_records'];
const sourceRead = [
  ...sourceRelations.map(t=>'public.'+t),
  'manna_release.policy','manna_migration.authority','manna_migration.progress'
];
const err = message=>new Error(message);

function sourceIdentity(env) {
  const id=env.MANNA_BACKUP_V2_SOURCE_ID?.toLowerCase();
  const target=env.MANNA_BACKUP_V2_SOURCE_TARGET;
  let endpoint;
  try { endpoint=new URL('postgresql://'+target); } catch { throw err('Invalid managed Backup V2 source identity.'); }
  if (env.MANNA_MANAGED_BACKUP_V2!=='1' || !uuid.test(id || '') ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !hostname.test(endpoint.hostname) || !identifier.test(endpoint.pathname.slice(1)) ||
      endpoint.host+endpoint.pathname!==target) throw err('Explicit managed Backup V2 source identity required.');
  return {id,target,host:endpoint.hostname,name:endpoint.pathname.slice(1)};
}

function connection(raw,target,env,mode) {
  let url;
  try { url=new URL(raw || 'postgresql://invalid.invalid'); } catch { throw err('Invalid managed Backup V2 database binding.'); }
  const role=decodeURIComponent(url.username);
  if (!['postgres:','postgresql:'].includes(url.protocol) || !hostname.test(url.hostname) ||
      !identifier.test(role) || !identifier.test(url.pathname.slice(1)) || !url.password || url.search || url.hash ||
      url.host+url.pathname!==target) throw err('Managed Backup V2 database binding does not match approved target.');
  return {role,name:url.pathname.slice(1),host:url.hostname,target,
    options:{...databaseConfig(url.href,{render:false,ca:env.PG_SSL_CA,verifyPeer:true}),
      application_name:'manna-managed-backup-v2-'+mode,
      options:'-c timezone=UTC -c search_path='+ (mode==='capture'?'pg_catalog,public,pg_temp':'public,pg_catalog,pg_temp')}};
}

export function managedBackupConfig(env,mode) {
  const source=sourceIdentity(env);
  if (mode==='capture'||mode==='authorize') {
    const config=connection(mode==='capture'?env.MANNA_BACKUP_V2_SOURCE_URL:env.MANNA_BACKUP_V2_SOURCE_OPERATOR_URL,
      source.target,env,mode);
    if (mode==='capture'&&!captureRole.test(config.role)) throw err('Dedicated managed capture role required.');
    return {source,config};
  }
  if (!['restore','validation'].includes(mode)) throw err('Unknown managed Backup V2 mode.');
  const id=env.MANNA_BACKUP_V2_RECOVERY_ID?.toLowerCase();
  const oid=env.MANNA_BACKUP_V2_RECOVERY_DATABASE_OID;
  const config=connection(env.MANNA_BACKUP_V2_RECOVERY_URL,env.MANNA_BACKUP_V2_RECOVERY_TARGET,env,mode);
  const roles=(env.MANNA_BACKUP_V2_RECOVERY_ROLES||'').split(',');
  if (!uuid.test(id||'') || id===source.id || !/^[1-9][0-9]{0,9}$/.test(oid||'') ||
      Number(oid)>4294967295 || config.host===source.host || config.name===source.name ||
      !recoveryRole.test(config.role) || roles.length!==3 || new Set(roles).size!==3 ||
      !roles.every((r,i)=>recoveryRuntimeRole.test(r)&&r.endsWith('_'+['legacy','split','validation'][i]))) {
    throw err('Explicit distinct managed recovery database, owner, OID, release ID and runtime roles required.');
  }
  return {source,config,recovery:{id,oid,roles}};
}

async function open(config) {
  const client=new pg.Client(config.options);
  client.on('error',()=>{}); // Do not log driver details containing payloads/credentials.
  try {
    await client.connect();
    const {rows:[r]}=await client.query(`SELECT current_database() AS name,current_user AS role,session_user AS login,
      d.oid::text AS oid,d.datdba=p.oid AS owner,s.ssl,s.version,
      p.rolsuper OR p.rolcreatedb OR p.rolcreaterole OR p.rolreplication OR p.rolbypassrls OR
      EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=p.oid) AS privileged
      FROM pg_database d,pg_roles p,pg_stat_ssl s WHERE d.datname=current_database()
      AND p.rolname=session_user AND s.pid=pg_backend_pid()`);
    if (!r || !r.ssl || !['TLSv1.2','TLSv1.3'].includes(r.version) ||
        client.connection.stream.authorized!==true || r.privileged || r.name!==config.name ||
        r.role!==config.role || r.login!==config.role) throw err('Managed Backup V2 TLS or database login not verified.');
    return {client,server:r};
  } catch (e) { await client.end().catch(()=>{}); throw e; }
}

async function sourcePolicy(client,source,{owner=false}={}) {
  const {rows:[p]}=await client.query(`SELECT database_id::text,verified_mode,admission,
    owner_role=(SELECT oid FROM pg_roles WHERE rolname=session_user) AS is_owner,
    database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) AS oid_matches,
    (SELECT oid FROM pg_roles WHERE rolname=session_user) IN(legacy_role,split_role,validation_role) AS runtime_role
    FROM manna_release.policy WHERE singleton`);
  if (!p || p.database_id!==source.id || !p.oid_matches || p.is_owner!==owner || p.runtime_role ||
      p.verified_mode!=='split' || !['closed','validation','open'].includes(p.admission)) {
    throw err('Managed Backup V2 source release not verified.');
  }
  await assertSplitLayoutVersion(client);
  const {rows:[g]}=await client.query(`SELECT mode,fenced,capture,operator_xid,
    to_regclass('manna_migration.progress') IS NOT NULL AS migrating FROM manna_migration.authority WHERE singleton`);
  if (!g || g.mode!=='split' || g.fenced || g.capture || g.operator_xid!==null) {
    throw err('Managed Backup V2 requires a stable, reopened split authority.');
  }
  if (g.migrating) {
    const {rowCount}=await client.query(`SELECT 1 FROM manna_migration.progress WHERE singleton AND version=1 AND
      target_version=1 AND state='COMPLETED' AND reconciled`);
    if (rowCount!==1) throw err('Managed Backup V2 migration state is not verified.');
  }
}

async function checkCaptureRole(client,role,{ready=false}={}) {
  if (!captureRole.test(role)) throw err('Invalid dedicated Backup V2 capture role.');
  const {rows:[r]}=await client.query(`SELECT r.rolcanlogin,
    r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR
      EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid) OR
      d.datdba=r.oid OR has_database_privilege(r.oid,d.oid,'CREATE') AS privileged,
    EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
      AND has_schema_privilege(r.oid,n.oid,'CREATE')) AS schema_create,
    EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
      AND c.relkind IN('r','p','v','m','f')
      AND (c.relowner=r.oid OR has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES'))) AS writable,
    EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND c.relkind='S'
      AND (c.relowner=r.oid OR has_sequence_privilege(r.oid,c.oid,'USAGE,UPDATE'))) AS sequence_write,
    EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND f.prosecdef
      AND has_function_privilege(r.oid,f.oid,'EXECUTE')) AS privileged_function,
    EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
      AND c.relkind IN('r','p','v','m','f') AND (n.nspname||'.'||c.relname)<>ALL($2::text[])
      AND (has_table_privilege(r.oid,c.oid,'SELECT') OR has_any_column_privilege(r.oid,c.oid,'SELECT'))) AS extra_read,
    has_database_privilege(r.oid,d.oid,'TEMP') AS temp
    FROM pg_roles r,pg_database d WHERE r.rolname=$1 AND d.datname=current_database()`,[role,sourceRead]);
  if (!r || !r.rolcanlogin || r.privileged || r.schema_create || r.writable ||
      r.sequence_write || r.privileged_function || r.extra_read || (ready&&!r.temp)) {
    throw err('Managed Backup V2 capture role is not least privilege.');
  }
}

export async function authorizeManagedCapture(env,role) {
  const {source,config}=managedBackupConfig(env,'authorize');
  const {client}=await open(config);
  try {
    return await atomic(client,'',async()=>{
      await client.query(`SELECT pg_advisory_xact_lock_shared(${releaseLock})`);
      await sourcePolicy(client,source,{owner:true});
      await checkCaptureRole(client,role);
      const {rows}=await client.query(`SELECT t FROM unnest($1::text[]) t WHERE to_regclass(t) IS NOT NULL`,[sourceRead]);
      // Identifiers originate only from constant sourceRead and the validated role.
      await client.query('GRANT CONNECT,TEMP ON DATABASE '+config.name+' TO '+role);
      await client.query('GRANT USAGE ON SCHEMA public,manna_release,manna_migration TO '+role);
      await client.query('GRANT SELECT ON '+rows.map(r=>r.t).join(',')+' TO '+role);
      await checkCaptureRole(client,role,{ready:true});
      return {authorized:true,sourceReleaseId:source.id};
    });
  } finally { await client.end(); }
}

// No remote publication inside the source transaction; the session lock prevents
// a second capture while the first job publishes its completed encrypted snapshot.
export async function managedCaptureV2(env,directory,key,publish) {
  const {source,config}=managedBackupConfig(env,'capture');
  const {client,server}=await open(config);
  try {
    if (server.owner) throw err('Backup capture cannot use database owner.');
    await checkCaptureRole(client,config.role,{ready:true});
    const {rows:[lock]}=await client.query(`SELECT pg_try_advisory_lock(${captureLock}) AS acquired`);
    if (!lock.acquired) throw err('Another managed Backup V2 capture is active.');
    await prepareReadonlyArchiveSnapshot(client);
    const archive=await atomic(client,'ISOLATION LEVEL REPEATABLE READ READ ONLY',async()=>{
      const {rows:[lock]}=await client.query(`SELECT pg_try_advisory_xact_lock_shared(${releaseLock}) AS acquired`);
      if (!lock.acquired) throw err('Release transition in progress.');
      await checkCaptureRole(client,config.role,{ready:true});
      await sourcePolicy(client,source);
      return captureConnectedV2(client,directory,key,{prepared:true,sourceReleaseId:source.id});
    });
    return publish ? await publish(archive) : archive;
  } finally { await client.end(); }
}

function assertArchiveSource(manifest,source,id) {
  if (manifest.recoveryPoint?.sourceReleaseId!==source.id ||
      manifest.recoveryPoint?.mode!=='split' || manifest.recoveryPoint?.fenced!==false ||
      (id&&manifest.archiveId!==id)) throw err('Managed Backup V2 archive does not bind the approved source.');
}

async function assertFreshTarget(client,server,recovery) {
  if (!server.owner || server.oid!==recovery.oid) throw err('Managed recovery database owner or OID mismatch.');
  const {rows:[state]}=await client.query(`SELECT
    EXISTS(SELECT 1 FROM pg_namespace WHERE nspname IN('manna_release','manna_migration')) OR
    EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
      AND c.relkind IN('r','p','v','m','f','S')
      AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')) AS occupied,
    EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
      AND backend_type='client backend' AND pid<>pg_backend_pid()) AS sessions,
    EXISTS(SELECT 1 FROM aclexplode(COALESCE(datacl,acldefault('d',datdba))) WHERE grantee=0 AND privilege_type='CONNECT') AS public_connect
      FROM pg_database WHERE datname=current_database()`);
  if (!state || state.occupied || state.sessions || state.public_connect) {
    throw err('Managed recovery must be a fresh, isolated database with public CONNECT revoked and no other sessions.');
  }
  const {rows:[r]}=await client.query(`SELECT count(*)::int AS n FROM pg_roles r WHERE r.rolname=ANY($1)
    AND r.rolcanlogin AND NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
    AND r.rolname<>session_user AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)
    AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
    AND NOT has_schema_privilege(r.oid,'public','CREATE')`,[recovery.roles]);
  if (r.n!==3) throw err('Dedicated managed recovery runtime roles not pre-provisioned.');
}

// Exact split layout v1 base DDL (matches pinned Store and NotificationPush).
// Existing data revision, barcode, security, split layout and backup builders reused.
const notificationSchema = `CREATE TABLE IF NOT EXISTS notification_push_devices (
          id uuid PRIMARY KEY, endpoint text NOT NULL UNIQUE, keys jsonb NOT NULL,
          user_id text NOT NULL, session_id text NOT NULL, revision integer NOT NULL DEFAULT 1,
          device_name text NOT NULL, platform text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
          last_seen timestamptz NOT NULL DEFAULT now(), active boolean NOT NULL DEFAULT true, last_test_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS notification_push_devices_user ON notification_push_devices(user_id, created_at);
        CREATE TABLE IF NOT EXISTS notification_push_outbox (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, notification_id text NOT NULL, request_id uuid,
          device_id uuid NOT NULL REFERENCES notification_push_devices(id), device_revision integer NOT NULL,
          status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0, last_status integer,
          available_at timestamptz NOT NULL DEFAULT now(), lease_id uuid, lease_until timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
          UNIQUE(notification_id, device_id)
        );
        CREATE INDEX IF NOT EXISTS notification_push_due ON notification_push_outbox(available_at, id)
          WHERE status IN ('queued','sending');
        CREATE INDEX IF NOT EXISTS notification_push_request ON notification_push_outbox(request_id)
          WHERE status IN ('queued','sending');`;
async function initializeRecovery(client,config,recovery) {
  await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO '+recovery.roles.join(',')+
    '; GRANT CONNECT ON DATABASE '+config.name+' TO '+recovery.roles.join(','));
  await client.query(`CREATE TABLE app_state(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
    INSERT INTO app_state(id,data) VALUES('main','{}'::jsonb);
    CREATE TABLE app_state_backups(tag text PRIMARY KEY,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`);
  await ensureDataRevisionStorage(client);
  await initializePosBarcodes(client);
  await new SecurityStore(client).init();
  await client.query(notificationSchema);
  await client.query(splitSchema);
  await client.query(splitBackupSchema);
  await client.query("INSERT INTO manna_runtime_layout VALUES(true,1,'split')");
  await client.query(authoritySchema);
  await client.query("INSERT INTO manna_migration.authority(singleton,mode,fenced,operator_xid) VALUES(true,'split',true,pg_current_xact_id()::text)");
  await installGuards(client,fenceTables,false);
}

async function recoveryState(client,server,source,recovery) {
  if (!server.owner || server.oid!==recovery.oid) throw err('Managed recovery database owner or OID mismatch.');
  const {rows:[r]}=await client.query(`SELECT a.archive_id,a.source_id::text,a.target_id::text,
    a.database_oid::text,a.validated_for_private,p.database_id::text,p.database_oid::text AS policy_oid,p.verified_mode,p.admission,
    p.owner_role=(SELECT oid FROM pg_roles WHERE rolname=session_user) AS owner_ok,
    p.legacy_role::regrole::text AS legacy,p.split_role::regrole::text AS split,p.validation_role::regrole::text AS validation,
    g.mode,g.fenced,g.capture,g.operator_xid,g.split_writes::text
    FROM manna_release.backup_recovery a,manna_release.policy p,manna_migration.authority g
    WHERE a.singleton AND p.singleton AND g.singleton`);
  if (!r || r.source_id!==source.id || r.target_id!==recovery.id || r.database_id!==recovery.id ||
      r.database_oid!==server.oid || r.policy_oid!==server.oid || !r.owner_ok ||
      [r.legacy,r.split,r.validation].some((v,i)=>v!==recovery.roles[i]) ||
      r.verified_mode!=='split' || r.mode!=='split' || r.capture || r.operator_xid!==null ||
      r.split_writes!=='0' || !r.fenced || r.admission!=='closed' || r.validated_for_private) {
    throw err('Managed recovery no longer has the initial verified closed fence.');
  }
  return r;
}

export async function managedRestoreV2(env,directory,key) {
  const {source,config,recovery}=managedBackupConfig(env,'restore');
  // Authenticate expected source metadata BEFORE acquiring any destination write access.
  const {manifest}=await readVerifiedArchiveManifest(directory,key);
  assertArchiveSource(manifest,source);
  const {client,server}=await open(config);
  try {
    return await atomic(client,'',async()=>{
      await client.query(`SELECT pg_advisory_xact_lock(${releaseLock})`);
      const {rows:[marker]}=await client.query("SELECT to_regclass('manna_release.backup_recovery') IS NOT NULL AS present");
      if (marker.present) {
        const r=await recoveryState(client,server,source,recovery);
        if (r.archive_id!==manifest.archiveId) throw err('Managed recovery target is already used by a different archive.');
        await readArchive(directory,key,async (_row,parts)=>{for await(const _part of parts){}});
        return {archiveId:r.archive_id,previouslyRestored:true,admission:'closed',fenced:true};
      }
      await assertFreshTarget(client,server,recovery);
      await initializeRecovery(client,config,recovery);
      const result=await restoreConnectedV2(client,directory,key,{verifyManifest:m=>assertArchiveSource(m,source,manifest.archiveId)});
      await verifyPreparedRuntime(client,{split:true,controlled:true});
      await client.query("UPDATE manna_migration.authority SET operator_xid=NULL WHERE singleton");
      await installManagedRecoveredRelease(client,recovery.id,recovery.roles);
      await client.query(`CREATE TABLE manna_release.backup_recovery (
        singleton boolean PRIMARY KEY CHECK(singleton),archive_id text NOT NULL,source_id uuid NOT NULL,
        target_id uuid NOT NULL,database_oid oid NOT NULL,validated_for_private boolean NOT NULL DEFAULT false,
        restored_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
      await client.query('REVOKE ALL ON manna_release.backup_recovery FROM PUBLIC');
      await client.query('INSERT INTO manna_release.backup_recovery(singleton,archive_id,source_id,target_id,database_oid) VALUES(true,$1,$2,$3,$4)',
        [result.archiveId,source.id,recovery.id,server.oid]);
      await recoveryState(client,server,source,recovery);
      return {...result,admission:'closed',fenced:true};
    });
  } finally { await client.end(); }
}

// Explicit second step after restore/reconciliation. Does not open public
// admission; the existing controlled operator/Owner approval remains required.
export async function prepareManagedRecoveryValidation(env,archiveId) {
  const {source,config,recovery}=managedBackupConfig(env,'validation');
  const {client,server}=await open(config);
  try {
    return await atomic(client,'',async()=>{
      await client.query(`SELECT pg_advisory_xact_lock(${releaseLock})`);
      const r=await recoveryState(client,server,source,recovery);
      if (r.archive_id!==archiveId) throw err('Managed recovery archive identity mismatch.');
      await verifyPreparedRuntime(client,{split:true,controlled:true});
      await client.query("UPDATE manna_migration.authority SET fenced=false WHERE singleton");
      await client.query("UPDATE manna_release.policy SET admission='validation' WHERE singleton");
      await client.query("UPDATE manna_release.backup_recovery SET validated_for_private=true WHERE singleton");
      return {archiveId,admission:'validation',publicOpen:false};
    });
  } finally { await client.end(); }
}
