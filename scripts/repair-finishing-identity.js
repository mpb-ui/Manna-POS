import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { writePatchWithRevisions } from '../lib/data-revisions.js';
import { newFinishingId } from '../lib/finishing-identity.js';
import { finishingType } from '../public/finishing-types.js';

function validateMapping(mapping) {
  const { sharedId, retainedCode, reassignedCode, expectedLinkedProducts } = mapping || {};
  if (typeof sharedId !== 'string' || !/^fin-[a-z0-9-]{1,100}$/.test(sharedId) ||
      ![retainedCode, reassignedCode].every(code => typeof code === 'string' && code.trim()) ||
      retainedCode === reassignedCode || !Number.isSafeInteger(expectedLinkedProducts) || expectedLinkedProducts < 0) {
    throw new Error('Masukkan pemetaan hasil audit dengan ID, dua kode berbeda, dan jumlah produk terkait.');
  }
  return { sharedId, retainedCode, reassignedCode, expectedLinkedProducts };
}

function containsId(value, id) {
  if (value === id) return true;
  return Boolean(value && typeof value === 'object' && Object.values(value).some(child => containsId(child, id)));
}

function reviewMapping(state, { sharedId, retainedCode, reassignedCode, expectedLinkedProducts }) {
  const { finishings, products, finishingDisplayOrder } = state;
  const [retained, reassigned] = [retainedCode, reassignedCode].map(code => {
    const matches = finishings.filter(row => !row.deletedAt && row.code === code);
    if (matches.length !== 1) throw new Error(`Periksa ulang record finishing ${code}.`);
    return matches[0];
  });
  const sharedRows = finishings.filter(row => row.id === sharedId);
  if (retained.id === sharedId && sharedRows.length === 1 && reassigned.id !== sharedId &&
      finishings.filter(row => row.id === reassigned.id).length === 1) return null;
  const type = finishingType(retained);
  if (sharedRows.length !== 2 || sharedRows[0] !== retained || sharedRows[1] !== reassigned || finishingType(reassigned) !== type) {
    throw new Error('Pasangan ID finishing berbeda dari hasil audit. Owner perlu meninjau pemetaan.');
  }

  let linkedProducts = 0;
  const ambiguous = [];
  for (const { finishingIds = [], finishing = [], ...product } of products) {
    const ids = finishingIds.filter(id => id === sharedId);
    const snapshots = finishing.filter(item => item.id === sharedId);
    const otherReference = containsId(product, sharedId);
    if (!otherReference && !ids.length && !snapshots.length) continue;
    if (otherReference || ids.length !== 1 || snapshots.length !== 1 || snapshots[0].code !== retainedCode) {
      ambiguous.push(product.sku || product.id);
    } else linkedProducts++;
  }
  if (ambiguous.length) throw new Error(`Owner perlu menentukan pemetaan untuk SKU ${ambiguous.join(', ')}.`);
  if (linkedProducts !== expectedLinkedProducts) throw new Error('Jumlah produk terkait berubah. Periksa kembali hasil audit.');

  const saved = finishingDisplayOrder?.[type] ?? [];
  const slot = saved.indexOf(sharedId);
  if (saved.lastIndexOf(sharedId) !== slot ||
      Object.entries(finishingDisplayOrder || {}).some(([group, ids]) => group !== type && ids.includes(sharedId))) {
    throw new Error('Posisi finishing berbeda dari hasil audit. Periksa kembali urutan tersimpan.');
  }
  return { reassigned, linkedProducts, saved, slot, type };
}

export async function repairFinishingIdentity(pool, mapping, { apply = false } = {}) {
  const reviewed = validateMapping(mapping);
  const backupTag = `finishing-identity-${reviewed.sharedId}-v1`;
  const client = await pool.connect();
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [row] } = await client.query(
      "SELECT data FROM app_state WHERE id = 'main'" + (apply ? ' FOR UPDATE' : '')
    );
    if (!row) throw new Error('Katalog PostgreSQL tidak ditemukan.');
    const state = row.data;
    const plan = reviewMapping(state, reviewed);
    if (!plan || !apply) {
      await client.query('ROLLBACK');
      return plan ? { status: 'dry-run', linkedProducts: plan.linkedProducts } : { status: 'already-split' };
    }

    const snapshot = JSON.stringify(state);
    await client.query("INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb) ON CONFLICT (tag) DO NOTHING",
      [backupTag, snapshot]);
    const { rows: [backup] } = await client.query('SELECT data = $2::jsonb AS verified FROM app_state_backups WHERE tag = $1',
      [backupTag, snapshot]);
    if (!backup?.verified) throw new Error('Backup sebelum perubahan gagal diverifikasi.');

    const id = newFinishingId(state.finishings);
    const patch = {
      finishings: state.finishings.map(row => row === plan.reassigned ? { ...row, id } : row)
    };
    if (plan.slot >= 0) {
      const saved = [...plan.saved];
      saved.splice(plan.slot + 1, 0, id);
      patch.finishingDisplayOrder = { ...state.finishingDisplayOrder, [plan.type]: saved };
    }
    const before = new Map(Object.entries(state).map(([key, value]) => [key, JSON.stringify(value)]));
    await writePatchWithRevisions(client, before, patch);
    await client.query('COMMIT');
    return { status: 'applied', backupTag, linkedProducts: plan.linkedProducts, reassignedId: id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mappingPath, mode, ...extra] = process.argv.slice(2);
  if (!mappingPath || mappingPath.startsWith('-') || (mode && mode !== '--apply') || extra.length || !process.env.DATABASE_URL) {
    console.error('Atur DATABASE_URL dari lingkungan layanan. Pemakaian: node scripts/repair-finishing-identity.js mapping.json [--apply]');
    process.exitCode = 1;
  } else {
    const pool = new pg.Pool(databaseConfig(process.env.DATABASE_URL));
    try {
      const mapping = JSON.parse(await readFile(mappingPath, 'utf8'));
      console.log(JSON.stringify(await repairFinishingIdentity(pool, mapping, { apply: mode === '--apply' })));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    } finally {
      await pool.end();
    }
  }
}
