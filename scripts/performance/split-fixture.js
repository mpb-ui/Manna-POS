import { Store, syncCatalog, STARTUP_NORMALIZATION_VERSION } from '../../lib/store.js';
import { initializePosBarcodes } from '../../lib/pos-barcode-store.js';
import { initializeOwnerPinPolicy } from '../../lib/owner-pins.js';
import { createNotificationPush } from '../../lib/notification-push.js';
import { SecurityStore } from '../../lib/security-store.js';
import { syncStockScanBarcodes } from '../../lib/stock-scan-barcodes.js';
import { newDataRevisions } from '../../lib/data-revisions.js';
import { insertSplitRecords, splitDatabaseTarget, splitSchema, splitSections } from '../../lib/split-storage.js';
import { splitBackupSchema } from '../../lib/split-backups.js';
import { generateFixtures } from './generate-fixtures.js';
import { withDatabase } from './support.js';
import { attestFixture, requireRehearsal } from '../../lib/migration-data.js';
import { authoritySchema, fenceTables, installGuards } from '../../lib/migration-journal.js';

export async function withRuntimeFixture(options, work) {
  return withDatabase(async databaseUrl => {
    splitDatabaseTarget(databaseUrl, process.env);
    if (options.rehearsal) requireRehearsal(databaseUrl);
    const store = new Store(databaseUrl, { MANNA_STORAGE_MODE: 'legacy' });
    let data;
    try {
      await store.init();
      const fixture = await generateFixtures(options, await store.read());
      const owner = fixture.state.users.find(user => user.role === 'OWNER');
      await store.initializeStartupOwner(() => structuredClone(owner));
      const security = new SecurityStore(store.pool);
      await security.init();
      await createNotificationPush({ store, env: {} }).init();
      await initializeOwnerPinPolicy(store, security);
      const initialized = await store.read();
      Object.assign(fixture.state, {
        ownerPinPolicyVersion: initialized.ownerPinPolicyVersion,
        ownerPinRecovery: initialized.ownerPinRecovery,
        startupNormalizationVersion: STARTUP_NORMALIZATION_VERSION
      });
      syncCatalog(fixture.state);
      const { state } = fixture;
      if (options.emptyRecoveryTarget) {
        if (options.storage !== 'split' || fixture.counts.orders !== 0) throw new Error('Recovery fixture must be empty.');
        for (const section of splitSections) state[section] = [];
      }
      const revisions = newDataRevisions(state);
      const client = await store.pool.connect();
      let connectionError;
      const connectionFailed = error => { connectionError ??= error; };
      client.on('error', connectionFailed);
      try {
        await client.query('BEGIN');
        const { rows: [original] } = await client.query(`SELECT jsonb_array_length(data->'orders') AS orders
          FROM app_state WHERE id = 'main' FOR UPDATE`);
        if (original?.orders !== 0) throw new Error('Fixture installation requires a new isolated database.');
        await initializePosBarcodes(client, fixture.mappings);
        await syncStockScanBarcodes(state, client);
        await client.query(`UPDATE app_data_revisions SET generation = $1, counters = $2::jsonb,
          principals = $3::jsonb, promotion_boundaries = $4::jsonb WHERE id = 'main'`, [
          revisions.generation, JSON.stringify(revisions.counters),
          JSON.stringify(revisions.principals), JSON.stringify(revisions.promotion_boundaries)
        ]);
        if (options.storage === 'split') {
          const core = Object.fromEntries(Object.entries(state).filter(([key]) => !splitSections.includes(key)));
          await client.query("UPDATE app_state SET data = $1::jsonb WHERE id = 'main'", [JSON.stringify(core)]);
          await client.query(splitSchema);
          await client.query(splitBackupSchema);
          for (const section of splitSections) {
            const entries = state[section] || [];
            for (let start = 0; start < entries.length; start += 128) {
              await insertSplitRecords(client, section, entries.slice(start, start + 128)
                .map((payload, index) => ({ position: start + index, payload })));
            }
          }
          await client.query("INSERT INTO manna_runtime_layout VALUES (true, 1, 'split')");
          await client.query('ANALYZE manna_runtime_records');
        } else {
          await client.query("UPDATE app_state SET data = $1::jsonb WHERE id = 'main'", [JSON.stringify(state)]);
        }
        if (options.rehearsal) {
          await attestFixture(client, options.rehearsal);
          if (options.rehearsal === 'recovery') {
            if (!options.emptyRecoveryTarget) throw new Error('Recovery attestation requires the empty split fixture.');
            await client.query(authoritySchema);
            await client.query("INSERT INTO manna_migration.authority(singleton,mode,fenced) VALUES(true,'split',true)");
            await installGuards(client,fenceTables,false);
          }
        }
        await client.query('COMMIT');
      } catch (error) {
        if (!connectionError) {
          try { await client.query('ROLLBACK'); }
          catch (rollbackError) { connectionError = rollbackError; }
        }
        throw error;
      } finally {
        client.removeListener('error', connectionFailed);
        client.release(Boolean(connectionError));
      }
      const { rows: [row] } = await store.pool.query(`SELECT current_setting('server_version') AS version,
        pg_database_size(current_database()) AS "databaseBytes", pg_column_size(data) AS "coreStoredBytes"
        FROM app_state WHERE id = 'main'`);
      data = {
        config: fixture.config, counts: fixture.counts, mappings: fixture.mappings, postgres: row.version,
        storage: { mode: options.storage ?? 'legacy', databaseBytes: Number(row.databaseBytes), coreStoredBytes: row.coreStoredBytes },
        latestId: state.orders[0]?.id, oldestId: state.orders.at(-1)?.id, customer: state.customers[0]
      };
    } finally { await store.pool.end(); }
    return work(databaseUrl, data);
  });
}

