import { randomBytes, randomUUID } from 'node:crypto';
import { atomic, connectRehearsal, protectedTables } from './migration-data.js';

// Both application statements and operator transitions use this transaction lock.
const lock = '214415,26';
const legacyTables = protectedTables.filter(name=>!name.startsWith('manna_runtime_'));
const splitTables = ['manna_runtime_records','manna_runtime_backups','manna_runtime_backup_records'];
const schema = `
  CREATE SCHEMA manna_release;
  REVOKE ALL ON SCHEMA manna_release FROM PUBLIC;
  CREATE TABLE manna_release.policy (
    singleton boolean PRIMARY KEY CHECK (singleton),
    database_id uuid NOT NULL,
    database_oid oid NOT NULL,
    owner_role oid NOT NULL,
    legacy_role oid NOT NULL,
    split_role oid NOT NULL,
    validation_role oid NOT NULL,
    verified_mode text NOT NULL CHECK(verified_mode IN ('legacy','split')),
    admission text NOT NULL CHECK(admission IN ('closed','validation','open')),
    CHECK (legacy_role<>split_role AND legacy_role<>validation_role AND split_role<>validation_role
      AND owner_role<>legacy_role AND owner_role<>split_role AND owner_role<>validation_role)
  );

  CREATE FUNCTION manna_release.runtime_identity()
    RETURNS TABLE(database_id uuid, version integer, mode text, role text, verified boolean, admission text)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
  DECLARE p manna_release.policy%ROWTYPE;
    actor pg_roles%ROWTYPE; physical_mode text := 'legacy'; layout_version int := 1;
    actual_admission text; gate record; ready boolean := true; kind text;
  BEGIN
    SELECT * INTO STRICT p FROM manna_release.policy WHERE singleton;
    SELECT * INTO STRICT actor FROM pg_roles WHERE rolname=session_user;
    IF actor.oid=p.legacy_role THEN kind='legacy';
    ELSIF actor.oid=p.split_role THEN kind='split';
    ELSIF actor.oid=p.validation_role THEN kind='validation';
    END IF;
    IF kind IS NULL OR actor.rolsuper OR actor.rolcreatedb OR actor.rolcreaterole OR actor.rolreplication
       OR actor.rolbypassrls OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=actor.oid)
       OR has_database_privilege(actor.oid,current_database(),'CREATE')
       OR has_schema_privilege(actor.oid,'public','CREATE')
       OR has_schema_privilege(actor.oid,'manna_release','CREATE')
       OR p.database_oid<>(SELECT oid FROM pg_database WHERE datname=current_database()) THEN
      RAISE EXCEPTION 'Unrecognized Manna release authority' USING ERRCODE='42501';
    END IF;
    IF to_regclass('public.manna_runtime_layout') IS NOT NULL THEN
      EXECUTE 'SELECT mode,version FROM public.manna_runtime_layout WHERE singleton' INTO STRICT physical_mode,layout_version;
    END IF;
    actual_admission=p.admission;
    IF to_regclass('manna_migration.authority') IS NOT NULL THEN
      EXECUTE 'SELECT mode,fenced,capture,operator_xid FROM manna_migration.authority WHERE singleton' INTO STRICT gate;
      ready = gate.mode=physical_mode AND (physical_mode='legacy' OR NOT gate.capture AND gate.operator_xid IS NULL);
      IF gate.fenced THEN actual_admission='closed'; END IF;
      IF physical_mode='split' AND to_regclass('manna_migration.progress') IS NOT NULL THEN
        EXECUTE 'SELECT count(*)=1 FROM manna_migration.progress WHERE singleton AND reconciled AND version=1
          AND target_version=1 AND state IN (''COMPLETED'',''RECOVERY_FENCED'')' INTO STRICT ready;
        ready=ready AND gate.mode=physical_mode AND NOT gate.capture AND gate.operator_xid IS NULL;
      END IF;
    ELSIF physical_mode='split' THEN ready=false;
    END IF;
    RETURN QUERY SELECT p.database_id,layout_version,physical_mode,kind,
      ready AND p.verified_mode=physical_mode AND (kind=physical_mode OR kind='validation' AND physical_mode='split'),
      actual_admission;
  END $$;
  REVOKE ALL ON FUNCTION manna_release.runtime_identity() FROM PUBLIC;

  CREATE FUNCTION manna_release.guard_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
  DECLARE r record; is_operator boolean;
  BEGIN
    SELECT owner_role=(SELECT oid FROM pg_roles WHERE rolname=session_user) INTO STRICT is_operator
      FROM manna_release.policy WHERE singleton;
    IF is_operator THEN RETURN NULL; END IF;
    IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Unsupported controlled write' USING ERRCODE='55000'; END IF;
    -- Aborting here releases any core/side-table locks the request took before its first DML.
    IF NOT pg_try_advisory_xact_lock_shared(${lock}) THEN
      RAISE EXCEPTION 'Manna admission transition in progress' USING ERRCODE='55000';
    END IF;
    IF current_setting('transaction_isolation')<>'read committed' THEN
      IF current_setting('transaction_isolation')<>'repeatable read' OR TG_TABLE_NAME NOT IN
        ('manna_runtime_backups','manna_runtime_backup_records') THEN
        RAISE EXCEPTION 'Unsupported controlled transaction isolation' USING ERRCODE='55000';
      END IF;
      -- Split backups keep one snapshot, but a snapshot before either transition cannot authorize a write.
      PERFORM singleton FROM manna_release.policy WHERE singleton FOR SHARE;
      PERFORM singleton FROM manna_migration.authority WHERE singleton FOR SHARE;
    END IF;
    SELECT * INTO STRICT r FROM manna_release.runtime_identity();
    IF r.verified IS DISTINCT FROM true OR r.version<>1 OR
       NOT (r.role='validation' AND r.admission='validation' OR r.role=r.mode AND r.admission='open') THEN
      RAISE EXCEPTION 'Manna writer is fenced' USING ERRCODE='55000';
    END IF;
    RETURN NULL;
  END $$;
  REVOKE ALL ON FUNCTION manna_release.guard_write() FROM PUBLIC;

  CREATE FUNCTION manna_release.lock_transition() RETURNS trigger
    LANGUAGE plpgsql SET search_path=pg_catalog AS $$
  BEGIN
    PERFORM pg_advisory_xact_lock(${lock});
    RETURN NULL;
  END $$;
  REVOKE ALL ON FUNCTION manna_release.lock_transition() FROM PUBLIC;
  CREATE TRIGGER manna_release_transition BEFORE UPDATE ON manna_release.policy
    FOR EACH STATEMENT EXECUTE FUNCTION manna_release.lock_transition();
`;

