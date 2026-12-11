import { Store } from '../../lib/store.js';
import { initializePosBarcodes } from '../../lib/pos-barcode-store.js';
import { generateFixtures } from './generate-fixtures.js';
import { withDatabase } from './support.js';

export async function withFixture(options, work) {
  return withDatabase(async databaseUrl => {
    const store = new Store(databaseUrl);
    let data;
    try {
      await store.init();
      const fixture = await generateFixtures(options, await store.read());
      const json = JSON.stringify(fixture.state);
      await store.pool.query("UPDATE app_state SET data = $1::jsonb WHERE id = 'main'", [json]);
      const client = await store.pool.connect();
      try { await initializePosBarcodes(client, fixture.mappings); }
      finally { client.release(); }
      const { rows: [row] } = await store.pool.query("SELECT current_setting('server_version') AS version");
      data = {
        config: fixture.config, counts: fixture.counts, mappings: fixture.mappings, postgres: row.version,
        jsonBytes: Buffer.byteLength(json), latestId: fixture.state.orders[0]?.id,
        oldestId: fixture.state.orders.at(-1)?.id,
        customer: fixture.state.customers[0]
      };
    } finally { await store.pool.end(); }
    return work(databaseUrl, data);
  });
}
