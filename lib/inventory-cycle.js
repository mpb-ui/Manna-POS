import { randomUUID } from 'node:crypto';
import { checksum } from './backups.js';
import { stockSources } from './physical-stock.js';
import { shirtReservations } from './dtf-stock.js';
import { cancelled } from '../public/order-rules.js';
import { normalizedStockUnit } from '../public/stock-methods.js';
import { preciseStockNumber, validScanQuantity } from '../public/stock-scan-rules.js';
import { ACTUAL_STOCK_SETUP, inventoryRowKey, TESTING_STOCK_BALANCE } from '../public/inventory-cycle.js';

export const cycleError = (message, code = 'INVENTORY_TRANSITION', status = 409) => Object.assign(new Error(message), { code, status });
export const assertStockWritable = state => {
  if (state.inventoryCycle?.status === ACTUAL_STOCK_SETUP) {
    throw cycleError('Mutasi stok biasa dijeda selama penghitungan Saldo Awal Operasional.', 'INVENTORY_STOCK_PAUSED');
  }
};

export const inventoryActions = {
  activate: { from: 'NORMAL', to: 'TESTING', target: TESTING_STOCK_BALANCE, type: 'TESTING_INITIAL_BALANCE' },
  reset: { from: 'TESTING', to: ACTUAL_STOCK_SETUP, target: 0, type: 'TESTING_RESET', phrase: 'RESET STOK SAJA' },
  live: { from: ACTUAL_STOCK_SETUP, to: 'LIVE' }
};

export function verifyScanDraft(state, draftId, sessionId, status, actor, now = Date.now()) {
  const cycle = state.inventoryCycle;
  if (!cycle && !sessionId) return;
  if (cycle?.id !== sessionId || cycle?.status !== status) throw cycleError('Periode stok berubah. Muat ulang Stock Scan.', 'INVENTORY_SCAN_PERIOD');
  if (!['TESTING', ACTUAL_STOCK_SETUP].includes(cycle.status)) return;
  const draft = cycle.scanDrafts?.[draftId];
  if (!draft || draft.actorId !== actor.id || draft.expiresAt <= now) throw cycleError('Sesi draft pemindai sudah berakhir. Scan ulang untuk melanjutkan.', 'INVENTORY_DRAFT');
}

export function inventoryCycleView(state) {
  const cycle = state.inventoryCycle || {};
  const { status = 'NORMAL', id = null, startedAt = null, plannedEndAt = null, resetAt = null, liveAt = null, skuCount = 0 } = cycle;
  const progress = status === ACTUAL_STOCK_SETUP ? { total: cycle.openingKeys.length, counted: Object.keys(cycle.counts).length } : null;
  const countedKeys = progress ? Object.keys(cycle.counts) : [];
  return { status, id, startedAt, plannedEndAt, resetAt, liveAt, skuCount, progress, countedKeys, openingKeys: progress ? cycle.openingKeys : [] };
}

export function inventoryCoverage(state) {
  const materials = new Map(state.materials.map(material => [material.id, material]));
  const products = new Map((state.products || []).map(product => [product.id, product]));
  const rows = [], excluded = [], blockers = [];
  const keys = new Map(), skus = new Map();
  for (const row of state.inventory) {
    const key = inventoryRowKey(row);
    keys.set(key, (keys.get(key) || 0) + 1);
    skus.set(row.sku, (skus.get(row.sku) || 0) + 1);
  }
  for (const row of state.inventory) {
    const key = inventoryRowKey(row);
    const material = materials.get(row.materialId);
    const entity = row.materialId ? material : products.get(row.productId);
    if (entity?.deletedAt || entity?.archivedAt) continue;
    const unit = normalizedStockUnit(row.unit);
    const duplicated = skus.get(row.sku) > 1 || keys.get(key) > 1;
    if (entity && !duplicated && row.stockMethod === 'ROLL' && (row.stockNeedsCount || material?.stockNeedsCount || material?.lfLegacyGroup && unit !== 'roll')) {
      excluded.push({ sku: row.sku, name: row.productName, unit: row.unit, balance: row.quantity });
      continue;
    }
    if (!entity || !key || !row.sku || row.materialId && row.productId || duplicated ||
        !unit || !['UNIT', 'ROLL'].includes(row.stockMethod) || !Number.isFinite(row.quantity) ||
        row.stockMethod === 'ROLL' && (unit !== 'roll' || !Number.isSafeInteger(row.quantity) || row.quantity < 0 ||
          !(row.rollWidthCm > 0) || material?.rollWidthCm !== row.rollWidthCm) ||
        material && (row.sku !== material.sku || material.stockMethod !== row.stockMethod || unit !== normalizedStockUnit(material.stockUnit || material.unit))) {
      blockers.push(`Periksa relasi, satuan, atau saldo SKU ${row.sku || row.productName || 'tanpa identitas'}.`);
      continue;
    }
    rows.push(row);
  }
  return { rows, materials, excluded, blockers };
}