export async function hasReleaseControl(client) {
  const {rows:[row]} = await client.query("SELECT to_regclass('manna_release.policy') IS NOT NULL AS installed");
  return row.installed;
}

export async function assertReleaseOffline(client, offline) {
  if(!await hasReleaseControl(client)) return;
  await client.query(`SELECT pg_advisory_xact_lock(${lock})`);
  const {rows:[p]}=await client.query('SELECT admission,verified_mode FROM manna_release.policy WHERE singleton');
  if(!offline || p?.admission!=='closed' || p.verified_mode!=='legacy') {
    throw new Error('The controlled release requires closed admission and offline migration.');
  }
  const { rows:[outbox] } = await client.query("SELECT EXISTS (SELECT 1 FROM public.notification_push_outbox "+
    "WHERE status='sending' AND lease_until>clock_timestamp()) AS leased");
  if (outbox.leased) throw new Error('Active notification leases must drain before offline migration.');
}

export async function closeControlledAdmission(client) {
  if(await hasReleaseControl(client))await client.query("UPDATE manna_release.policy SET admission='closed' WHERE singleton");
}

export async function releaseLegacyAfterAbort(client) {
  if(!await hasReleaseControl(client)) return;
  for(const table of legacyTables)await client.query(`DROP TRIGGER IF EXISTS manna_writer_guard ON public.${table};
    DROP TRIGGER IF EXISTS manna_count_split_write ON public.${table};
    DROP TRIGGER IF EXISTS manna_change_capture ON public.${table}`);
}

