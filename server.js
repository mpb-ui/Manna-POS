import { releaseAdmission } from './lib/release-runtime.js';
import { splitRealtime } from './lib/split-realtime.js';
import { measurePerformance, performanceMiddleware } from './lib/performance-profile.js';
import { registerDataSync, userRevision, serveApp, catalogRecordVersions } from './lib/data-sync-routes.js';
import { cancellationView, createCancellationIndex, registerCancellationRoutes } from './lib/cancellation-requests.js';
import { createNotificationPush } from './lib/notification-push.js';
import { assertCancellationUnlocked, cancellationLocked } from './public/cancellation-rules.js';
import { checkoutQuote, validateCheckoutStock } from './lib/cart-review.js';
import { createProjectEvents } from "./lib/project-events.js";
import { applyDraftTax } from './lib/order-tax.js';
import { productWidthSettings } from './public/product-widths.js';
import { hasCappedFl280Snapshot } from './public/outdoor-sizing.js';
import { initializeOwnerPinPolicy, validOwnerPin } from './lib/owner-pins.js';
import {productA3Settings} from './lib/a3-presentation.js';
import { createSecurity, installSecurityHeaders, SECURITY_VERSION } from './lib/security.js';
import { BackupManager, registerBackupRoutes } from './lib/backups.js';
import { prepareImage } from './lib/media.js';
import { registerPrintHelper } from './lib/print-helper-routes.js';
import { DEFAULT_VARIANT_TYPES, DEFAULT_OPTION_TYPES, promoDateBoundary } from './public/product-variants.js';
import { FINISHING_TYPES, finishingDisplayOrder, finishingRecords, finishingType, validateFinishingType } from './public/finishing-types.js';
import { newFinishingId } from './lib/finishing-identity.js';
import { assertEditableVersion, editableVersion } from './lib/data-revisions.js';
import { canUseProductFinishing } from './public/finishing-availability.js';
import { SALE_UNIT_PRICING_VERSION, normalizeSaleUnit, saleUnitBasis, PRICE_BASIS_LABELS, defaultWholesaleBasis } from './public/sale-units.js';
import { applyInvoiceDiscount } from './lib/order-discount.js';
import { invoiceDiscount, settledOrder } from './public/order-discount.js';
import { registerHomeCampaign, campaignForPos } from './lib/home-campaign.js';
import { registerOrderCustomer, CUSTOMER_DIRECTORY_VERSION } from './lib/customer-directory.js';
import { DTF_MERCHANDISE_VERSION } from './lib/dtf-catalog.js';
import { HOME_FEATURED_GROUP, homeFeaturedMember, productDisplayGroup } from './public/product-display-order.js';
import { retainProductDisplayOrder, saveProductDisplayOrder } from './lib/product-display-order.js';
import { legacyQuickSale, PRODUCT_KIND, supportsProductKind } from './public/product-kind.js';
import { designServiceAvailable } from './public/product-design-service.js';
import { normalizeMinimum, normalizePurchaseMultiple, normalizeWholesaleBasis, normalizeProductTiers, minimumError } from './public/product-pricing.js';
import { registerGoodsReturnRoutes } from "./lib/goods-return-routes.js";
import { invoiceCode, INVOICE_NUMBER_VERSION } from "./lib/invoice-numbers.js";
import { checkoutDeadline } from "./public/checkout-deadline.js";
import { registerCustomerRoutes } from './lib/customer-routes.js';
import { resolveOrderCustomer, initializeCustomers, allocateCustomerPayment, checkOperation, finishOperation, cancelCustomerOrder, CUSTOMER_SCHEMA_VERSION } from './lib/customer-deposits.js';
import { requiredPhone } from "./public/customer-validation.js";
import { registerSheetProfileRoutes, validateProductCalculator } from "./lib/sheet-calculator.js";
import { registerOrderHistoryRoutes } from "./lib/order-history-routes.js";
import { initializeOrderItems, refreshOrderWorkflow, initialProductionStatus, isDesignStage, PRODUCTION_STATUSES } from "./public/item-workflow.js";
import { assertProjectExpectation, registerItemWorkflowRoutes, commitOrderStock } from "./lib/item-workflow-routes.js";
import { normalizedStockUnit, stockSetupNeedsCount } from "./public/stock-methods.js";
import { PRINT_STOCK_VERSION, initializeStockState, updateStockMethod, recordPhysicalStockCount, adjustPhysicalStock, confirmRetailStock, syncRetailProductStock, stockSources, listStockMovements, filterStockMovements, STOCK_SCHEMA_VERSION } from "./lib/physical-stock.js";
import { LF_ROLL_VERSION } from "./lib/lf-rolls.js";
import { registerAssetRoutes } from "./lib/asset-routes.js";
import { registerAssistanceRoutes } from "./lib/assistance-routes.js";
import { workflowSnapshot, checklistForOrder } from "./lib/order-assistance.js";
import { FILE_READINESS, completeness, cancelled, paymentHistoryVisible, canCancelOrder, witaDay } from "./public/order-rules.js";
import { assetReport } from "./lib/assets.js";
import { aggregateReport, reportRange } from "./lib/reports.js";
import { normalizeFinishingTiers, validateFinishingSource } from "./public/finishing-pricing.js";
import { registerPayrollRoutes } from "./lib/payroll-routes.js";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { addCategory, renameCategory, deleteCategory, reorderCategories, categoryKey, materialCategoryLabels, savePic, deletePic } from "./lib/catalog-settings.js";
import { allowedNextStatus, assertDesignServiceSelection, STATUS, STATUS_LABEL } from "./lib/domain.js";
import { Store, stockScanStaffRows } from "./lib/store.js";
import { closedPosStatuses } from "./lib/pos-state.js";
import { registerInventoryCycle } from "./lib/inventory-cycle-routes.js";
import { assertStockWritable, inventoryCycleView } from "./lib/inventory-cycle.js";
import { registerStockScan } from "./lib/stock-scan-routes.js";
import { canScanPosBarcode, registerPosBarcodeRoutes } from "./lib/pos-barcode-routes.js";
import { barcodeCodes } from "./lib/pos-barcode-store.js";
import { ATK_GROUPS } from "./lib/atk-catalog.js";
import { normalizeDtfStockVariants, normalizeDtfSizeSurcharges, normalizeDtfWholesaleTiers, normalizeDtfShirtCosts } from "./lib/dtf-variants.js";
import { ensureShirtStock, shirtAvailability, shirtReservations } from "./lib/dtf-stock.js";
import { PERMISSIONS, ROLE_PRESETS, normalizeBriefingProfile, allowedStatusForRole, canRequestStatus, effectivePermissions, hasPermission, orderVisibleToUser, publicUser } from "./lib/access.js";

const app = express();
const port = Number(process.env.PORT || 3000);
const appPin = process.env.APP_PIN || "";
const production = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET || "manna-pos-local-development";
if(production && (!process.env.SESSION_SECRET || sessionSecret.length<32 || sessionSecret==='manna-pos-local-development'))throw new Error('SESSION_SECRET production harus diatur dengan minimal 32 karakter');
const store = new Store(process.env.DATABASE_URL);

installSecurityHeaders(app,{production,origin:process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'https://manna-pos.onrender.com'});
const admission = releaseAdmission(store);
if (admission) app.use(admission);
const profileRequests = performanceMiddleware();
if (profileRequests) app.use('/api', profileRequests);
app.use("/api/stock/scan", express.json({ limit: "24kb" }));
app.use(express.json({ limit: "5mb" }));
const security=createSecurity({app,store,secret:sessionSecret,production});
const backups=new BackupManager(store);
const cancellationIndex = createCancellationIndex();
const projectEvents = createProjectEvents({ cancellationIndex });
const notificationPush = createNotificationPush({ store, authorizedDevice: projectEvents.authorizedDevice });

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString("hex");
}

