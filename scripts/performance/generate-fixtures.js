import { scryptSync } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Store } from '../../lib/store.js';
import { calculateOrder } from '../../lib/domain.js';
import { workflowSnapshot } from '../../lib/order-assistance.js';
import { invoiceCode } from '../../lib/invoice-numbers.js';
import { ROLE_PRESETS } from '../../lib/access.js';
import { initializeOrderItems, STATUS } from '../../public/item-workflow.js';
import { barcodeTargetKey } from '../../public/pos-barcode-rules.js';
import { grossUpQuote } from '../../public/order-tax.js';
import { seedReportsDashboard } from '../../test/helpers/reports-dashboard-fixtures.js';
import { logoA4, wholesaleTiers, xxlMixed, shortId, longId } from '../../test/helpers/dtf-wholesale-fixture.js';
import { guardIsolated, args, integer } from './support.js';

const reference = Date.parse('2026-12-07T04:00:00Z');
const day = 86_400_000;
const standard = (productId, quantity = 1, fields = {}) => ({
  productId, quantity, width: 1, length: 1, fileServiceId: 'READY', ...fields
});
export const retailId = 'atk-bolpen-snowman-v5-biru';
export const defaultOptions = { orders: 1000, jobs: 25, materials: 100, products: 0, seed: 90127 };
export const fixturePin = '4321';
const iso = time => new Date(time).toISOString();
const sampleRole = index => ['CASHIER', 'PRINT', 'WAREHOUSE', 'OWNER'][index % 4];

export function datasetOptions(options) {
  return {
    orders: integer(options.orders, defaultOptions.orders, 0, options.experimentalScale === true ? 250_000 : 100_000),
    jobs: integer(options.jobs, defaultOptions.jobs, 0, 1000),
    materials: integer(options.materials, defaultOptions.materials, 100, 2000),
    products: integer(options.products, defaultOptions.products, 0, 5000),
    seed: integer(options.seed, defaultOptions.seed, 0, 4294967295)
  };
}

function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function basket(count) {
  const products = [
    standard(retailId, 3),
    standard('fl-280-glossy', 1, { width: 2, length: 3, finishing: [{ id: 'fin-out-seaming' }] }),
    standard('lf-sticker-matte', 2),
    standard('a3-paper-art-paper-ap-ap-120-a3-1s', 6, { finishing: [{ id: 'fin-a3-lam-gloss-1' }] }),
    standard(shortId, 25, { dtfPackageId: logoA4, shirtVariants: xxlMixed })
  ];
  return Array.from({ length: count }, (_, index) => ({
    ...structuredClone(products[index % products.length]),
    cartId: 'perf-cart-' + (index + 1)
  }));
}

function material(code, template, name, quantity) {
  return { ...template, id: 'perf-material-' + code, sku: 'PERF-MAT-' + code, name, stock: quantity,
    unit: 'pcs', stockUnit: 'pcs', stockMethod: 'UNIT', stockNeedsCount: false, active: true,
    rollWidth: null, createdAt: iso(reference), updatedAt: iso(reference) };
}

function inventoryFor(material) {
  return {
    materialId: material.id, sku: material.sku, category: material.category, productName: material.name,
    unit: 'pcs', stockMethod: 'UNIT', quantity: material.stock, minStock: 5, updatedAt: iso(reference)
  };
}

