import { checksum, verifySnapshot } from './backups.js';
import { inventoryBarcodeMappings, lookupBarcode } from './pos-barcode-store.js';
import { publicUser } from './access.js';
import { scanStaff } from './stock-scan.js';
import { stockScanEntity } from './stock-scan-barcodes.js';
import { barcodeText, upcEanEquivalent } from '../public/pos-barcode-rules.js';
import { MATERIAL_SCAN_CODE, MAX_SCAN_ITEMS, stockScanAccess } from '../public/stock-scan-rules.js';
import { ACTUAL_STOCK_SETUP } from '../public/inventory-cycle.js';
import { applyInventoryAction, cycleError, inventoryActions, inventoryCycleView, inventoryPreview,
  openingStockView, recordOpeningStock, verifyScanDraft } from './inventory-cycle.js';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const revision = /^[a-f0-9]{64}$/;
const stockKey = /^(material|product):[A-Za-z0-9_-]{1,160}$/;
const timestamp = () => new Date().toISOString();
const owner = user => {
  if (user?.role !== 'OWNER') throw cycleError('Pengaturan ini hanya dapat dijalankan Owner.', 'INVENTORY_OWNER', 403);
};
const scanner = user => {
  if (!stockScanAccess(publicUser(user)).scan) throw cycleError('Akun belum memiliki izin Stock Scan.', 'INVENTORY_ACCESS', 403);
};

function validAction(action) {
  if (!Object.hasOwn(inventoryActions, action)) throw cycleError('Tindakan persediaan tidak dikenal.', 'INVENTORY_ACTION', 404);
  return inventoryActions[action];
}

async function saveInventoryBackup(state, client, reference) {
  const snapshot = { ...state, posBarcodeRegistry: await inventoryBarcodeMappings(state, client) };
  const digest = checksum(snapshot);
  verifySnapshot(snapshot, digest);
  if (!client) return { reference, verified: true, durable: false, digest };
  const json = JSON.stringify(snapshot);
  await client.query('INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb)', [reference, json]);
  const { rows: [row] } = await client.query('SELECT data = $2::jsonb AS verified FROM app_state_backups WHERE tag = $1', [reference, json]);
  if (!row?.verified) throw cycleError('Backup stok gagal diverifikasi. Saldo belum diubah.', 'INVENTORY_BACKUP', 503);
  return { reference, verified: true, durable: true, digest };
}

export function changeScanDraft(state, { id, sessionId, status, release, actor, expiresAt }, now = Date.now()) {
  if (!uuid.test(id || '')) throw cycleError('Identitas draft Stock Scan tidak valid.', 'INVENTORY_DRAFT', 400);
  const cycle = state.inventoryCycle;
  if (release) {
    if (cycle?.scanDrafts?.[id]?.actorId === actor.id) delete cycle.scanDrafts[id];
    return;
  }
  if (!['TESTING', ACTUAL_STOCK_SETUP].includes(cycle?.status)) return;
  if (cycle.id !== sessionId || cycle.status !== status) throw cycleError('Periode stok berubah. Muat ulang Stock Scan.', 'INVENTORY_SCAN_PERIOD');
  const drafts = cycle.scanDrafts ||= {};
  for (const [key, draft] of Object.entries(drafts)) if (draft.expiresAt <= now) delete drafts[key];
  if (drafts[id]?.actorId === actor.id) return;
  if (drafts[id] || Object.keys(drafts).length >= 100) throw cycleError('Terlalu banyak draft pemindai terbuka.', 'INVENTORY_DRAFT');
  drafts[id] = { actorId: actor.id, actorName: actor.name, createdAt: new Date(now).toISOString(), expiresAt };
}