function orderStockReview(state, rows, action) {
  const skuIndex = new Map(state.inventory.map(row => [row.sku, row]));
  const rowIndex = new Map(state.inventory.map(row => [inventoryRowKey(row), row]));
  const eligible = new Set(rows.map(inventoryRowKey));
  const recorded = new Set(state.stockMovements.filter(move => move.type === 'AUTO_USE' && move.orderId && move.itemId)
    .map(move => `${move.orderId}/${move.itemId}`));
  const requirements = new Map(), blockers = new Set();
  const summary = { open: 0, printing: 0, finishing: 0, committed: 0, uncommitted: 0, paidUncommitted: 0,
    returns: (state.goodsReturns || []).filter(row => row.createdAt >= state.inventoryCycle?.startedAt).length, reservations: 0 };
  for (const order of state.orders) {
    if (cancelled(order) || order.status === 'DIAMBIL') continue;
    summary.open++;
    if (order.status === 'CETAK' || order.items?.some(item => item.status === 'CETAK')) summary.printing++;
    if (order.status === 'FINISHING' || order.items?.some(item => item.status === 'FINISHING')) summary.finishing++;
    for (const item of order.items || []) {
      if (item.stockCommitted ?? order.stockCommitted) { summary.committed++; continue; }
      const sources = stockSources(item).filter(source => Number(source.units) > 0);
      if (!sources.length) continue;
      let deducts = false;
      for (const source of sources) {
        const row = source.materialId || source.productId ? rowIndex.get(inventoryRowKey(source)) : skuIndex.get(source.sku);
        if (row?.stockMethod === 'ROLL' || !row && !item.materials?.length && source.sku === `${item.productId}-unit` && item.stockTiming !== 'SALE') continue;
        deducts = true;
        const key = row && inventoryRowKey(row);
        if (!row || !eligible.has(key) || source.unit && normalizedStockUnit(source.unit) !== normalizedStockUnit(row.unit)) {
          if (order.paymentConfirmed) blockers.add(`${order.code || order.id} memiliki kebutuhan stok yang perlu diperiksa (${source.sku || source.materialId || source.productId}).`);
          continue;
        }
        if (order.paymentConfirmed) requirements.set(key, (requirements.get(key) || 0) + Number(source.units));
      }
      if (!deducts) continue;
      summary.uncommitted++;
      if (order.paymentConfirmed) summary.paidUncommitted++;
      if (recorded.has(`${order.id}/${item.itemId}`) || ['CETAK', 'FINISHING', 'SELESAI', 'DIAMBIL'].includes(item.status || order.status)) {
        blockers.add(`${order.code || order.id} sudah diproses tetapi status pemakaian stok perlu diperiksa.`);
      }
    }
  }
  const reservations = shirtReservations(state);
  summary.reservations = reservations.size;
  for (const [materialId, quantity] of reservations) {
    const key = `material:${materialId}`;
    if (!eligible.has(key)) blockers.add(`SKU reservasi DTF ${materialId} belum memiliki stok fisik yang siap.`);
    requirements.set(key, Math.max(quantity, requirements.get(key) || 0));
  }
  for (const [key, needed] of requirements) {
    const row = rowIndex.get(key);
    const available = action === 'activate' ? TESTING_STOCK_BALANCE : row?.quantity;
    if (action !== 'reset' && available < Number(needed.toFixed(4))) {
      blockers.add(`${row.sku} memerlukan ${Number(needed.toFixed(4))} ${row.unit} untuk pesanan aktif. Saldo tersedia ${available}.`);
    }
  }
  return { summary, blockers: [...blockers] };
}

