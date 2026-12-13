import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonical } from './canonical-json.js';
import { publicUser } from './access.js';

import { REVISION_GROUPS } from '../public/data-revision-policy.js';
import { finishingDisplayOrder, finishingRecords, finishingType } from '../public/finishing-types.js';
import { homeFeaturedMember, productDisplayOrder } from '../public/product-display-order.js';
import { a3CategoryKind } from '../public/a3-selection.js';
import { designServiceAvailable } from '../public/product-design-service.js';
const backupTag = 'data-revisions-v1';
const fixedGroups = {
  catalogOptions: ['products', 'production'], productDisplayOrder: ['products'],
  finishings: ['finishings'], finishingDisplayOrder: ['finishings'], machines: ['production'], pics: ['production'],
  orders: ['orders'], cashReceipts: ['orders'], goodsReturns: ['orders'],
  cancellationRevision: ['cancellations'],
  inventory: ['inventory'], stockMovements: ['inventory'], inventoryCycle: ['inventory'],
  depositLedger: ['customers'], posBarcodeEnabled: ['products'],
  posBarcodeVersion: ['products'], stockScanBarcodes: ['inventory']
};

export function securityPrincipals(users) {
  return Object.fromEntries((users || []).filter(user => !user.deletedAt && user.active !== false)
    .map(user => [user.id, { ...publicUser(user), lastLoginAt: undefined, sessionVersion: Number(user.sessionVersion || 1) }]));
}

const pricingField = /^(price|priceTiers|unitPrice|wholesale|dtfWholesale|dtfSizeSurcharges|priceAdjustments)/i;
const productionField = /^(widths?|roll|sheetCalculator|sheetProfile|materialSources|minimum|purchaseMultiple|machineIds|saleUnit|priceBasis|stockTiming|finishingIds|production|productKind|sizeVariants|fixedSizeVariants|materialVariants|subVariants|choiceGroups|dtf)/i;
const metadataFields = new Set(['createdAt', 'updatedAt', 'stock', 'stockNeedsCount', 'internalCost', 'cost', 'baseCost', 'dtfShirtCosts']);
function classifyProductFields(previous, current, changes, group = 'products') {
  if (previous === current) return;
  if (Array.isArray(previous) && Array.isArray(current) && previous.length === current.length) {
    current.forEach((value, index) => classifyProductFields(previous[index], value, changes, group));
    return;
  }
  if (previous && current && typeof previous === 'object' && typeof current === 'object' && !Array.isArray(previous) && !Array.isArray(current)) {
    for (const key of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      if (metadataFields.has(key)) continue;
      if (key === 'designServiceEnabled' && designServiceAvailable(previous) === designServiceAvailable(current)) continue;
      let nextGroup = group;
      if (group === 'products' || group === 'production') {
        if (key === 'discount') nextGroup = 'promotions';
        else if (key !== 'priceBasis' && pricingField.test(key)) nextGroup = 'pricing';
        else if (productionField.test(key)) nextGroup = 'production';
      }
      classifyProductFields(previous[key], current[key], changes, nextGroup);
    }
    return;
  }
  if (!isDeepStrictEqual(previous, current)) changes.add(group);
}

function materialConfiguration(rows) {
  return (rows || []).map(({ stock, stockNeedsCount, updatedAt, ...configuration }) => configuration);
}

export function changedDataGroups(before, patch) {
  const changed = new Set(Object.keys(patch).flatMap(key => fixedGroups[key] || []));
  let principals;
  const previous = key => JSON.parse(before.get(key) ?? '[]');
  if (patch.homeCampaign) {
    const campaign = ({ revision, updatedAt, updatedById, ...content }) => content;
    if (!isDeepStrictEqual(campaign(previous('homeCampaign') || {}), campaign(patch.homeCampaign))) changed.add('promotions');
  }
  const priorProducts = patch.products ? previous('products') : [];
  if (patch.products && !isDeepStrictEqual(priorProducts, patch.products)) {
    const older = new Map(priorProducts.map(product => [product.id, product]));
    for (const product of patch.products) {
      const old = older.get(product.id);
      if (old) classifyProductFields(old, product, changed);
      else changed.add('products');
      older.delete(product.id);
    }
    if (older.size) changed.add('products');
  }
  if (patch.customers) {
    const fields = rows => rows.map(({ updatedAt, ...record }) => record);
    if (!isDeepStrictEqual(fields(previous('customers')), fields(patch.customers))) changed.add('customers');
  }
  if (patch.materials && !isDeepStrictEqual(materialConfiguration(previous('materials')), materialConfiguration(patch.materials))) changed.add('production');
  if (patch.users) {
    principals = securityPrincipals(patch.users);
    if (!isDeepStrictEqual(securityPrincipals(previous('users')), principals)) changed.add('permissions');
    else principals = undefined;
  }
  return { groups: [...changed], principals };
}