function openingInput(body) {
  const { requestId, draftId, sessionId, items, staffBarcode } = body || {};
  if (!uuid.test(requestId || '') || !uuid.test(draftId || '') || !uuid.test(sessionId || '') ||
      typeof staffBarcode !== 'string' || !Array.isArray(items) || !items.length || items.length > MAX_SCAN_ITEMS) {
    throw cycleError('Scan barcode staff dan masukkan 1–50 SKU untuk Saldo Awal Operasional.', 'INVENTORY_OPENING_INPUT', 400);
  }
  const keys = new Set();
  const entries = items.map(item => {
    const { key, quantity, version, barcode } = item || {};
    if (typeof key !== 'string' || !stockKey.test(key) || keys.has(key) || !revision.test(version || '') ||
        !barcodeText(barcode) || typeof quantity !== 'number' || quantity < 0 || !Number.isFinite(quantity)) {
      throw cycleError('SKU, barcode, atau jumlah saldo awal tidak valid.', 'INVENTORY_OPENING_INPUT', 400);
    }
    keys.add(key);
    return { key, quantity, version, barcode };
  }).sort((a, b) => a.key.localeCompare(b.key));
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (note.length > 250) throw cycleError('Catatan maksimal 250 karakter.', 'INVENTORY_OPENING_INPUT', 400);
  return { requestId, draftId, sessionId, items: entries, staffBarcode, note };
}

function openingReplay(state, requestId, actor, fingerprint) {
  const saved = state.stockMovements.filter(move => move.requestId === requestId &&
    ['OPERATIONAL_OPENING_BALANCE', 'OPERATIONAL_OPENING_CORRECTION'].includes(move.type));
  if (!saved.length) return null;
  if (saved[0].actorId !== actor.id || saved[0].requestFingerprint !== fingerprint) {
    throw cycleError('ID transaksi sudah dipakai untuk penghitungan lain.', 'INVENTORY_REQUEST_REUSED');
  }
  return { direction: 'OPENING', requestId, groupId: saved[0].groupId, movements: saved.map(openingMovement), replayed: true };
}

function openingMovement({ requestFingerprint, ...move }) { return move; }

async function openingKey(state, code, findProductMapping) {
  if (MATERIAL_SCAN_CODE.test(code)) return stockScanEntity(state, code);
  const mapping = await findProductMapping(code, upcEanEquivalent(code));
  return mapping ? `product:${mapping.productId}` : null;
}