export function inventoryPreview(state, action, timestamp) {
  const rule = inventoryActions[action];
  if (!rule) throw cycleError('Tindakan persediaan tidak dikenal.', 'INVENTORY_ACTION', 404);
  const cycle = inventoryCycleView(state);
  const coverage = inventoryCoverage(state);
  const { rows, excluded } = coverage;
  const orderReview = orderStockReview(state, rows, action);
  const blockers = [...coverage.blockers, ...orderReview.blockers];
  if (cycle.status !== rule.from) blockers.unshift('Status persediaan telah berubah. Muat ulang Stok Bahan.');
  if (!rows.length) blockers.push('Belum ada SKU stok fisik yang dapat diproses.');
  if (action === 'live') {
    const current = new Set(rows.map(inventoryRowKey));
    if (state.inventoryCycle?.openingKeys?.some(key => !current.has(key)) || current.size !== cycle.progress?.total) {
      blockers.push('Daftar SKU berubah selama penghitungan. Periksa kembali Stok Bahan.');
    }
    if (cycle.progress?.counted !== cycle.progress?.total) blockers.push('Selesaikan penghitungan seluruh SKU, termasuk yang saldo aktualnya kosong.');
    for (const row of rows) {
      const count = state.inventoryCycle?.counts?.[inventoryRowKey(row)];
      if (count && (count.balance !== row.quantity || row.materialId && coverage.materials.get(row.materialId)?.stock !== row.quantity)) {
        blockers.push(`Saldo ${row.sku} berbeda dari hasil penghitungan yang tercatat.`);
      }
    }
  }
  const drafts = Object.values(state.inventoryCycle?.scanDrafts || {}).filter(draft => draft.expiresAt > Date.parse(timestamp));
  if (drafts.length) blockers.push(`Ada ${drafts.length} draft Stock Scan yang perlu dituntaskan atau dibatalkan.`);
  const totals = { total: rows.length, roll: rows.filter(row => row.stockMethod === 'ROLL').length, retail: rows.filter(row => row.productId).length };
  totals.unit = totals.total - totals.roll;
  const sample = rows.slice(0, 8).map(row => ({ sku: row.sku, name: row.productName, unit: row.unit, before: row.quantity, after: rule.target ?? row.quantity }));
  const revision = checksum([action, cycle, rows.map(row => [inventoryRowKey(row), row.sku, row.unit, row.quantity, row.updatedAt]), excluded, orderReview, drafts, blockers]);
  return { cycle, totals, sample, excluded, blockers, orders: orderReview.summary, pendingScans: drafts, revision };
}

function inventoryAudit(state, actor, action, timestamp, metadata) {
  state.auditLogs.unshift({ id: randomUUID(), userId: actor.id, userName: actor.name, action, description: metadata.label, metadata, createdAt: timestamp });
}

export function setInventoryBalances(state, rows, materials, target, { type, period, actor, timestamp, reason, ...extra }) {
  const movements = rows.map(row => {
    const previousBalance = row.quantity;
    row.quantity = target;
    row.updatedAt = timestamp;
    const material = materials.get(row.materialId);
    if (material) material.stock = target;
    return { id: randomUUID(), type, source: extra.source || 'INVENTORY_CYCLE', sku: row.sku, productName: row.productName,
      category: row.category, materialId: row.materialId || null, productId: row.productId || null, unit: row.unit, stockMethod: row.stockMethod,
      previousBalance, change: Number((target - previousBalance).toFixed(4)), balance: target, reason, actor: actor.name, actorId: actor.id,
      inventoryPeriod: period, inventorySessionId: state.inventoryCycle.id, createdAt: timestamp, recordedAt: timestamp, ...extra };
  });
  state.stockMovements.unshift(...movements);
  return movements;
}