function promotionBoundaries(products) {
  return [...new Set((products || []).filter(p => p.active !== false && !p.deletedAt && p.discount?.enabled)
    .flatMap(p => [Date.parse(p.discount.startsAt), Date.parse(p.discount.endsAt) + 1]).filter(Number.isFinite))]
    .sort((a, b) => a - b);
}

export function newDataRevisions(state = {}) {
  return { generation: randomUUID(), counters: Object.fromEntries(REVISION_GROUPS.map(group => [group, 0])),
    principals: securityPrincipals(state.users), promotion_boundaries: promotionBoundaries(state.products) };
}

function nextMetadata(before, patch) {
  const change = changedDataGroups(before, patch);
  if (patch.products && change.groups.some(group => group === 'promotions' || group === 'products')) {
    change.boundaries = promotionBoundaries(patch.products);
  }
  return change;
}

export function advanceMemoryRevisions(meta, before, patch) {
  const { groups, principals, boundaries } = nextMetadata(before, patch);
  for (const group of groups) meta.counters[group] += 1;
  if (principals) meta.principals = principals;
  if (boundaries) meta.promotion_boundaries = boundaries;
}

export async function ensureDataRevisionStorage(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS app_data_revisions (
    id TEXT PRIMARY KEY, generation UUID NOT NULL, counters JSONB NOT NULL,
    principals JSONB NOT NULL, promotion_boundaries JSONB NOT NULL
  )`);
}

export async function initDataRevisions(client, state) {
  await ensureDataRevisionStorage(client);
  const { rows } = await client.query("SELECT generation FROM app_data_revisions WHERE id = 'main'");
  if (rows.length) return;
  const snapshot = JSON.stringify(state);
  await client.query("INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb) ON CONFLICT (tag) DO NOTHING", [backupTag, snapshot]);
  const backup = await client.query("SELECT data = $2::jsonb AS verified FROM app_state_backups WHERE tag = $1", [backupTag, snapshot]);
  if (!backup.rows[0]?.verified) throw new Error('Backup migrasi revisi data belum terverifikasi');
  const meta = newDataRevisions(state);
  await client.query(`INSERT INTO app_data_revisions (id, generation, counters, principals, promotion_boundaries)
    VALUES ('main', $1, $2::jsonb, $3::jsonb, $4::jsonb) ON CONFLICT (id) DO NOTHING`,
    [meta.generation, JSON.stringify(meta.counters), JSON.stringify(meta.principals), JSON.stringify(meta.promotion_boundaries)]);
}

function revisionUpdateSql(first) {
  return `UPDATE app_data_revisions SET
    counters = counters || (SELECT jsonb_object_agg(group_name, COALESCE((counters->>group_name)::bigint, 0) + 1)
      FROM unnest($${first}::text[]) AS group_name),
    principals = COALESCE($${first + 1}::jsonb, principals),
    promotion_boundaries = COALESCE($${first + 2}::jsonb, promotion_boundaries)
    WHERE id = 'main'`;
}

function revisionValues({ groups, principals, boundaries }) {
  return [groups, principals ? JSON.stringify(principals) : null, boundaries ? JSON.stringify(boundaries) : null];
}

export async function writeDataRevisions(client, change) {
  if (change.groups.length) await client.query(revisionUpdateSql(1), revisionValues(change));
}


export async function writeOperationalChanges(client, before, patch, additions, replacement) {
  const sections = Object.keys(additions);
  if (!Object.keys(patch).length && !sections.length && !replacement) return;
  const change = nextMetadata(before, patch);
  const groups = new Set(change.groups);
  if (replacement || additions.orders || additions.cashReceipts) groups.add('orders');
  if (additions.stockMovements) groups.add('inventory');
  // Keep history out of jsonb_object_agg and the intermediate patch merges.
  // The existing row lock covers this single UPDATE and the revision write.
  // Replacement has precedence over a prepend, as in the original rightmost patch.
  const { orders, ...other } = additions;
  const smallPatch = `$1::jsonb || COALESCE((
    SELECT jsonb_object_agg(key, CASE
      WHEN key = 'auditLogs' THEN jsonb_path_query_array(value || COALESCE(data->key, '[]'::jsonb), '$[0 to 1999]')
      WHEN key IN ('customerOperations', 'cashReceipts') THEN COALESCE(data->key, '[]'::jsonb) || value
      ELSE value || COALESCE(data->key, '[]'::jsonb)
    END) FROM jsonb_each($2::jsonb)
  ), '{}'::jsonb)`;
  const params = [JSON.stringify(patch), JSON.stringify(other)];
  let expression = `data || (${smallPatch})`;
  if (replacement || orders) {
    const history = replacement
      ? "jsonb_set(data->'orders', ARRAY[$4::text], $3::jsonb, false)"
      : "$3::jsonb || COALESCE(data->'orders', '[]'::jsonb)";
    params.push(JSON.stringify(replacement ? replacement.order : orders));
    if (replacement) params.push(replacement.position);
    expression = `jsonb_set((data - 'orders') || (${smallPatch}), '{orders}', ${history}, true)`;
  }
  await client.query(`UPDATE app_state SET data = ${expression}, updated_at = NOW() WHERE id = 'main'`, params);
  await writeDataRevisions(client, { ...change, groups: [...groups] });
}

export async function writePatchWithRevisions(client, before, patch, storedPatch = patch) {
  if (!Object.keys(patch).length) return;
  const change = nextMetadata(before, patch);
  if (!Object.keys(storedPatch).length) return writeDataRevisions(client, change);
  const update = "UPDATE app_state SET data = data || $1::jsonb, updated_at = NOW() WHERE id = 'main'";
  // The data-modifying CTE bumps compact metadata on the same roundtrip.
  if (change.groups.length) {
    await client.query(`WITH revisions AS (${revisionUpdateSql(2)}) ${update}`, [JSON.stringify(storedPatch), ...revisionValues(change)]);
  } else await client.query(update, [JSON.stringify(storedPatch)]);
}

export function revisionMetadata(row, groups, appVersion, now = Date.now()) {
  const counters = Object.fromEntries(groups.map(group => [group, row.counters[group] || 0]));
  const promoPhase = groups.includes('promotions') ? (row.promotion_boundaries || []).filter(boundary => boundary <= now).length : undefined;
  return { generation: row.generation, counters, promoPhase, appVersion };
}

export function recordVersion(value) {
  return createHash('sha256').update(canonical(value)).digest('base64url');
}

const editable = new Set(['products', 'materials', 'finishings', 'machines', 'pics', 'catalogOptions', 'homeCampaign']);
export function editableRecord(path, { originalFinishingCode } = {}) {
  const [collection, rawId] = path.replace(/^\/(api\/)?/, '').split('/');
  if (!editable.has(collection)) return null;
  if (collection === 'homeCampaign') return { collection };
  if (!rawId || collection === 'catalogOptions') return null;
  try {
    const id = decodeURIComponent(rawId);
    const selector = { collection, id };
    if (collection === 'finishings' && id !== 'display-order' && typeof originalFinishingCode === 'string') selector.code = originalFinishingCode;
    return selector;
  } catch { return null; }
}

export function editableVersion(state, { collection, id, code }) {
  if (collection === 'products' && id === 'display-order') {
    const saved = state.productDisplayOrder || {};
    const manualA3 = Object.keys(saved).filter(key => a3CategoryKind(key) && Array.isArray(saved[key]) && saved[key].length).sort();
    const products = state.products || [];
    const homeMembers = products.filter(homeFeaturedMember).map(product => product.id);
    return recordVersion({ order: productDisplayOrder(products, state.catalogOptions, saved), manualA3, homeMembers });
  }
  if (collection === 'finishings' && id === 'display-order') {
    const finishings = (state.finishings || []).filter(item => !item.deletedAt)
      .map(item => ({ ...item, type: finishingType(item) }));
    return recordVersion({ finishings, order: finishingDisplayOrder(finishings, state.finishingDisplayOrder) });
  }
  if (collection === 'finishings' && id) {
    const matches = finishingRecords(state.finishings || [], { id, code });
    if (matches.length !== 1) return null;
    const [row] = matches;
    return recordVersion({ ...row, type: finishingType(row) });
  }
  const row = id ? state[collection]?.find(item => item.id === id) : state[collection];
  if (!row) return null;
  const [version] = collection === 'materials' ? materialConfiguration([row]) : [row];
  return recordVersion(version);
}

export function assertEditableVersion(state, edit) {
  if (!edit || edit.expected === editableVersion(state, edit)) return;
  throw Object.assign(new Error('Data ini telah diperbarui oleh pengguna lain. Periksa perubahan sebelum menyimpan.'), { status: 409, code: 'STALE_MASTER_DATA' });
}
