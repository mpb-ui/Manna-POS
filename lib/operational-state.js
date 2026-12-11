import { measurePerformance } from './performance-profile.js';
import { closedPosStatuses, posCatalogKeys } from './pos-state.js';
import { LEGACY_DTF_SHIRT_ID } from '../public/dtf-variants.js';

export const catalogNormalizationKeys = [...new Set([...posCatalogKeys,
  'inventory', 'stockSchemaVersion', 'catalogVersion', 'lfRollWidthVersion', 'a3CategorySplitVersion',
  'a3QuickPicksVersion', 'dtfMerchandiseVersion', 'dtfLongSleeveVersion', 'invoiceNumberVersion',
  'startupNormalizationVersion', 'inventoryCycle', 'users', 'goodsReturnAccessVersion',
  'customerAccessVersion', 'cancellationAccessVersion', 'orderHistoryAccessVersion'])];

const sectionRows = `SELECT key, value FROM app_state CROSS JOIN LATERAL jsonb_each(data) WHERE id = 'main'`;
const scope = `(SELECT jsonb_object_agg(key, value) FROM sections WHERE key = ANY($1::text[]))`;
const legacyInvoices = `EXISTS (SELECT 1 FROM sections WHERE key = 'orders' AND
  jsonb_path_exists(value, '$[*].code ? (@ like_regex "^MP-[0-9]{8}-[0-9]+$")'))`;

const orderArray = `jsonb_array_elements(COALESCE((SELECT value FROM sections WHERE key = 'orders'), '[]'::jsonb))`;
const truthy = key => `COALESCE(entry->'${key}', 'null'::jsonb) NOT IN ('null','false','0','""')`;
const dtf = parameter => `jsonb_path_exists(entry,
  '$.items[*] ? (@.productId == $legacy || (@.dtfPackageId.type() == "string" && @.dtfPackageId != ""))',
  jsonb_build_object('legacy', ${parameter}::text))`;
const reserves = `${truthy('paymentConfirmed')} AND NOT (${truthy('stockCommitted')})`;

export async function readMasterState(pool) {
  const { rows: [row] } = await measurePerformance('db_read', () => pool.query(`
    WITH sections AS MATERIALIZED (${sectionRows}),
    movements AS (
      SELECT jsonb_array_length(value) AS total, jsonb_path_query_array(value, '$[0 to 14]') AS recent
      FROM sections WHERE key = 'stockMovements'
    )
    SELECT ${scope} AS data, ${legacyInvoices} AS "legacyInvoices",
      COALESCE(movements.total, 0) AS "stockMovementCount", COALESCE(movements.recent, '[]'::jsonb) AS movements,
      COALESCE((SELECT jsonb_path_query_array(value, '$[0 to 99]') FROM sections WHERE key = 'auditLogs'), '[]'::jsonb) AS audit,
      COALESCE((SELECT jsonb_agg(entry ORDER BY position)
        FROM ${orderArray} WITH ORDINALITY AS orders(entry, position)
        WHERE NOT COALESCE(entry->>'status' = ANY($2::text[]), false)
          OR (${reserves} AND ${dtf('$3')})
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(movements.recent) AS move
            WHERE COALESCE(move->>'orderId', '') = '' AND move->>'orderCode' = entry->>'code')
      ), '[]'::jsonb) AS orders,
      generation, counters, promotion_boundaries
    FROM app_data_revisions LEFT JOIN movements ON true WHERE id = 'main'
  `, [[...catalogNormalizationKeys, 'assets'], closedPosStatuses, LEGACY_DTF_SHIRT_ID]));
  const { data, legacyInvoices: legacy, stockMovementCount, movements, audit, orders, ...meta } = row;
  return { data: { ...data, orders, stockMovements: movements, auditLogs: audit }, legacy, stockMovementCount, meta };
}
