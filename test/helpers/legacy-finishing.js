import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { databaseConfig } from '../../lib/database-config.js';
import { Store } from '../../lib/store.js';
import { finishingDisplayOrder } from '../../public/finishing-types.js';
import { startStockTestServer } from './stock-scan-server.js';

export const sharedFinishingId = 'fin-qa-cut-legacy';
export const cuttingCode = 'QA-CUT-LEGACY';
export const smallCuttingCode = 'QA-CUT-LEGACY+';
export const cuttingName = 'Cutting Standar Uji';
export const smallCuttingName = 'Cutting Presisi Uji <2 cm';
export const stickerProductId = 'a3-sticker-bontak-bontak-a3-single';
export const fixtureMapping = {
  sharedId: sharedFinishingId, retainedCode: cuttingCode, reassignedCode: smallCuttingCode, expectedLinkedProducts: 2
};

export function seedLegacyFinishings(state) {
  const cutting = {
    id: sharedFinishingId, code: cuttingCode, name: cuttingName, active: true,
    type: 'CUTTING', categories: ['Print A3+', 'Sticker A3+'], rule: 'free', quantitySource: 'product', price: 5200,
    priceTiers: [{ min: 10, max: 19, price: 4650 }, { min: 20, max: null, price: 4200 }]
  };
  const smaller = {
    ...cutting, code: smallCuttingCode, name: smallCuttingName, price: 7100, categories: ['Sticker A3+'],
    priceTiers: [{ min: 10, max: 19, price: 6750 }, { min: 20, max: null, price: 6000 }]
  };
  state.finishings.push(cutting, smaller, {
    ...cutting, id: 'fin-qa-inactive', code: 'QA-CUT-INACTIVE', name: 'Cutting Nonaktif Uji', active: false
  }, {
    ...cutting, id: 'fin-qa-archived', code: 'QA-CUT-ARCHIVED', name: 'Cutting Arsip Uji',
    active: false, deletedAt: '2025-01-01T00:00:00.000Z'
  });
  const linkedIds = [stickerProductId, 'a3-sticker-gold-gold-a3-single'];
  for (const product of state.products.filter(item => linkedIds.includes(item.id))) {
    product.finishingIds = product.finishingIds.map(id => id === 'fin-a3-sticker-diecut' ? cutting.id : id);
    product.finishing = product.finishingIds.map(id => structuredClone(state.finishings.find(row => row.id === id)));
  }
  const order = finishingDisplayOrder(state.finishings, state.finishingDisplayOrder);
  const otherCutting = order.CUTTING.filter(id => id !== cutting.id);
  state.finishingDisplayOrder = { ...order, CUTTING: [otherCutting[0], cutting.id, ...otherCutting.slice(1)] };
}

export async function startLegacyFinishingStage(t, databaseUrl = '') {
  if (!databaseUrl) {
    const directory = await mkdtemp(join(tmpdir(), 'manna-finishing-fixture-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const module = join(directory, 'legacy-finishing.mjs');
    await writeFile(module, `
      import { Store } from ${JSON.stringify(new URL('../../lib/store.js', import.meta.url).href)};
      import { seedLegacyFinishings } from ${JSON.stringify(import.meta.url)};
      const init = Store.prototype.init;
      Store.prototype.init = async function () {
        await init.call(this);
        seedLegacyFinishings(this.memory);
      };
    `);
    return { base: await startStockTestServer(t, { modules: [pathToFileURL(module).href] }) };
  }

  const url = new URL(databaseUrl);
  const schema = 'legacy_finishing_' + randomUUID().replaceAll('-', '');
  const root = new pg.Pool(databaseConfig(url.toString()));
  await root.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-csearch_path=' + schema);
  const store = new Store(url.toString());
  t.after(async () => {
    await store.pool.end();
    await root.query('DROP SCHEMA ' + schema + ' CASCADE');
    await root.end();
  });
  await store.init();
  const { data } = await store.readRevisionSnapshot();
  seedLegacyFinishings(data);
  await store.pool.query("UPDATE app_state SET data = $1::jsonb WHERE id = 'main'", [JSON.stringify(data)]);
  return { base: await startStockTestServer(t, { databaseUrl: url.toString() }), pool: store.pool };
}