async function attachTables(client, tables, roles, takeOver) {
  for(const table of tables) {
    await client.query(`CREATE TRIGGER manna_release_writer BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${table}
      FOR EACH STATEMENT EXECUTE FUNCTION manna_release.guard_write()`);
    if(takeOver) {
      // The release guard supersedes the journal's post-migration guards. Capture is already stopped.
      await client.query(`DROP TRIGGER IF EXISTS manna_writer_guard ON public.${table};
        DROP TRIGGER IF EXISTS manna_count_split_write ON public.${table};
        DROP TRIGGER IF EXISTS manna_change_capture ON public.${table}`);
    }
    const grants = table==='app_state_backups' ? 'SELECT' : 'SELECT,INSERT,UPDATE,DELETE';
    await client.query(`GRANT ${grants} ON public.${table} TO ${roles}`);
  }
  await client.query(`GRANT USAGE ON SEQUENCE public.notification_push_outbox_id_seq TO ${roles}`);
}

const roleName = /^manna26_[a-f0-9]{12}_(?:legacy|split|validation)$/;
const confirmRoles = roles => {
  if(!roles.every(name=>roleName.test(name)))throw new Error('Unexpected rehearsal role name.');
};

async function installPolicy(client,id,roles,mode) {
  confirmRoles(roles);
  await client.query(schema);
  await client.query('GRANT USAGE ON SCHEMA manna_release TO '+roles.join(','));
  await client.query('GRANT EXECUTE ON FUNCTION manna_release.runtime_identity() TO '+roles.join(','));
  await client.query(`INSERT INTO manna_release.policy
    SELECT true,$1,oid,(SELECT oid FROM pg_roles WHERE rolname=current_user),$2::regrole,$3::regrole,$4::regrole,$5,'closed'
    FROM pg_database WHERE datname=current_database()`,[id,...roles,mode]);
}

export async function installManagedLegacyRelease(client,id,roles) {
  confirmRoles(roles);
  if (roles.length!==3 || new Set(roles).size!==3 ||
      !roles.every((role,index)=>role.endsWith('_'+['legacy','split','validation'][index]))) {
    throw new Error('Three distinct pre-provisioned runtime roles are required.');
  }
  return atomic(client,'',async()=>{
    const {rows:[check]}=await client.query(`SELECT
      (SELECT count(*)::int FROM pg_roles r WHERE r.rolname=ANY($1) AND r.rolcanlogin AND NOT
        (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
        AND r.rolname<>session_user AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)
        AND has_database_privilege(r.oid,current_database(),'CONNECT')
        AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
        AND has_schema_privilege(r.oid,'public','USAGE')
        AND NOT has_schema_privilege(r.oid,'public','CREATE')) AS roles,
      (SELECT count(*)::int FROM pg_class c WHERE c.oid IN
        (SELECT to_regclass('public.'||t) FROM unnest($2::text[]) t)
        AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname=session_user)) AS owned,
      to_regnamespace('manna_release') IS NOT NULL OR to_regnamespace('manna_migration') IS NOT NULL OR
        to_regclass('public.manna_runtime_layout') IS NOT NULL AS occupied`,
    [roles,[...legacyTables,'notification_push_outbox_id_seq']]);
    if (check.roles!==3 || check.owned!==legacyTables.length+1 || check.occupied) {
      throw new Error('Managed enrolment requires dedicated runtime roles, operator ownership and an unbound legacy layout.');
    }
    // Only normal runtime roles may write. A separately verified drain and retired legacy credentials precede enrolment.
    await client.query('LOCK TABLE '+legacyTables.map(t=>'public.'+t).join(',')+' IN ACCESS EXCLUSIVE MODE');
    const {rows:[external]}=await client.query(`SELECT count(*)::int AS writers FROM pg_stat_activity a
      WHERE a.datname=current_database() AND a.backend_type='client backend' AND a.pid<>pg_backend_pid()
      AND EXISTS (SELECT 1 FROM unnest($1::text[]) t WHERE
        has_table_privilege(a.usesysid,'public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE'))`,[legacyTables]);
    if (external.writers) throw new Error('Active database writers must disconnect before managed enrolment.');
    await installPolicy(client,id,roles,'legacy');
    await attachTables(client,legacyTables,roles[0],false);
    return { databaseId:id,mode:'legacy',admission:'closed' };
  });
}