function expandCatalog(state, options) {
  const unitMaterial = state.materials.find(row => row.stockMethod === 'UNIT' && row.unit === 'pcs');
  const shirts = state.products.find(product => product.id === shortId);
  for (const product of state.products.filter(p => [shortId, longId].includes(p.id))) {
    product.active = true;
    product.dtfWholesaleTiers = wholesaleTiers(product.dtfPackages);
    product.dtfSizeSurcharges = [{ size: 'XXL', amount: 15000 }];
    if (!product.dtfStockVariants?.length) {
      product.dtfStockVariants = shirts.dtfStockVariants.map((variant, index) => {
        const row = material('SHIRT-' + index, unitMaterial, 'Kaos polos simulasi ' + index, 50000);
        state.materials.push(row);
        state.inventory.push(inventoryFor(row));
        return { color: variant.color, size: variant.size, materialId: row.id };
      });
    }
  }
  for (let index = state.materials.length; index < options.materials; index += 1) {
    const row = material(String(index), unitMaterial, 'Bahan Simulasi ' + (index + 1), 1000);
    state.materials.push(row);
    state.inventory.push(inventoryFor(row));
  }
  state.inventory.forEach(row => {
    row.updatedAt = iso(reference);
    if (row.stockMethod !== 'ROLL') row.quantity = 50000;
  });
  state.products.push({
    id: 'perf-mug', name: 'Mug Custom Simulasi', sku: 'PERF-MUG', category: 'Merchandise',
    productKind: 'PRODUCTION', price: 40000, priceBasis: 'unit', saleUnit: 'pcs', unitName: 'pcs',
    minimumEnabled: true, minimumQuantity: 3, active: true, designServiceEnabled: true,
    machineIds: ['mach-mug'], finishingIds: [], materialSources: []
  });
  const pen = state.products.find(row => row.id === retailId);
  pen.wholesaleEnabled = true;
  pen.priceTiers = [{ min: 3, max: null, price: Math.max(1, pen.price - 1000) }];
  pen.wholesaleBasis = 'quantity';
  const penStock = state.inventory.find(row => row.sku === pen.retailStockSku);
  const start = state.products.length;
  for (let index = start; index < options.products; index += 1) {
    const suffix = String(index).padStart(5, '0');
    state.products.push({
      ...pen, id: 'perf-product-' + suffix, name: 'Produk Simulasi Alat Tulis ' + suffix,
      sku: 'PERF-PRD-' + suffix, retailStockSku: 'PERF-PRD-' + suffix, barcode: '',
      active: true, featured: false
    });
    state.inventory.push({ ...penStock, sku: 'PERF-PRD-' + suffix, productName: 'Produk Simulasi ' + suffix });
  }
  const retailers = state.products.filter(product => product.active !== false &&
    product.retailStockSku && !product.materialVariants?.length && !product.sizeVariants?.length &&
    state.inventory.some(row => row.sku === product.retailStockSku));
  const barcodeProducts = [pen, ...retailers.filter(product => product.id !== pen.id)].slice(0, 20);
  for (const product of barcodeProducts) {
    product.productKind = 'MERCHANDISE';
    product.stockNeedsCount = false;
  }
  state.posBarcodeEnabled = true;
  return barcodeProducts.map((product, index) => ({
    code: 'MPP' + String(index + 1).padStart(8, '0'),
    productId: product.id, targetKey: barcodeTargetKey({}), kind: 'INTERNAL'
  }));
}

function createUsers() {
  return Array.from({ length: 21 }, (_, index) => {
    const suffix = String(index).padStart(2, '0');
    const role = index === 20 ? 'OWNER' : sampleRole(index);
    const pinSalt = 'manna-perf-fixture-' + suffix;
    return {
      id: 'perf-user-' + suffix, name: 'Petugas Simulasi ' + suffix,
      username: index === 20 ? 'admin' : 'perf-' + suffix, role, pinSalt,
      pinHash: scryptSync(fixturePin, pinSalt, 32).toString('hex'),
      permissions: ROLE_PRESETS[role].permissions, reportScope: 'all', briefingProfile: 'none',
      active: true, sessionVersion: 1, createdAt: iso(reference)
    };
  });
}

function paymentsFor(orderId, total, at, index) {
  const method = ['QRIS', 'TUNAI', 'TRANSFER'][index % 3];
  if (index % 29 === 0) return [{ id: orderId + '-po', type: 'PO', method: 'PO', amount: 0,
    poNumber: 'PO-SIM-' + index, createdAt: iso(at) }];
  const split = index % 7 === 0 ? Math.floor(total / 2) : total;
  const first = { id: orderId + '-p1', type: split < total ? 'DP' : 'PAYMENT', method,
    amount: split, createdAt: iso(at), balanceAfter: total - split };
  if (split === total || index % 21 === 0) return [first];
  return [first, { ...first, id: orderId + '-p2', type: 'PAYMENT', method: 'TRANSFER',
    amount: total - split, balanceAfter: 0, createdAt: iso(at + 3 * day) }];
}