function secureEqual(left, right) {
  const a = Buffer.from(String(left)); const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.get("/api/health", (_req, res) => res.json({ ok: true, securityVersion:SECURITY_VERSION,ownerPinPolicyVersion:store.ownerPinPolicyVersion || 0,ownerPinRecovery:store.ownerPinRecovery || null, saleUnitPricingVersion:SALE_UNIT_PRICING_VERSION, saleUnitPricingBackupVerified:Boolean(store.saleUnitPricingBackupVerified), database: process.env.DATABASE_URL ? "postgres" : "memory", stockSchemaVersion: STOCK_SCHEMA_VERSION, stockBackupVerified: Boolean(store.stockBackupVerified), lfRollWidthVersion: LF_ROLL_VERSION, lfRollBackupVerified: Boolean(store.lfRollBackupVerified), customerDirectoryVersion:CUSTOMER_DIRECTORY_VERSION,customerDirectoryBackupVerified:Boolean(store.customerDirectoryBackupVerified),customerSchemaVersion:CUSTOMER_SCHEMA_VERSION, customerBackupVerified:Boolean(store.customerBackupVerified), invoiceNumberVersion:INVOICE_NUMBER_VERSION, invoiceBackupVerified:Boolean(store.invoiceBackupVerified), printStockVersion:PRINT_STOCK_VERSION, printStockBackupVerified:Boolean(store.printStockBackupVerified), dtfMerchandiseVersion:DTF_MERCHANDISE_VERSION, dtfMerchandiseBackupVerified:Boolean(store.dtfMerchandiseBackupVerified) }));
const registerPrintHelperAuthenticated=registerPrintHelper(app,{store,normalizeOrder,isSessionActive:security.isSessionActive});
app.use('/api',security.middleware);
security.registerAuthenticated({ onLogout: notificationPush.revokeSession });
projectEvents.register(app);
notificationPush.register(app);
registerCancellationRoutes(app, { store, index: cancellationIndex, push: notificationPush, normalizeOrder, sanitizeOrder, activity, audit });
registerBackupRoutes(app,{store,security,backups});
registerPrintHelperAuthenticated();
registerStockScan(app, { store, audit });
registerInventoryCycle(app, { store, security, scanStaffRows: stockScanStaffRows });
registerPosBarcodeRoutes(app, { store, audit });

function requirePermission(permission) {
  return (req, res, next) => hasPermission(req.user, permission) ? next() : res.status(403).json({ error: "Anda tidak memiliki akses untuk tindakan ini" });
}

function requireCatalogAdmin(req, res, next) {
  return ["OWNER", "ADMIN"].includes(req.user.role) ? next() : res.status(403).json({ error: "Pengaturan ini hanya dapat diakses Admin atau Owner" });
}

function now() { return new Date().toISOString(); }
function activity(state, order, message, actor = "Kasir", metadata = {}) {
  const entry = { id: crypto.randomUUID(), orderId: order.id, orderCode: order.code, message, actor, createdAt: now(), ...metadata };
  order.timeline.unshift(entry);
  state.activities.unshift(entry);
}

function audit(state, user, action, description, metadata = {}) {
  state.auditLogs ||= [];
  state.auditLogs.unshift({ id: crypto.randomUUID(), userId: user?.id || null, userName: user?.name || "Sistem", action, description, metadata, createdAt: now() });
  state.auditLogs = state.auditLogs.slice(0, 2000);
}

function sanitizeProduct(product, user) {
  const copy = structuredClone(product);
  copy.designServiceEnabled = designServiceAvailable(product);
  if (!hasPermission(user, "reports.cost") && !hasPermission(user, "master.products")) {
    delete copy.baseCost;
    delete copy.dtfShirtCosts;
    for (const pack of copy.dtfPackages || []) {
      delete pack.baseCost;
      delete pack.printCost;
    }
    for (const variant of copy.materialVariants || []) { delete variant.baseCost; for (const combination of variant.combinations || []) delete combination.baseCost; }
  }
  if (!hasPermission(user, "stock.value") && !hasPermission(user, "master.materials")) {
    const sources = [copy.materialSources, copy.dtfStockVariants, ...(copy.materialVariants || []).flatMap(v => [v.materialSources, ...(v.combinations || []).map(c => c.materialSources)])];
    sources.flat().filter(Boolean).forEach(item => delete item.cost);
  }
  return copy;
}

function sanitizeOrder(order, user) {
  const copy = structuredClone(order);
  if (cancellationLocked(order)) copy.cancellationPending = true;
  delete copy.cancellationRequests;
  const canSeeMoney = hasPermission(user, "projects.money");
  if (!hasPermission(user, "reports.cost")) copy.items.forEach(item => delete item.baseCostTotal);
  if (!paymentHistoryVisible(user.role)) { delete copy.payments; delete copy.cashReceipts; }
  if (!canSeeMoney) {
    delete copy.grossTotal; delete copy.invoiceDiscount; delete copy.taxGrossUp; delete copy.cashReceipts; delete copy.customerId; delete copy.total; delete copy.paidAmount; delete copy.payments; delete copy.paymentStatus; delete copy.paymentConfirmed;
    copy.items.forEach((item) => {
      ["unitPrice", "originalUnitPrice", "baseTotal", "finishingTotal", "fileServiceTotal", "templateDesignTotal", "subtotal", "shirtVariantSubtotals"].forEach((key) => delete item[key]);
      (item.finishing || []).forEach((finish) => { delete finish.unitPrice; delete finish.subtotal; });
      if (item.fileService) delete item.fileService.price;
    });
  }
  return copy;
}

function text(value) { return String(value || "").trim(); }
function identifier(prefix, value) {
  const slug = text(value).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${prefix}-${slug || crypto.randomUUID().slice(0, 8)}`;
}
function unique(state, collection, field, value, current) {
  if (state[collection].some(item => item !== current && item.id !== current
    && text(item[field]).toLowerCase() === text(value).toLowerCase())) {
    throw new Error(`${field === "sku" || field === "code" ? "Kode" : "Nama"} sudah digunakan`);
  }
}
function normalizeTiers(body, retailPrice) {
  if (!body.wholesaleEnabled) return [];
  return normalizeProductTiers(body.priceTiers || [], body.wholesaleBasis || 'quantity');
}

function normalizeDiscount(body) {
  const source = body.discount || {};
  const enabled = Boolean(source.enabled);
  const type = source.type === "nominal" ? "nominal" : "percent";
  const value = Math.max(0, Number(source.value || 0));
  const startsAt = Object.hasOwn(source, "startDate") ? promoDateBoundary(text(source.startDate)) : text(source.startsAt);
  const endsAt = Object.hasOwn(source, "endDate") ? promoDateBoundary(text(source.endDate), true) : text(source.endsAt);
  if ((startsAt && !Number.isFinite(Date.parse(startsAt))) || (endsAt && !Number.isFinite(Date.parse(endsAt))) || !Number.isFinite(value) || type === "nominal" && !Number.isSafeInteger(value)) throw new Error("Nilai atau periode promo tidak valid");
  if (enabled && !value) throw new Error("Nilai diskon wajib diisi saat promo diaktifkan");
  if (type === "percent" && value > 100) throw new Error("Diskon persentase maksimal 100%");
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) throw new Error("Waktu selesai promo harus setelah waktu mulai");
  return { enabled, type, value, startsAt, endsAt };
}

function normalizeOrder(order) {
  order.designPic ||= "";
  order.paidAmount = Number(order.paidAmount || 0);
  order.payments ||= [];
  order.paymentConfirmed = Boolean(order.paymentConfirmed);
  order.confirmed = Boolean(order.confirmed || order.confirmedAt || order.paymentConfirmed);
  order.paymentStatus = settledOrder(order)
    ? "LUNAS"
    : order.paymentConfirmed ? "BELUM_LUNAS" : "BELUM_BAYAR";
  order.items ||= [];
  order.items.forEach((item, index) => {
    if (item.productionNote == null) item.productionNote = index === 0 ? String(order.notes || "") : "";
  });
  order.timeline ||= [];
  initializeOrderItems(order);
  return order;
}

function stockData(state, user) {
  const permissions = effectivePermissions(user);
  const visibleMaterials = state.materials.filter(material => !material.deletedAt);
  const materials = structuredClone(visibleMaterials);
  if (!permissions.includes('stock.value') && !permissions.includes('master.materials')) {
    materials.forEach(material => { delete material.cost; delete material.supplier; });
  }
  const archived = new Set(state.materials.filter(material => material.deletedAt).flatMap(material => [material.id, material.sku]));
  return { materials, inventory: state.inventory.filter(row => !archived.has(row.materialId) && !archived.has(row.sku)), inventoryCycle: inventoryCycleView(state) };
}

async function catalogData(state, user, view) {
  const permissions = effectivePermissions(user);
  const canMaster = ['full', 'master'].includes(view) && permissions.includes('master.view');
  const canCatalog = permissions.includes('pos.view') || permissions.includes('master.view');
  const products = canCatalog ? state.products.filter(item => item.active !== false && !item.deletedAt).map(item => sanitizeProduct(item, user)) : [];
  const productDisplayOrder = canCatalog ? { ...state.productDisplayOrder } : {};
  const homeKey = HOME_FEATURED_GROUP.id;
  if (!canMaster && Array.isArray(productDisplayOrder[homeKey])) {
    const featuredIds = new Set(products.filter(homeFeaturedMember).map(product => product.id));
    productDisplayOrder[homeKey] = productDisplayOrder[homeKey].filter(id => featuredIds.has(id));
  }
  return {
    posBarcodeEnabled: state.posBarcodeEnabled === true,
    posBarcodeCodes: view === 'pos' && state.posBarcodeEnabled === true && canScanPosBarcode(user) ? await barcodeCodes(store) : [],
    homeCampaign: permissions.includes('pos.view') ? campaignForPos(state) : null,
    products,
    productDisplayOrder,
    allProducts: canMaster ? state.products.filter(item => !item.deletedAt).map(item => sanitizeProduct(item, user)) : [],
    catalogOptions: canCatalog ? state.catalogOptions : { categories: [], saleUnits: [], priceBases: [] },
    pics: state.pics.filter(item => item.active !== false && !item.deletedAt),
    finishings: canCatalog ? state.finishings.filter(item => !item.deletedAt) : [],
    finishingDisplayOrder: canCatalog ? finishingDisplayOrder(state.finishings, state.finishingDisplayOrder) : {},
    machines: canCatalog || permissions.includes('reports.view') ? state.machines.filter(item => !item.deletedAt) : [],
    ...(canMaster ? { recordVersions: catalogRecordVersions(state), materials: stockData({ ...state, inventory: state.inventory || [] }, user).materials } : {})
  };
}

registerDataSync(app, { store, catalogData, stockData, shirtAvailability });
app.get('/api/bootstrap', async (req, res, next) => {
  try {
    const view = ['pos', 'projects', 'stock', 'master', 'reports', 'order-history', 'employees'].includes(req.query.view) ? req.query.view : 'full';
    const snapshot = view === 'pos' ? await store.readPosSnapshot('bootstrap')
      : view === 'master' ? await store.readMasterSnapshot()
      : store.split && view !== 'full' ? await store.readSplitBootstrap({ stock: view === 'stock' })
      : await store.readRevisionSnapshot();
    const { data: state, meta, stockMovementCount = state.stockMovements.length } = snapshot;
    measurePerformance('order_normalization', () => state.orders.forEach(normalizeOrder));
    const permissions = effectivePermissions(req.user);
    const includeMaster = ['full', 'master'].includes(view);
    const includeStock = ['full', 'stock', 'master'].includes(view);
    const canCatalog = permissions.includes('pos.view') || permissions.includes('master.view');
    const canStock = includeStock && (permissions.includes('stock.view') || permissions.includes('master.view'));
    res.json({
      currentUser: publicUser(req.user), permissions, revision: userRevision(meta, req.user, view),
      ...await measurePerformance('catalog_projection', () => catalogData(state, req.user, view)),
      ...(canStock ? measurePerformance('stock_projection', () => stockData(state, req.user)) : { materials: [], inventory: [], inventoryCycle: { status: 'NORMAL' } }),
      assetLinks: includeMaster && ['OWNER', 'ADMIN'].includes(req.user.role) ? assetReport(state).rows.filter(row => row.machineId && !row.cancelled).map(row => ({ id: row.id, machineId: row.machineId, name: row.name, archivedAt: row.archivedAt, disposedAt: row.disposal?.date || null, acquisitionCost: row.acquisitionCost, ...row.calculation })) : [],
      permissionCatalog: includeMaster && permissions.includes('users.manage') ? PERMISSIONS : [], rolePresets: includeMaster && permissions.includes('users.manage') ? ROLE_PRESETS : {},
      orders: measurePerformance('permission_projection', () => state.orders.filter(order => (view === 'full' || !closedPosStatuses.includes(order.status)) && orderVisibleToUser(order, req.user)).map(order => {
        const result = sanitizeOrder(order, req.user);
        if (view !== 'full') {
          delete result.poAttachment; result.payments = result.payments?.map(({ poAttachment, ...payment }) => payment);
          result.timeline = result.timeline?.slice(0, 10);
          return result;
        }
        const checklist = checklistForOrder(order, state.products);
        result.assistanceSummary = { issueCount: completeness(order, state.products).length, checklistDone: checklist.reduce((n, i) => n + i.steps.filter(s => s.done).length, 0), checklistTotal: checklist.reduce((n, i) => n + i.steps.length, 0) };
        return result;
      })),
      shirtStock: canCatalog ? shirtAvailability(state) : [],
      stockMovementCount: canStock ? stockMovementCount : 0,
      stockMovements: canStock ? listStockMovements(state, 0, view === 'full' ? 50 : 15, permissions.includes('orders.view')) : [],
      statusLabels: { ...STATUS_LABEL, BATAL: 'Dibatalkan' },
      users: includeMaster && permissions.includes('users.manage') ? state.users.filter(item => !item.deletedAt).map(publicUser) : [],
      auditLogs: includeMaster && permissions.includes('audit.view') ? state.auditLogs.slice(0, 100) : []
    });
  } catch (error) { next(error); }
});

app.get('/api/pos/shirt-stock', requirePermission('pos.view'), async (_req, res, next) => {
  try {
    const { data: state } = await store.readPosSnapshot('quote');
    res.set('Cache-Control', 'no-store').json({ shirtStock: shirtAvailability(state) });
  } catch (error) { next(error); }
});

registerHomeCampaign(app,{store,audit});
registerPayrollRoutes(app, store, requireCatalogAdmin, audit);
registerAssetRoutes(app, store, requireCatalogAdmin, audit);
registerAssistanceRoutes(app, store, { activity, audit, normalizeOrder, catalogData });

app.post("/api/catalog-options/:kind", requirePermission("master.products"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const kind = req.params.kind;
      const label = text(req.body.label);
      if (!label) throw new Error("Nama pilihan wajib diisi");
      if (kind === "categories") {
        if (!["OWNER", "ADMIN"].includes(req.user.role)) throw new Error("Kategori hanya dapat dikelola Admin atau Owner");
        const option = addCategory(state, "products", label);
        audit(state, req.user, "CATEGORY_CREATE", `Menambahkan kategori produk ${option}`);
        return { kind, option, options: state.catalogOptions };
      }
      if (["variantTypes", "variantOptionTypes"].includes(kind)) {
        const items = state.catalogOptions[kind] ||= [...(kind === "variantTypes" ? DEFAULT_VARIANT_TYPES : DEFAULT_OPTION_TYPES)];
        if (label.length > 80 || items.length >= 100) throw new Error("Tipe varian maksimal 80 karakter dan 100 pilihan");
        if (items.some(item => item.toLocaleLowerCase("id-ID") === label.toLocaleLowerCase("id-ID"))) throw new Error("Tipe sudah tersedia");
        items.push(label);
        audit(state, req.user, "CATALOG_OPTION_CREATE", `Menambahkan tipe varian ${label}`, { kind });
        return { kind, option: label, options: state.catalogOptions };
      }
      if (kind === "saleUnits") {
        const canonical = normalizeSaleUnit(label);
        if (!canonical || canonical.length > 40) throw new Error("Satuan Jual maksimal 40 karakter");
        const items = state.catalogOptions[kind];
        if (items.some((item) => normalizeSaleUnit(item).toLowerCase() === canonical.toLowerCase())) throw new Error("Pilihan sudah tersedia");
        items.push(canonical);
        audit(state, req.user, "CATALOG_OPTION_CREATE", `Menambahkan ${kind === "categories" ? "kategori" : "satuan jual"} ${label}`);
        return { kind, option: canonical, options: state.catalogOptions };
      }
      if (kind === "priceBases") {
        const mode = ["unit", "sqm", "linear_m"].includes(req.body.mode) ? req.body.mode : "unit";
        const id = identifier("basis", label);
        if (state.catalogOptions.priceBases.some((item) => item.label.toLowerCase() === label.toLowerCase())) throw new Error("Dasar perhitungan sudah tersedia");
        const option = { id, label, mode };
        state.catalogOptions.priceBases.push(option);
        audit(state, req.user, "CATALOG_OPTION_CREATE", `Menambahkan dasar perhitungan ${label}`, { mode });
        return { kind, option, options: state.catalogOptions };
      }
      throw new Error("Jenis pilihan tidak valid");
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.put("/api/category-order", requireCatalogAdmin, async (req, res, next) => {
  try { res.json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    reorderCategories(state, req.body.categories);
    audit(state, req.user, "CATEGORY_ORDER", "Mengatur urutan tab kategori POS");
    return state.catalogOptions;
  })); } catch (error) { next(error); }
});

app.post("/api/categories/:kind", requireCatalogAdmin, async (req, res, next) => {
  try { res.status(201).json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    const name = addCategory(state, req.params.kind, req.body.name);
    audit(state, req.user, "CATEGORY_CREATE", `Menambahkan kategori ${name}`, { kind: req.params.kind });
    return { name, options: state.catalogOptions };
  })); } catch (error) { next(error); }
});

app.put("/api/categories/:kind/:name", requireCatalogAdmin, async (req, res, next) => {
  try { res.json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    const rename = () => renameCategory(state, req.params.kind, req.params.name, req.body.name);
    const name = req.params.kind === "products" ? retainProductDisplayOrder(state, rename) : rename();
    audit(state, req.user, "CATEGORY_UPDATE", `Mengubah kategori ${req.params.name} menjadi ${name}`, { kind: req.params.kind });
    return { name, options: state.catalogOptions };
  })); } catch (error) { next(error); }
});

app.delete("/api/categories/:kind/:name", requireCatalogAdmin, async (req, res, next) => {
  try { res.json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    const remove = () => deleteCategory(state, req.params.kind, req.params.name, req.body?.replacement);
    if (req.params.kind === "products") retainProductDisplayOrder(state, remove);
    else remove();
    audit(state, req.user, "CATEGORY_DELETE", `Menghapus kategori ${req.params.name}; dipindahkan ke ${req.body.replacement}`, { kind: req.params.kind });
    return { ok: true, options: state.catalogOptions };
  })); } catch (error) { next(error); }
});

app.post("/api/pics", requireCatalogAdmin, async (req, res, next) => {
  try { res.status(201).json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    const pic = savePic(state, req.body.name);
    audit(state, req.user, "PIC_CREATE", `Menambahkan PIC ${pic.name}`, { picId: pic.id });
    return pic;
  })); } catch (error) { next(error); }
});

app.put("/api/pics/:id", requireCatalogAdmin, async (req, res, next) => {
  try { res.json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    const pic = savePic(state, req.body.name, req.params.id);
    audit(state, req.user, "PIC_UPDATE", `Memperbarui PIC ${pic.name}`, { picId: pic.id });
    return pic;
  })); } catch (error) { next(error); }
});

app.delete("/api/pics/:id", requireCatalogAdmin, async (req, res, next) => {
  try { res.json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
    deletePic(state, req.params.id);
    audit(state, req.user, "PIC_DELETE", "Menghapus PIC dari pilihan penugasan baru", { picId: req.params.id });
    return { ok: true };
  })); } catch (error) { next(error); }
});

function materialMinimum(value) {
  const minimum = Number(value ?? 0);
  if (!Number.isFinite(minimum) || minimum < 0) throw new Error("Stok minimum tidak valid");
  return minimum;
}

function verifyStockCountSnapshot(stock, { expectedQuantity, expectedUnit, expectedMethod, expectedUpdatedAt }) {
  if (expectedQuantity !== Number(stock.quantity) || expectedUnit !== stock.unit ||
      expectedMethod !== stock.stockMethod || expectedUpdatedAt !== stock.updatedAt) {
    throw Object.assign(new Error("Stok telah berubah. Muat ulang lalu buka kembali form."), { status: 409 });
  }
}

function auditStockCount(state, user, movement) {
  audit(state, user, "STOCK_COUNT", `Menetapkan saldo fisik ${movement.productName}`, {
    materialId: movement.materialId, productId: movement.productId, sku: movement.sku, movementId: movement.id
  });
}

function recordMaterialCount(state, material, stock, setup, user, timestamp) {
  const { stockMethod, unit, stockOpeningBalance, stockCountReason, rollWidthCm } = setup;
  verifyStockCountSnapshot(stock, setup);
  const stockUnit = stockMethod === "ROLL" ? "roll" : unit;
  const reserved = shirtReservations(state).get(material.id) || 0;
  if (reserved && (stockMethod !== "UNIT" || normalizedStockUnit(unit) !== "pcs" || Number(stockOpeningBalance) < reserved)) {
    throw new Error(`Pertahankan satuan pcs dan minimal ${reserved} pcs untuk pesanan kaos aktif`);
  }
  if (stockSetupNeedsCount(material, stockMethod, unit) && state.orders.some(order =>
    !cancelled(order) && ![STATUS.DONE, STATUS.PICKED_UP].includes(order.status) && order.items.some(item =>
      !item.stockCommitted && stockSources(item).some(source =>
        (source.materialId === material.id || !source.materialId && source.sku === stock.sku) && Number(source.units || 0) > 0)))) {
    throw new Error("Bahan masih dibutuhkan pesanan yang belum memotong stok. Selesaikan pemakaian bahan pada pesanan tersebut sebelum mengubah metode atau satuan stok fisik.");
  }
  material.unit = unit;
  updateStockMethod(state, material, { stockMethod, stockUnit, rollWidthCm, stockOpeningBalance, stockCountReason, confirmStockCount: true }, user.name, timestamp, { recordCount: true });
  auditStockCount(state, user, state.stockMovements[0]);
}

app.post("/api/materials", requirePermission("master.materials"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const name = text(req.body.name); const sku = text(req.body.sku).toUpperCase();
      if (!name || !sku || !text(req.body.unit)) throw new Error("Nama, SKU, dan satuan bahan wajib diisi");
      if (!state.catalogOptions.materialCategories.includes(text(req.body.category) || "Lainnya")) throw new Error("Pilih kategori bahan yang tersedia");
      unique(state, "materials", "sku", sku); unique(state, "materials", "name", name);
      if (state.inventory.some(row => row.sku === sku)) throw new Error("SKU stok sudah digunakan");
      const material = { id: `mat-${crypto.randomUUID()}`, sku, name, category: text(req.body.category) || "Lainnya", unit: text(req.body.unit), stock: Math.max(0, Number(req.body.stock || 0)), minStock: materialMinimum(req.body.minStock), cost: Math.max(0, Number(req.body.cost || 0)), supplier: text(req.body.supplier), active: req.body.active !== false };
      if (!Number.isFinite(material.stock) || !Number.isFinite(material.minStock)) throw new Error("Saldo stok tidak valid");
      updateStockMethod(state, material, req.body, req.user.name, now());
      if (material.stockMethod === "ROLL" && !Number.isInteger(material.stock)) throw new Error("Stok awal roll harus bilangan bulat");
      state.materials.push(material);
      state.inventory.push({ sku, materialId: material.id, productName: name, category: material.category, width: null, rollWidthCm: material.rollWidthCm, quantity: material.stock, minStock: material.minStock, unit: material.stockUnit, stockUnit: material.stockUnit, stockMethod: material.stockMethod, stockNeedsCount: false, updatedAt: now() });
      audit(state, req.user, "MATERIAL_CREATE", `Menambahkan bahan ${name}`, { materialId: material.id, sku });
      return material;
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.put("/api/materials/:id", requirePermission("master.materials"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const material = state.materials.find((item) => item.id === req.params.id && !item.deletedAt);
      if (!material) throw new Error("Bahan tidak ditemukan");
      const stockMethod = req.body.stockMethod ?? material.stockMethod;
      const unit = text(req.body.unit ?? material.unit);
      if (!unit || unit.length > 40 || !["ROLL", "UNIT"].includes(stockMethod)) throw new Error("Pilih metode dan satuan kalkulasi yang valid");
      const widthInput = req.body.rollWidthCm;
      const rollWidthCm = stockMethod !== "ROLL" ? null : widthInput == null
        ? material.rollWidthCm ?? null : String(widthInput).trim() === "" ? null : Number(widthInput);
      if (rollWidthCm !== null && (!Number.isFinite(rollWidthCm) || rollWidthCm <= 0)) throw new Error("Lebar roll harus lebih dari 0 cm");
      const needsCount = stockSetupNeedsCount(material, stockMethod, unit);
      const name = text(req.body.name); const sku = text(req.body.sku).toUpperCase();
      if (!name || !sku) throw new Error("Nama dan SKU bahan wajib diisi");
      if (!state.catalogOptions.materialCategories.includes(text(req.body.category) || "Lainnya")) throw new Error("Pilih kategori bahan yang tersedia");
      unique(state, "materials", "sku", sku, material.id); unique(state, "materials", "name", name, material.id);
      if (state.inventory.some(row => row.sku === sku && row.materialId !== material.id)) throw new Error("SKU stok sudah digunakan");
      const stock = state.inventory.find((item) => item.materialId === material.id);
      const timestamp = now();
      const previous = { unit:material.unit, stockMethod:material.stockMethod, rollWidthCm:material.rollWidthCm ?? null, cost:material.cost };
      const cost = Number(req.body.cost ?? material.cost ?? 0);
      if (!Number.isFinite(cost) || cost < 0) throw new Error("Harga dasar bahan tidak valid");
      const minStock = materialMinimum(req.body.minStock ?? (needsCount ? 0 : material.minStock));
      if (needsCount) {
        if (!hasPermission(req.user, "stock.view") || !hasPermission(req.user, "stock.adjust")) {
          throw Object.assign(new Error("Perubahan metode atau satuan stok fisik memerlukan akses penyesuaian stok."), { status: 403 });
        }
        if (!stock || req.body.confirmStockCount !== true) throw new Error("Isi hasil hitung fisik dan alasan untuk mengubah metode atau satuan stok fisik.");
        recordMaterialCount(state, material, stock, { ...req.body, unit, stockMethod, rollWidthCm }, req.user, timestamp);
      } else {
        if (req.body.confirmStockCount === true || req.body.stockOpeningBalance != null) throw new Error("Untuk menghitung ulang saldo, gunakan Stok Bahan → Stok Opname.");
        material.unit = unit;
      }
      Object.assign(material, { sku, name, category: text(req.body.category) || "Lainnya", minStock, cost, unit, rollWidthCm, supplier: text(req.body.supplier ?? material.supplier), active: req.body.active ?? material.active ?? true });
      if (stock) Object.assign(stock, { sku, productName: name, category: material.category, minStock, rollWidthCm, updatedAt: timestamp });
      audit(state, req.user, "MATERIAL_UPDATE", `Memperbarui bahan ${name}`, { materialId: material.id, sku, previous, next: { unit, stockMethod, rollWidthCm, cost } });
      return material;
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.post("/api/finishings", requirePermission("master.finishings"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const name = text(req.body.name); const code = text(req.body.code).toUpperCase();
      const categories = [...new Set(req.body.categories || [])].map(text).filter(Boolean);
      if (!name || !code || !categories.length) throw new Error("Nama, kode, dan minimal satu kategori finishing wajib diisi");
      if (categories.some((category) => !state.catalogOptions.categories.includes(category))) throw new Error("Kategori finishing tidak tersedia");
      unique(state, "finishings", "code", code); unique(state, "finishings", "name", name);
      const finishing = { id: newFinishingId(state.finishings), type:validateFinishingType(req.body.type,finishingType({name})), code, name, categories, price: Math.max(0, Number(req.body.price || 0)), rule: text(req.body.rule) || "free", active: req.body.active !== false };
      const quantitySource = validateFinishingSource(req.body.quantitySource, finishing.rule);
      if (quantitySource) finishing.quantitySource = quantitySource;
      finishing.priceTiers = normalizeFinishingTiers(req.body.priceTiers ?? []);
      state.finishings.push(finishing); audit(state, req.user, "FINISHING_CREATE", `Menambahkan finishing ${name}`, { finishingId: finishing.id, type:finishing.type }); return finishing;
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.put("/api/finishings/display-order", requirePermission("master.finishings"), async (req, res, next) => {
  try {
    const expected = req.get('X-Manna-Record-Version');
    if (!expected) {
      return res.status(428).json({ error: 'Muat ulang Master Data sebelum menyimpan urutan finishing.' });
    }
    const record = { collection: 'finishings', id: 'display-order' };
    const result = await store.mutateScoped({ kind: 'catalog' }, state => {
      assertEditableVersion(state, { ...record, expected });
      const previous = finishingDisplayOrder(state.finishings, state.finishingDisplayOrder);
      const requested = req.body?.groups;
      const invalid = () => Object.assign(new Error('Urutan harus memuat setiap finishing tepat satu kali di tipe yang benar.'), { status: 422 });
      if (!requested || typeof requested !== 'object' || Object.keys(requested).length !== FINISHING_TYPES.length) throw invalid();
      for (const { id } of FINISHING_TYPES) {
        const ids = requested[id];
        const expected = new Set(previous[id]);
        if (!Array.isArray(ids) || ids.length !== expected.size || ids.some(value => !expected.delete(value))) throw invalid();
      }
      const changed = FINISHING_TYPES.some(({ id }) => requested[id].some((value, index) => value !== previous[id][index]));
      if (changed) {
        state.finishingDisplayOrder = requested;
        audit(state, req.user, 'FINISHING_DISPLAY_ORDER_UPDATE', 'Memperbarui urutan finishing di POS');
      }
      return {
        finishingDisplayOrder: requested,
        version: editableVersion(state, record)
      };
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.put("/api/finishings/:id", requirePermission("master.finishings"), async (req, res, next) => {
  try {
    const originalCode = req.query.originalFinishingCode;
    const expected = req.get('X-Manna-Record-Version');
    if (originalCode !== undefined && typeof originalCode !== 'string') return res.status(400).json({ error: 'Kode awal finishing tidak valid.' });
    if (originalCode !== undefined && !expected) return res.status(428).json({ error: 'Buka kembali Edit Finishing untuk memuat versi record.' });
    const selector = { collection: 'finishings', id: req.params.id, code: originalCode };
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const matches = finishingRecords(state.finishings, selector);
      if (matches.length > 1) throw Object.assign(new Error('ID finishing dipakai lebih dari satu record. Pilih record berdasarkan kode dari Master Data.'), { status: 409, code: 'AMBIGUOUS_FINISHING_ID' });
      const [finishing] = matches;
      if (!finishing) throw new Error("Finishing tidak ditemukan");
      const name = text(req.body.name); const code = text(req.body.code).toUpperCase();
      const categories = [...new Set(req.body.categories || [])].map(text).filter(Boolean);
      if (!name || !code || !categories.length) throw new Error("Nama, kode, dan minimal satu kategori finishing wajib diisi");
      if (categories.some((category) => !state.catalogOptions.categories.includes(category))) throw new Error("Kategori finishing tidak tersedia");
      unique(state, "finishings", "code", code, finishing); unique(state, "finishings", "name", name, finishing);
      const priceTiers = normalizeFinishingTiers(req.body.priceTiers ?? finishing.priceTiers ?? []);
      const rule = text(req.body.rule ?? finishing.rule) || "free";
      const quantitySource = validateFinishingSource(req.body.quantitySource ?? finishing.quantitySource, rule);
      const previousType = finishingType(finishing);
      const type = validateFinishingType(req.body.type, previousType);
      if (type !== previousType) {
        const order = finishingDisplayOrder(state.finishings, state.finishingDisplayOrder);
        const sharedOldSlot = finishingRecords(state.finishings, { id: finishing.id })
          .some(row => row !== finishing && finishingType(row) === previousType);
        if (!sharedOldSlot) order[previousType] = order[previousType].filter(id => id !== finishing.id);
        if (!order[type].includes(finishing.id)) order[type].push(finishing.id);
        state.finishingDisplayOrder = order;
      }
      Object.assign(finishing, { type, priceTiers, code, name, categories, price: Math.max(0, Number(req.body.price || 0)), rule, active: req.body.active !== false });
      if (quantitySource) finishing.quantitySource = quantitySource; else delete finishing.quantitySource;
      audit(state, req.user, "FINISHING_UPDATE", `Memperbarui finishing ${name}`, { finishingId: finishing.id, type:finishing.type });
      return finishing;
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.post("/api/machines", requirePermission("master.machines"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const name = text(req.body.name); const code = text(req.body.code).toUpperCase();
      if (!name || !code) throw new Error("Nama dan kode mesin wajib diisi");
      unique(state, "machines", "name", name);
      const machine = { id: identifier("mach", code), code, name, type: text(req.body.type) || "Produksi", status: text(req.body.status) || "AKTIF", costPerHour: Math.max(0, Number(req.body.costPerHour || 0)), capacity: text(req.body.capacity), active: req.body.active !== false };
      state.machines.push(machine); audit(state, req.user, "MACHINE_CREATE", `Menambahkan mesin ${name}`, { machineId: machine.id }); return machine;
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.put("/api/machines/:id", requirePermission("master.machines"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const machine = state.machines.find((item) => item.id === req.params.id && !item.deletedAt);
      if (!machine) throw new Error("Mesin tidak ditemukan");
      const name = text(req.body.name); const code = text(req.body.code).toUpperCase();
      if (!name || !code) throw new Error("Nama dan kode mesin wajib diisi");
      unique(state, "machines", "name", name, machine.id);
      Object.assign(machine, { code, name, type: text(req.body.type) || "Produksi", status: text(req.body.status) || "AKTIF", costPerHour: Math.max(0, Number(req.body.costPerHour || 0)), capacity: text(req.body.capacity), active: req.body.active !== false });
      audit(state, req.user, "MACHINE_UPDATE", `Memperbarui mesin ${name}`, { machineId: machine.id });
      return machine;
    });
    res.json(result);
  } catch (error) { next(error); }
});

function saveProduct(state, body, current = null) {
  if (current?.dtfShirt) throw new Error(`Ubah harga ${current.name} melalui form paket sablon`);
  const editorVersion = body.productEditorVersion ?? current?.productEditorVersion;
  if (editorVersion !== undefined && editorVersion !== 1) throw new Error("Versi pengaturan produk tidak valid");
  const modern = editorVersion === 1;
  const costValue = value => { const n = Number(value ?? 0); if (!Number.isSafeInteger(n) || n < 0) throw new Error("HPP harus berupa nominal positif atau nol"); return n; };
  const name = text(body.name); const sku = text(body.sku).toUpperCase();
  const price = Math.max(0, Number(body.price || 0)); const baseCost = Math.max(0, Number(body.baseCost || 0));
  if (!name || !sku || !text(body.category) || !price) throw new Error("Nama, SKU, kategori, dan harga jual wajib diisi");
  if (modern && (!Number.isSafeInteger(price) || price <= 0)) throw new Error("Harga jual harus berupa nominal positif");
  if (modern) costValue(body.baseCost);
  unique(state, "products", "sku", sku, current?.id); unique(state, "products", "name", name, current?.id);
  const category = text(body.category);
  if (!state.catalogOptions.categories.includes(category)) throw new Error("Pilih kategori produk yang tersedia");
  const categoryId = categoryKey(state.catalogOptions, category);
  const saleUnit = normalizeSaleUnit(body.saleUnit ?? current?.saleUnit ?? 'pcs');
  if (!saleUnit || saleUnit.length > 40 || !state.catalogOptions.saleUnits.some(unit=>normalizeSaleUnit(unit).toLowerCase()===saleUnit.toLowerCase())) throw new Error('Pilih Satuan Jual yang tersedia');
  const priceBasis = saleUnitBasis(saleUnit), priceBasisLabel = PRICE_BASIS_LABELS[priceBasis];
  const retailAtK = categoryId === "atk" && (body.retailAtK === true || body.retailAtK === "true");
  if (retailAtK && priceBasis !== "unit") throw new Error("Barang dagangan ATK harus memakai satuan per unit");
  const supportsKind = supportsProductKind(categoryId, category);
  const productKind = supportsKind ? text(body.productKind ?? current?.productKind) : "";
  if (productKind && !Object.values(PRODUCT_KIND).includes(productKind)) throw new Error("Jenis produk tidak valid");
  const merchandise = productKind === PRODUCT_KIND.MERCHANDISE;
  if (merchandise && priceBasis !== "unit") throw new Error("Barang dagangan harus memakai satuan jual per unit");
  const quickSale = legacyQuickSale(categoryId, category, priceBasis, productKind, current);
  const simpleSale = retailAtK || merchandise || quickSale;
  const atkGroup = categoryId === "atk" ? (ATK_GROUPS.includes(text(body.atkGroup)) ? text(body.atkGroup) : "Peralatan lainnya") : "";
  const barcode = categoryId === "atk" ? text(body.barcode === undefined ? current?.barcode : body.barcode) : "";
  if (barcode.length > 128) throw new Error("Barcode maksimal 128 karakter");
  if (barcode && state.products.some((item) => item.id !== current?.id && categoryKey(state.catalogOptions, item.category) === "atk" && item.barcode === barcode)) {
    throw new Error("Barcode ATK sudah digunakan produk lain");
  }
  const fallbackWholesale = current?.priceBasis === priceBasis ? current.wholesaleBasis || 'quantity' : defaultWholesaleBasis(priceBasis);
  const wholesaleBasis = normalizeWholesaleBasis(body.wholesaleBasis, priceBasis, fallbackWholesale);
  const minimum = normalizeMinimum(body,current || {});
  const purchaseMultiple = normalizePurchaseMultiple(category, body.purchaseMultiple ?? current?.purchaseMultiple);
  const hasMaterialVariants = body.hasMaterialVariants === undefined ? Boolean(current?.hasMaterialVariants) : body.hasMaterialVariants === true;
  const sourceIds = new Set();
  let materialSources = ((retailAtK || quickSale) && !hasMaterialVariants ? [] : body.materialSources || []).filter((source) => Number(source.quantity) > 0).map((source) => {
    const material = state.materials.find((item) => item.id === source.materialId);
    if (!material || material.active === false) throw new Error("Pilih bahan aktif yang valid");
    if (sourceIds.has(material.id)) throw new Error("Bahan yang sama tidak boleh ditambahkan dua kali");
    sourceIds.add(material.id);
    return { materialId: material.id, sku: material.sku, name: material.name, unit: material.unit, quantity: Number(source.quantity), wastePercent: Math.max(0, Number(source.wastePercent || 0)) };
  });
  const validateSources = (sources, label) => {
    if (!Array.isArray(sources)) throw new Error(`Sumber bahan ${label} tidak valid`);
    const used = new Set();
    return sources.map((source) => {
      const material = state.materials.find((item) => item.id === source.materialId && item.active !== false);
      const quantity = Number(source.quantity); const wastePercent = Number(source.wastePercent || 0);
      if (!material || used.has(material.id) || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(wastePercent) || wastePercent < 0) {
        throw new Error(`Bahan, jumlah, atau waste tidak valid pada ${label}`);
      }
      used.add(material.id);
      return { materialId: material.id, sku: material.sku, name: material.name, unit: material.unit, cost: Number(material.cost || 0), quantity, wastePercent };
    });
  };
  const updateVariants = (existing, submitted, label, key) => {
    if (submitted === undefined) return existing;
    if (!Array.isArray(submitted) || submitted.length !== existing.length) throw new Error(`Daftar ${label} tidak valid`);
    const byId = new Map(submitted.map((item) => [String(item[key]), item]));
    if (byId.size !== existing.length || existing.some((item) => !byId.has(String(item[key])))) throw new Error(`Pilihan ${label} tidak valid`);
    return existing.map((item) => ({ ...item, materialSources: validateSources(byId.get(String(item[key])).materialSources, item.label || label) }));
  };
  if (modern) materialSources = hasMaterialVariants ? [] : validateSources(body.materialSources || [], "produk");
  const fixedSizeVariants = updateVariants(current?.fixedSizeVariants || [], body.fixedSizeVariants, "varian tetap", "id");
  const sizeVariants = updateVariants(current?.sizeVariants || [], body.sizeVariants, "ukuran template", "id");
  const submittedMaterialVariants = hasMaterialVariants ? (body.materialVariants === undefined ? current?.materialVariants : body.materialVariants) : [];
  if (!Array.isArray(submittedMaterialVariants) || submittedMaterialVariants.length > 40 || (hasMaterialVariants && !submittedMaterialVariants.length)) {
    throw new Error("Tambahkan minimal satu varian bahan (maksimal 40)");
  }
  const variantIds = new Set(); const variantLabels = new Set();
  const submittedSubVariants = hasMaterialVariants ? (body.subVariants === undefined ? current?.subVariants || [] : body.subVariants) : [];
  if (!Array.isArray(submittedSubVariants) || submittedSubVariants.length > 10) throw new Error("Maksimal 10 sub-varian");
  const subIds = new Set(); const subLabels = new Set();
  const subVariants = submittedSubVariants.map((item) => {
    const id = text(item.id); const label = text(item.label);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !label || label.length > 100 || subIds.has(id) || subLabels.has(label.toLowerCase())) throw new Error("Sub-varian tidak valid/duplikat");
    subIds.add(id); subLabels.add(label.toLowerCase()); return { id, label };
  });
  const optionalTiers = (tiers, retailPrice) => {
    if (tiers === undefined || (Array.isArray(tiers) && !tiers.length)) return [];
    if (!Array.isArray(tiers) || tiers.length > 10) throw new Error("Maksimal 10 tingkat harga grosir per pilihan");
    return normalizeTiers({ wholesaleEnabled: true, priceTiers: tiers, wholesaleBasis }, retailPrice);
  };
  const materialVariants = submittedMaterialVariants.map((variant) => {
    const id = text(variant.id); const label = text(variant.label);
    const priceOverride = variant.price === "" || variant.price == null ? null : Number(variant.price);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !label || label.length > 100 || variantIds.has(id) || variantLabels.has(label.toLowerCase()) ||
      (priceOverride !== null && (!Number.isSafeInteger(priceOverride) || priceOverride <= 0))) throw new Error("ID, nama, atau harga varian bahan tidak valid/duplikat");
    variantIds.add(id); variantLabels.add(label.toLowerCase());
    const sources = validateSources(variant.materialSources, label);
    if (!modern && !merchandise && !sources.length) throw new Error(`Tambahkan minimal satu bahan untuk varian ${label}`);
    if (modern && variant.active !== false && !submittedSubVariants.length && priceOverride == null) throw new Error(`Isi harga jual ${label}`);
    const variantRetail = priceOverride ?? price;
    const priceTiers = optionalTiers(variant.priceTiers, variantRetail);
    const submittedCombinations = subVariants.length ? variant.combinations : [];
    if (!Array.isArray(submittedCombinations) || submittedCombinations.length !== subVariants.length) throw new Error(`Harga sub-varian untuk ${label} belum lengkap`);
    const bySub = new Map(submittedCombinations.map((item) => [item.subVariantId, item]));
    if (bySub.size !== subVariants.length || subVariants.some((item) => !bySub.has(item.id))) throw new Error(`Kombinasi sub-varian untuk ${label} tidak valid`);
    const combinations = subVariants.map((sub) => {
      const input = bySub.get(sub.id);
      const combinationPrice = input.price === "" || input.price == null ? null : Number(input.price);
      if (combinationPrice !== null && (!Number.isSafeInteger(combinationPrice) || combinationPrice <= 0)) throw new Error(`Harga ${label} · ${sub.label} tidak valid`);
      if (modern && input.active !== false && combinationPrice == null) throw new Error(`Isi harga jual ${label}, ${sub.label}`);
      return { subVariantId: sub.id, price: combinationPrice, active: input.active !== false,
        ...(modern ? { baseCost:costValue(input.baseCost), materialSources:validateSources(input.materialSources || [], `${label}, ${sub.label}`) } : {}),
        priceTiers: optionalTiers(input.priceTiers, combinationPrice ?? variantRetail) };
    });
    if (!modern && subVariants.length && !combinations.some((item) => item.active)) throw new Error(`Aktifkan minimal satu pilihan pada ${label}`);
    return { id, label, price: priceOverride, priceTiers, combinations, materialSources: sources, ...(modern ? { baseCost:costValue(variant.baseCost), active:variant.active !== false } : {}) };
  });
  let choiceGroups = current?.choiceGroups || [];
  if (body.choiceGroups !== undefined) {
    if (!Array.isArray(body.choiceGroups) || body.choiceGroups.length !== choiceGroups.length) throw new Error("Kelompok pilihan bahan tidak valid");
    const groups = new Map(body.choiceGroups.map((group) => [group.id, group]));
    if (groups.size !== choiceGroups.length || choiceGroups.some((group) => !groups.has(group.id))) throw new Error("Kelompok pilihan bahan tidak valid");
    choiceGroups = choiceGroups.map((group) => {
      const submitted = groups.get(group.id).options;
      if (!Array.isArray(submitted) || submitted.length !== group.options.length) throw new Error(`Pilihan ${group.label} tidak valid`);
      const options = new Map(submitted.map((option) => [option.id, option]));
      if (options.size !== group.options.length || group.options.some((option) => !options.has(option.id))) throw new Error(`Pilihan ${group.label} tidak valid`);
      return { ...group, options: group.options.map((option) => {
        const selected = options.get(option.id);
        const material = state.materials.find((item) => item.id === selected.materialId && item.active !== false);
        const quantity = Number(selected.quantity);
        if (!material || !Number.isFinite(quantity) || quantity <= 0) throw new Error(`Bahan atau jumlah untuk ${option.label} tidak valid`);
        return { ...option, materialId: material.id, sku: material.sku, name: material.name, unit: material.unit, cost: Number(material.cost || 0), quantity };
      }) };
    });
  }
  if (current?.id === "display-x-banner" && fixedSizeVariants.some((variant) => !variant.materialSources?.length)) throw new Error("Semua varian X-Banner wajib memiliki sumber bahan");
  if (!modern && !materialSources.length && !hasMaterialVariants && !simpleSale && !current?.groupedProduct && !current?.a3Kind) throw new Error("Produk wajib memiliki minimal satu sumber bahan");
  const machineIds = simpleSale ? [] : [...new Set(body.machineIds || [])].filter((id) => state.machines.some((machine) => machine.id === id && machine.active !== false));
  if (modern && (body.machineIds || []).length > 1) throw new Error("Pilih satu mesin saja");
  if (!machineIds.length && !current && !simpleSale) throw new Error("Pilih minimal satu mesin");
  const unitLabels = { pcs: "/pcs", lbr: "/lembar", "m²": "/m²", pack: "/pack", rim: "/rim", set: "/set", "m lari": "/m lari" };
  const {a3Kind,a3Popular,preserveLegacy}=productA3Settings(state,body,current,category);
  const finishingContext = { category, categoryId, current };
  const finishing = [...new Set(simpleSale ? [] : body.finishingIds || [])]
    .map(id => state.finishings.find(item => item.id === id))
    .filter(item => canUseProductFinishing(item, finishingContext))
    .map(item => structuredClone(item));
  const finishingIds = finishing.map(item => item.id);
  const rollSettings=priceBasis === "unit" ? {widths:[]} : productWidthSettings(categoryId,body.widths || [],current,current ? categoryKey(state.catalogOptions,current.category) : categoryId);
  let productId = current?.id || identifier("prd", sku);
  while (!current && state.products.some(row => row.id === productId)) productId = `prd-${crypto.randomUUID()}`;
  const product = { id: productId, sku, name, category, retailAtK, quickSale, atkGroup, barcode, baseCost, price, priceBasis, priceBasisLabel, saleUnit, unitName: saleUnit, unitLabel: unitLabels[saleUnit] || `/${saleUnit}`, ...rollSettings, billingIncrement: ["lf-poster", "lf-sticker"].includes(categoryId) ? 0.1 : Number(current?.billingIncrement || 0.5), areaPerUnit: Number(current?.areaPerUnit || 0), note: text(body.note), featured: Boolean(body.featured), recommendation: text(body.recommendation) || "Produk pilihan", active: body.active !== false, ...minimum, purchaseMultiple, wholesaleBasis, wholesaleEnabled: Boolean(body.wholesaleEnabled), priceTiers: normalizeTiers({...body,wholesaleBasis}, price), discount: normalizeDiscount(body), materialSources, hasMaterialVariants, materialVariants, subVariants, subVariantLabel: subVariants.length ? text(body.subVariantLabel || current?.subVariantLabel || "Sub-varian").slice(0, 80) : "", machineIds, finishingIds, finishing, templateProduct: Boolean(current?.templateProduct), sizeVariants, designTemplates: current?.designTemplates || [], fixedSizeVariants, groupedProduct: Boolean(current?.groupedProduct), choiceGroups, cardPrice: Number(current?.cardPrice || 0), a3Kind, a3Popular, a3ReadyType: null, a3ReadyGroup: null, a3Family: preserveLegacy ? current?.a3Family : null, a3Variant: preserveLegacy ? current?.a3Variant : null, a3Size: preserveLegacy ? current?.a3Size : null, a3Side: preserveLegacy ? current?.a3Side : null, dtfShirt: Boolean(current?.dtfShirt), dtfPackages: current?.dtfPackages || [] };
  product.productKind = productKind;
  if (body.designServiceEnabled !== undefined && typeof body.designServiceEnabled !== "boolean") {
    throw new Error("Pengaturan Tersedia Jasa Design harus bernilai aktif atau nonaktif.");
  }
  product.designServiceEnabled = designServiceAvailable({
    ...product, designServiceEnabled: body.designServiceEnabled ?? current?.designServiceEnabled
  });
  if (modern) {
    product.productEditorVersion = 1;
    product.variantType = hasMaterialVariants ? text(body.variantType ?? current?.variantType ?? "Varian Bahan") : "";
    product.optionType = subVariants.length ? text(body.optionType ?? body.subVariantLabel ?? current?.optionType ?? "Sisi Cetak") : "";
    if (hasMaterialVariants && !state.catalogOptions.variantTypes?.includes(product.variantType)) throw new Error("Pilih tipe varian yang tersedia");
    if (subVariants.length && !state.catalogOptions.variantOptionTypes?.includes(product.optionType)) throw new Error("Pilih tipe opsi yang tersedia");
    product.subVariantLabel = product.optionType;
  }
  validateProductCalculator(product, state, body, current);
  if (priceBasis !== "unit" && !product.widths.length) throw new Error("Tambahkan minimal satu pilihan lebar bahan");
  if (current) {
    const update = () => Object.assign(current, product);
    const changesGroup = productDisplayGroup(current, state.catalogOptions) !== productDisplayGroup(product, state.catalogOptions);
    return changesGroup || Boolean(current.featured) !== product.featured ? retainProductDisplayOrder(state, update) : update();
  }
  state.products.push(product);
  return product;
}

registerSheetProfileRoutes({ app, store, requireCatalogAdmin, audit });

app.put("/api/products/display-order", requirePermission("master.products"), async (req, res, next) => {
  if (!req.get('X-Manna-Record-Version')) {
    return res.status(428).json({ error: 'Muat ulang Master Data sebelum menyimpan urutan produk.' });
  }
  try {
    const result = await store.mutateOperational({ kind: 'catalog' }, state => {
      saveProductDisplayOrder(state, req.body?.groups);
      audit(state, req.user, "PRODUCT_DISPLAY_ORDER", "Mengatur urutan produk pada POS", { groups: Object.keys(req.body.groups) });
      return {
        productDisplayOrder: state.productDisplayOrder,
        version: editableVersion(state, { collection: 'products', id: 'display-order' })
      };
    });
    res.json(result);
  } catch (error) { next(error); }
});

function productForWrite(state, id, label = "Produk") {
  const matches = state.products.filter(item => item.id === id && !item.deletedAt);
  if (!matches.length) throw new Error(`${label} tidak ditemukan`);
  if (matches.length > 1) {
    throw Object.assign(new Error("ID produk duplikat. Periksa ID dan SKU di Master Data."), {
      status: 409, code: "DUPLICATE_PRODUCT_ID"
    });
  }
  return matches[0];
}

app.post("/api/products", requirePermission("master.products"), async (req, res, next) => {
  try { const result = await store.mutateScoped({ kind: 'catalog' }, (state) => { const product = saveProduct(state, req.body); syncRetailProductStock(state, product); audit(state, req.user, "PRODUCT_CREATE", `Menambahkan produk ${product.name}`, { productId: product.id, price: product.price }); return product; }); res.status(201).json(result); } catch (error) { next(error); }
});
app.put("/api/products/:id", requirePermission("master.products"), async (req, res, next) => {
  try { const result = await store.mutateOperational({ kind: 'catalog' }, (state) => { const product = productForWrite(state, req.params.id); const beforePrice = product.price; const previousSku = product.sku; const saved = saveProduct(state, req.body, product); syncRetailProductStock(state, saved, previousSku); audit(state, req.user, "PRODUCT_UPDATE", `Memperbarui produk ${saved.name}`, { productId: saved.id, beforePrice, price: saved.price }); return saved; }); res.json(result); } catch (error) { next(error); }
});

app.put("/api/products/:id/dtf-packages", requirePermission("master.products"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const product = productForWrite(state, req.params.id, "Produk sablon");
      if (!product.dtfShirt) throw new Error("Produk sablon tidak ditemukan");
      const active = req.body.active === undefined ? product.active !== false : req.body.active === true;
      const submitted = req.body.packages;
      if (!Array.isArray(submitted) || submitted.length !== product.dtfPackages.length) throw new Error("Semua paket sablon wajib diisi");
      const byId = new Map(submitted.map(item => [item?.id, item]));
      if (byId.size !== product.dtfPackages.length || product.dtfPackages.some(({id}) => !Number.isSafeInteger(byId.get(id)?.price) || byId.get(id).price <= 0)) throw new Error("Harga paket sablon tidak valid");
      if (req.body.stockVariants !== undefined) {
        product.dtfStockVariants = normalizeDtfStockVariants(state, product, req.body.stockVariants, active);
      } else if (active && product.active === false) {
        normalizeDtfStockVariants(state, product, product.dtfStockVariants || [], active);
      }
      if (req.body.sizeSurcharges !== undefined) product.dtfSizeSurcharges = normalizeDtfSizeSurcharges(req.body.sizeSurcharges, product.dtfStockVariants || []);
      Object.assign(product, normalizeMinimum(req.body,product));
      if (req.body.shirtCosts !== undefined) product.dtfShirtCosts = normalizeDtfShirtCosts(req.body.shirtCosts);
      product.dtfPackages = product.dtfPackages.map(pack => {
        const next = byId.get(pack.id), saved = { ...pack, price: next.price };
        if (Object.hasOwn(next, "baseCost")) {
          if (next.baseCost == null) delete saved.baseCost;
          else if (!Number.isSafeInteger(next.baseCost) || next.baseCost < 0) throw new Error("HPP paket harus Rp0 atau lebih");
          else saved.baseCost = next.baseCost;
        }
        if (Object.hasOwn(next, "printCost")) {
          if (next.printCost == null) delete saved.printCost;
          else if (!Number.isSafeInteger(next.printCost) || next.printCost < 0) throw new Error("Biaya cetak harus Rp0 atau lebih");
          else saved.printCost = next.printCost;
        }
        return saved;
      });
      if (req.body.wholesaleTiers !== undefined) product.dtfWholesaleTiers = normalizeDtfWholesaleTiers(req.body.wholesaleTiers, product.dtfPackages);
      product.wholesaleEnabled = Boolean(product.dtfWholesaleTiers?.length);
      product.price = Math.min(...product.dtfPackages.map((item) => item.price));
      product.active = active;
      if (req.body.featured !== undefined && Boolean(product.featured) !== Boolean(req.body.featured)) {
        retainProductDisplayOrder(state, () => { product.featured = Boolean(req.body.featured); });
      }
      audit(state, req.user, "PRODUCT_UPDATE", `Memperbarui paket dan varian ${product.name}`, { productId: product.id });
      return product;
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.post("/api/orders", requirePermission("pos.create"), async (req, res, next) => {
  try {
    const update = (state) => {
      if (req.body.requestId) {
        const existing = state.orders.find(order => order.createRequestId === req.body.requestId && order.createdById === req.user.id);
        if (existing) return existing;
      }
      const priced = checkoutQuote(state, req.body);
      if (!priced.items.length) throw new Error("Pesanan belum memiliki produk");
      const orderItems = workflowSnapshot(priced.items, state.products, state.machines);
      if (req.body.cartGuard === true) validateCheckoutStock(state, orderItems);
      if (!String(req.body.customerName || "").trim()) throw new Error("Nama pelanggan wajib diisi");
      const order = {
        id: crypto.randomUUID(),
        code: invoiceCode(state.nextOrderNumber++),
        customerName: String(req.body.customerName).trim(),
        phone: requiredPhone(req.body.phone),
        deadline: checkoutDeadline(req.body.deadline),
        fileStatus: req.body.fileStatus || "SIAP_CETAK",
        fileReadiness: FILE_READINESS.includes(req.body.fileReadiness) ? req.body.fileReadiness : "UNCONFIRMED",
        confirmed: req.body.confirmed === true,
        confirmedAt: req.body.confirmed === true ? now() : null,
        designPic: "",
        paidAmount: 0,
        payments: [],
        paymentConfirmed: false,
        paymentStatus: "BELUM_BAYAR",
        status: STATUS.WAITING_PAYMENT,
        createdById: req.user.id,
        createdByName: req.user.name,
        createRequestId: req.body.requestId || null,
        stockCommitted: false,
        items: orderItems,
        total: priced.total,
        createdAt: now(),
        statusEnteredAt: now(),
        updatedAt: now(),
        timeline: []
      };
      if (state.posBarcodeEnabled === true && order.items.some(item => item.stockTiming === "SALE")) order.requireRetailStock = true;
      applyDraftTax(order, priced.total, req.body.taxRateBps);
      registerOrderCustomer(state,order,req.body,req.user);
      initializeOrderItems(order);
      activity(state, order, "Pesanan dibuat di POS", req.user.name);
      audit(state, req.user, "ORDER_CREATE", `Membuat pesanan ${order.code}`, { orderId: order.id, total: order.total });
      state.orders.unshift(order);
      return order;
    };
    const { customerId, requestId, cartGuard } = req.body;
    const result = store.split
      ? await store.mutateScoped({ kind: 'create', creatorId: req.user.id, requestId,
        reservations: cartGuard === true, customerQuery: customerId ? null : req.body }, update)
      : typeof customerId === 'string' && customerId && (!requestId || typeof requestId === 'string')
      ? await store.mutateOperational({ kind: 'create', creatorId: req.user.id, requestId: requestId || null, trackedQuote: cartGuard === true }, update)
      : await store.mutate(update);
    res.status(201).json(sanitizeOrder(result, req.user));
  } catch (error) { next(error); }
});

app.put("/api/orders/:id", requirePermission("pos.edit"), async (req, res, next) => {
  try {
    const update = (state) => {
      const order = state.orders.find((item) => item.id === req.params.id);
      if (!order) throw new Error("Pesanan tidak ditemukan");
      normalizeOrder(order);
      assertCancellationUnlocked(order);
      if (order.status !== STATUS.WAITING_PAYMENT || order.paymentConfirmed) throw new Error("Hanya draft yang belum dibayar yang dapat diedit");
      const priced = checkoutQuote(state, req.body, order.items);
      if (!priced.items.length) throw new Error("Pesanan belum memiliki produk");
      const orderItems = workflowSnapshot(priced.items, state.products, state.machines);
      if (req.body.cartGuard === true) validateCheckoutStock(state, orderItems, order.id);
      if (!String(req.body.customerName || "").trim()) throw new Error("Nama pelanggan wajib diisi");
      order.customerName = String(req.body.customerName).trim();
      order.phone = requiredPhone(req.body.phone);
      // An unpaid draft may select a different account; no balance moves here.
      delete order.customerId; registerOrderCustomer(state,order,req.body,req.user);
      order.deadline = checkoutDeadline(req.body.deadline, order.deadline);
      order.fileStatus = req.body.fileStatus || "SIAP_CETAK";
      order.fileReadiness = FILE_READINESS.includes(req.body.fileReadiness) ? req.body.fileReadiness : "UNCONFIRMED";
      if (req.body.confirmed === true) { order.confirmed = true; order.confirmedAt ||= now(); }
      const oldItems = order.items;
      const usedIds = new Set();
      order.items = orderItems.map((item, index) => {
        const source = req.body.items[index];
        const existing = oldItems.find(old => old.itemId === source.itemId && old.productId === item.productId);
        item.itemId = existing && !usedIds.has(existing.itemId) ? existing.itemId : `${order.id}-item-${crypto.randomUUID()}`;
        usedIds.add(item.itemId);
        if (existing) { item.designPic = existing.designPic; item.designPicId = existing.designPicId; item.designPicColor = existing.designPicColor; }
        return item;
      });
      if (state.posBarcodeEnabled === true && order.items.some(item => item.stockTiming === "SALE")) order.requireRetailStock = true;
      initializeOrderItems(order);
      order.productionChecks = {};
      applyDraftTax(order, priced.total, req.body.taxRateBps);
      order.updatedAt = now();
      activity(state, order, "Draft pesanan diperbarui", req.user.name);
      audit(state, req.user, "ORDER_UPDATE", `Memperbarui draft ${order.code}`, { orderId: order.id });
      return order;
    };
    const result = store.split
      ? await store.mutateScoped({ kind: 'edit', orderId: req.params.id,
        reservations: req.body.cartGuard === true, customerQuery: req.body.customerId ? null : req.body }, update)
      : typeof req.body.customerId === 'string' && req.body.customerId
      ? await store.mutateOperational({ kind: 'edit', orderId: req.params.id, trackedQuote: req.body.cartGuard === true }, update)
      : await store.mutate(update);
    res.json(sanitizeOrder(result, req.user));
  } catch (error) { next(error); }
});

app.post("/api/orders/:id/payments", requirePermission("pos.payment"), async (req, res, next) => {
  try {
    const preparedAttachment=req.body.type==='PO'&&req.body.poAttachment?await prepareImage(req.body.poAttachment):null;
    const update = (state) => {
      const order = state.orders.find((item) => item.id === req.params.id);
      if (!order) throw new Error("Pesanan tidak ditemukan");
      normalizeOrder(order);
      assertCancellationUnlocked(order);
      if (cancelled(order)) throw new Error("Pesanan yang dibatalkan tidak dapat menerima pembayaran baru");
      const type = req.body.type === "PO" ? "PO" : "PAYMENT";
      const method = type === "PO" ? "PO / TEMPO" : String(req.body.method || "").trim();
      const amount = type === "PO" ? 0 : Number(req.body.amount || 0);
      const withholding = req.body.taxWithheld === undefined ? 0 : req.body.taxWithheld;
      if (!Number.isSafeInteger(withholding) || withholding < 0) throw new Error("Potongan pajak harus berupa rupiah bulat yang tidak negatif");
      if (type === "PO" && withholding) throw new Error("Catat potongan pajak saat pembayaran, setelah PO diterbitkan");
      if (withholding && !req.body.requestId) throw new Error("Identitas transaksi potongan pajak wajib diisi");
      initializeCustomers(state);
      if(String(req.body.note || "").length>1000||String(req.body.reference || "").length>150)throw new Error("Catatan atau referensi pembayaran terlalu panjang");
      const fingerprintPayload=['payment',order.id,type,method,amount,req.body.depositAmount ?? 0,req.body.customerId || '',req.body.excessAction || '',req.body.confirmDeposit===true,String(req.body.reference || ''),String(req.body.note || ''),String(req.body.poNumber || '')];
      if (Object.hasOwn(req.body,'invoiceDiscountAmount')) fingerprintPayload.push(['invoiceDiscountAmount',req.body.invoiceDiscountAmount]);
      if (Object.hasOwn(req.body,'expectedExcess')) fingerprintPayload.push(['expectedExcess',req.body.expectedExcess]);
      if (withholding) fingerprintPayload.push(['taxWithheld',withholding]);
      const operation=req.body.requestId?checkOperation(state,req.body.requestId,fingerprintPayload,req.user):null;
      if(operation?.old)return order;
      if(req.body.requestId){const previous=order.payments.find(p=>p.requestId===req.body.requestId);if(previous){if(previous.amount!==amount||previous.type!==type||previous.method!==method||Number(previous.taxWithheld || 0)!==withholding)throw new Error('Permintaan pembayaran sudah dipakai untuk data berbeda');return order;}}
      const discountChanged = applyInvoiceDiscount(order, req.body.invoiceDiscountAmount, req.user);
      if (discountChanged) audit(state, req.user, 'ORDER_DISCOUNT', `Diskon pesanan ${order.code}`, {orderId:order.id, grossTotal:order.grossTotal, discountAmount:invoiceDiscount(order), total:order.total});
      if(!order.confirmed && !order.paymentConfirmed)for(const item of order.items){
        if (hasCappedFl280Snapshot(item)) throw Object.assign(new Error('Harga cetak FL 280 perlu ditinjau ulang. Buka Edit Pesanan untuk memperbarui draft.'), {status:409,code:'PRICE_CHANGED'});
        const product=state.products.find(p=>p.id===item.productId);
        const issue=product && minimumError(product,item.quantity);if(issue)throw new Error(issue);
        if (product) assertDesignServiceSelection(product, item.fileService?.id);
      }
      if (!Number.isFinite(amount) || amount < 0) throw new Error("Nominal pembayaran tidak valid");
      const outstanding = Math.max(0, order.total - order.paidAmount);
      if (withholding > outstanding) throw new Error("Potongan pajak melebihi sisa tagihan");
      const poNumber = String(req.body.poNumber || "").trim();
      const poAttachment = preparedAttachment;
      if (type === "PAYMENT" && amount>0 && !method) throw new Error("Metode pembayaran wajib dipilih");
      if (type === "PAYMENT" && amount <= 0 && !withholding && !Number(req.body.depositAmount) && !(order.total === 0 && invoiceDiscount(order) > 0 && !order.paymentConfirmed)) throw new Error("Nominal pembayaran wajib diisi");
      if (amount > outstanding - withholding && !req.body.excessAction) throw new Error("Nominal diterima melebihi sisa tagihan");
      if(type === "PO" && Number(req.body.depositAmount))throw new Error("Pencatatan PO tidak dapat memakai deposit; catat pembayaran secara terpisah");
      if (type === "PO" && !poNumber) throw new Error("Nomor PO wajib diisi");
      if (!order.paymentConfirmed) ensureShirtStock(state, order);
      if (poAttachment) {
        if (!/^image\/(png|jpe?g|webp)$/i.test(String(poAttachment.type || ""))) throw new Error("File PO harus berupa gambar JPG, PNG, atau WebP");
        if (!/^data:image\/(png|jpe?g|webp);base64,/i.test(String(poAttachment.dataUrl || ""))) throw new Error("Data gambar PO tidak valid");
        if (String(poAttachment.dataUrl).length > 3_500_000) throw new Error("Ukuran gambar PO maksimal 2,5 MB");
      }
      let allocation;
      if(type==='PO')order.payments.push({id:crypto.randomUUID(),requestId:req.body.requestId || null,method,type,amount:0,poNumber,poAttachment,createdAt:now(),actor:req.user.name,actorId:req.user.id,note:text(req.body.note)});
      else if (!(order.total === 0 && invoiceDiscount(order) > 0 && amount === 0 && !withholding && !Number(req.body.depositAmount))) allocation=allocateCustomerPayment(state,order,req.body,req.user,{canUse:hasPermission(req.user,'deposit.use')});
      order.paymentConfirmedAt ||= now();
      order.paymentConfirmed = true;
      order.confirmed = true; order.confirmedAt ||= now();
      order.paymentStatus = order.paidAmount >= order.total ? "LUNAS" : "BELUM_LUNAS";
      if (order.status === STATUS.WAITING_PAYMENT) {
        const products = new Map(state.products.map(product => [product.id, product]));
        const enteredAt = now();
        for (const item of order.items) {
          item.status = initialProductionStatus(item, products.get(item.productId));
          item.statusEnteredAt = item.updatedAt = enteredAt;
        }
        refreshOrderWorkflow(order, enteredAt);
      }
      const retailItems = order.items.filter(item=>item.stockTiming === "SALE" && !item.stockCommitted);
      confirmRetailStock(state, order, req.user.name, now(), {
        requireAvailable: state.posBarcodeEnabled === true || order.requireRetailStock === true
      });
      for (const item of retailItems) activity(state, order, `Penjualan ${item.productName}: stok satuan dicatat; ${item.status === "DIAMBIL" ? "pesanan diambil" : "barang siap diserahkan"}`, req.user.name, { itemId: item.itemId, productName: item.productName });
      order.updatedAt = now();
      activity(state, order, order.total === 0 && invoiceDiscount(order) > 0 ? "Tagihan lunas melalui diskon penuh; tidak ada uang masuk" : `${type === "PO" ? `Pembayaran PO ${poNumber}` : `Pembayaran ${method}`} dicatat`, req.user.name);
      audit(state, req.user, "PAYMENT_CREATE", `Mencatat pembayaran ${order.code}`, { orderId: order.id, type, method, amount, ...(withholding ? {taxWithheld:withholding} : {}), depositUsed:allocation?.used || 0,depositCredit:allocation?.credit || 0 });
      if(withholding)activity(state,order,"Potongan pajak dicatat",req.user.name,{category:"PAYMENT"});
      if(allocation?.credit)activity(state,order,"Kelebihan pembayaran disimpan sebagai deposit pelanggan",req.user.name);
      if(allocation?.used)activity(state,order,"Pembayaran melalui deposit dicatat",req.user.name);
      if(operation)finishOperation(state,req.body.requestId,operation.fingerprint,req.user,{orderId:order.id});
      return order;
    };
    const { type, method, requestId, customerId, depositAmount, reference, excessAction } = req.body;
    const bounded = type !== 'PO' && String(method || '').trim().toUpperCase() === 'TUNAI' &&
      (!customerId || typeof customerId === 'string') && !Number(depositAmount) && !reference && excessAction !== 'DEPOSIT' &&
      (!requestId || typeof requestId === 'string');
    const result = store.split
      ? await store.mutateScoped({ kind: 'payment', orderId: req.params.id, requestId, customerId,
        reference: String(reference || '').trim(), method: String(method || '').trim().toUpperCase(), reservations: true }, update)
      : bounded
      ? await store.mutateOperational({ kind: 'cash-payment', orderId: req.params.id, requestId: requestId || null, customerId }, update)
      : await store.mutate(update);
    res.json(sanitizeOrder(result, req.user));
  } catch (error) { next(error); }
});


app.post(['/api/orders/:id/cancel','/api/reports/orders/:id/cancel'], async (req, res, next) => {
  const correction = req.path.startsWith('/api/reports/');
  if(correction && (req.user.role!=='OWNER' || !hasPermission(req.user,'reports.view') || !hasPermission(req.user,'reports.money') || !hasPermission(req.user,'orders.view') || !hasPermission(req.user,'deposit.manage')))return res.status(403).json({error:'Hanya Owner yang dapat membatalkan transaksi untuk koreksi administratif dari Laporan'});
  try {
    const result = await store.mutateScoped({ kind: 'cancel', orderId: req.params.id, requestId: req.body.requestId, customerId: req.body.customerId }, state => {
      const order = state.orders.find(order => order.id === req.params.id);
      if (!order || !orderVisibleToUser(order, req.user)) throw Object.assign(new Error("Pesanan tidak ditemukan"), { status: 404 });
      normalizeOrder(order);
      assertCancellationUnlocked(order);
      // Authorize inside the same lock as cancellation so a concurrent payment
      // cannot turn an unpaid cancellation into an unauthorized reversal.
      const previous = order.cancelledAt;
      const retry = previous && state.customerOperations.some(operation => operation.requestId === req.body.requestId && operation.actorId === req.user.id && operation.result?.orderId === order.id && operation.fingerprint.startsWith('["cancel",'));
      if(correction && !retry && (req.body.expectedUpdatedAt!==order.updatedAt || req.body.expectedTotal!==order.total || req.body.expectedPaidAmount!==order.paidAmount))throw Object.assign(new Error('Transaksi berubah sejak pratinjau dibuka. Muat ulang sebelum membatalkan.'),{status:409});
      if(!correction && !retry && (order.paymentConfirmed || order.status !== STATUS.WAITING_PAYMENT ||
        order.paidAmount > 0 || order.payments.some(payment => payment.type === 'PO' || payment.amount > 0 || payment.taxWithheld > 0))) {
        throw Object.assign(new Error('Gunakan Ajukan Pembatalan untuk invoice terkonfirmasi.'), { status: 403, code: 'CANCELLATION_REQUEST_REQUIRED' });
      }
      if (!retry && !canCancelOrder(order, req.user.role, effectivePermissions(req.user), { administrative: correction })) throw Object.assign(new Error("Pembatalan langsung hanya tersedia untuk pesanan belum dibayar atau koreksi administratif Owner."), { status: 403 });
      if (!previous) commitOrderStock(state, order, now, { actor: req.user.name });
      cancelCustomerOrder(state, order, req.body, req.user);
      if (!previous) {
        activity(state, order, `Pesanan dibatalkan: ${order.cancelReason}. Stok fisik tidak otomatis dikembalikan.`, req.user.name);
        audit(state, req.user, "ORDER_CANCEL", `Membatalkan ${order.code}`, { orderId: order.id, reason: order.cancelReason, disposition: req.body.disposition, correction });
      }
      return order;
    });
    res.json(sanitizeOrder(result, req.user));
  } catch (error) { next(error); }
});
app.get('/api/orders/:id/cash-receipts',requirePermission('pos.payment'),async(req,res,next)=>{
  if(!paymentHistoryVisible(req.user.role))return res.status(403).json({error:'Riwayat pembayaran hanya tersedia untuk Owner, Manager, dan Kasir'});
  try{const state=await store.readOrderState(req.params.id, ['cashReceipts']);if(!state.orders.some(o=>o.id===req.params.id))throw new Error('Pesanan tidak ditemukan');res.json((state.cashReceipts || []).filter(r=>r.orderId===req.params.id));}catch(error){next(error);}
});

app.patch("/api/orders/:id/deadline", async (req, res, next) => {
  if (!["OWNER", "CASHIER", "MANAGER"].includes(req.user.role) || req.user.role === "MANAGER" && !hasPermission(req.user, "pos.edit")) return res.status(403).json({ error: "Deadline hanya dapat diubah Owner, Kasir, atau Manager dengan akses edit pesanan" });
  try {
    const value = req.body.deadline;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("Tanggal dan jam deadline tidak valid");
    const deadline = new Date(value).toISOString();
    const result = await store.mutateScoped({ kind: 'order', orderId: req.params.id }, (state) => {
      const order = state.orders.find((item) => item.id === req.params.id);
      if (!order || !orderVisibleToUser(order, req.user)) throw new Error("Pesanan tidak ditemukan");
      normalizeOrder(order);
      assertCancellationUnlocked(order);
      assertProjectExpectation(req.body, 'expectedUpdatedAt', order.updatedAt || null, 'STALE_ITEM_DEADLINE');
      assertProjectExpectation(req.body, 'expectedDeadline', order.deadline || null, 'STALE_ITEM_DEADLINE');
      if (order.items.every(item => item.deadline && Date.parse(item.deadline) === Date.parse(deadline))) return sanitizeOrder(order, req.user);
      const previous = order.deadline || null;
      const format = (date) => date ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Makassar" }).format(new Date(date)) + " WITA" : "Tidak ditentukan";
      order.deadline = deadline; order.updatedAt = now();
      order.items.forEach(item => { item.deadline = deadline; item.updatedAt = now(); });
      activity(state, order, `Deadline diubah: ${format(previous)} → ${format(deadline)}`, req.user.name);
      audit(state, req.user, "ORDER_DEADLINE", `Mengubah deadline ${order.code}`, { orderId: order.id, previousDeadline: previous, deadline });
      return sanitizeOrder(order, req.user);
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.patch("/api/orders/:id/design-pic", requirePermission("projects.assign"), async (req, res, next) => {
  try {
    const result = await store.mutateProjectPic(req.params.id, (state) => {
      const order = state.orders.find((item) => item.id === req.params.id);
      if (!order) throw new Error("Pesanan tidak ditemukan");
      normalizeOrder(order);
      assertCancellationUnlocked(order);
      if (!PRODUCTION_STATUSES.includes(order.status)) throw new Error("PIC hanya dapat ditetapkan pada pesanan aktif");
      assertProjectExpectation(req.body, 'expectedUpdatedAt', order.updatedAt || null, 'STALE_ITEM_PIC');
      assertProjectExpectation(req.body, 'expectedDesignPic', order.designPic || '', 'STALE_ITEM_PIC');
      const designPic = String(req.body.designPic || "").trim();
      if (!designPic) throw new Error("Nama operator wajib diisi");
      const pic = state.pics.find((item) => item.name === designPic && item.active !== false && !item.deletedAt);
      if (!pic) throw new Error("PIC tidak tersedia");
      order.designPic = pic.name;
      order.designPicId = pic.id;
      order.items.filter(item => PRODUCTION_STATUSES.includes(item.status)).forEach(item => { item.designPic = pic.name; item.designPicId = pic.id; item.designPicColor = pic.color; item.updatedAt = now(); });
      order.updatedAt = now();
      activity(state, order, `Pekerjaan diambil oleh ${designPic}`, designPic);
      return sanitizeOrder(order, req.user);
    });
    res.json(result);
  } catch (error) { next(error); }
});

registerItemWorkflowRoutes(app, { store, requirePermission, normalizeOrder, sanitizeOrder, activity, audit, now });
registerOrderHistoryRoutes(app, { store, requirePermission, normalizeOrder, sanitizeOrder, cancellationView });
registerCustomerRoutes(app, { store, requirePermission, audit });
registerGoodsReturnRoutes(app, { store, requirePermission, normalizeOrder, activity, audit });

app.patch("/api/orders/:id/status", async (req, res, next) => {
  if (req.body.status === STATUS.PICKED_UP) {
    return res.status(400).json({ error: "Pilih produk di Detail Pesanan dan isi nama pengambil.", code: "ITEM_PICKUP_REQUIRED" });
  }
  if (!canRequestStatus(req.user, req.body.status)) return res.status(403).json({ error: "Anda tidak memiliki akses mengubah status ini" });
  try {
    const result = await store.mutateScoped({ kind: 'order', orderId: req.params.id }, (state) => {
      const order = state.orders.find((item) => item.id === req.params.id);
      if (!order) throw new Error("Pesanan tidak ditemukan");
      normalizeOrder(order);
      assertCancellationUnlocked(order);
      const target = req.body.status;
      if (order.hold) { const error = new Error("Pesanan masih tertahan. Lepaskan penanda setelah kendala selesai."); error.code = "ORDER_HELD"; throw error; }
      if (!PRODUCTION_STATUSES.includes(order.status) || target !== allowedNextStatus(order.status)) throw new Error("Perpindahan status tidak valid");
      if (!allowedStatusForRole(req.user.role, order.status, target)) throw new Error("Role Anda tidak dapat memindahkan status ini");
      if (order.items.some(item => item.status !== order.status)) throw new Error("Tahapan produk berbeda. Lanjutkan status masing-masing produk melalui detail pesanan.");
      if (isDesignStage(order.status) && order.items.some(item => !item.designPic)) throw new Error("Nama PIC wajib diisi sebelum memindahkan tahap ini");
      order.status = target;
      order.statusEnteredAt = now();
      order.updatedAt = now();
      order.items.forEach(item => { item.status = target; item.statusEnteredAt = now(); item.updatedAt = now(); if (target === "SELESAI") item.completedAt = item.statusEnteredAt; });
      refreshOrderWorkflow(order, now());
      commitOrderStock(state, order, now, { actor: req.user.name });
      activity(state, order, `Status berubah menjadi ${STATUS_LABEL[target]}`, req.user.name, { status: target });
      audit(state, req.user, "ORDER_STATUS", `Mengubah ${order.code} menjadi ${STATUS_LABEL[target]}`, { orderId: order.id, status: target });
      return sanitizeOrder(order, req.user);
    });
    res.json(result);
  } catch (error) { if (error.code === "ORDER_HELD") return res.status(409).json({ error: error.message, code: error.code }); next(error); }
});

app.get("/api/stock-balances", requirePermission("stock.view"), async (_req, res, next) => {
  try {
    const { materials, inventory, inventoryCycle } = await store.readStockScanCatalog();
    const archived = new Set(materials.filter(material => material.deletedAt).flatMap(material => [material.id, material.sku]));
    res.json({ inventory: inventory.filter(stock => !archived.has(stock.materialId) && !archived.has(stock.sku)), inventoryCycle: inventoryCycleView({ inventoryCycle }) });
  } catch (error) { next(error); }
});

app.get("/api/stock-movements", requirePermission("stock.view"), async (req, res, next) => {
  try {
    const { date, category = "", search = "" } = req.query;
    const start = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00+08:00`) : NaN;
    if (date !== undefined && (!Number.isFinite(start) || witaDay(start) !== date)) {
      return res.status(400).json({ error: "Pilih satu tanggal mutasi yang valid" });
    }
    if (typeof category !== "string" || typeof search !== "string") {
      return res.status(400).json({ error: "Pilih satu kategori dan masukkan satu pencarian" });
    }
    const canViewOrders = hasPermission(req.user, "orders.view");
    const data = await store.readStockMovementState({ start: date === undefined ? undefined : start, canViewOrders });
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 15));
    const stockMovements = filterStockMovements(data, { start: date === undefined ? undefined : start, category, search });
    const movements = listStockMovements({ stockMovements, orders: data.orders }, offset, limit, canViewOrders);
    initializeStockState({ materials: data.materials, inventory: data.inventory, stockMovements: movements });
    res.json({
      movements,
      hasMore: stockMovements.length > offset + limit,
      materialCategories: materialCategoryLabels(data)
    });
  } catch (error) { next(error); }
});