export async function prepareRelease(databaseUrl,{recovered=false} = {}) {
  const client=await connectRehearsal(databaseUrl,[recovered?'recovery':'migration']);
  const suffix=randomBytes(6).toString('hex');
  const roles=Object.fromEntries(['legacy','split','validation'].map(mode=>[mode,{
    role:`manna26_${suffix}_${mode}`,password:randomBytes(24).toString('hex')
  }]));
  const names=Object.values(roles).map(x=>x.role);
  const drop = async () => {
    const operator=await connectRehearsal(databaseUrl,[recovered?'recovery':'migration']);
    try {
      await operator.query(`REVOKE CONNECT ON DATABASE ${new URL(databaseUrl).pathname.slice(1)} FROM ${names.join(',')}`);
      for(const name of names) await operator.query(`DROP OWNED BY ${name}; DROP ROLE ${name}`);
    } finally { await operator.end(); }
  };
  const id=randomUUID();
  try {
    await atomic(client,'',async ()=>{
      const {rows:[target]}=await client.query(`SELECT used,to_regclass('public.manna_runtime_layout') IS NOT NULL AS split
        FROM public.manna_rehearsal_target WHERE singleton`);
      if(target?.split!==recovered || recovered && !target.used) throw new Error('Release target has not been verified.');
      if(!recovered) await client.query(`CREATE TABLE IF NOT EXISTS public.pos_daily_backups (
        id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL,digest text NOT NULL)`);
      for(const entry of Object.values(roles)) await client.query(`CREATE ROLE ${entry.role}
        LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${entry.password}'`);
      const database=new URL(databaseUrl).pathname.slice(1);
      await client.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC; REVOKE CONNECT ON DATABASE ${database} FROM PUBLIC;
        GRANT CONNECT ON DATABASE ${database} TO ${names.join(',')}`);
      await installPolicy(client,id,names,recovered?'split':'legacy');
      await attachTables(client,recovered?[...legacyTables.filter(name=>name!=='pos_daily_backups'),...splitTables]:legacyTables,
        recovered?names.slice(1).join(','):names[0],recovered);
      if(recovered) await attachAuthorityTransition(client);
    });
  } finally { await client.end(); }
  const urls=Object.fromEntries(Object.entries(roles).map(([mode,entry])=>{
    const url=new URL(databaseUrl);
    url.username=entry.role;
    url.password=entry.password;
    return [mode,url.href];
  }));
  return { id,urls,close:drop };
}

async function attachAuthorityTransition(client) {
  await client.query(`CREATE TRIGGER manna_release_authority BEFORE UPDATE ON manna_migration.authority
    FOR EACH STATEMENT EXECUTE FUNCTION manna_release.lock_transition()`);
}

// Only the managed Backup V2 recovery operator calls this after a complete
// authenticated and reconciled restore on its independently enrolled empty DB.
// Reuse the same policy and statement guards; keep the recovery fence closed.
export async function installManagedRecoveredRelease(client,id,roles) {
  confirmRoles(roles);
  if (roles.length!==3 || new Set(roles).size!==3 ||
      !roles.every((role,index)=>role.endsWith('_'+['legacy','split','validation'][index]))) {
    throw new Error('Three distinct dedicated recovery runtime roles are required.');
  }
  const {rows:[check]}=await client.query(`SELECT
    (SELECT count(*)::int FROM pg_roles r WHERE r.rolname=ANY($1) AND r.rolcanlogin AND NOT
      (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
      AND r.rolname<>session_user AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)
      AND has_database_privilege(r.oid,current_database(),'CONNECT')
      AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
      AND has_schema_privilege(r.oid,'public','USAGE')
      AND NOT has_schema_privilege(r.oid,'public','CREATE')) AS roles,
    (SELECT count(*)::int FROM manna_runtime_layout WHERE singleton AND version=1 AND mode='split') AS layout,
    (SELECT count(*)::int FROM manna_migration.authority WHERE singleton AND mode='split' AND fenced
       AND NOT capture AND split_writes=0 AND operator_xid IS NULL) AS fenced,
    to_regnamespace('manna_release') IS NOT NULL AS occupied`,[roles]);
  if (check.roles!==3 || check.layout!==1 || check.fenced!==1 || check.occupied) {
    throw new Error('Recovery release requires verified dedicated roles and an initial closed split fence.');
  }
  await installPolicy(client,id,roles,'split');
  await attachTables(client,[...legacyTables.filter(name=>name!=='pos_daily_backups'),...splitTables],roles.slice(1).join(','),true);
  await attachAuthorityTransition(client);
}

// Called inside the reconciled Phase 2A.5 reopen transaction. The release admission remains closed.
export async function installVerifiedSplitRelease(client) {
  if(!await hasReleaseControl(client)) return;
  const {rows:[p]}=await client.query(`SELECT legacy_role::regrole::text AS legacy,split_role::regrole::text AS split,
    validation_role::regrole::text AS validation,admission,verified_mode FROM manna_release.policy WHERE singleton`);
  const roles=[p.legacy,p.split,p.validation];
  confirmRoles(roles);
  if(p.verified_mode!=='legacy' || p.admission!=='closed')throw new Error('Split handover requires closed legacy admission.');
  await client.query(`SELECT pg_advisory_xact_lock(${lock})`);
  const tables=legacyTables.map(table=>'public.'+table).join(',');
  await client.query('REVOKE ALL ON TABLE '+tables+' FROM '+p.legacy);
  await client.query('REVOKE ALL ON SEQUENCE public.notification_push_outbox_id_seq FROM '+p.legacy);
  for(const table of legacyTables) await client.query(`DROP TRIGGER manna_release_writer ON public.${table}`);
  await attachTables(client,[...legacyTables,...splitTables],roles.slice(1).join(','),true);
  await attachAuthorityTransition(client);
  await client.query("UPDATE manna_release.policy SET verified_mode='split' WHERE singleton");
}

export async function changeReleaseAdmission(client,admission) {
  if(!['closed','validation','open'].includes(admission))throw new Error('Unknown release admission.');
  return atomic(client,'',async ()=>{
    await client.query(`SELECT pg_advisory_xact_lock(${lock})`);
    const {rows:[p]}=await client.query('SELECT verified_mode,admission FROM manna_release.policy WHERE singleton');
    if(!p || admission==='validation' && p.verified_mode!=='split' ||
       admission==='open' && p.verified_mode==='split' && p.admission!=='validation') {
      throw new Error('Release admission transition requires verified private validation.');
    }
    await client.query('UPDATE manna_release.policy SET admission=$1 WHERE singleton',[admission]);
    return {mode:p.verified_mode,admission};
  });
}

export async function setReleaseAdmission(databaseUrl,admission) {
  const client=await connectRehearsal(databaseUrl,['migration','recovery']);
  try { return await changeReleaseAdmission(client,admission); }
  finally { await client.end(); }
}