export function registerInventoryCycle(app, { store, security, scanStaffRows }) {
  const route = (method, path, authorize, handler) => app[method](path, async (req, res, next) => {
    try { authorize(req.user); res.json(await handler(req)); }
    catch (error) { next(error); }
  });
  const mutate = (req, authorize, handler, options = { rawInventory: true }) => store.mutate((state, client) => {
    const actor = state.users.find(user => user.id === req.user.id);
    authorize(actor);
    return handler(state, actor, client);
  }, options);
  const base = '/api/stock/inventory-cycle';

  route('get', `${base}/preview/:action`, owner, async req => {
    validAction(req.params.action);
    return { ...inventoryPreview(await store.readRawInventoryState(), req.params.action, timestamp()), durableBackup: Boolean(store.pool) };
  });
  route('post', `${base}/transition/:action`, owner, async req => {
    const { action } = req.params;
    const rule = validAction(action);
    const { requestId, revision: fingerprint, phrase, pin } = req.body || {};
    if (typeof requestId !== 'string' || !uuid.test(requestId) || typeof fingerprint !== 'string' || !revision.test(fingerprint) || rule.phrase && phrase !== rule.phrase) {
      throw cycleError('Lengkapi konfirmasi berdasarkan pratinjau terbaru.', 'INVENTORY_CONFIRM', 400);
    }
    await security.reauthenticate(req, pin);
    return mutate(req, owner, async (state, actor, client) => {
      const result = await applyInventoryAction(state, action, { requestId, revision: fingerprint }, actor, timestamp(),
        (reference, snapshot) => saveInventoryBackup(snapshot, client, reference));
      return result;
    });
  });

  route('get', `${base}/opening/:key`, owner, async req => openingStockView(await store.readStockScanCatalog(), req.params.key));
  route('post', `${base}/opening/:key`, owner, req => {
    const { key } = req.params;
    const { requestId, version, quantity, correction, reason } = req.body || {};
    if (!stockKey.test(key) || !uuid.test(requestId || '') || !revision.test(version || '') || typeof quantity !== 'number' ||
        !Number.isFinite(quantity) || quantity < 0 || reason !== undefined && (typeof reason !== 'string' || reason.length > 250) || correction && !reason?.trim()) {
      throw cycleError('Isi jumlah hitung fisik dan alasan jika melakukan koreksi.', 'INVENTORY_OPENING_INPUT', 400);
    }
    const fingerprint = checksum([key, version, quantity, correction === true, reason]);
    return mutate(req, owner, (state, actor) => {
      const prior = openingReplay(state, requestId, actor, fingerprint);
      if (prior) return prior;
      const result = recordOpeningStock(state, [{ key, version, quantity }], { actor, requestId, timestamp: timestamp(),
        correction: correction === true, source: 'OPENING_MANUAL', note: reason?.trim(), requestFingerprint: fingerprint });
      return { ...result, movements: result.movements.map(openingMovement) };
    }, { rawInventory: true, scope: { kind: 'stock', requestId } });
  });

  route('get', '/api/stock/scan/inventory-cycle', scanner, async () => {
    const { countedKeys, openingKeys, ...cycle } = inventoryCycleView({ inventoryCycle: await store.readInventoryCycle() });
    return cycle;
  });
  route('post', '/api/stock/scan/draft', scanner, req => mutate(req, scanner, (state, actor) => {
    changeScanDraft(state, { ...req.body, actor, expiresAt: req.security.row.expiresAt });
    return { ok: true };
  }, { stockScan: true, checkStockReservations: false, scope: { kind: 'scan-draft' } }));
  route('get', '/api/stock/scan/opening/:barcode', scanner, async req => {
    const code = barcodeText(req.params.barcode);
    const state = await store.readStockScanCatalog();
    if (!code || state.inventoryCycle?.status !== ACTUAL_STOCK_SETUP) throw cycleError('Saldo Awal Operasional belum tersedia.', 'INVENTORY_SCAN_PERIOD');
    const key = await openingKey(state, code, async (value, related) => (await lookupBarcode(store, value, related)).mapping);
    return { material: openingStockView(state, key, code) };
  });
  route('post', '/api/stock/scan/opening', scanner, req => {
    const payload = openingInput(req.body);
    const fingerprint = checksum(payload);
    return mutate(req, scanner, async (state, actor, client) => {
      const prior = openingReplay(state, payload.requestId, actor, fingerprint);
      if (prior) return prior;
      verifyScanDraft(state, payload.draftId, payload.sessionId, ACTUAL_STOCK_SETUP, actor);
      const person = scanStaff(scanStaffRows(state), payload.staffBarcode);
      const staff = { staffId: person.id, staffName: person.name, staffRole: person.role || null };
      const mappings = payload.items.some(item => item.key.startsWith('product:')) ? await inventoryBarcodeMappings(state, client) : [];
      for (const item of payload.items) {
        const key = await openingKey(state, item.barcode, (code, equivalent) => mappings.find(row => row.code === code) || mappings.find(row => row.code === equivalent));
        if (key !== item.key) throw cycleError('Barcode tidak sesuai SKU yang dihitung.', 'INVENTORY_OPENING_CHANGED');
      }
      const result = recordOpeningStock(state, payload.items, { actor, staff, timestamp: timestamp(), requestId: payload.requestId,
        source: 'OPENING_BARCODE', note: payload.note, requestFingerprint: fingerprint });
      return { ...result, movements: result.movements.map(openingMovement) };
    }, { rawInventory: true, scope: { kind: 'stock', requestId: payload.requestId } });
  });
}
