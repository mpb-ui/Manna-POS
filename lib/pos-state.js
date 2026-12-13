import { ACTIVE_PRODUCTION_STATUSES } from '../public/item-workflow.js';
import { LEGACY_DTF_SHIRT_ID } from '../public/dtf-variants.js';
import { isDtfShirtLine } from './dtf-stock.js';
import { measurePerformance } from './performance-profile.js';

export const posCatalogKeys = ['products', 'productDisplayOrder', 'materials', 'finishings', 'finishingDisplayOrder',
  'machines', 'pics', 'catalogOptions', 'homeCampaign', 'posBarcodeEnabled'];
export const closedPosStatuses = ['DIAMBIL', 'BATAL', 'CANCELLED', 'CANCELED'];
const quoteKeys = ['products', 'materials', 'finishings', 'catalogOptions', 'inventory', 'pics', 'catalogVersion',
  'lfRollWidthVersion', 'a3CategorySplitVersion', 'a3QuickPicksVersion', 'stockSchemaVersion',
  'dtfMerchandiseVersion', 'invoiceNumberVersion'];
const bootstrapKeys = [...new Set([...quoteKeys, ...posCatalogKeys])];
const posKeys = { catalog: posCatalogKeys, quote: quoteKeys, bootstrap: bootstrapKeys };

export function snapshotKeys(view, orderId) {
  const keys = posKeys[view];
  return view !== 'catalog' || orderId ? [...keys, 'orders'] : keys;
}

export function selectPosState(state, view, orderId) {
  return structuredClone(Object.fromEntries(snapshotKeys(view, orderId).map(key => [key,
    key === 'orders' ? state.orders.filter(order =>
      order.id === orderId ||
      view === 'bootstrap' && !closedPosStatuses.includes(order.status) ||
      view !== 'catalog' && order.paymentConfirmed && !order.stockCommitted &&
        (ACTIVE_PRODUCTION_STATUSES.includes(order.status) || order.items?.some(isDtfShirtLine))
    ) : state[key]
  ])));
}

// Select the same fields as the revision API, alongside the identity of the state row.
// The row metadata also detects writes to fields omitted from user-facing counters.
const metadata = `s.xmin::text AS transaction_id, s.updated_at::text AS updated_at,
  r.generation, r.counters, r.promotion_boundaries`;
const source = `FROM app_state s CROSS JOIN app_data_revisions r
  WHERE s.id = 'main' AND r.id = 'main'`;
const jsonTruthy = field => `COALESCE(entry->'${field}', 'null'::jsonb) NOT IN ('null', 'false', '0', '""')`;

export function posSnapshot(row) {
  const { transaction_id, updated_at, data, generation, counters, promotion_boundaries } = row;
  const meta = { generation, counters, promotion_boundaries };
  return { data, meta, version: JSON.stringify([transaction_id, updated_at, meta]) };
}

export async function readPosVersion(pool, stage = 'db_read') {
  const { rows: [row] } = await measurePerformance(stage, () => pool.query(`SELECT ${metadata} ${source}`));
  return posSnapshot(row).version;
}

export async function readProjectedPosUsers(pool) {
  const { rows: [row] } = await measurePerformance('auth_users', () =>
    pool.query(`SELECT ${metadata}, s.data->'users' AS data ${source}`));
  return posSnapshot(row);
}

export async function readProjectedPosState(pool, view, orderId) {
  const visibleOrder = `($3::boolean AND NOT COALESCE(entry->>'status' = ANY($4::text[]), false))`;
  const requestedOrder = `(entry->>'id' = $2::text)`;
  const reservingOrder = `($5::boolean AND ${jsonTruthy('paymentConfirmed')} AND NOT (${jsonTruthy('stockCommitted')}) AND (
    entry->>'status' = ANY($6::text[]) OR jsonb_path_exists(entry,
      '$.items[*] ? (@.productId == $legacy || (@.dtfPackageId.type() == "string" && @.dtfPackageId != ""))',
      jsonb_build_object('legacy', $7::text))))`;
  const { rows: [row] } = await measurePerformance('db_read', () => pool.query(`
    SELECT ${metadata},
      (SELECT jsonb_object_agg(key, CASE WHEN key = 'orders' THEN (
        SELECT COALESCE(jsonb_agg(
          CASE WHEN ${requestedOrder} OR ${visibleOrder} THEN entry
            ELSE entry - ARRAY['payments', 'cashReceipts', 'poAttachment', 'timeline', 'cancellationRequests'] END
          ORDER BY position), '[]'::jsonb)
        FROM jsonb_array_elements(value) WITH ORDINALITY AS orders(entry, position)
        WHERE ${requestedOrder} OR ${visibleOrder} OR ${reservingOrder}
      ) ELSE value END) FROM jsonb_each(s.data) WHERE key = ANY($1::text[])) AS data
    ${source}
  `, [snapshotKeys(view, orderId), orderId ?? null, view === 'bootstrap', closedPosStatuses,
    view !== 'catalog', ACTIVE_PRODUCTION_STATUSES, LEGACY_DTF_SHIRT_ID]));
  return posSnapshot(row);
}

const maxSnapshotBytes = 2 * 1024 * 1024;

// One retained snapshot and one shared fill per POS view. A reader that observed
// a newer version never adopts a fill from before that write.
export class PosSnapshotCache {
  #entries = new Map();
  #pending = new Map();

  async read(view, readVersion, load) {
    let version = await readVersion();
    for (;;) {
      const existing = this.#entries.get(view);
      if (existing?.version === version) return structuredClone(existing);
      const pending = this.#pending.get(view);
      if (pending) {
        const loaded = await pending;
        if (loaded.version === version) return structuredClone(loaded);
        version = await readVersion();
        if (loaded.version === version) return structuredClone(loaded);
        continue;
      }
      const fill = load();
      this.#pending.set(view, fill);
      try {
        const loaded = await fill;
        this.#entries.delete(view);
        if (loaded.version && Buffer.byteLength(JSON.stringify(loaded.data)) <= maxSnapshotBytes) {
          this.#entries.set(view, loaded);
        }
        return structuredClone(loaded);
      } finally {
        this.#pending.delete(view);
      }
    }
  }
}
