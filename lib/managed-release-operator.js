import pg from 'pg';
import { databaseConfig } from './database-config.js';
import { changeReleaseAdmission, installManagedLegacyRelease } from './release-rehearsal.js';
import { SplitMigration } from './split-migration.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const identifier = /^[a-z_][a-z0-9_]{0,62}$/;
const hostname = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

export function managedOperatorConfig(env) {
  const url = new URL(env.MANNA_OPERATOR_DATABASE_URL || 'postgres://invalid.invalid');
  const role = decodeURIComponent(url.username);
  const name = url.pathname.slice(1);
  const databaseId = env.MANNA_OPERATOR_DATABASE_ID?.toLowerCase();
  if (env.MANNA_MANAGED_RELEASE !== '1' || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !hostname.test(url.hostname) || !identifier.test(role) || !identifier.test(name) ||
      !url.password || url.search || url.hash || !uuid.test(databaseId || '') ||
      env.MANNA_OPERATOR_TARGET !== url.host + url.pathname) {
    throw new Error('Use an explicitly selected managed database, named operator and approved release identity.');
  }
  return { role, name, databaseId,
    connection: {
      ...databaseConfig(url.href, { render:false, ca:env.PG_SSL_CA, verifyPeer:true }),
      application_name:'manna-managed-release-operator', options:'-c timezone=UTC'
    }
  };
}

export function createManagedReleaseOperator(env = process.env) {
  const config = managedOperatorConfig(env);
  async function connect({ prepared = true } = {}) {
    const client = new pg.Client(config.connection);
    client.on('error', () => {});
    try {
      await client.connect();
      const { rows:[server] } = await client.query(
        'SELECT current_database() AS name, current_user AS role, session_user AS login, '+
        'r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls AS privileged, '+
        "s.ssl,s.version,to_regclass('manna_release.policy') IS NOT NULL AS prepared "+
        'FROM pg_roles r JOIN pg_stat_ssl s ON s.pid=pg_backend_pid() WHERE r.rolname=session_user');
      if (!server?.ssl || !['TLSv1.2','TLSv1.3'].includes(server.version) || server.privileged ||
          server.name!==config.name || server.role!==config.role || server.login!==config.role) {
        throw new Error('Managed release operator TLS or dedicated database role could not be verified.');
      }
      if (prepared) {
        if (!server.prepared) throw new Error('Managed release policy is missing.');
        const { rowCount } = await client.query(
          'SELECT 1 FROM manna_release.policy WHERE singleton AND database_id=$1 '+
          'AND owner_role=(SELECT oid FROM pg_roles WHERE rolname=session_user) '+
          'AND database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())',[config.databaseId]);
        if (rowCount!==1) throw new Error('Managed release operator does not match the enrolled database authority.');
      }
      return { client, server };
    } catch (error) {
      await client.end().catch(()=>{});
      throw error;
    }
  }

  async function withVerifiedConnection(options, work) {
    const {client,server}=await connect(options);
    try { return await work(client,server); }
    finally { await client.end(); }
  }

  return {
    verify:()=>withVerifiedConnection({prepared:false},(_client,server)=>({ tls:server.version,prepared:server.prepared })),
    enrol:roles=>withVerifiedConnection({prepared:false},client=>installManagedLegacyRelease(client,config.databaseId,roles)),
    admission:value=>withVerifiedConnection({},client=>changeReleaseAdmission(client,value)),
    migration:new SplitMigration(config.connection.connectionString,{
      managed:true,connect:async()=>(await connect()).client
    })
  };
}
