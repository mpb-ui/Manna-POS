import { measurePerformance } from './performance-profile.js';
import { ACTIVE_PRODUCTION_STATUSES } from '../public/item-workflow.js';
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


export const projectBoardProjection = `COALESCE(jsonb_path_query_array(data->'orders',
  '$[*] ? (@.type() == "object" && (
    exists (@.cancellationRequests) ||
    (@.status.type() == "string" && @.status == $statuses[*]) ||
    (@.status.type() == "string" && @.status == "MENUNGGU_PEMBAYARAN" &&
      @.items.type() == "array" && exists (@.items[*] ? (
        @.type() == "object" && @.status.type() == "string" && @.status == $statuses[*]
      )))
  ))', jsonb_build_object('statuses', to_jsonb($1::text[]))), '[]'::jsonb)`;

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
    FROM app_data_revisions LEFT JOIN movements ON true WHERE app_data_revisions.id = 'main'
  `, [[...catalogNormalizationKeys, 'assets'], closedPosStatuses, LEGACY_DTF_SHIRT_ID]));
  const { data, legacyInvoices: legacy, stockMovementCount, movements, audit, orders, ...meta } = row;
  return { data: { ...data, orders, stockMovements: movements, auditLogs: audit }, legacy, stockMovementCount, meta };
}

export async function readOperationalWriteState(client, scopeKeys, {
  orderId = null, creationRequestId = null, creatorId = null, stockRequestId = null,
  paymentRequestId = null, stockReservations = false
}) {
  // Call only after a separate statement has acquired the app_state row lock.
  const { rows: [row] } = await client.query(`
    WITH sections AS MATERIALIZED (${sectionRows})
    SELECT ${scope} AS state, ${legacyInvoices} AS "legacyInvoices",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('position', CASE WHEN target THEN position - 1 END,
        'order', CASE WHEN target THEN entry ELSE entry - ARRAY['payments','cashReceipts','poAttachment','timeline','cancellationRequests'] END)
        ORDER BY position)
        FROM ${orderArray} WITH ORDINALITY AS orders(entry, position)
        CROSS JOIN LATERAL (SELECT COALESCE(entry->'id' = to_jsonb($2::text)
          OR (entry->'createRequestId' = to_jsonb($3::text) AND entry->'createdById' = to_jsonb($4::text)), false) AS target) chosen
        WHERE target OR ($5::boolean AND ${reserves} AND (entry->>'status' = ANY($6::text[]) OR ${dtf('$7')}))
      ), '[]'::jsonb) AS orders,
      CASE WHEN $8::text IS NOT NULL THEN (SELECT entry
        FROM jsonb_array_elements((SELECT value FROM sections WHERE key = 'stockMovements')) WITH ORDINALITY AS moves(entry, position)
        WHERE entry->'requestId' = to_jsonb($8::text) AND (entry->>'source') IS DISTINCT FROM 'BARCODE'
          AND (entry->>'source') IS DISTINCT FROM 'CORRECTION' ORDER BY position LIMIT 1
      ) END AS movement,
      CASE WHEN $9::text IS NOT NULL THEN (SELECT entry
        FROM jsonb_array_elements((SELECT value FROM sections WHERE key = 'customerOperations')) WITH ORDINALITY AS ops(entry, position)
        WHERE entry->'requestId' = to_jsonb($9::text) ORDER BY position LIMIT 1
      ) END AS operation
  `, [scopeKeys, orderId, creationRequestId, creatorId, stockReservations, ACTIVE_PRODUCTION_STATUSES,
    LEGACY_DTF_SHIRT_ID, stockRequestId, paymentRequestId]);
  return row;
}

export async function readLedgerForCustomers(client, ids) {
  if (!ids.length) return [];
  const { rows: [row] } = await client.query(`
    SELECT COALESCE(jsonb_agg(entry ORDER BY position), '[]'::jsonb) AS ledger
    FROM app_state, jsonb_array_elements(data->'depositLedger') WITH ORDINALITY AS entries(entry, position)
    WHERE id = 'main' AND entry->>'customerId' = ANY($1::text[])
  `, [ids]);
  return row.ledger;
}
