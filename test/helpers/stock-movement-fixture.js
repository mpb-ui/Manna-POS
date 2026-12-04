import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { materialCategoryLabels } from '../../lib/catalog-settings.js';
import { databaseConfig } from '../../lib/database-config.js';
import { Store } from '../../lib/store.js';
import { startStockTestServer } from './stock-scan-server.js';

export const movementDay = '2026-11-24';
export const nextMovementDay = '2026-11-25';
export const posterCategory = 'LF Poster';
export const archivedCategory = 'QA Tekstil';
export const emptyCategory = 'QA Aksesori';
export const invoiceCode = 'INV-UJI-001';
const invoiceId = 'qa-invoice-stock-movements';
const paperCategory = 'Kertas';
const albatros = { id: 'mat-qa-stok-albatros', sku: 'QA-ALB-BARU', name: 'Albatros Satin Uji', category: posterCategory };
const archived = { id: 'mat-qa-stok-kaos', sku: 'QA-KAOS-L', name: 'Kaos Hitam Uji', category: archivedCategory };
const paper = { id: 'mat-qa-stok-kertas', sku: 'QA-AP260', name: 'Art Paper Uji', category: paperCategory };

export function seedStockMovements(state) {
  const instant = (day, time) => new Date(`${day}T${time}:00+08:00`).toISOString();
  const fixture = (id, material, time, fields = {}) => ({
    id, materialId: material.id, sku: material.sku, productName: material.name, category: material.category,
    unit: 'pcs', change: -1, balance: 20, reason: 'Pemakaian bahan', createdAt: instant(movementDay, time), ...fields
  });
  state.catalogOptions.materialCategories = [...materialCategoryLabels(state), archivedCategory, emptyCategory];
  for (const material of [albatros, paper, archived]) {
    const isArchived = material === archived;
    state.materials.push({ ...material, unit: 'pcs', stock: 20, stockMethod: 'UNIT', stockUnit: 'pcs',
      active: !isArchived, ...(isArchived ? { deletedAt: instant(nextMovementDay, '12:00') } : {}) });
    state.inventory.push({ materialId: material.id, sku: material.sku, productName: material.name,
      category: material.category, quantity: 20, minStock: 0, unit: 'pcs', stockUnit: 'pcs', stockMethod: 'UNIT' });
  }
  state.stockMovements.push(
    ...Array.from({ length: 17 }, (_, index) => fixture(`qa-albatros-${index}`, albatros, '10:' + String(index).padStart(2, '0'), {
      sku: 'QA-ALB-LAMA', productName: 'Albatros Lama Uji', category: paperCategory, reason: `Mutasi albatros ${index}`
    })),
    ...Array.from({ length: 17 }, (_, index) => fixture(`qa-paper-${index}`, paper, '13:' + String(index).padStart(2, '0'))),
    fixture('qa-albatros-tomorrow', albatros, '00:00', { createdAt: instant(nextMovementDay, '00:00') }),
    fixture('qa-albatros-first', albatros, '14:06', { change: -1, unit: 'roll', reason: 'Roll dibuka untuk produksi' }),
    fixture('qa-order-movement', archived, '14:05', { change: -2, orderCode: invoiceCode }),
    fixture('qa-stock-in', paper, '14:04', { change: 10, reason: 'Stok masuk' }),
    fixture('qa-trade-movement', { sku: 'QA-DAGANG', name: 'Barang Dagangan Uji', category: posterCategory }, '14:03', {
      productId: 'qa-product-stock', change: 18, reason: 'Stok masuk'
    }),
    fixture('qa-paper-invoice', paper, '14:02', { unit: 'lbr', change: -4, orderCode: invoiceCode }),
    fixture('qa-sku-legacy', paper, '14:01', { materialId: undefined, unit: undefined }),
    fixture('qa-material-removed', { id: 'mat-qa-stok-dihapus', sku: 'QA-ARSIP-LAMA', name: 'Bahan Arsip Uji', category: paperCategory }, '13:59')
  );
  state.orders.push({
    id: invoiceId, code: invoiceCode, status: 'SELESAI', customerName: 'Pelanggan Uji', phone: '081200000087',
    grossTotal: 15000, total: 15000, paidAmount: 15000, paymentStatus: 'LUNAS', paymentConfirmed: true,
    createdAt: instant(movementDay, '13:50'), timeline: [], payments: [],
    items: [{ itemId: 'qa-stock-line', productName: 'Stiker Uji', quantity: 1, unitPrice: 15000, subtotal: 15000, status: 'SELESAI' }]
  });
}

export async function startStockMovementStage(t, databaseUrl = '') {
  if (!databaseUrl) {
    const directory = await mkdtemp(join(tmpdir(), 'manna-stock-movements-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const module = join(directory, 'stock-movement-fixture.mjs');
    await writeFile(module, `
      import { Store } from ${JSON.stringify(new URL('../../lib/store.js', import.meta.url).href)};
      import { seedStockMovements } from ${JSON.stringify(import.meta.url)};
      const init = Store.prototype.init;
      Store.prototype.init = async function () {
        await init.call(this);
        seedStockMovements(this.memory);
      };
    `);
    return startStockTestServer(t, { modules: [pathToFileURL(module).href] });
  }

  const url = new URL(databaseUrl);
  const schema = 'stock_movements_' + randomUUID().replaceAll('-', '');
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
  seedStockMovements(data);
  await store.pool.query("UPDATE app_state SET data = $1::jsonb WHERE id = 'main'", [JSON.stringify(data)]);
  return startStockTestServer(t, { databaseUrl: url.toString() });
}