app.post("/api/inventory/:sku/count", requirePermission("stock.view"), requirePermission("stock.adjust"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'stock', requestId: req.body.requestId, reservations: true }, state => {
      assertStockWritable(state);
      const stock = state.inventory.find(item => item.sku === req.params.sku);
      const material = state.materials.find(item => item.id === stock?.materialId && !item.deletedAt);
      if (!stock || stock.materialId && !material) throw new Error("Item stok tidak ditemukan");
      const timestamp = now();
      if (["stockMethod", "unit", "minStock", "rollWidthCm"].some(key => Object.hasOwn(req.body, key))) {
        if (!hasPermission(req.user, "master.materials")) throw Object.assign(new Error("Perubahan pengaturan stok memerlukan akses kelola bahan"), { status: 403 });
        if (!material) throw new Error("Pengaturan stok ini tersedia untuk bahan");
        const { stockMethod } = req.body;
        const unit = text(req.body.unit);
        if (!unit || unit.length > 40 || !["ROLL", "UNIT"].includes(stockMethod)) throw new Error("Pilih metode dan satuan kalkulasi yang valid");
        const minStock = materialMinimum(req.body.minStock ?? (stockSetupNeedsCount(material, stockMethod, unit) ? 0 : material.minStock));
        recordMaterialCount(state, material, stock, { ...req.body, unit, stockMethod }, req.user, timestamp);
        material.minStock = stock.minStock = minStock;
        return { stock, movement: state.stockMovements[0] };
      }
      verifyStockCountSnapshot(stock, req.body);
      if (stock.stockNeedsCount) throw new Error("Tetapkan saldo dalam satuan roll melalui pengaturan stok opname");
      const reserved = material ? shirtReservations(state).get(material.id) || 0 : 0;
      if (reserved && Number(req.body.stockOpeningBalance) < reserved) throw new Error(`Stok ${stock.productName} tidak boleh kurang dari ${reserved} pcs yang sudah dipesan`);
      const movement = recordPhysicalStockCount(state, stock, req.body, req.user.name, timestamp);
      if (material) material.stock = stock.quantity;
      auditStockCount(state, req.user, movement);
      return { stock, movement };
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.patch("/api/inventory/:sku", requirePermission("stock.adjust"), async (req, res, next) => {
  try {
    const update = (state) => {
      const stock = state.inventory.find((item) => item.sku === req.params.sku);
      if (!stock) throw new Error("Item stok tidak ditemukan");
      if (state.materials.some((item) => (item.id === stock.materialId || item.sku === stock.sku) && item.deletedAt)) throw new Error("Bahan sudah dihapus");
      const change = Number(req.body.change);
      if (!Number.isFinite(change) || change === 0) throw new Error("Jumlah penyesuaian tidak valid");
      if (req.body.requestId && state.stockMovements.some(move=>move.requestId===req.body.requestId && move.source!=="BARCODE" && move.source!=="CORRECTION")) return adjustPhysicalStock(state, stock, req.body, req.user.name, now());
      assertStockWritable(state);
      const { expectedUnit, expectedMethod } = req.body;
      if (expectedUnit !== undefined && expectedUnit !== stock.unit || expectedMethod !== undefined && expectedMethod !== stock.stockMethod) {
        throw Object.assign(new Error("Satuan atau metode stok telah berubah. Muat ulang lalu buka kembali form."), { status: 409 });
      }
      if (categoryKey(state.catalogOptions, stock.category, "materials") === "kaos-polos-dtf") {
        const reserved = shirtReservations(state).get(stock.materialId) || 0;
        if (Number(stock.quantity) + change < reserved) throw new Error(`Stok ${stock.productName} tidak boleh kurang dari ${reserved} pcs yang sudah dipesan`);
      }
      const result = adjustPhysicalStock(state, stock, req.body, req.user.name, now());
      audit(state, req.user, "STOCK_ADJUST", `Menyesuaikan stok ${stock.productName}`, { sku: stock.sku, change: result.movement.change, balance: stock.quantity, reason: result.movement.reason, movementId: result.movement.id, reversalOf: result.movement.reversalOf });
      return result;
    };
    const { requestId, reversalOf } = req.body;
    const result = store.split
      ? await store.mutateScoped({ kind: 'stock', requestId, reversalOf, reservations: true }, update)
      : !reversalOf && (!requestId || typeof requestId === 'string')
      ? await store.mutateOperational({ kind: 'stock', requestId: requestId || null }, update)
      : await store.mutate(update);
    res.json(result);
  } catch (error) { next(error); }
});

function normalizePermissions(values) {
  const valid = new Set(PERMISSIONS.map((item) => item.id));
  return [...new Set(Array.isArray(values) ? values : [])].filter((item) => valid.has(item));
}

app.post("/api/users", requirePermission("users.manage"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'users' }, (state) => {
      const name = text(req.body.name); const username = text(req.body.username).toLowerCase(); const pin = String(req.body.pin || "");
      const role = ROLE_PRESETS[req.body.role] ? req.body.role : "CASHIER";
      if(req.user.role!=='OWNER')throw Object.assign(new Error("Hanya Owner dapat menambahkan user dan menetapkan PIN"),{status:403});
      if (!name || name.length>200 || !username || username.length>100 || !validOwnerPin(pin)) throw new Error("Nama, username, dan PIN 4–12 digit wajib diisi");
      if (state.users.some((item) => item.username.toLowerCase() === username)) throw new Error("Username sudah digunakan");
      const pinSalt = crypto.randomBytes(16).toString("hex");
      const user = { id: crypto.randomUUID(), name, username, role, permissions: normalizePermissions(Array.isArray(req.body.permissions) ? req.body.permissions : ROLE_PRESETS[role].permissions), reportScope: req.body.reportScope || ROLE_PRESETS[role].reportScope, briefingProfile: normalizeBriefingProfile(req.body.briefingProfile), pinSalt, pinHash: hashPin(pin, pinSalt), pinOwnerAssignedAt:now(), active: req.body.active !== false, sessionVersion: 1, createdAt: now(), lastLoginAt: null };
      state.users.push(user); audit(state, req.user, "USER_CREATE", `Membuat user ${name}`, { targetUserId: user.id, role });
      return publicUser(user);
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.put("/api/users/:id", requirePermission("users.manage"), async (req, res, next) => {
  try {
    const result = await store.mutateScoped({ kind: 'users' }, (state) => {
      const user = state.users.find((item) => item.id === req.params.id && !item.deletedAt); if (!user) throw new Error("User tidak ditemukan");
      const name = text(req.body.name); const username = text(req.body.username).toLowerCase();
      const role = ROLE_PRESETS[req.body.role] ? req.body.role : user.role;
      if(req.user.role!=='OWNER'&&(user.role==='OWNER'||role==='OWNER'||(req.body.permissions || []).includes('audit.view')))throw Object.assign(new Error('Hanya Owner dapat mengelola akses Owner atau audit'),{status:403});
      if(String(req.body.pin || "") && req.user.role!=="OWNER")throw Object.assign(new Error("PIN hanya dapat diubah oleh Owner melalui Edit User"),{status:403});
      const previousAccess=JSON.stringify([user.role,user.permissions,user.reportScope,user.active,user.username]);
      if (!name || name.length>200 || !username || username.length>100) throw new Error("Nama dan username wajib diisi (maksimal 200 dan 100 karakter)");
      if (state.users.some((item) => item.id !== user.id && item.username.toLowerCase() === username)) throw new Error("Username sudah digunakan");
      if (user.id === req.user.id && req.body.active === false) throw new Error("Anda tidak dapat menonaktifkan akun sendiri");
      if (user.role === "OWNER" && role !== "OWNER" && state.users.filter((item) => item.role === "OWNER" && item.active !== false).length <= 1) throw new Error("Minimal satu Owner aktif harus tersedia");
      const permissions = normalizePermissions(Array.isArray(req.body.permissions) ? req.body.permissions : ROLE_PRESETS[role].permissions);
      if (user.id === req.user.id && !permissions.includes("users.manage")) throw new Error("Akses kelola user tidak dapat dicabut dari akun yang sedang digunakan");
      Object.assign(user, { name, username, role, permissions, reportScope: req.body.reportScope || ROLE_PRESETS[role].reportScope, briefingProfile: normalizeBriefingProfile(req.body.briefingProfile ?? user.briefingProfile), active: req.body.active !== false });
      const pin = String(req.body.pin || "");
      if (pin) { if (!validOwnerPin(pin)) throw new Error("PIN harus 4–12 digit angka"); user.pinRecoveryNeeded=false; user.pinOwnerAssignedAt=now(); user.pinSalt = crypto.randomBytes(16).toString("hex"); user.pinHash = hashPin(pin, user.pinSalt); user.sessionVersion = Number(user.sessionVersion || 1) + 1; }
      if(previousAccess!==JSON.stringify([user.role,user.permissions,user.reportScope,user.active,user.username]))user.sessionVersion=Number(user.sessionVersion||1)+1;
      audit(state, req.user, "USER_UPDATE", `Memperbarui user ${name}`, { targetUserId: user.id, role, pinChanged: Boolean(pin) });
      return publicUser(user);
    });
    res.json(result);
  } catch (error) { next(error); }
});

function materialUsedByProduct(product, materialId) {
  const sources = [product.materialSources, ...(product.fixedSizeVariants || []).map((item) => item.materialSources),
    ...(product.sizeVariants || []).map((item) => item.materialSources), ...(product.materialVariants || []).flatMap((item) => [item.materialSources, ...(item.combinations || []).map(c => c.materialSources)]),
    ...Object.entries(product.rollStockBindings || {}).filter(([width])=>(product.widths || []).includes(Number(width))).map(([,bindings])=>bindings.filter(binding=>(product.materialSources || []).some(source=>source.materialId===binding.sourceMaterialId)))];
  return sources.some((rows) => (rows || []).some((source) => source.materialId === materialId)) ||
    (product.choiceGroups || []).some((group) => (group.options || []).some((option) => option.materialId === materialId)) ||
    (product.dtfStockVariants || []).some((variant) => variant.materialId === materialId);
}

function archiveRecord(state, collection, id, user, action, label) {
  const item = state[collection].find((row) => row.id === id && !row.deletedAt);
  if (!item) throw new Error(`${label} tidak ditemukan`);
  item.active = false;
  item.deletedAt = now();
  audit(state, user, action, `Menghapus ${label.toLowerCase()} ${item.name}`, { targetId: item.id });
  return { ok: true, id: item.id };
}

app.delete("/api/products/:id", requirePermission("master.products"), async (req, res, next) => {
  try { res.json(await store.mutateScoped({ kind: 'catalog' }, state => {
    productForWrite(state, req.params.id);
    return retainProductDisplayOrder(state, () => archiveRecord(state, "products", req.params.id, req.user, "PRODUCT_DELETE", "Produk"));
  })); }
  catch (error) { next(error); }
});

app.delete("/api/materials/:id", requirePermission("master.materials"), async (req, res, next) => {
  try {
    res.json(await store.mutateScoped({ kind: 'material-delete' }, (state) => {
      const material = state.materials.find((item) => item.id === req.params.id && !item.deletedAt);
      if (!material) throw new Error("Bahan tidak ditemukan");
      const product = state.products.find((item) => item.active !== false && !item.deletedAt && materialUsedByProduct(item, material.id));
      if (product) throw new Error(`Bahan masih digunakan produk aktif ${product.name}. Pindahkan bahan pada produk terlebih dahulu.`);
      const finishing = state.finishings.find((item) => item.active !== false && !item.deletedAt && item.materialId === material.id);
      if (finishing) throw new Error(`Bahan masih digunakan finishing ${finishing.name}. Ubah atau hapus finishing terlebih dahulu.`);
      const stock = state.inventory.find((item) => item.materialId === material.id || item.sku === material.sku);
      if (Number(stock?.quantity || 0) !== 0) throw new Error("Stok bahan harus nol sebelum dihapus. Sesuaikan stok terlebih dahulu.");
      if (state.orders.some((order) => ![STATUS.DONE, STATUS.PICKED_UP].includes(order.status) &&
        (order.items || []).some((item) => (item.materials || []).some((source) => source.materialId === material.id)))) {
        throw new Error("Bahan masih dipakai pesanan yang belum siap diambil.");
      }
      return archiveRecord(state, "materials", material.id, req.user, "MATERIAL_DELETE", "Bahan");
    }));
  } catch (error) { next(error); }
});

app.delete("/api/finishings/:id", requirePermission("master.finishings"), async (req, res, next) => {
  try {
    res.json(await store.mutateScoped({ kind: 'catalog' }, state => {
      if (finishingRecords(state.finishings, { id: req.params.id }).length > 1) {
        throw Object.assign(new Error('Selesaikan pemetaan ID finishing sebelum mengarsipkan record ini.'), { status: 409, code: 'AMBIGUOUS_FINISHING_ID' });
      }
      return archiveRecord(state, "finishings", req.params.id, req.user, "FINISHING_DELETE", "Finishing");
    }));
  }
  catch (error) { next(error); }
});

app.delete("/api/machines/:id", requirePermission("master.machines"), async (req, res, next) => {
  try {
    res.json(await store.mutateScoped({ kind: 'catalog' }, (state) => {
      const product = state.products.find((item) => item.active !== false && !item.deletedAt && (item.machineIds || []).includes(req.params.id));
      if (product) throw new Error(`Mesin masih digunakan produk aktif ${product.name}. Ganti mesin produk terlebih dahulu.`);
      return archiveRecord(state, "machines", req.params.id, req.user, "MACHINE_DELETE", "Mesin");
    }));
  } catch (error) { next(error); }
});

app.delete("/api/users/:id", requirePermission("users.manage"), async (req, res, next) => {
  try {
    res.json(await store.mutateScoped({ kind: 'users' }, (state) => {
      const user = state.users.find((item) => item.id === req.params.id && !item.deletedAt);
      if (!user) throw new Error("User tidak ditemukan");
      if(req.user.role!=='OWNER'&&user.role==='OWNER')throw Object.assign(new Error('Hanya Owner dapat menghapus akun Owner'),{status:403});
      if (user.id === req.user.id) throw new Error("Anda tidak dapat menghapus akun sendiri");
      if (user.role === "OWNER" && user.active !== false && state.users.filter((item) => item.role === "OWNER" && item.active !== false && !item.deletedAt).length <= 1) {
        throw new Error("Minimal satu Owner aktif harus tersedia");
      }
      user.sessionVersion = Number(user.sessionVersion || 1) + 1;
      return archiveRecord(state, "users", user.id, req.user, "USER_DELETE", "User");
    }));
  } catch (error) { next(error); }
});


app.get("/api/reports", requirePermission("reports.view"), async (req, res, next) => {
  try {
    const range = reportRange(req.query, req.user);
    const state = await store.readReportState(range);
    res.json(measurePerformance('report', () => aggregateReport(state, req.user, req.query, range)));
  } catch (error) { next(error); }
});

app.get("/vendor/pdf-lib.min.js", (_req, res) => res.sendFile(new URL("./node_modules/pdf-lib/dist/pdf-lib.min.js", import.meta.url).pathname));
app.get("/vendor/jsbarcode-retail.min.js", (_req, res) => res.sendFile(fileURLToPath(new URL("./node_modules/jsbarcode/dist/JsBarcode.all.min.js", import.meta.url))));
app.get(["/", "/index.html"], serveApp);
app.use(express.static("public",{index:false,setHeaders(res,path){if(/\.(?:html|js|css)$/.test(path))res.set('Cache-Control','no-cache');}}));
app.get("/{*path}", serveApp);
app.use((error, _req, res, _next) => {
  const status=[401,403,404,409,413,415,422,423,429,503].includes(error.status)?error.status:400;
  const infrastructure=!error.status && error.code && !['CUSTOMER_MATCH_REQUIRED','UNPAID_PICKUP_CONFIRMATION'].includes(error.code) && !error.code.startsWith('SESSION_') && error.code!=='PIN_CHANGE_REQUIRED';
  if(status>=500||infrastructure)console.error('Request failed',{status,code:error.code || 'INTERNAL',path:_req.path});
  if(error.retryAfter)res.set('Retry-After',String(error.retryAfter));
  res.status(infrastructure?503:status).json({error:error.type==='entity.too.large'?'Ukuran data terlalu besar':error.type==='entity.parse.failed'?'Data JSON tidak valid':infrastructure?'Layanan sementara tidak tersedia. Silakan coba kembali.':error.message || 'Terjadi kesalahan',...(error.retryAfter?{retryAfter:error.retryAfter}:{}),...(error.code&&error.status?{code:error.code}:{}),...(error.code==='CUSTOMER_MATCH_REQUIRED'?{code:error.code,matches:error.matches}:{})});
});

await store.init();
if (!store.release) {
  await notificationPush.init();
  await store.initializeStartupOwner(() => {
    if(production && !validOwnerPin(appPin))throw new Error('Atur APP_PIN awal 4–12 digit angka');
    const pinSalt = crypto.randomBytes(16).toString("hex");
    return {
      id: crypto.randomUUID(), name: "Owner Manna", username: "admin", role: "OWNER",
      permissions: ROLE_PRESETS.OWNER.permissions, reportScope: "all", pinSalt,
      pinHash: hashPin(appPin || "1234", pinSalt), active: true, sessionVersion: 1,
      createdAt: now(), lastLoginAt: null
    };
  });
  await security.init();
  await backups.init();
  await initializeOwnerPinPolicy(store,security.database);
}
const realtime = store.split ? splitRealtime(store, projectEvents) : null;
if (realtime) {
  await realtime.start();
  store.onSplitCommit = realtime.committed;
  security.database.onSplitCommit = realtime.committed;
} else {
  const [projectState, securityState] = await Promise.all([store.readProjectState(), security.database.read()]);
  projectEvents.commit(projectState);
  projectEvents.sessionsCommitted(securityState.sessions);
  store.onProjectCommit = projectEvents.commit;
  security.database.onSessionsCommitted = projectEvents.sessionsCommitted;
}
if (store.release?.access !== 'validation') {
  backups.start();
  notificationPush.start();
  if (store.release) store.canRunBackgroundJobs().then(allowed=>allowed && backups.capture())
    .catch(()=>console.error('Initial controlled backup was deferred'));
}
const httpServer=app.listen(port, store.release?.access === 'validation' ? '127.0.0.1' : '0.0.0.0', () => console.log(`Manna POS berjalan di port ${port}`));
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{backups.stop();projectEvents.close();httpServer.close(async()=>{await notificationPush.stop();await realtime?.stop();if(store.pool)await store.pool.end();process.exit(0);});setTimeout(()=>process.exit(1),25000).unref();});