export function seedHistory(state, options, random) {
  const proof = { inventory: state.inventory };
  // Include the same cross-day payment, return and correction cases used by
  // the report regression tests. Their invoice dates are independent of now.
  seedReportsDashboard(proof);
  const special = proof.orders.slice(0, Math.min(8, options.orders));
  state.cashReceipts = proof.cashReceipts.filter(row => !row.orderId || special.some(order => order.id === row.orderId));
  state.goodsReturns = proof.goodsReturns.filter(row => special.some(order => order.id === row.orderId));
  state.orders = [];
  state.customers = Array.from({ length: Math.max(1, Math.ceil(options.orders / 7)) }, (_, index) => ({
    id: 'perf-customer-' + index, name: 'Pelanggan Simulasi ' + (index + 1),
    phone: '080000' + String(index).padStart(6, '0'), createdAt: iso(reference - 365 * day),
    updatedAt: iso(reference)
  }));
  state.stockMovements = [];
  state.auditLogs = [];
  state.activities = [];
  const lines = basket(5);
  const templates = lines.map(line => workflowSnapshot(calculateOrder(state.products, [line],
    state.catalogOptions.sheetCalculatorProfiles).items, state.products, state.machines)[0]);
  const tools = [STATUS.DESIGN, STATUS.DESIGN_QUEUE, STATUS.PRINT, STATUS.FINISHING];
  const totalOrders = options.orders + options.jobs;
  for (let i = 0; i < totalOrders - special.length; i += 1) {
    const active = i < options.jobs;
    const id = 'perf-order-' + (i + 1);
    const exact = active ? reference - i * 60_000 : reference - Math.floor(random() * 1095 * day);
    const customer = state.customers[i % state.customers.length];
    const indexes = active ? [1 + i % 4] : [i % 5, ...(i % 4 === 0 ? [(i + 1) % 5] : [])];
    const status = active ? tools[i % tools.length] : i % 53 === 0 ? 'BATAL' : STATUS.PICKED_UP;
    const items = indexes.map((index, itemIndex) => ({
      ...structuredClone(templates[index]), itemId: id + '-item-' + itemIndex,
      status: active ? status : STATUS.PICKED_UP, stockCommitted: !active || status === STATUS.FINISHING,
      updatedAt: iso(exact), deadline: active ? iso(reference + (i % 5 - 1) * day) : null
    }));
    const base = items.reduce((sum, line) => sum + line.subtotal, 0);
    const discount = i % 11 === 0 ? Math.floor(base * 0.05) : 0;
    const tax = i % 13 === 0 ? grossUpQuote(base - discount, 250) : null;
    const total = tax?.total ?? base - discount;
    const payments = paymentsFor(id, total, exact, i + 1);
    const order = {
      id, code: invoiceCode(i + 101, new Date(exact)), customerId: customer.id, customerName: customer.name,
      phone: customer.phone, createdAt: iso(exact), confirmed: true, confirmedAt: iso(exact), updatedAt: iso(exact),
      status, statusEnteredAt: iso(exact), fileReadiness: 'READY', deadline: items[0].deadline, items,
      grossTotal: base, total, payments, paymentConfirmed: true, paymentConfirmedAt: iso(exact),
      paidAmount: payments.reduce((sum, payment) => sum + payment.amount, 0), stockCommitted: !active,
      createdById: 'perf-user-00',
      timeline: [{ action: 'ORDER_CREATE', createdAt: iso(exact), actor: 'Petugas Simulasi' }],
      ...(discount ? { invoiceDiscount: { type: 'nominal', value: discount, amount: discount, appliedAt: iso(exact) } } : {}),
      ...(tax ? { taxGrossUp: { rateBps: 250, adjustment: tax.adjustment } } : {}),
      ...(status === 'BATAL' ? {
        cancelledAt: iso(exact + 2 * day), cancellationReason: 'Koreksi simulasi',
        cancellationRequests: [{ id: id + '-cancel', status: 'APPROVED', requestedBy: 'perf-user-00',
          requestedAt: iso(exact + day), decidedAt: iso(exact + 2 * day), reason: 'Koreksi simulasi' }]
      } : {})
    };
    initializeOrderItems(order);
    state.orders.push(order);
    state.auditLogs.push({ id: id + '-audit', action: 'ORDER_CREATE', description: 'Data simulasi',
      createdAt: iso(exact), userId: 'perf-user-00', metadata: { orderId: id } });
    if (!active && status !== 'BATAL') {
      const stock = state.inventory[i % state.inventory.length];
      state.stockMovements.push({
        id: id + '-stock', materialId: stock.materialId, sku: stock.sku, productName: stock.productName,
        change: -1, quantity: stock.quantity, unit: stock.unit, actor: 'Petugas Simulasi',
        note: 'Konsumsi simulasi', createdAt: iso(exact), orderId: id, orderCode: order.code
      });
    }
  }
  state.orders.push(...special);
  state.orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  state.stockMovements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  state.auditLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  state.nextOrderNumber = totalOrders + 1000;
}

export async function generateFixtures(options = {}, fromState) {
  const config = datasetOptions(options);
  let state = fromState;
  if (!state) {
    const store = new Store();
    await store.init();
    state = await store.read();
  }
  const mappings = expandCatalog(state, config);
  state.users = createUsers();
  state.employees = state.employees.map((employee, index) => ({
    ...employee, name: 'Karyawan Simulasi ' + (index + 1),
    createdAt: iso(reference), updatedAt: iso(reference)
  }));
  if (state.invoiceNumberMigration) state.invoiceNumberMigration.at = iso(reference);
  state.pics = [
    { id: 'perf-pic-a', name: 'Operator Simulasi A', active: true, color: 'yellow' },
    { id: 'perf-pic-b', name: 'Operator Simulasi B', active: true, color: 'green' }
  ];
  seedHistory(state, config, randomSource(config.seed));
  return { state, mappings, config, counts: {
    orders: state.orders.length, jobs: config.jobs, products: state.products.length,
    materials: state.materials.length, inventory: state.inventory.length,
    customers: state.customers.length, movements: state.stockMovements.length, audit: state.auditLogs.length,
    payments: state.orders.reduce((total, order) => total + order.payments.length, 0)
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  guardIsolated();
  const options = args();
  if (!options.output) throw new Error('Use --output to write an exclusive new fixture file.');
  const fixture = await generateFixtures(options);
  await writeFile(options.output, JSON.stringify(fixture), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify(fixture.counts));
}