export function initialTestingBalances(state, previousKeys, actor, timestamp) {
  if (state.inventoryCycle?.status !== 'TESTING' || state.inventory.every(row => previousKeys.has(inventoryRowKey(row)))) return;
  const { rows, materials } = inventoryCoverage(state);
  const created = rows.filter(row => !previousKeys.has(inventoryRowKey(row)));
  setInventoryBalances(state, created, materials, TESTING_STOCK_BALANCE, { type: 'TESTING_INITIAL_BALANCE', period: 'TESTING',
    reason: 'Saldo awal SKU baru selama testing', actor, timestamp });
}

export function tagInventoryMovements(state, previousLength, actorId) {
  const cycle = state.inventoryCycle;
  if (!cycle || !['TESTING', 'LIVE'].includes(cycle.status)) return;
  for (let index = 0; index < state.stockMovements.length - previousLength; index++) {
    const move = state.stockMovements[index];
    move.inventoryPeriod ??= cycle.status === 'TESTING' ? 'TESTING' : 'OPERATIONAL';
    move.inventorySessionId ??= cycle.id;
    move.actorId ??= actorId;
    move.previousBalance ??= Number((move.balance - move.change).toFixed(4));
  }
}

export function inventoryProtectedFingerprint(state, { keys, newMovements = 0, newAudit = 0 }) {
  const { inventoryCycle, ...protectedData } = state;
  const materialIds = new Set(state.inventory.filter(row => keys.has(inventoryRowKey(row))).map(row => row.materialId).filter(Boolean));
  return checksum({ ...protectedData,
    inventory: state.inventory.map(row => {
      const { quantity, updatedAt, ...identity } = row;
      return keys.has(inventoryRowKey(row)) ? identity : row;
    }),
    materials: state.materials.map(material => {
      const { stock, ...identity } = material;
      return materialIds.has(material.id) ? identity : material;
    }),
    stockMovements: state.stockMovements.slice(newMovements), auditLogs: state.auditLogs.slice(newAudit)
  });
}

export function verifyInventoryOnly(before, state, { rows, movements = 0, audits = 0 }) {
  const keys = new Set(rows.map(inventoryRowKey));
  if (state.stockMovements.length !== before.stockMovements.length + movements || state.auditLogs.length !== before.auditLogs.length + audits ||
      inventoryProtectedFingerprint(before, { keys }) !== inventoryProtectedFingerprint(state, { keys, newMovements: movements, newAudit: audits })) {
    throw cycleError('Operasi dibatalkan karena perubahan di luar field saldo stok terdeteksi.', 'INVENTORY_INTEGRITY');
  }
}

export async function applyInventoryAction(state, action, payload, actor, timestamp, backup) {
  const rule = inventoryActions[action];
  const prior = state.inventoryCycle?.actions?.[action];
  if (prior?.requestId === payload.requestId && prior.actorId === actor.id) return { ...prior.result, replayed: true };
  const preview = inventoryPreview(state, action, timestamp);
  if (preview.blockers.length) throw cycleError(preview.blockers[0], 'INVENTORY_PREFLIGHT');
  if (preview.revision !== payload.revision) throw cycleError('Data stok berubah. Buka kembali pratinjau sebelum konfirmasi.', 'INVENTORY_PREVIEW_CHANGED');
  const before = structuredClone(state);
  const id = preview.cycle.id || randomUUID();
  const snapshot = await backup(`inventory-${action}-${id}`, before);
  const { rows, materials } = inventoryCoverage(state);
  const cycle = state.inventoryCycle ||= { id, startedAt: timestamp, plannedEndAt: new Date(Date.parse(timestamp) + 30 * 86400000).toISOString(), actions: {} };
  cycle.status = rule.to;
  if (action === 'reset') {
    cycle.resetAt = timestamp;
    cycle.openingKeys = rows.map(inventoryRowKey);
    cycle.counts = {};
    cycle.scanDrafts = {};
  } else if (action === 'live') cycle.liveAt = timestamp;
  cycle.skuCount = rows.length;
  const label = { activate: 'Aktivasi Inventory Testing Mode', reset: 'Finalisasi Stok Testing', live: 'Aktivasi Stok Operasional' }[action];
  const movements = rule.type ? setInventoryBalances(state, rows, materials, rule.target, {
    type: rule.type, period: action === 'reset' ? 'TRANSITION' : 'TESTING', actor, timestamp, reason: label
  }) : [];
  inventoryAudit(state, actor, rule.type || 'INVENTORY_GO_LIVE', timestamp, { label, sessionId: id, skuCount: rows.length,
    backup: snapshot?.reference || null, protectedDataChanges: 0, result: 'SUCCESS', requestId: payload.requestId });
  verifyInventoryOnly(before, state, { rows, movements: movements.length, audits: 1 });
  const result = { cycle: inventoryCycleView(state), skuCount: rows.length, backup: snapshot, protectedDataChanges: 0 };
  cycle.actions[action] = { actorId: actor.id, requestId: payload.requestId, result };
  return result;
}

