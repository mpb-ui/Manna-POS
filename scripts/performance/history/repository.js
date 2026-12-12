import { performance } from 'node:perf_hooks';
import { ACTIVE_PRODUCTION_STATUSES, PRODUCTION_STATUSES } from '../../../public/item-workflow.js';
import { LEGACY_DTF_SHIRT_ID } from '../../../public/dtf-variants.js';
import { changedDataGroups, writeDataRevisions, writeOperationalChanges } from '../../../lib/data-revisions.js';
import { projectBoardProjection, readLedgerForCustomers, readOperationalWriteState } from '../../../lib/operational-state.js';
import { PosSnapshotCache, posCatalogKeys, readPosVersion, readProjectedPosState } from '../../../lib/pos-state.js';
import { appendSections, insertRows, lockCore, rowFor, transaction } from './database.js';

const posKeys = [...new Set([...posCatalogKeys, 'inventory', 'catalogVersion', 'lfRollWidthVersion',
  'a3CategorySplitVersion', 'a3QuickPicksVersion', 'stockSchemaVersion', 'dtfMerchandiseVersion', 'invoiceNumberVersion'])];
const quoteKeys = posKeys.filter(key => !posCatalogKeys.includes(key) ||
  ['products', 'materials', 'finishings', 'catalogOptions', 'pics'].includes(key));
const jsonOrders = `app_state CROSS JOIN LATERAL jsonb_array_elements(data->'orders') WITH ORDINALITY AS o(entry, position)`;
const splitOrders = 'perf_history.records';
const demoReportSql = `COUNT(*)::int AS orders, COALESCE(sum((entry->>'total')::numeric),0)::text AS total,
  COALESCE(sum((entry->>'paidAmount')::numeric),0)::text AS paid`;

export class Repository {
  constructor(pool, layout) {
    if (!['A', 'B'].includes(layout)) throw new Error('Unknown experimental layout');
    this.pool = pool;
    this.layout = layout;
    this.split = layout === 'B';
    this.cache = new PosSnapshotCache();
    this.cacheReads = 0;
    this.cacheFills = 0;
  }

  async pos(view, orderId) {
    const load = async () => {
      this.cacheFills++;
      if (!this.split) return readProjectedPosState(this.pool, view, orderId);
      const { rows: [row] } = await this.pool.query(`
        SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(s.data) WHERE key=ANY($1)) ||
          jsonb_build_object('orders', (
            SELECT COALESCE(jsonb_agg(CASE WHEN requested OR visible THEN payload
              ELSE payload - ARRAY['payments','cashReceipts','poAttachment','timeline','cancellationRequests'] END
              ORDER BY position), '[]'::jsonb)
            FROM perf_history.records CROSS JOIN LATERAL (
              SELECT identity=$2::text AS requested, $3 AND pos_visible AS visible
            ) scope
            WHERE section='orders' AND (requested OR visible OR (
              reserves AND ((payload->>'status')=ANY($4) OR jsonb_path_exists(payload,
                '$.items[*] ? (@.productId == $legacy || (@.dtfPackageId.type() == "string" && @.dtfPackageId != ""))',
                jsonb_build_object('legacy',$5::text)))
            ))
          )) AS data, generation, counters, promotion_boundaries, s.xmin::text AS transaction_id, s.updated_at::text AS updated_at
        FROM app_state s CROSS JOIN app_data_revisions r WHERE s.id='main' AND r.id='main'
      `, [view === 'bootstrap' ? posKeys : quoteKeys, orderId ?? null, view === 'bootstrap',
        ACTIVE_PRODUCTION_STATUSES, LEGACY_DTF_SHIRT_ID]);
      const { data, transaction_id, updated_at, ...meta } = row;
      return { data, meta, version: JSON.stringify([transaction_id, updated_at, meta]) };
    };
    if (orderId) return load();
    this.cacheReads++;
    return this.cache.read(view, () => readPosVersion(this.pool), load);
  }

  async invoice(code, explain = false) {
    const sql = this.split ? `SELECT payload AS entry FROM ${splitOrders} WHERE section='orders' AND invoice=$1` :
      `SELECT entry FROM ${jsonOrders} WHERE id='main' AND entry->>'code'=$1 LIMIT 1`;
    const select = explain ? 'EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ' + sql : sql;
    const { rows: [row] } = await this.pool.query(select, [code]);
    return explain ? row?.['QUERY PLAN'] : row?.entry;
  }

  async customer(id) {
    const { rows: [row] } = await this.pool.query(`SELECT value FROM app_state,
      jsonb_array_elements(data->'customers') value WHERE id='main' AND value->>'id'=$1 LIMIT 1`, [id]);
    return row?.value;
  }

  async history(customerIds, start, end, limit = 25) {
    const sql = this.split ? `SELECT payload AS entry FROM ${splitOrders} WHERE section='orders' AND customer_id=ANY($1)
      AND created_at >= $2 AND created_at < $3 ORDER BY created_at DESC, position LIMIT $4` :
      `SELECT entry FROM ${jsonOrders} WHERE id='main' AND (entry->>'customerId')=ANY($1)
      AND (entry->>'createdAt')::timestamptz >= $2 AND (entry->>'createdAt')::timestamptz < $3
      ORDER BY (entry->>'createdAt')::timestamptz DESC, position LIMIT $4`;
    return (await this.pool.query(sql, [customerIds, start, end, limit])).rows.map(row => row.entry);
  }

  async report(start, end) {
    const from = this.split ? `(SELECT payload AS entry FROM ${splitOrders} WHERE section='orders' AND created_at >= $1 AND created_at < $2)` :
      `(SELECT entry FROM ${jsonOrders} WHERE id='main' AND (entry->>'createdAt')::timestamptz >= $1 AND (entry->>'createdAt')::timestamptz < $2)`;
    return (await this.pool.query(`SELECT ${demoReportSql} FROM ${from} filtered`, [start, end])).rows[0];
  }

