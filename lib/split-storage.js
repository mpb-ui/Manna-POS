import { ACTIVE_PRODUCTION_STATUSES, PRODUCTION_STATUSES } from '../public/item-workflow.js';
import { LEGACY_DTF_SHIRT_ID } from '../public/dtf-variants.js';
import { customerRoots, matchingCustomers } from './customer-directory.js';
import { closedPosStatuses } from './pos-state.js';

export const splitSections = ['orders', 'cashReceipts', 'depositLedger', 'customerOperations',
  'stockMovements', 'activities', 'auditLogs', 'goodsReturns'];
const sectionSet = new Set(splitSections);

export function splitDatabaseTarget(connectionString, env) {
  const url = new URL(connectionString || 'postgres://invalid.invalid');
  if (env.MANNA_PERF_ISOLATED !== '1' || env.NODE_ENV === 'production' || env.RENDER || env.RENDER_SERVICE_ID ||
      !['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' || !url.port ||
      url.username !== 'manna_perf' || !/^\/manna_perf_[a-f0-9]{18}$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('Split storage requires a dedicated loopback synthetic database.');
  }
  return url;
}

export function storageMode(connectionString, env) {
  const mode = env.MANNA_STORAGE_MODE ?? 'legacy';
  if (mode === 'split') splitDatabaseTarget(connectionString, env);
  else if (mode !== 'legacy') throw new Error('Unsupported Manna storage mode.');
  return mode;
}

export async function assertStorageLayout(client, mode) {
  const { rows: [row] } = await client.query(`SELECT to_regclass('public.manna_runtime_layout') AS layout,
    current_database() AS database, current_user AS role,
    to_regclass('public.manna_rehearsal_target') AS rehearsal`);
  if (mode === 'legacy' && !row.layout) return;
  if (mode === 'legacy' || !row.layout || !/^manna_perf_[a-f0-9]{18}$/.test(row.database) || row.role !== 'manna_perf') {
    throw new Error('Storage mode does not match the database layout.');
  }
  if (row.rehearsal) {
    const { rows: [target] } = await client.query('SELECT purpose,used FROM public.manna_rehearsal_target WHERE singleton');
    if (target?.purpose === 'recovery' && !target.used) throw new Error('Synthetic recovery has not been verified.');
  }
  await assertSplitLayoutVersion(client);
}

export async function assertSplitLayoutVersion(client) {
  const { rows } = await client.query('SELECT version, mode FROM public.manna_runtime_layout');
  if (rows.length !== 1 || rows[0].version !== 1 || rows[0].mode !== 'split') {
    throw new Error('Unsupported split storage layout.');
  }
}

const sqlLiteral = value => "'" + value.replaceAll("'", "''") + "'";
const sqlArray = values => `ARRAY[${values.map(sqlLiteral).join(', ')}]::text[]`;
const statusIs = statuses => `COALESCE(payload->>'status' = ANY(${sqlArray(statuses)}), false)`;
const truthy = key => `COALESCE(payload->'${key}', 'null'::jsonb) NOT IN ('null','false','0','""')`;
const jsonLiteral = value => `${sqlLiteral(JSON.stringify(value))}::jsonb`;
const dtf = `jsonb_path_exists(payload,
  '$.items[*] ? (@.productId == $legacy || (@.dtfPackageId.type() == "string" && @.dtfPackageId != ""))',
  ${jsonLiteral({ legacy: LEGACY_DTF_SHIRT_ID })})`;
const orderCustomerName = "payload->>'customerName'";
const foldedCustomerName = "lower(btrim((payload->>'customerName') COLLATE \"C\", E' \\t\\n\\r\\f\\x0b'))";
const boardPath = `'$.items[*] ? (@.type() == "object" && @.status.type() == "string" && @.status == $statuses[*])'`;

// The isolated fixture loader installs this layout. Store.init validates it.
export const splitSchema = `
  CREATE TABLE manna_runtime_layout (
    singleton boolean PRIMARY KEY CHECK (singleton), version integer NOT NULL, mode text NOT NULL
  );
  CREATE TABLE manna_runtime_records (
    section text NOT NULL CHECK (section = ANY(${sqlArray(splitSections)})),
    position bigint NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    record_id text GENERATED ALWAYS AS (payload->>'id') STORED,
    invoice_code text GENERATED ALWAYS AS (payload->>'code') STORED,
    customer_id text GENERATED ALWAYS AS (payload->>'customerId') STORED,
    order_id text GENERATED ALWAYS AS (payload->>'orderId') STORED,
    request_id text GENERATED ALWAYS AS (payload->>'requestId') STORED,
    created_at text GENERATED ALWAYS AS (payload->>'createdAt') STORED,
    pos_visible boolean GENERATED ALWAYS AS (NOT ${statusIs(closedPosStatuses)}) STORED,
    reserves_stock boolean GENERATED ALWAYS AS (
      ${truthy('paymentConfirmed')} AND NOT (${truthy('stockCommitted')}) AND
      (${statusIs(ACTIVE_PRODUCTION_STATUSES)} OR ${dtf})
    ) STORED,
    board_visible boolean GENERATED ALWAYS AS (
      payload ? 'cancellationRequests' OR ${statusIs(PRODUCTION_STATUSES)} OR
      (payload->>'status' = 'MENUNGGU_PEMBAYARAN' AND jsonb_typeof(payload->'items') = 'array' AND
       jsonb_path_exists(payload, ${boardPath}, ${jsonLiteral({ statuses: PRODUCTION_STATUSES })}))
    ) STORED,
    PRIMARY KEY (section, position),
    CHECK (section <> 'orders' OR (jsonb_typeof(payload->'id') = 'string' AND nullif(record_id, '') IS NOT NULL))
  );
  CREATE UNIQUE INDEX runtime_order_id ON manna_runtime_records (record_id) WHERE section = 'orders';
  CREATE UNIQUE INDEX runtime_order_invoice ON manna_runtime_records (invoice_code)
    WHERE section = 'orders' AND invoice_code <> '';
  CREATE INDEX runtime_order_create_request ON manna_runtime_records
    ((payload->>'createdById'), (payload->>'createRequestId')) WHERE section = 'orders' AND payload ? 'createRequestId';
  CREATE INDEX runtime_order_legacy_invoice ON manna_runtime_records (position)
    WHERE section = 'orders' AND invoice_code ~ '^MP-[0-9]{8}-[0-9]+$';
  CREATE INDEX runtime_order_customer_name ON manna_runtime_records ((${foldedCustomerName})) WHERE section = 'orders';
  CREATE INDEX runtime_order_board ON manna_runtime_records (position) WHERE section = 'orders' AND board_visible;
  CREATE INDEX runtime_order_pos ON manna_runtime_records (position) WHERE section = 'orders' AND pos_visible;
  CREATE INDEX runtime_order_reservations ON manna_runtime_records (position) WHERE section = 'orders' AND reserves_stock;
  CREATE INDEX runtime_record_customer ON manna_runtime_records (section, customer_id, position) WHERE customer_id IS NOT NULL;
  CREATE INDEX runtime_record_order ON manna_runtime_records (section, order_id, position) WHERE order_id IS NOT NULL;
  CREATE INDEX runtime_record_request ON manna_runtime_records (section, request_id, position) WHERE request_id IS NOT NULL;
  CREATE INDEX runtime_record_date ON manna_runtime_records (section, created_at, position);
  CREATE INDEX runtime_movement_id ON manna_runtime_records (record_id) WHERE section = 'stockMovements';
  CREATE INDEX runtime_movement_reversal ON manna_runtime_records ((payload->>'reversalOf')) WHERE section = 'stockMovements';
  CREATE INDEX runtime_audit_order ON manna_runtime_records ((payload->'metadata'->>'orderId'), position) WHERE section = 'auditLogs';
  CREATE INDEX runtime_scan_actor ON manna_runtime_records ((payload->>'actorId'), position)
    WHERE section = 'stockMovements' AND payload->>'source' = 'BARCODE';
  CREATE INDEX runtime_receipt_deposit ON manna_runtime_records ((payload->>'depositMovementId')) WHERE section = 'cashReceipts';
  CREATE INDEX runtime_receipt_reference ON manna_runtime_records ((payload->>'reference'), (payload->>'method'))
    WHERE section = 'cashReceipts' AND payload->>'kind' IS DISTINCT FROM 'REFUND';
  ALTER TABLE app_state ADD CONSTRAINT split_core_has_no_record_arrays CHECK (NOT (data ?| ${sqlArray(splitSections)}));
`;

export async function inSplitSnapshot(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function splitCore(client, keys = null) {
  const { rows: [row] } = await client.query(keys
    ? `SELECT COALESCE((SELECT jsonb_object_agg(key, value) FROM jsonb_each(data) WHERE key = ANY($1::text[])), '{}') AS data
       FROM app_state WHERE id = 'main'`
    : "SELECT data FROM app_state WHERE id = 'main'", keys ? [keys] : []);
  if (!row) throw new Error('Split storage core is missing.');
  return row.data;
}

export async function splitMetadata(client) {
  const { rows: [row] } = await client.query(`SELECT s.xmin::text AS transaction_id, s.updated_at::text AS updated_at,
    r.generation, r.counters, r.promotion_boundaries
    FROM app_state s CROSS JOIN app_data_revisions r WHERE s.id = 'main' AND r.id = 'main'`);
  return row;
}

// Repository methods choose SQL predicates. Request values are bound parameters.
// Fixed section predicates let PostgreSQL use partial indexes.
export async function splitRecords(client, section, where = 'true', values = [], { limit = null, offset = 0, projection = 'payload' } = {}) {
  if (!sectionSet.has(section)) throw new Error('Unsupported split storage section.');
  const { rows } = await client.query(`SELECT position, ${projection} AS payload FROM manna_runtime_records
    WHERE section = ${sqlLiteral(section)} AND (${where}) ORDER BY position
    LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, limit, offset]);
  return rows;
}

const leanOrder = "payload - ARRAY['payments', 'cashReceipts', 'poAttachment', 'timeline', 'cancellationRequests']";
const dtfLines = `jsonb_path_query_array(payload,
  '$.items[*] ? (@.productId == $legacy || (@.dtfPackageId.type() == "string" && @.dtfPackageId != ""))',
  ${jsonLiteral({ legacy: LEGACY_DTF_SHIRT_ID })})`;
const scanProjection = `jsonb_build_object('id', payload->'id', 'status', payload->'status',
  'paymentConfirmed', payload->'paymentConfirmed', 'cancelledAt', payload->'cancelledAt',
  'canceledAt', payload->'canceledAt', 'cancelled', payload->'cancelled', 'canceled', payload->'canceled', 'items', ${dtfLines})`;

export async function splitPosOrders(client, view, orderId) {
  const target = 'record_id = $1';
  const include = view === 'bootstrap' ? `${target} OR pos_visible` : target;
  return (await splitRecords(client, 'orders', view === 'catalog' ? include : `${include} OR reserves_stock`,
    [orderId ?? null], { projection: `CASE WHEN ${include} THEN payload ELSE ${leanOrder} END` })).map(row => row.payload);
}

export async function splitShirtOrders(client) {
  return (await splitRecords(client, 'orders', `reserves_stock AND payload->>'paymentConfirmed' = 'true'
    AND payload->>'stockCommitted' IS DISTINCT FROM 'true' AND ${dtf}`, [], { projection: scanProjection })).map(row => row.payload);
}

export async function splitRepeatOrders(client, name) {
  const key = String(name || '').trim().toLocaleLowerCase('id');
  if (!key) return [];
  // PostgreSQL C-folding matches JS for ASCII. Keep Unicode candidates for
  // the existing JS name and phone comparison.
  return (await splitRecords(client, 'orders', `${foldedCustomerName} = $1
    OR octet_length(${orderCustomerName}) <> char_length(${orderCustomerName})`, [key])).map(row => row.payload);
}

export async function splitOrder(client, { id, invoice }) {
  const [result] = await splitRecords(client, 'orders', id !== undefined ? 'record_id = $1' : "invoice_code = $1 AND invoice_code <> ''",
    [id ?? invoice], { limit: 1 });
  return result?.payload;
}

export async function splitHasLegacyInvoices(client) {
  const { rows: [row] } = await client.query(`SELECT EXISTS (SELECT 1 FROM manna_runtime_records
    WHERE section = 'orders' AND invoice_code ~ '^MP-[0-9]{8}-[0-9]+$') AS found`);
  return row.found;
}

export async function splitReadState(client, keys = null, { orderId, shirtOrders, related = false } = {}) {
  const requested = keys ? keys.filter(key => sectionSet.has(key)) : splitSections;
  const state = await splitCore(client, keys?.filter(key => !sectionSet.has(key)));
  for (const section of requested) {
    if (section === 'orders' && shirtOrders) state.orders = await splitShirtOrders(client);
    else {
      const filter = orderId && section === 'orders' ? 'record_id = $1'
        : orderId && related && ['cashReceipts', 'goodsReturns', 'stockMovements', 'depositLedger'].includes(section) ? 'order_id = $1'
        : null;
      state[section] = (await splitRecords(client, section, filter ?? 'true', filter ? [orderId] : [])).map(row => row.payload);
    }
  }
  if (keys) for (const key of keys) if (!Object.hasOwn(state, key)) state[key] = null;
  return state;
}

export function relatedCustomerIds(core, ids) {
  const { roots } = customerRoots(core);
  const wanted = new Set(ids.filter(Boolean).map(id => roots.get(id) || id));
  const related = new Set(wanted);
  for (const [id, root] of roots) if (wanted.has(root)) related.add(id);
  return [...related];
}

export async function splitCustomerScope(client, { customerId, customerQuery, orders = true, receipts = true }) {
  const state = await splitCore(client, ['customers']);
  const { name, phone, strong, exactIdentifier } = customerQuery || {};
  const candidates = customerQuery
    ? matchingCustomers(state, name, phone, { strong, exactIdentifier }).map(customer => customer.id) : [customerId];
  const ids = relatedCustomerIds(state, candidates);
  const select = section => splitRecords(client, section, 'customer_id = ANY($1::text[])', [ids])
    .then(rows => rows.map(row => row.payload));
  state.orders = orders && ids.length ? (await splitRecords(client, 'orders',
    "customer_id = ANY($1::text[]) OR customer_id IS NULL OR customer_id = ''", [ids])).map(row => row.payload) : [];
  state.depositLedger = await select('depositLedger');
  const refunds = state.depositLedger.filter(row => row.kind === 'REFUND').map(row => row.id);
  state.cashReceipts = receipts && refunds.length ? (await splitRecords(client, 'cashReceipts',
    "payload->>'depositMovementId' = ANY($1::text[])", [refunds])).map(row => row.payload) : [];
  return state;
}

export async function splitReadBoard(client) {
  const core = await splitCore(client, ['pics', 'users', 'cancellationRevision']);
  const rows = await splitRecords(client, 'orders', 'board_visible', [], {
    // Resolved approvals still participate in the inbox. The board only needs
    // item details for orders in a production stage.
    projection: `(CASE WHEN ${statusIs([...PRODUCTION_STATUSES, 'MENUNGGU_PEMBAYARAN'])}
      THEN payload ELSE payload - 'items' END) - ARRAY['timeline', 'cashReceipts', 'poAttachment', 'payments']
      || CASE WHEN payload ? 'cancellationRequests' THEN jsonb_build_object('payments', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('type', payment->'type', 'taxWithheld', payment->'taxWithheld',
          'amount', payment->'amount')) FROM jsonb_array_elements(COALESCE(payload->'payments', '[]')) payment
      ), '[]')) ELSE '{}'::jsonb END`
  });
  return { ...core, cancellationRevision: core.cancellationRevision || 0, orders: rows.map(row => row.payload) };
}

export async function readSplitMutation(client, scope) {
  const state = await splitCore(client);
  const records = new Map();
  const load = async (section, where = 'true', values = [], options) => {
    const rows = await splitRecords(client, section, where, values, options);
    records.set(section, rows.map(row => ({ ...row, before: JSON.stringify(row.payload) })));
    state[section] = rows.map(row => row.payload);
  };
  if (!scope) {
    for (const section of splitSections) await load(section);
    return { state, records };
  }

  const { kind, orderId, requestId, creatorId, customerId, customerQuery, reference, method, reversalOf, reservations } = scope;
  const matchedCustomers = customerQuery ? relatedCustomerIds(state, matchingCustomers(state,
    String(customerQuery.customerName || ''), String(customerQuery.phone || ''), { strong: true })
    .map(customer => customer.id)) : [];
  for (const section of splitSections) state[section] = [];
  if (orderId || kind === 'create' || reservations || state.inventoryCycle?.status === 'ACTUAL_STOCK_SETUP') {
    await load('orders', `record_id = $1 OR
      ($2::boolean AND payload ? 'createRequestId' AND payload->'createRequestId' = $3::jsonb AND payload->>'createdById' = $4)
      OR ($5::boolean AND reserves_stock)
      OR ($6::boolean AND (customer_id = ANY($7::text[]) OR customer_id IS NULL OR customer_id = ''))`,
    [orderId ?? null, kind === 'create' && Boolean(requestId), JSON.stringify(requestId ?? null), creatorId ?? null,
      Boolean(reservations || state.inventoryCycle?.status === 'ACTUAL_STOCK_SETUP'), matchedCustomers.length > 0, matchedCustomers]);
  }
  if (kind === 'briefing') await load('orders', 'pos_visible OR reserves_stock');
  if (kind === 'material-delete') {
    await load('orders', `NOT ${statusIs(['SELESAI', 'DIAMBIL'])}`);
  }
  if (orderId || kind === 'stock' || kind === 'stock-scan') {
    await load('stockMovements', `order_id = $1 OR request_id = $2 OR record_id = $3 OR payload->>'reversalOf' = $3
      OR ($3::text IS NOT NULL AND payload->>'groupId' = (
        SELECT source.payload->>'groupId' FROM manna_runtime_records source
        WHERE section = 'stockMovements' AND record_id = $3 ORDER BY position LIMIT 1))`,
    [orderId ?? null, typeof requestId === 'string' ? requestId : null, reversalOf ?? null]);
  }
  if (kind === 'cancel' || kind === 'cancellation-request') {
    await load('auditLogs', "payload->'metadata'->>'orderId' = $1", [orderId]);
  }
  if (['payment', 'cancel', 'deposit', 'customer-profile'].includes(kind)) {
    const order = state.orders.find(row => row.id === orderId);
    await load('customerOperations', 'request_id = $1', [typeof requestId === 'string' ? requestId : null]);
    const ids = relatedCustomerIds(state, [order?.customerId, customerId,
      kind === 'customer-profile' ? state.customerOperations[0]?.result?.id : null]);
    await load('depositLedger', "customer_id = ANY($1::text[]) OR order_id = $2 OR record_id = $3 OR payload->>'reversalOf' = $3",
      [ids, orderId ?? null, reversalOf ?? null]);
    if (reference) await load('cashReceipts', `payload->>'reference' = $1 AND payload->>'method' = $2
      AND payload->>'kind' IS DISTINCT FROM 'REFUND'`, [reference, method ?? null]);
  }
  if (kind === 'return') await load('goodsReturns', 'order_id = $1', [orderId]);
  return { state, records };
}

export async function insertSplitRecords(client, section, entries) {
  if (!entries.length) return;
  await client.query(`INSERT INTO manna_runtime_records (section, position, payload)
    SELECT $1, position, payload FROM jsonb_to_recordset($2::jsonb) AS batch(position bigint, payload jsonb)`,
  [section, JSON.stringify(entries)]);
}

const append = new Set(['cashReceipts', 'depositLedger', 'customerOperations', 'goodsReturns']);
async function addAtEdge(client, section, payloads, atEnd) {
  if (!payloads.length) return;
  const { rows: [row] } = await client.query(`SELECT COALESCE(${atEnd ? 'max' : 'min'}(position), 0) AS edge
    FROM manna_runtime_records WHERE section = $1`, [section]);
  const start = BigInt(row.edge) + BigInt(atEnd ? 1 : -payloads.length);
  await insertSplitRecords(client, section, payloads.map((payload, index) => ({ position: String(start + BigInt(index)), payload })));
}

async function updateSection(client, section, rows, previous, scoped) {
  const positions = new Map(previous.map(row => [row.payload, row]));
  const retained = rows.filter(row => positions.has(row));
  const retainedSet = new Set(retained);
  const original = previous.filter(row => retainedSet.has(row.payload));
  const first = retained.length ? rows.indexOf(retained[0]) : 0;
  const last = retained.length ? rows.lastIndexOf(retained.at(-1)) + 1 : 0;
  const preserved = retained.every((row, i) => row === original[i]?.payload) && last - first === retained.length;
  if (scoped && (!preserved || retained.length !== previous.length)) {
    throw new Error('Split scoped mutation changed record membership or ordering outside its write strategy.');
  }
  if (!preserved) {
    // A full administrative compatibility transaction can rewrite its changed section.
    await client.query('DELETE FROM manna_runtime_records WHERE section = $1', [section]);
    for (let start = 0; start < rows.length; start += 128) {
      await insertSplitRecords(client, section, rows.slice(start, start + 128)
        .map((payload, index) => ({ position: start + index, payload })));
    }
    return;
  }
  const removed = previous.filter(row => !retainedSet.has(row.payload));
  if (removed.length) await client.query('DELETE FROM manna_runtime_records WHERE section = $1 AND position = ANY($2::bigint[])',
    [section, removed.map(row => row.position)]);
  const changed = retained.filter(row => JSON.stringify(row) !== positions.get(row).before);
  if (changed.length) {
    await client.query(`UPDATE manna_runtime_records r SET payload = changes.payload
      FROM jsonb_to_recordset($2::jsonb) AS changes(position bigint, payload jsonb)
      WHERE r.section = $1 AND r.position = changes.position`, [section,
      JSON.stringify(changed.map(payload => ({ position: positions.get(payload).position, payload })))]);
  }
  if (!retained.length) await addAtEdge(client, section, rows, append.has(section));
  else {
    await addAtEdge(client, section, rows.slice(0, first), false);
    await addAtEdge(client, section, rows.slice(last), true);
  }
}

export async function writeSplitRecords(client, records, patch, scoped) {
  for (const section of Object.keys(patch).filter(key => sectionSet.has(key))) {
    const previous = records.get(section) ?? [];
    if (section === 'auditLogs' && scoped) {
      const retained = new Set(previous.map(row => row.payload));
      const added = patch.auditLogs.filter(row => !retained.has(row));
      await addAtEdge(client, section, added, false);
      await client.query(`DELETE FROM manna_runtime_records WHERE section = 'auditLogs' AND position > (
        SELECT position FROM manna_runtime_records WHERE section = 'auditLogs' ORDER BY position OFFSET 1999 LIMIT 1)`);
    } else await updateSection(client, section, patch[section], previous, scoped);
  }
}

export const splitCorePatch = patch => Object.fromEntries(Object.entries(patch).filter(([key]) => !sectionSet.has(key)));


// ISO UTC rows use the date index. Keep legacy representations in the result
// so the existing JavaScript date rules still decide their inclusion.
const canonicalDate = "created_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'";
export async function splitDatedRecords(client, section, from, to) {
  return (await splitRecords(client, section, `
    ($1::text IS NULL OR created_at >= $1) AND ($2::text IS NULL OR created_at <= $2)
    OR NOT COALESCE(${canonicalDate}, false)`, [from ?? null, to ?? null])).map(row => row.payload);
}

export async function splitReportOrders(client, cutoff, project) {
  await client.query(`DECLARE manna_runtime_report NO SCROLL CURSOR FOR
    SELECT payload FROM manna_runtime_records WHERE section = 'orders'
      AND (created_at <= $1 OR NOT COALESCE(${canonicalDate}, false)) ORDER BY position`, [cutoff]);
  try {
    const orders = [];
    for (;;) {
      const { rows } = await client.query('FETCH FORWARD 64 FROM manna_runtime_report');
      for (const row of rows) orders.push(project(row.payload));
      if (rows.length < 64) return orders;
    }
  } finally {
    await client.query('CLOSE manna_runtime_report');
  }
}