export function openingStockRow(state, key) {
  const row = state.inventory.find(item => inventoryRowKey(item) === key);
  if (state.inventoryCycle?.status !== ACTUAL_STOCK_SETUP || !row || !state.inventoryCycle.openingKeys.includes(key)) {
    throw cycleError('SKU tidak termasuk dalam penghitungan Saldo Awal Operasional.', 'INVENTORY_OPENING_SKU');
  }
  return row;
}

export function openingStockView(state, key, barcode = '') {
  const row = openingStockRow(state, key);
  return { key, materialId: row.materialId || null, productId: row.productId || null, sku: row.sku, name: row.productName, category: row.category,
    unit: row.unit, stockMethod: row.stockMethod, rollWidthCm: row.rollWidthCm, balance: row.quantity, barcode,
    counted: Object.hasOwn(state.inventoryCycle.counts, key), version: checksum([state.inventoryCycle.id, key, row]) };
}

export function recordOpeningStock(state, items, { actor, staff, timestamp, requestId, note = '', correction = false, source, requestFingerprint }) {
  const cycle = state.inventoryCycle;
  const groupId = randomUUID();
  const before = structuredClone(state);
  const materials = new Map(state.materials.map(material => [material.id, material]));
  const rows = items.map(item => openingStockRow(state, item.key));
  const movements = items.map((item, index) => {
    const row = rows[index];
    const current = openingStockView(state, item.key);
    if (current.version !== item.version) throw cycleError(`Saldo ${row.productName} berubah. Buka kembali untuk melihat kondisi terbaru.`, 'INVENTORY_OPENING_CHANGED');
    if (current.counted !== correction) throw cycleError(current.counted ? `${row.productName} sudah dihitung. Gunakan koreksi saldo awal.` : `${row.productName} belum dihitung.`, 'INVENTORY_OPENING_CHANGED');
    if (item.quantity !== 0 && !validScanQuantity(item.quantity, row) || !Number.isSafeInteger(item.quantity) && !preciseStockNumber(item.quantity)) {
      throw cycleError(`Jumlah ${row.unit} tidak sesuai satuan stok.`, 'INVENTORY_OPENING_INPUT', 400);
    }
    const reason = correction ? note : 'Hasil penghitungan fisik saldo awal operasional';
    const type = correction ? 'OPERATIONAL_OPENING_CORRECTION' : 'OPERATIONAL_OPENING_BALANCE';
    const [move] = setInventoryBalances(state, [row], materials, item.quantity, { type, period: 'OPERATIONAL', actor, timestamp,
      reason, source, requestId, requestFingerprint, groupId, direction: 'OPENING', key: item.key, note, ...staff,
      reversalOf: cycle.counts[item.key]?.movementId || null });
    cycle.counts[item.key] = { movementId: move.id, balance: row.quantity, actorId: actor.id, countedAt: timestamp };
    return move;
  });
  inventoryAudit(state, actor, correction ? 'INVENTORY_OPENING_CORRECTION' : 'INVENTORY_OPENING_COUNT', timestamp,
    { label: correction ? 'Koreksi saldo awal operasional' : 'Penetapan saldo awal operasional', sessionId: cycle.id, groupId, requestId,
      skuCount: rows.length, protectedDataChanges: 0, ...staff });
  verifyInventoryOnly(before, state, { rows, movements: movements.length, audits: 1 });
  return { requestId, groupId, direction: 'OPENING', movements };
}