  async board() {
    const data = this.split ? `(SELECT jsonb_build_object('orders', COALESCE(jsonb_agg(payload ORDER BY position),'[]'::jsonb)) AS data
      FROM perf_history.records WHERE section='orders' AND (payload ? 'cancellationRequests' OR
        payload->>'status'=ANY($1::text[]) OR payload->>'status'='MENUNGGU_PEMBAYARAN')) board_data` : 'app_state';
    const { rows: [row] } = await this.pool.query(`SELECT ${projectBoardProjection} AS orders FROM ${data}
      ${this.split ? '' : "WHERE id='main'"}`, [PRODUCTION_STATUSES]);
    return row.orders;
  }

  async ledger(client, ids) {
    if (!this.split) return readLedgerForCustomers(client, ids);
    const { rows } = await client.query(`SELECT payload FROM ${splitOrders}
      WHERE section='depositLedger' AND customer_id=ANY($1) ORDER BY position`, [ids]);
    return rows.map(row => row.payload);
  }

  async operation(client, requestId) {
    const sql = this.split ? `SELECT payload AS entry FROM ${splitOrders} WHERE section='customerOperations' AND identity=$1` :
      `SELECT entry FROM app_state, jsonb_array_elements(data->'customerOperations') AS entry
      WHERE id='main' AND entry->>'requestId'=$1 LIMIT 1`;
    return (await client.query(sql, [requestId])).rows[0]?.entry;
  }

  async change({ orderId = null, keys = [], shared = true, beforeCommit, timeoutMs = 20000 }, mutate) {
    let lockMs = 0;
    const result = await transaction(this.pool, async client => {
      if (this.split) {
        const { rows: [row] } = await client.query('SELECT layout FROM perf_history.migration WHERE singleton FOR KEY SHARE');
        if (row?.layout !== 'split') throw new Error('Split layout is fenced');
      }
      let locked = performance.now();
      if (!this.split || shared) await lockCore(client);
      lockMs += performance.now() - locked;
      let state, target;
      if (this.split) {
        locked = performance.now();
        if (orderId) target = (await client.query(`SELECT position, payload AS "order" FROM ${splitOrders}
          WHERE section='orders' AND identity=$1 FOR UPDATE`, [orderId])).rows[0];
        lockMs += performance.now() - locked;
        state = keys.length ? (await client.query(`SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(data)
          WHERE key=ANY($1)) AS state FROM app_state WHERE id='main'`, [keys])).rows[0].state ?? {} : {};
      } else {
        const source = await readOperationalWriteState(client, keys, { orderId });
        state = source.state ?? {};
        [target] = source.orders;
      }
      const before = new Map(Object.entries(state).map(([key, value]) => [key, JSON.stringify(value)]));
      const identity = target && [target.order.id, target.order.code, target.order.createdAt];
      const { patch = {}, additions = {}, replacement = false, value } = await mutate(state, target?.order, client);
      if (replacement && !target) throw new Error('Unknown order');
      if (replacement && identity.some((value, index) => value !== [target.order.id, target.order.code, target.order.createdAt][index])) {
        throw new Error('Order identity changed');
      }
      if (replacement && additions.orders) throw new Error('Use one order transition per experiment transaction');
      if (Object.keys(patch).some(key => !['nextOrderNumber', 'inventory', ...(this.split ? [] : ['depositLedger'])].includes(key))) {
        throw new Error('Unsupported experimental patch');
      }
      if (!shared && (Object.keys(patch).length || Object.keys(additions).some(key => key !== 'activities'))) {
        throw new Error('Shared-domain updates require the core lock');
      }
      if (this.split) await this.writeSplit(client, before, patch, additions, replacement ? target : null);
      else await writeOperationalChanges(client, before, patch, additions, replacement ? target : null);
      await beforeCommit?.(client);
      return value;
    }, { timeoutMs });
    return { result, lockMs };
  }

  async writeSplit(client, before, patch, additions, replacement) {
    if (Object.keys(patch).length) await client.query("UPDATE app_state SET data=data || $1::jsonb,updated_at=NOW() WHERE id='main'", [JSON.stringify(patch)]);
    if (replacement) {
      const row = rowFor('orders', replacement.position, replacement.order);
      await client.query(`UPDATE ${splitOrders} SET payload=$2, created_at=$3, operational=$4
        WHERE section='orders' AND position=$1`, [row.position, JSON.stringify(row.payload), row.created_at, row.operational]);
    }
    for (const [section, values] of Object.entries(additions)) {
      if (!values.length) continue;
      let positions;
      if (appendSections.has(section)) {
        const { rows: [row] } = await client.query(`SELECT COALESCE(max(position),0) AS tail FROM ${splitOrders} WHERE section=$1`, [section]);
        positions = values.map((_, index) => String(BigInt(row.tail) + BigInt(index + 1)));
      } else {
        // Reserve positions in order. Sequence gaps after rollback are harmless.
        const { rows } = await client.query("SELECT -nextval('perf_history.prepend') AS position FROM generate_series(1,$1)", [values.length]);
        positions = rows.map(row => row.position).reverse();
      }
      await insertRows(client, values.map((value, index) => rowFor(section, positions[index], value)));
    }
    const groups = new Set(changedDataGroups(before, patch).groups);
    if (replacement || additions.orders?.length || additions.cashReceipts?.length) groups.add('orders');
    if (additions.stockMovements?.length) groups.add('inventory');
    if (additions.depositLedger?.length) groups.add('customers');
    await writeDataRevisions(client, { groups: [...groups] });
  }
}
