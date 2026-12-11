import { CATALOG_REVISIONS, changedRevisions } from './data-revision-policy.js';
import { createCancellationUI } from './cancellation-ui.js';
import { createNotificationSettings } from './notification-settings.js';
import { CANCELLATION_LOCK_MESSAGE, cancellationLocked } from './cancellation-rules.js';
import { createDataRevisionSync } from './data-revision-sync.js';
import { cartReviewImpact, confirmAppUpdate, confirmPriceRefresh, refreshPreservingView } from './cart-refresh-review.js';
import { grossUpQuote, taxRateBps, taxWithheld } from './order-tax.js';
import { inventoryNotice } from './inventory-cycle.js';
import { invoiceDetailHtml, invoicePaymentHistoryHtml } from './invoice-detail.js';
import { canPickUpOrders, pickupItemReady } from './order-pickup.js';
import { closePickupDialogs, openPickupDialog } from './order-pickup-ui.js';
import { closeProjectItems, openProjectItem, syncProjectItem } from './project-item-ui.js';
import { applyProjectDeltas, createProjectLive, PROJECT_CONFLICT_MESSAGE } from './project-live.js';
import { createProjectBoardDom } from './project-board-dom.js';
import { PRODUCTION_STATUSES, productionStatusLabel, canMoveProduction, driveLink, productionSpecification } from './project-item.js';
import {createMasterFilters,bindMasterFilters,compareMasterNames} from './master-filters.js';
import {bindBackdropClose,trackDialogMutation} from './dialog-dismiss.js';
import {A3_STICKER_CATEGORY,A3_STICKER_CATEGORY_ID,a3CategoryKind,a3Choices,a3QuickProducts,isA3CatalogProduct} from './a3-selection.js';
import { isPaperProductCategory } from './paper-product-tabs.js';
import {
  HOME_FEATURED_GROUP, productCatalogMode, productCategoryId, PRODUCT_DISPLAY_ORDER_VERSION_KEY, sortProductsByDisplayOrder
} from './product-display-order.js';
import { openProductDisplayOrder } from './product-order-ui.js';
import { isMerchandise, isQuickSale } from './product-kind.js';
import { createSecurityUI } from './security-ui.js';
import { createPrintHelperUI } from './print-helper-ui.js';
import { createReportsUI } from './reports-ui.js';
import { masterPanelHeader } from './page-header.js';
import { openProductEditor } from './product-editor.js';
import { availableVariants } from './product-variants.js';
import { FINISHING_TYPES, finishingRecords, finishingRecordVersionKey, finishingReferences, finishingType, finishingTypeLabel, groupFinishingDisplay } from './finishing-types.js';
import { openFinishingOrder } from './finishing-order-ui.js';
import { canUseProductFinishing } from './finishing-availability.js';
import { normalizeSaleUnit, normalizeSaleUnitOptions, saleUnitBasis, productSaleUnit, productPriceUnitLabel, defaultWholesaleBasis } from './sale-units.js';
import { invoiceDiscount, settledOrder, discountPrintLines } from './order-discount.js';
import { bindPaymentDiscount } from './payment-discount-ui.js';
import { installFormValidation, setFieldRequired } from './form-validation.js';
import { paymentDialogHtml } from './payment-dialog.js';
import { createHomeCampaignUI } from './home-campaign-ui.js';
import { homeFeaturedSectionHtml, homeProductsHtml } from './pos-home.js';
import { productCardContent } from './product-card.js';
import { minimumQuantity, minimumError, purchaseUnit, purchaseMultiple, firstPurchaseQuantity, roundPurchaseQuantity, purchaseMultipleError, spandukTemplatePrintPrice, templateDesignUnits, wholesaleBasis, wholesaleUnits, wholesaleGroupKey, tierForUnits, usesPrintAreaTier } from './product-pricing.js';
import { returnableRetailItem } from "./goods-return-rules.js";
import { openGoodsReturn, mountGoodsReturnHistory, closeGoodsReturns, goodsReturnReportHtml } from "./goods-returns-ui.js";
import { checkoutDeadlineHtml, bindCheckoutDeadline } from "./checkout-deadline.js";
import { mountPosSearch } from "./pos-search.js";
import { posCategoryIcon } from "./pos-category-icons.js";
import { barcodeFeedback, mountBarcodeScanner } from "./pos-barcode-scan.js";
import { mountBarcodeRegistration, mountProductBarcodes, posBarcodeSettings } from "./pos-barcode-admin.js";
import { openBarcodePrint } from "./pos-barcode-print.js";
import { installDatePickers } from "./date-picker.js";
import { createCustomersUI } from "./customers-ui.js";
import { cashReceiptHtml, depositInvoiceLines } from "./customer-documents.js";
import { openSheetProfiles } from "./sheet-profile-ui.js";
import { effectivePriceTiers, updateWholesalePrices } from "./wholesale-prices.js";
import { sheetCalculatorHtml, bindSheetCalculator, sheetProfileOptions } from "./sheet-calculator-ui.js";
import { sheetSpecification } from "./sheet-calculator.js";
import { imageGeometry, supportsOutdoorAllowance, supportsAutoRollWidth, suggestedOutdoorWidth, outdoorCapacity, hasCappedFl280Snapshot } from "./outdoor-sizing.js";
import { rollCalculationVersionForLine, supportsRollPlacement, supportsOutdoorPlacement, selectRollPlacement, rollPlacementNote, usesLfRollPlacement } from "./roll-placement.js";
import { hasPreviousLfCalculation, retainsLfDraftPrice } from "./lf-draft-pricing.js";
import { rollConfigurationHtml, syncRollConfigurator, bindRollDetails } from "./roll-configurator.js";
import { printFinishingInputs, printFinishingSections, readPrintFinishings, restorePrintFinishings, bindPrintFinishings } from "./print-finishing.js";
import { configurationSections, productInformationHtml, configurationNotes, configurationActions, bindConfigurationNotes, usesStickyQuantityFooter } from "./product-configurator.js";
import { designServiceAvailable, designServiceIssue } from './product-design-service.js';
import { bindShirtStockSelection } from "./dtf-stock-selection.js";
import { MAX_DTF_VARIANTS, dtfPackageKey, dtfLinePrice } from "./dtf-variants.js";
import { updateDtfWholesalePrices } from './dtf-wholesale-prices.js';
import { dtfProductEditor } from "./dtf-product-editor.js";
import { createOrderHistory } from "./order-history-ui.js";
import { paymentReceipts } from "./order-history.js";
import { paymentReceiptHtml } from "./payment-documents.js";
import { invoiceReceiptHtml, workOrderHtml } from "./thermal-documents.js";
import { prepareThermalPrint } from "./thermal-print.js";
import { ACTIVE_PRODUCTION_STATUSES, projectJobs, itemQuantityLabel } from "./item-workflow.js";
import { projectDeadlineInfo } from "./project-deadline.js";
import { PROJECT_STAGES, sortProjectDeadlines, projectPicTone } from "./project-management.js";
import { holdLabel } from "./hold-label.js";
import { ensureCartIds, addCartLine, editCartLine, plainRetailLine } from "./cart.js";
import { committedCartAddition, revealCartLine } from "./cart-summary.js";
import { mountAnimatedCurrency } from "./animated-currency.js";
import { restoreCartEditor, restoreCartDesign, cartSheetDraft } from "./cart-editor.js";
import { requiredPhone } from "./customer-validation.js";
import { openPurchaseOrder } from "./po-documents.js";
import { mountAssets, openAssetForm, openAssetDetail } from "./assets-ui.js";
import { createOrderAssistance, briefingProfileOptions } from "./order-assistance-ui.js";
import { needsFile, cancelled, paymentHistoryVisible } from "./order-rules.js";
import { normalizeFinishingTiers, FINISHING_SOURCES, FINISHING_SIZE_RULES } from "./finishing-pricing.js";
import { mountEmployees, hasUnsavedPayroll, discardPayrollDrafts, clearEmployeeSession } from "./employees-ui.js";
import { createToastProvider, reportOperationError } from "./toast.js";
installDatePickers();
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Makassar" });
const projectDateFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Makassar" });
function localDateTimeInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}
function makassarInputToIso(value) { return value ? new Date(`${value}:00+08:00`).toISOString() : ""; }
const defaultProductCategories = [
  ["all", "Home"], ["outdoor", "Outdoor"], ["print-a3", "Print A3+"], [A3_STICKER_CATEGORY_ID, A3_STICKER_CATEGORY], ["lf-poster", "LF Poster"],
  ["lf-sticker", "LF Sticker"], ["display-banner", "Display & Banner"],
  ["merchandise", "Merchandise"], ["atk", "ATK"], ["akrilik", "Akrilik"], ["stempel", "Stempel"]
];
function slug(value) { return String(value || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function productCategories() {
  const labels = state.catalogOptions?.categories?.length ? state.catalogOptions.categories : defaultProductCategories.filter(([id]) => id !== "all").map(([, label]) => label);
  return [["all", "Home"], ...labels.map((label) => [categoryId(label), label])];
}
function categoryId(label, kind = "products") {
  return kind === "products" ? productCategoryId(state.catalogOptions, label) : state.catalogOptions.materialCategoryKeys?.[label] || slug(label);
}
function canManageSettings() { return ["OWNER", "ADMIN"].includes(state.currentUser?.role); }
function activePics() { return state.pics || []; }
function picSelectOptions(order, pics = activePics()) {
  const current = order.designPic || "";
  const legacy = current && !pics.some((pic) => pic.name === current) ? `<option value="${escapeHtml(current)}" selected disabled>${escapeHtml(current)} (riwayat)</option>` : "";
  return legacy + pics.map((pic) => `<option value="${escapeHtml(pic.name)}" ${current === pic.name ? "selected" : ""}>${escapeHtml(pic.name)}</option>`).join("");
}
const fileServices = [
  { id: "READY", name: "File Siap Cetak", price: 0 },
  { id: "DESIGN_A", name: "Biaya Design A", price: 25000 },
  { id: "DESIGN_B", name: "Biaya Design B", price: 35000 },
  { id: "DESIGN_C", name: "Biaya Design C", price: 50000 },
  { id: "DESIGN_D", name: "Biaya Design D", price: 80000 }
];
const atkGroups = ["Amplop", "Alat tulis", "Map & arsip", "Perekat", "Kertas & label", "ID & lanyard", "Peralatan lainnya"];
const state = {
  products: [], allProducts: [], productDisplayOrder: {}, materials: [], finishings: [], finishingDisplayOrder: {}, machines: [], orders: [], pics: [], inventory: [], shirtStock: [], stockMovements: [], statusLabels: {}, catalogOptions: { categories: [], materialCategories: [], saleUnits: [], priceBases: [] }, categoryScroll: 0,
  currentUser: null, permissions: [], permissionCatalog: [], rolePresets: {}, users: [], auditLogs: [],
  posBarcodeEnabled: false, posBarcodeCodes: [],
  cart: [], view: location.hash === "#stock" ? "stock" : "pos", selectedProduct: null, selectedCategory: "all", atkGroup: "Semua", editingOrderId: null,
  masterTab: "products", categorySettingsKind: "products", projectView: "list", projectSearch: "", projectStatus: "all", projectDeadlineSort: "nearest",
  projectCollapsed: new Set(["DIAMBIL"]),
  draft: { customerName: "", phone: "", deadline: "", fileStatus: "SIAP_CETAK", fileReadiness: "UNCONFIRMED" }
};
const masterFilters=createMasterFilters({identity:()=>state.currentUser?.id});
let csrfToken='', revisionMutations = 0;
let lastScannedCartId = null;
const cartRefreshIssues = new Map();
let cartReviewBlocked = false, cartReviewRevision, displayedCatalogRevision;
const toast = createToastProvider();
const securityUI=createSecurityUI({api,user:()=>state.currentUser,e:escapeHtml,toast,onSignOut:()=>showLogin()});
const root = document.querySelector("#view-root");
// A local benchmark can opt in before loading this module. No data leaves the browser.
const uiTiming = globalThis.__MANNA_PROFILE_UI__ === true ? performance : null;
function finishUiTiming(name, start, detail) {
  if (start !== undefined) uiTiming.measure('manna-' + name, { start, end: uiTiming.now(), detail });
}
let animatedCartTotal;
const dialog = document.querySelector("#order-dialog");
const printDocument = document.querySelector("#print-document");
const printHelper=createPrintHelperUI({api,identity:()=>state.currentUser?.id,toast});
const customersUI=createCustomersUI({state,root,api,masterFilters,moneyField,bindMoneyInputs,parseMoney,e:escapeHtml,money:n=>rupiah.format(n),date:value=>dateFormat.format(new Date(value))+' WITA',toast,can,header:masterHeader,
  bindHeader:bindMasterTabs,
  openOrder:async id=>{try{const order=await api('/api/order-history/'+id);const index=state.orders.findIndex(o=>o.id===id);if(index>=0)state.orders[index]=order;else state.orders.push(order);if(dialog.open)dialog.close();openOrder(id);}catch(error){toast(error.message,'error');}},
  print:html=>showPrintDocument(html,'payment-receipt')
});
window.addEventListener('customer-extra-payment',event=>openPaymentDialog(event.detail));
const orderHistory = createOrderHistory({ state, root, api, escapeHtml, rupiah, openOrder, toast,
  onAction:(action,order)=>{
    if(action==='edit')startEditOrder(order);
    else if(action==='payment')openPaymentDialog(order);
    else return printOrder(order,action==='invoice'?'invoice':action==='spk'?'spk':'receipt');
  }
});
const assistance = createOrderAssistance({
  state, root, dialog, api, toast, escapeHtml, rupiah, dateFormat, canAuto: () => !hasUnsavedPayroll() && !document.querySelector(".project-item-dialog[open]"),
  openOrder: async (id, { payment, itemId }) => {
    const uid = state.currentUser?.id;
    let order;
    if (can("orders.view")) order = await api(`/api/order-history/${encodeURIComponent(id)}`);
    else { await load(); order = state.orders.find(o => o.id === id); }
    if (uid !== state.currentUser?.id || dialog.open) return;
    if (!order) return toast("Pesanan tidak lagi tersedia untuk akun ini", "error");
    if (payment && can("pos.payment") && can("projects.money") && !cancelled(order) && Number(order.total) > Number(order.paidAmount || 0)) return openPaymentDialog(order);
    const index = state.orders.findIndex(o => o.id === id);
    if (index >= 0) state.orders[index] = order; else state.orders.push(order);
    if(itemId)return openProjectOrder(id,itemId);
    openOrder(id, false, itemId);
  },
  refreshProjects: () => projectLive.reconcile(),
  useRepeat: quote => {
    unmountCartTotal();
    resetCartReview();
    replaceOrderCart(quote.items.map(cartLineFromPricedItem)); savedTemplateItems.clear(); state.editingOrderId = null;
    state.draft = { customerId:quote.customerId || null,customerName: quote.customerName, phone: quote.phone, deadline: "", fileStatus: "SIAP_CETAK", fileReadiness: "UNCONFIRMED" };
    state.selectedProduct = state.cart[0]?.productId || null;
    state.selectedCategory = categoryKey(state.products.find(p=>p.id===state.selectedProduct) || {});
    state.view = "pos"; configurationDrafts.clear(); dialog.close(); render();
  }
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function parseMoney(value) { return Number(String(value ?? "").replace(/[^0-9-]/g, "")) || 0; }
function formatMoneyValue(value) { return parseMoney(value).toLocaleString("id-ID"); }
function moneyField(name, value, attributes = "") { return `<span class="money-input"><b>Rp</b><input name="${name}" type="text" inputmode="numeric" value="${value === "" && attributes.includes("data-optional-money") ? "" : formatMoneyValue(value)}" ${attributes}></span>`; }
function bindMoneyInputs(container = document) {
  container.querySelectorAll(".money-input input").forEach((input) => {
    input.addEventListener("input", () => { const cursorAtEnd = input.selectionStart === input.value.length; input.value = input.dataset.optionalMoney !== undefined && !input.value.trim() ? "" : formatMoneyValue(input.value); if (cursorAtEnd) input.setSelectionRange(input.value.length, input.value.length); input.dispatchEvent(new CustomEvent("moneychange", { bubbles: true })); });
    input.addEventListener("focus", () => input.select());
  });
}

async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (mutation) revisionMutations += 1;
  const finishMutation = trackDialogMutation(document, method);
  try {
    const requestUser = state.currentUser?.id;
    const version = masterEditVersion(path, method);
    const response = await fetch(path, {
      ...options, headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-Manna-CSRF': csrfToken } : {}),
        ...(version ? { 'X-Manna-Record-Version': version } : {}), ...(options.headers || {}) }
    }).catch(error => {
      if (error instanceof TypeError) throw new TypeError("Gagal terhubung ke server. Periksa koneksi.", { cause: error });
      if (error.name === 'TimeoutError') throw Object.assign(new Error('Waktu menunggu respons habis. Periksa koneksi.'), { name: error.name, cause: error });
      throw error;
    });
    const parseStarted = uiTiming?.now();
    const body = await response.json().catch(() => ({}));
    if (uiTiming && path === '/api/orders/check') finishUiTiming('cart-response-body', parseStarted);
    if (requestUser && requestUser !== state.currentUser?.id && path !== '/api/login' && path !== '/api/session') throw new Error('Akun telah berubah. Muat ulang data.');
    if (body.csrfToken) csrfToken = body.csrfToken;
    if (response.status === 401 && path !== '/api/login' && body.code !== 'AUTH_FAILED') showLogin();
    if (!response.ok) throw Object.assign(new Error(response.status >= 500 ? 'Layanan sementara tidak tersedia.' : body.error || 'Permintaan gagal'), {
      code: body.code, matches: body.matches, retryAfter: body.retryAfter, status: response.status, outstanding: body.outstanding
    });
    return body;
  } finally {
    finishMutation();
    if (mutation) revisionMutations -= 1;
  }
}

function masterEditVersion(path, method) {
  if (state.view !== 'master' || !['PUT', 'PATCH', 'DELETE'].includes(method)) return undefined;
  const match = /^\/api\/(products|materials|finishings|machines|pics)\/([^/?]+)/.exec(path);
  return match ? state.recordVersions?.[`${match[1]}/${decodeURIComponent(match[2])}`] : undefined;
}

const dataSync = createDataRevisionSync({
  api, toast, currentVersion: document.querySelector('meta[name=manna-app-version]')?.content,
  notificationsEnabled: () => can('orders.cancellation.request') || can('notifications.view'),
  indicator: ({ pending, offline }) => {
    const button = document.querySelector('#refresh-btn');
    button.querySelector('[data-refresh-indicator]').hidden = !pending;
    button.title = pending ? 'Pembaruan data tersedia' : 'Muat ulang data';
    document.querySelector('[data-sync-connection]').textContent = offline ? 'Sinkronisasi terputus' : 'Sistem aktif';
  },
  applyAutomatic: applyAutomaticRefresh, applyManual: applyManualRefresh, onUpdate: requestAppUpdate
});

const notificationSettings = createNotificationSettings({ api, escapeHtml, currentUser: () => state.currentUser });
const cancellationUI = createCancellationUI({
  api, toast, escapeHtml, rupiah, currentUser: () => state.currentUser, playSound: notificationSettings.play,
  onChanged: request => { void refreshCancellationOrder(request); }
});

async function refreshCancellationOrder(request) {
  const identity = state.currentUser?.id;
  if (!identity) return;
  customersUI.invalidate();
  if (request?.status === 'APPROVED' && state.view === 'pos') void customersUI.refreshSelectedBalance().catch(() => {});
  if (state.view === 'order-history') void orderHistory.refresh().catch(() => {});
  const invoice = dialog.querySelector('.invoice-detail');
  const orderId = invoice?.dataset.orderId;
  if (!dialog.open || !orderId || request?.orderId && request.orderId !== orderId) return;
  try {
    const updated = await api('/api/order-history/' + encodeURIComponent(orderId));
    if (!dialog.open || !invoice.isConnected || identity !== state.currentUser?.id) return;
    const index = state.orders.findIndex(order => order.id === orderId);
    if (index >= 0) state.orders[index] = updated;
    const scroll = invoice.querySelector('.invoice-detail-body').scrollTop;
    showOrderDetail(updated);
    dialog.querySelector('.invoice-detail-body').scrollTop = scroll;
  } catch (error) { if (invoice.isConnected && identity === state.currentUser?.id) toast(error.message, 'error'); }
}

function resetCartReview() {
  cartRefreshIssues.clear();
  cartReviewBlocked = false;
  cartReviewRevision = undefined;
}

function safeDataRefresh() {
  return !revisionMutations && !cartPending && !document.querySelector('dialog[open]') &&
    !root.querySelector('[data-saving=true]') && !(state.view === 'employees' && hasUnsavedPayroll());
}

function requestAppUpdate(reload) {
  const busy = () => revisionMutations || cartPending || document.querySelector('dialog.payment-dialog[data-saving], form[data-saving=true], .payment-dialog form[inert], [data-uploading=true]');
  const apply = () => {
    if (busy()) { toast('Tunggu sampai penyimpanan atau pembayaran selesai.', 'warning'); return; }
    reload();
  };
  if (busy()) { toast('Tunggu sampai penyimpanan atau pembayaran selesai.', 'warning'); return; }
  const draft = state.draft;
  if (state.cart.length || state.editingOrderId || draft.customerName || draft.phone || draft.deadline || draft.taxEnabled ||
      configurationDrafts.size || document.querySelector('dialog[open], input[type=file]') ||
      state.view === 'employees' && hasUnsavedPayroll()) {
    confirmAppUpdate(apply);
  } else apply();
}

const refreshSection = (view, section) => api(`/api/data-refresh?view=${view}&section=${section}`);
const requestCartReview = (items, editingOrderId, includeCatalog = false) => api('/api/orders/check', {
  method: 'POST', signal: AbortSignal.timeout(10_000), body: JSON.stringify({ items, editingOrderId, review: true, includeCatalog })
});

function paintRefresh(view) {
  refreshPreservingView(root, () => {
    if (view === 'pos') renderPos({ preserveCheckout: true });
    if (view === 'master') renderMaster();
  });
}

async function applyAutomaticRefresh(view, groups, observed) {
  if (groups.includes('cancellations') && await cancellationUI.recoverRevision(observed)) {
    dataSync.accept(observed, { groupNames: ['cancellations'], view });
  }
  const identity = state.currentUser?.id;
  if (view === 'stock' && groups.some(group => group === 'inventory' || group === 'production')) {
    const ui = await getStockUi();
    if (view === state.view && identity === state.currentUser?.id) await ui.refreshStock();
    return;
  }
  if (!safeDataRefresh()) return;
  const valid = () => identity === state.currentUser?.id && view === state.view && safeDataRefresh();
  if (view === 'order-history' && groups.includes('orders')) return orderHistory.refresh();
  if (groups.includes('customers')) {
    const customerSnapshot = view === 'pos' ? await customersUI.refreshSelectedBalance()
      : view === 'master' && state.masterTab === 'customers' ? await customersUI.refreshDirectory() : null;
    if (!valid()) return;
    if (customerSnapshot !== undefined) dataSync.accept(customerSnapshot || observed, { groupNames: ['customers'] });
  }
  if (groups.includes('inventory')) {
    const snapshot = await refreshSection(view, 'inventory');
    if (!valid()) return;
    Object.assign(state, snapshot.data);
    if (view === 'master' && state.masterTab === 'materials') paintRefresh(view);
    dataSync.accept(snapshot.revision);
  }
  if (groups.includes('permissions') && view === 'master') {
    const snapshot = await refreshSection(view, 'permissions');
    if (!valid()) return;
    Object.assign(state, snapshot.data);
    if (state.masterTab === 'users') paintRefresh(view);
    dataSync.accept(snapshot.revision);
  }
}

async function applyManualRefresh(view, options) {
  if (!safeDataRefresh()) {
    toast('Pembaruan akan diterapkan setelah jendela ditutup.', 'info');
    return { deferred: Boolean(document.querySelector('dialog[open]')) };
  }
  const identity = state.currentUser?.id;
  const valid = () => identity === state.currentUser?.id && view === state.view && safeDataRefresh();
  try {
    if (view === 'projects') { await projectLive.reconcile(); return; }
    if (view === 'reports') { await reportsUI.mount(); return; }
    if (view === 'order-history') return { revision: await orderHistory.refresh() };
    if (view === 'stock') {
      const ui = await getStockUi();
      if (!valid()) return { deferred: true };
      await ui.refreshStock();
      return;
    }
    if (view === 'master' && state.masterTab === 'customers') {
      customersUI.invalidate();
      const revision = await customersUI.refreshDirectory();
      if (!valid()) return;
      if (revision) dataSync.accept(revision);
      if (!can('master.view')) return;
    }
    if (view === 'employees') { render(); return; }
    if (view !== 'pos' && view !== 'master') return;
    if (view === 'pos' && state.cart.length) {
      const cart = state.cart, orderId = state.editingOrderId;
      const quote = await requestCartReview(cart, orderId, true);
      if (!valid() || state.cart !== cart || orderId !== state.editingOrderId) return { deferred: Boolean(document.querySelector('dialog[open]')) };
      dataSync.observe(quote.revision);
      if (quote.invalid.length) {
        Object.assign(state, quote.catalog);
        displayedCatalogRevision = quote.revision;
        cartRefreshIssues.clear();
        for (const issue of quote.invalid) cartRefreshIssues.set(cart[issue.index].cartId, issue.reason);
        cartReviewBlocked = true;
        paintRefresh(view);
        toast('Periksa item yang ditandai sebelum melanjutkan.', 'warning');
        return;
      }
      const changes = cartReviewImpact(cart, quote);
      const apply = () => {
        if (!valid() || state.cart !== cart || orderId !== state.editingOrderId) return;
        Object.assign(state, quote.catalog);
        displayedCatalogRevision = quote.revision;
        state.cart = quote.items.map((item, index) => ({
          ...cartLineFromPricedItem({ ...item, itemId: cart[index].itemId }), cartId: cart[index].cartId
        }));
        resetCartReview();
        cartReviewRevision = quote.revision;
        state.cartCheck = null;
        paintRefresh(view);
        dataSync.accept(quote.revision, { groupNames: CATALOG_REVISIONS });
      };
      if (changes.length) {
        cartReviewBlocked = true;
        syncCartBusy();
        let rate = 0;
        try { if (state.draft.taxEnabled) rate = taxRateBps(state.draft.taxRate); } catch { /* The checkout still validates the draft tax field. */ }
        const totalFor = total => rate ? grossUpQuote(total, rate).total : total;
        confirmPriceRefresh({ cart, quote, changes, totalFor, money: amount => rupiah.format(amount), escapeHtml, apply });
      } else apply();
      return;
    }
    const snapshot = await refreshSection(view, 'catalog');
    if (!valid()) return { deferred: Boolean(document.querySelector('dialog[open]')) };
    Object.assign(state, snapshot.data);
    if (view === 'pos') displayedCatalogRevision = snapshot.revision;
    paintRefresh(view);
    if (!options.checkout) toast('Data terbaru sudah dimuat.');
    return { revision: snapshot.revision };
  } catch (error) {
    if (identity === state.currentUser?.id) toast(error.message, 'error');
  }
}

function showLogin() {
  stockUi?.unmount();
  dataSync.stop();
  resetCartReview();
  state.recordVersions = {};
  state.productDisplayOrder = {};
  state.finishingDisplayOrder = {};
  displayedCatalogRevision = undefined;
  stopProjectLive();
  cancellationUI.reset();
  notificationSettings.close();
  toast.clear();
  unmountCartTotal();
  masterFilters.clear();
  savedTemplateItems.clear();
  securityUI.reset();csrfToken='';loadSequence++;
  replaceOrderCart();state.editingOrderId=null;state.draft={customerName:'',phone:'',deadline:'',fileStatus:'SIAP_CETAK',fileReadiness:'UNCONFIRMED'};
  for(const name of ['products','allProducts','orders','materials','finishings','machines','users','auditLogs','inventory','stockMovements','shirtStock'])state[name]=[];
  printHelper.reset();
  closeNavigation();
  homeCampaignUI.reset(); orderHistory.reset(); customersUI.reset(); closeGoodsReturns();
  clearEmployeeSession(); reportsUI.reset();
  state.currentUser = null;
  stopPosBarcodeScanner();
  assistance.resetSession(); closePickupDialogs(); closeProjectItems();
  state.permissions = [];
  root.innerHTML = "";
  dialog.close();
  printDocument.innerHTML = "";
  document.body.classList.remove("printing");
  document.querySelector('[data-view="employees"]').classList.add("hidden");
  document.querySelector("#login-view").classList.remove("hidden");
  document.querySelector("#app-shell").classList.add("hidden");
}

function unconfirmedRequest(error) {
  return !error.status || error.status === 408 || error.status >= 500;
}
function showApp() {
  document.querySelector("#login-view").classList.add("hidden");
  document.querySelector("#app-shell").classList.remove("hidden");
  cancellationUI.consumeDeepLink();
}

function can(permission) { return state.permissions.includes(permission); }
const viewPermissions = { pos: "pos.view", "order-history": "orders.view", projects: "projects.orders", stock: "stock.view", reports: "reports.view", master: "master.view" };
function canView(view) { if(view==="master")return can("master.view")||can("customers.view");return view === "employees" ? canManageSettings() : can(viewPermissions[view]); }
function firstAllowedView() { return Object.keys(viewPermissions).find((view) => canView(view)) || "none"; }

let loadSequence = 0;
async function load() {
  state.cartCheck = null; customersUI.invalidate();
  const sequence = ++loadSequence;
  if (state.view !== "projects") stopProjectLive();
  const data = await api(`/api/bootstrap?view=${encodeURIComponent(state.view)}`);
  if (sequence !== loadSequence) return;
  Object.assign(state, data);
  if (state.view === 'pos') displayedCatalogRevision = data.revision;
  document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("hidden", !canView(button.dataset.view)));
  if (!canView(state.view)) state.view = firstAllowedView();
  document.querySelector("#current-user-name").textContent = state.currentUser?.name || "—";
  document.querySelector("#current-user-role").textContent = state.currentUser?.roleLabel || "—";
  document.querySelector("#active-count").textContent = (state.view === 'projects' ? projectOrders() : state.orders).filter(order => ACTIVE_PRODUCTION_STATUSES.includes(order.status)).length;
  render();
  if (state.view === 'pos' && state.cart.length && cartReviewRevision && changedRevisions(cartReviewRevision, data.revision, CATALOG_REVISIONS).length) {
    dataSync.accept(data.revision, { groupNames: ['inventory', 'customers'] });
  } else dataSync.accept(data.revision);
  assistance.onLoad();
}

let productSearchCleanup;
function render() {
  dataSync.activate(state.currentUser?.id, state.view);
  if (state.view !== "projects") stopProjectLive();
  cancellationUI.connect(state.view);
  if (state.view !== "pos") {
    unmountCartTotal();
    stopPosBarcodeScanner();
    homeCampaignUI.stopHome();
    productSearchCleanup?.();
    productSearchCleanup = null;
  }
  if (state.view !== "stock") stockUi?.unmount();
  document.querySelectorAll(".nav-item").forEach((button) => {
    const active = button.dataset.view === state.view;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  });
  document.querySelector("#page-title").textContent = { pos: "Point of Sale", "order-history": "Status Order", projects: "Project Management", stock: "Stok Bahan", reports: "Laporan", master: "Master Data", employees: "Karyawan", none: "Akses Terbatas" }[state.view];
  if (state.view === "none") root.innerHTML = '<div class="category-empty"><strong>Belum ada menu yang dapat diakses</strong><p>Hubungi Admin atau Owner untuk mengatur permission akun ini.</p></div>';
  if (state.view === "pos") renderPos();
  if (state.view === "order-history") orderHistory.mount();
  if (state.view === "projects") renderProjects();
  if (state.view === "stock") renderStock();
  if (state.view === "reports") renderReports();
  if (state.view === "master") renderMaster();
  if (state.view === "employees" && canManageSettings()) mountEmployees({ root, dialog, printDocument, api, toast, escapeHtml, moneyField, parseMoney, bindMoneyInputs, rupiah, isActive: () => state.view === "employees" && canManageSettings() });
}

function selectedProduct() { return state.products.find((p) => p.id === state.selectedProduct); }
function discountActive(product, at = new Date()) {
  const discount = product?.discount;
  if (!discount?.enabled || Number(discount.value || 0) <= 0) return false;
  const timestamp = at.getTime();
  return (!discount.startsAt || timestamp >= new Date(discount.startsAt).getTime()) && (!discount.endsAt || timestamp <= new Date(discount.endsAt).getTime());
}
function promoPrice(product, price, at) {
  if (!discountActive(product, at)) return Number(price || 0);
  const value = Number(product.discount.value || 0);
  return product.discount.type === "nominal" ? Math.max(0, Number(price) - value) : Math.max(0, Math.round(Number(price) * (1 - Math.min(value, 100) / 100)));
}
function discountLabel(product) { return product.discount?.type === "nominal" ? `Hemat ${rupiah.format(product.discount.value)}` : `Diskon ${Number(product.discount?.value || 0)}%`; }
function billedLength(value, increment = 0.5) {
  const step = Number(increment) > 0 ? Number(increment) : 0.5;
  return Math.max(1, Number((Math.ceil(Number(value || 1) / step - 1e-9) * step).toFixed(4)));
}
function productBase(product, width, length, quantity, fixedVariant = null, materialVariant = null, combination = null, pricingContext = null) {
  const billed = pricingContext?.rollPlacement?.billedLength ?? billedLength(length, product.billingIncrement);
  const fixedPrintPrice = spandukTemplatePrintPrice(product, width, length);
  const unitsPerProduct = fixedVariant || (fixedPrintPrice !== null && product.priceBasis === 'unit') ? 1 : product.priceBasis === 'sqm' ? Number(width) * billed : billed;
  const units = unitsPerProduct * Number(quantity);
  let pricingQuantity = wholesaleUnits(product,{...pricingContext,width,billedLength:billed,quantity,sizeVariantId:fixedVariant?.id});
  if (fixedPrintPrice !== null) {
    const unitPrice = fixedPrintPrice / unitsPerProduct;
    return { billed, units, wholesaleQuantity:pricingQuantity, total:fixedPrintPrice * Number(quantity), unitPrice, originalUnitPrice:unitPrice, discountApplied:false };
  }
  if (pricingContext && !fixedVariant && !usesPrintAreaTier(product,pricingContext) && wholesaleBasis(product)!=='quantity') {
    const key=wholesaleGroupKey(pricingContext);
    pricingQuantity=Number((pricingQuantity+state.cart.filter(line=>line.cartId!==configurationEditingLine?.cartId && !usesPrintAreaTier(product,line) && wholesaleGroupKey(line)===key).reduce((sum,line)=>sum+wholesaleUnits(product,line),0)).toFixed(8));
  }
  const tier = tierForUnits(effectivePriceTiers(product, fixedVariant, materialVariant, combination, pricingContext),pricingQuantity);
  const originalUnitPrice = Number(tier?.price ?? combination?.price ?? materialVariant?.price ?? fixedVariant?.price ?? product.price);
  const unitPrice = promoPrice(product, originalUnitPrice);
  return { billed, units, wholesaleQuantity:pricingQuantity, total: units * unitPrice, unitPrice, originalUnitPrice, tier, discountApplied: unitPrice < originalUnitPrice };
}
function quantitySelectorHtml(product) {
  const unit = purchaseUnit(product).replace(/^lbr$/i, "lembar");
  const min = minimumQuantity(product), first = firstPurchaseQuantity(product), multiple = purchaseMultiple(product);
  return `<div class="quantity-field"><span>Jumlah Produk</span><div class="quantity-control"><div class="qty-stepper"><button type="button" data-product-minus aria-label="Kurangi jumlah produk">−</button><input id="quantity" type="number" inputmode="numeric" min="${min}" step="1" value="${first}" aria-label="Jumlah produk"><button type="button" data-product-plus aria-label="Tambah jumlah produk">+</button></div></div>${min>1?`<small class="minimum-help">Minimum pembelian ${min} ${escapeHtml(unit)}</small>`:""}${multiple>1?`<small class="minimum-help">Kelipatan pembelian ${multiple} ${escapeHtml(unit)}</small><p class="minimum-help hidden" data-purchase-adjustment role="status"></p>`:""}<p class="minimum-error hidden" data-minimum-error role="status"></p></div>`;
}

function imageMeasurementHtml(product) {
  const outdoor = supportsOutdoorAllowance(product);
  const width = `<label class="field"><span>Lebar gambar</span><span class="input-with-unit"><input id="image-width" type="number" min="0.01" step="any" value="${Number(product.widths[0] || 1) * 100}" required><b>cm</b></span></label>`;
  const length = '<label class="field"><span>Panjang gambar</span><span class="input-with-unit"><input id="image-length" type="number" min="0.01" step="any" value="100" required><b>cm</b></span></label>';
  const billed = '<div class="field billed-length-field"><span>Panjang ditagihkan</span><input id="billed-length" class="readonly-input" value="1 m" readonly aria-readonly="true"></div>';
  const material = `<div class="field material-width-field"><span>Lebar bahan</span><div class="chips" id="width-chips">${product.widths.map((width, index) => `<div class="chip"><input type="radio" name="width" id="w-${index}" value="${width}" ${index === 0 ? "checked" : ""}><label for="w-${index}">${width} m${supportsAutoRollWidth(product) ? `<small>${outdoorCapacity(product,width)} cm</small>` : ""}</label></div>`).join("")}</div></div>`;
  const rows = outdoor
    ? `<div class="measurement-row outdoor-width-row">${width}<label class="field allowance-field"><span>Lebihan / sisi</span><span class="input-with-unit"><input id="allowance" type="number" min="0" step="any" value="0" required aria-label="Lebihan per sisi"><b>cm</b></span></label>${material}</div><div class="measurement-row outdoor-length-row">${length}${billed}</div>`
    : `<div class="measurement-row image-dimension-row">${width}${length}${billed}</div><div class="measurement-row material-dimension-row">${material}</div>`;
  return `<div class="image-measurements${outdoor ? ' outdoor-measurements' : ''}">${rows}</div>`;
}

function fixedSizeMeasurementHtml(product) {
  const hasCustomSize = product.priceBasis !== "unit";
  const options = [
    ...(hasCustomSize ? [{ id: "custom", label: "Meteran", price: null }] : []),
    ...(product.fixedSizeVariants || [])
  ];
  const chips = options.map((variant, index) => `<div class="chip size-variant-chip"><input type="radio" name="size-variant" id="size-variant-${product.id}-${variant.id}" value="${variant.id}" ${index === 0 ? "checked" : ""}><label for="size-variant-${product.id}-${variant.id}"><strong>${escapeHtml(variant.label)}</strong>${variant.price ? `<small>${rupiah.format(variant.price)}</small>` : ""}</label></div>`).join("");
  const customFields = hasCustomSize ? `<div class="fixed-size-custom" data-size-custom>${imageMeasurementHtml(product)}</div>` : "";
  return `<div class="field full"><span>Pilih varian</span><div class="chips size-variant-options">${chips}</div></div>${customFields}`;
}

function choiceGroupsHtml(product) {
  return (product.choiceGroups || []).filter(group => group.options?.length).map((group) => `<div class="variant-choice-group"><span class="variant-label">${escapeHtml(group.label)}</span><div class="chips exclusive-choice-options">${group.options.map((option, index) => `<div class="chip exclusive-choice"><input type="radio" name="choice-${group.id}" id="choice-${product.id}-${group.id}-${option.id}" value="${option.id}" ${index === 0 ? "checked" : ""}><label for="choice-${product.id}-${group.id}-${option.id}"><i aria-hidden="true"></i>${escapeHtml(option.label)}</label></div>`).join("")}</div><small>Hanya satu pilihan yang dapat dipilih.</small></div>`).join("");
}

function materialVariantOptionsHtml(product) {
  if (!product.hasMaterialVariants || !product.materialVariants?.length) return "";
  const hasOptions = Boolean(product.subVariants?.length);
  const chips = availableVariants(product).map((variant, index) => {
    const inputId = `material-variant-${escapeHtml(product.id)}-${escapeHtml(variant.id)}`;
    const price = hasOptions ? "" : `<small data-variant-price>${rupiah.format(variant.price ?? product.price)}</small>`;
    return `<div class="chip size-variant-chip"><input type="radio" name="material-variant" id="${inputId}" value="${escapeHtml(variant.id)}" ${index === 0 ? "checked" : ""}><label for="${inputId}"><strong>${escapeHtml(variant.label)}</strong>${price}</label></div>`;
  }).join("");
  return `<div class="field full"><span>${escapeHtml(product.variantType || "Varian Bahan")} *</span><div class="chips">${chips}</div></div>`;
}

function subVariantOptionsHtml(product) {
  if (!product.hasMaterialVariants || !product.subVariants?.length) return "";
  return availableVariants(product).map((variant, variantIndex) => {
    const enabled = product.subVariants.filter((sub) => variant.combinations?.find((item) => item.subVariantId === sub.id && item.active !== false));
    if (!enabled.length) return "";
    return `<div class="field full material-sub-options ${variantIndex ? "hidden" : ""}" data-sub-options-for="${escapeHtml(variant.id)}"><span>${escapeHtml(product.subVariantLabel || "Sub-varian")} *</span><div class="chips">${enabled.map((sub, index) => { const combo = variant.combinations.find((item) => item.subVariantId === sub.id); const price = combo.price ?? variant.price ?? product.price; return `<div class="chip size-variant-chip"><input type="radio" name="sub-variant" id="sub-variant-${escapeHtml(product.id)}-${escapeHtml(variant.id)}-${escapeHtml(sub.id)}" value="${escapeHtml(sub.id)}" ${!variantIndex && !index ? "checked" : ""}><label for="sub-variant-${escapeHtml(product.id)}-${escapeHtml(variant.id)}-${escapeHtml(sub.id)}"><strong>${escapeHtml(sub.label)}</strong><small>${rupiah.format(price)}</small></label></div>`; }).join("")}</div></div>`;
  }).join("");
}

function categoryKey(product) {
  return productCategories().find(([, label]) => label === product.category)?.[0] || "all";
}

function productsForCategory(category) {
  return category === "all"
    ? state.products.filter((product) => product.featured)
    : state.products.filter((product) => categoryKey(product) === category);
}

const productCardFormat = { e: escapeHtml, money: price => rupiah.format(price), promoPrice };

function catalogCardContent(product, displayedPrice, startingFrom) {
  const at = new Date();
  const discounted = discountActive(product, at);
  return productCardContent(product, productCardFormat, {
    price: discounted ? promoPrice(product, product.price, at) : displayedPrice,
    originalPrice: discounted ? product.price : null,
    discountLabel: discounted ? 'DISKON' : '',
    startingFrom
  });
}

function productCardsHtml(products, { preview = false } = {}) {
  return products.map(product => {
    const id = escapeHtml(product.id);
    const title = escapeHtml(product.name);
    const copy = catalogCardContent(product, product.cardPrice || product.price, product.groupedProduct);
    const selected = product.id === state.selectedProduct;
    return `<div class="choice-card">${preview
      ? `<div class="product-card product-order-preview-card" data-product-preview-id="${id}" title="${title}">${copy}</div>`
      : `<input type="radio" id="p-${id}" name="product" value="${id}" ${selected ? "checked" : ""}>
        <label for="p-${id}" class="product-card" role="button" tabindex="0" data-select-product="${id}" aria-pressed="${selected}" title="${title}">${copy}</label>`
    }</div>`;
  }).join("");
}

function a3CatalogHtml(products, selected, kind, { order, preview = false } = {}) {
  const choices = a3Choices(products, order);
  // The original catalog still determines membership in Sering Dipilih.
  const quickCards = sortProductsByDisplayOrder(a3QuickProducts(products), order).map(product => {
    const id = escapeHtml(product.id);
    const title = escapeHtml(product.name);
    const content = catalogCardContent(product, product.price);
    return preview
      ? `<div class="product-card a3-quick-card" data-product-preview-id="${id}" title="${title}">${content}</div>`
      : `<button type="button" class="product-card a3-quick-card ${selected?.id === product.id ? 'active' : ''}" data-config-product="${id}" aria-pressed="${selected?.id === product.id}" title="${title}">${content}</button>`;
  }).join('');
  const options=choices.map(choice=>`<option value="${escapeHtml(choice.value)}" ${selected&&(choice.family?selected.a3Family===choice.family:selected.id===choice.product.id)?'selected':''}>${escapeHtml(choice.label)}</option>`).join('');
  const placeholder=kind==='paper'?'Pilih bahan kertas…':'Pilih jenis sticker…';
  const selectedOption=selected?.a3Family || selected?.name;
  return `${quickCards?`<div class="a3-quick"><span>Sering Dipilih</span><div class="a3-quick-list">${quickCards}</div></div>`:''}
    <label class="field a3-picker"><span>Pilih bahan atau produk</span><select id="${preview ? 'a3-order-preview-select' : 'a3-product-select'}" aria-label="${placeholder}" ${!choices.length?'disabled':''}><option value="">${placeholder}</option>${options}</select></label>
    ${!choices.length?'<div class="category-empty"><strong>Belum ada produk</strong><p>Produk dapat ditambahkan melalui Master Data.</p></div>':''}
    ${selected?`<button type="button" class="secondary a3-reconfigure" data-config-product="${escapeHtml(selected.id)}">Konfigurasi ${escapeHtml(selectedOption)}</button>`:''}`;
}

function a3FamilyProducts(product) {
  return state.products.filter(item => item.category === product.category && item.a3Kind === product.a3Kind &&
    item.a3Family === product.a3Family && item.active !== false);
}

function a3ConfigurationOptionsHtml(selected) {
  const curated = selected.a3Family ? a3FamilyProducts(selected) : [];
  const variants = [...new Set(curated.map(item => item.a3Variant))].sort((a, b) => a.localeCompare(b, "id", { numeric: true }));
  const variantsHtml = variants.length > 1 ? `<div class="a3-field"><span>Varian bahan</span><div class="chips">${variants.map((variant) => `<button type="button" class="a3-option ${selected?.a3Variant === variant ? "active" : ""}" data-a3-variant="${escapeHtml(variant)}" aria-pressed="${selected?.a3Variant === variant}">${escapeHtml(variant)}</button>`).join("")}</div></div>` : "";
  const printModes = selected?.a3Family === "HVS" ? `<div class="a3-field"><span>Varian print</span><div class="chips">${[["BW", "Print BW"], ["Warna", "Print Warna"]].map(([mode, label]) => `<button type="button" class="a3-option ${selected.a3PrintMode === mode ? "active" : ""}" data-a3-print-mode="${mode}" aria-pressed="${selected.a3PrintMode === mode}">${label}</button>`).join("")}</div></div>` : "";
  const sides = selected?.a3Kind === "paper" && selected.a3Family && ["1S","2S"].includes(selected.a3Side) ? `<div class="a3-field"><span>Sisi cetak</span><div class="chips">${["1S", "2S"].map((side) => {
    const option = curated.find((item) => item.a3Family === selected.a3Family && item.a3Variant === selected.a3Variant && item.a3PrintMode === selected.a3PrintMode && item.a3Side === side);
    return `<button type="button" class="a3-option ${selected.id === option?.id ? "active" : ""}" data-a3-side="${side}" aria-pressed="${selected.id === option?.id}" ${option ? "" : "disabled"}><span class="radio-chip-copy"><strong>Cetak ${side === "1S" ? "1 Sisi" : "2 Sisi"}</strong>${option ? `<small>${rupiah.format(option.price)}</small>` : ""}</span></button>`;
  }).join("")}</div></div>` : "";
  return `${variantsHtml}${printModes}${sides}`;
}

const allowsQuickQuantity = product => isQuickSale(product) && !product.hasMaterialVariants
  && !product.fixedSizeVariants?.length && !product.choiceGroups?.length && !product.templateProduct;

const flatCartLine = product => allowsQuickQuantity(product)
  ? state.cart.find(line => line.productId === product.id && plainRetailLine(line)) : undefined;

function flatQuantityHtml(item, line) {
  const id = escapeHtml(item.id), name = escapeHtml(item.name);
  if (!line) return `<button type="button" class="atk-pick" data-flat-product="${id}"><b aria-hidden="true">+</b> Pilih</button>`;
  return `<div class="atk-stepper" role="group" aria-label="Jumlah ${name}">
    <button type="button" data-flat-qty="-1" data-flat-product="${id}" aria-label="Kurangi ${name}" ${line.quantity <= minimumQuantity(item) ? "disabled" : ""}>−</button>
    <input type="text" inputmode="numeric" pattern="[0-9]*" data-flat-quantity="${id}" value="${line.quantity}" aria-label="Jumlah ${name}">
    <button type="button" data-flat-qty="1" data-flat-product="${id}" aria-label="Tambah ${name}">+</button>
  </div>`;
}

function flatCatalogHtml(products, category) {
  const isAtK = categoryId(category) === "atk";
  const active = products.filter((item) => item.active !== false);
  const visible = active.filter((item) => (!isAtK || state.atkGroup === "Semua" || (item.atkGroup || "Peralatan lainnya") === state.atkGroup))
    .sort((a, b) => a.name.localeCompare(b.name, "id", { numeric: true }));
  const tabs = isAtK ? ["Semua", ...atkGroups].map((group) => `<button type="button" class="atk-tab ${state.atkGroup === group ? "active" : ""}" data-atk-group="${escapeHtml(group)}" aria-pressed="${state.atkGroup === group}">${escapeHtml(group)}</button>`).join("") : "";
  const rows = visible.map((item) => {
    const line = flatCartLine(item);
    return `<div class="atk-row ${line ? "selected" : ""}" data-flat-row="${escapeHtml(item.id)}"><button type="button" class="atk-name" data-flat-product="${escapeHtml(item.id)}">${escapeHtml(item.name)}${minimumQuantity(item)>1?`<small class="minimum-help">Minimum ${minimumQuantity(item)} ${escapeHtml(item.unitName || "pcs")}</small>`:""}</button><span class="atk-price">${rupiah.format(promoPrice(item, item.price))}</span>${flatQuantityHtml(item, line)}</div>`;
  }).join("");
  return `${isAtK ? `<div class="atk-tabs" role="group" aria-label="Jenis produk ATK">${tabs}</div>` : ""}
    <div class="atk-count">${visible.length} produk</div>
    <div class="atk-list ${["atk","akrilik"].includes(state.selectedCategory) ? "compact-retail-list" : ""}">${visible.length ? `<div class="atk-list-head"><span>Produk</span><span>Harga</span><span>Jumlah</span></div>${rows}` : '<p class="atk-empty">Belum ada produk pada pilihan ini.</p>'}</div>`;
}

function fileServicesHtml(product) {
  const selected = "DESIGN_A";
  const services = fileServices.filter(service => service.price > 0);
  const designPerProduct = designFollowsProductQuantity(product);
  const chip = service => `<div class="chip file-service-chip"><input type="radio" name="file-service" id="file-${service.id}" value="${service.id}" ${service.id === selected ? "checked" : ""}><label for="file-${service.id}"><strong>${service.name.replace(/^Biaya /, "")}</strong><small>${rupiah.format(service.price)}</small></label></div>`;
  const controls = service => `<div class="file-design-controls hidden" data-design-controls="${service.id}"><div class="file-design-actions"><button type="button" class="finish-note-toggle" data-design-note-toggle="${service.id}">Catatan</button>${designPerProduct ? '<span class="design-quantity-label">Design per produk</span>' : ''}<div class="qty-stepper"><button type="button" data-design-minus="${service.id}" aria-label="Kurangi jumlah ${service.name}">−</button><input data-design-qty="${service.id}" type="number" min="1" step="1" value="1" aria-label="Jumlah ${service.name}${designPerProduct ? ' per produk' : ''}"><button type="button" data-design-plus="${service.id}" aria-label="Tambah jumlah ${service.name}">+</button></div></div><div class="finish-note-row hidden" data-design-note-row="${service.id}"><input data-design-note="${service.id}" maxlength="2000" value="" placeholder="Catatan ${service.name}" aria-label="Catatan ${service.name}"></div></div>`;
  const options = `<div id="design-options" class="config-design-options hidden"><div class="file-service-grid">${services.map(chip).join("")}</div>${services.map(controls).join("")}</div>`;
  return `<section class="design-service"><label class="design-toggle"><input id="design-enabled" type="checkbox" role="switch" aria-controls="design-options" aria-expanded="false" ><span class="design-switch" aria-hidden="true"></span><strong>Biaya Design</strong></label>${options}</section>`;
}

function templateOptionsHtml(product) {
  const sizes = (product.sizeVariants || []).map((size, index) => {
    const { total } = productBase(product, size.width, size.length, 1);
    return `<div class="chip"><input type="radio" name="template-size" id="size-${size.id}" value="${size.width}x${size.length}" ${index === 0 ? "checked" : ""}><label for="size-${size.id}"><strong>${escapeHtml(size.label)}</strong><small>${rupiah.format(Math.round(total))}</small></label></div>`;
  }).join("");
  const designs = (product.designTemplates || []).map((code, index) => `<div class="chip template-chip"><input type="radio" name="template-design" id="template-${code}" value="${code}" ${index === 0 ? "checked" : ""}><label for="template-${code}"><span class="template-thumb template-tone-${index % 5 + 1}" aria-hidden="true"><i>${code.split("-")[0]}</i></span><span><strong>${code}</strong><small>+ ${rupiah.format(product.templateDesignPrice || 35000)}</small></span></label></div>`).join("");
  const sizeOptions = sizes ? `<div class="template-variant-block"><span class="variant-label">${designs ? "A. " : ""}Pilih Ukuran</span><div class="chips">${sizes}</div></div>` : "";
  const designOptions = designs ? `<div class="template-variant-block"><span class="variant-label">${sizes ? "B. " : ""}Pilih Design Template</span><div class="template-design-grid">${designs}</div></div>` : "";
  return sizeOptions + designOptions;
}

const homeCampaignUI=createHomeCampaignUI({state,root,api,e:escapeHtml,money:n=>rupiah.format(n),moneyField,bindMoneyInputs,parseMoney,toast,header:masterHeader,bindHeader:bindMasterTabs,load,onProduct:openProductConfigurator,timeToInput:localDateTimeInput,timeToIso:makassarInputToIso});
function allCatalogHtml() {
  return `<div class="pos-home">${homeCampaignUI.homeHtml()}<div class="pos-home-products" data-home-products></div></div>`;
}

function mountPosHome() {
  const catalog = root.querySelector('[data-home-products]');
  if (!catalog) return homeCampaignUI.stopHome();

  let currentHtml = '';
  const refreshProducts = () => {
    const nextHtml = homeProductsHtml(state.products, productCardFormat, new Date(), state.productDisplayOrder[HOME_FEATURED_GROUP.id]);
    if (nextHtml === currentHtml) return;
    const focusedProduct = catalog.contains(document.activeElement) ? document.activeElement.dataset.configProduct : null;
    catalog.innerHTML = nextHtml;
    currentHtml = nextHtml;
    if (focusedProduct) catalog.querySelector(`[data-config-product="${CSS.escape(focusedProduct)}"]`)?.focus({ preventScroll: true });
  };
  refreshProducts();
  homeCampaignUI.mountHome(refreshProducts);
}

const usesPrintConfiguration = product => !product.dtfShirt && !product.templateProduct && (
  supportsRollPlacement(product) || ['paper','sticker'].includes(product.a3Kind) || product.finishing?.some(item => item.quantitySource)
);
const designFollowsProductQuantity = product => usesPrintConfiguration(product)
  && !(configurationEditingLine?.fileServicePrice && configurationEditingLine.fileServiceQuantityPerProduct == null);
const sheetCalculatorKind = product => product.sheetCalculatorEnabled ? a3CategoryKind(categoryId(product.category)) : null;

function configurationOptionsHtml(product, section, printConfig) {
  const material = materialVariantOptionsHtml(product) + subVariantOptionsHtml(product);
  const choices = choiceGroupsHtml(product);
  if (supportsRollPlacement(product)) return rollConfigurationHtml(product, { escapeHtml, section, options: material + choices });

  const measurement = product.templateProduct ? templateOptionsHtml(product) : product.fixedSizeVariants?.length
    ? fixedSizeMeasurementHtml(product) : product.priceBasis !== "unit" ? imageMeasurementHtml(product) : "";
  const printChoices = product.a3Kind ? a3ConfigurationOptionsHtml(product) : "";
  const options = printChoices + measurement + material + choices;
  const stickerPrice = product.a3Kind === "sticker" && product.a3Family
    ? `<p class="a3-sticker-price">${escapeHtml(product.category)} · ${rupiah.format(product.price)} ${escapeHtml(product.unitLabel || "/lembar")}</p>` : "";
  const wholesale = printConfig && (options || product.finishing?.length)
    ? '<div data-print-wholesale></div>' : '<div data-product-wholesale></div>';
  const calculatorKind = sheetCalculatorKind(product);
  const calculator = calculatorKind ? sheetCalculatorHtml(product, calculatorKind) : "";
  const extra = stickerPrice + wholesale + calculator;
  if (!options) return extra;

  let title = "PILIHAN VARIAN";
  if (product.a3Kind || a3CategoryKind(categoryId(product.category)) || isPaperProductCategory(product.category)) title = "CETAK";
  else if (measurement && !material && !choices && !product.designTemplates?.length) title = "UKURAN";
  else if (material && !measurement && !choices) {
    const variantType = String(product.variantType || "Varian Bahan");
    title = variantType === "Varian Ukuran" ? "UKURAN" : escapeHtml(variantType.toUpperCase());
  }
  return section(title, options + extra, { className: calculator ? "sheet-config-layout" : "" });
}

function productConfigurationHtml(product) {
  if (product.dtfShirt) return dtfShirtConfigurationHtml(product);
  if (configurationEditingLine && plainRetailLine(configurationEditingLine) && allowsQuickQuantity(product) && !product.finishing.length) {
    return `<div class="product-config"><div data-product-wholesale></div>${configurationNotes()}</div>`;
  }
  const { section, design } = configurationSections();
  const printConfig = usesPrintConfiguration(product);
  const rollConfig = supportsRollPlacement(product);
  const main = configurationOptionsHtml(product, section, printConfig);
  const finishing = printFinishingSections(product, section, escapeHtml, {
    outdoor: supportsOutdoorPlacement(product),
    legacyLine: !printConfig,
    masterFinishings: state.finishings,
    displayOrder: state.finishingDisplayOrder,
    previous: configurationEditingLine?.productId === product.id ? configurationEditingLine.finishing : []
  });
  const finishingError = finishing && !rollConfig ? '<p class="roll-error hidden" data-print-error role="status"></p>' : '';
  return `<div class="product-config">${main}${finishing}${finishingError}${design(designServiceAvailable(product) ? fileServicesHtml(product) : "")}${configurationNotes()}</div>`;
}

function dtfShirtSizes(product,color) {
  return (product.dtfStockVariants || []).filter(row=>!row.unavailable && row.color===color).map(row=>row.size);
}
function dtfSizeOptions(sizes,selected) {
  const placeholder = selected ? '' : '<option value="" disabled selected>Pilih ukuran</option>';
  return placeholder + sizes.map(size=>`<option value="${escapeHtml(size)}" ${size===selected?'selected':''}>${escapeHtml(size)}</option>`).join('');
}
function dtfShirtRowHtml(product,index,saved) {
  const colors = [...new Set((product.dtfStockVariants || []).filter(row=>!row.unavailable).map(row=>row.color))];
  const color = saved ? colors.includes(saved.color)?saved.color:'' : colors[0] || '';
  const sizes = dtfShirtSizes(product,color);
  const size = saved ? sizes.includes(saved.size)?saved.size:'' : sizes.includes('M')?'M':sizes[0];
  return `<div class="dtf-shirt-row" data-shirt-row>
    <label class="field"><span>Warna</span><select data-shirt-color ${colors.length?'':'disabled'}>${!color?'<option value="" disabled selected>Pilih warna</option>':''}${colors.map(value=>`<option value="${escapeHtml(value)}" ${value===color?'selected':''}>${escapeHtml(value)}</option>`).join('')}</select></label>
    <label class="field"><span>Ukuran</span><select data-shirt-size ${color?'':'disabled'}>${dtfSizeOptions(sizes,size)}</select></label>
    <label class="field"><span>Jumlah</span><input data-shirt-quantity type="number" min="1" step="1" value="${escapeHtml(saved ? saved.quantity ?? "" : 1)}" inputmode="numeric"></label>
    <button type="button" class="secondary" data-remove-shirt aria-label="Hapus varian ${index + 1}" ${index ? "" : "disabled"}>×</button>
    <small class="dtf-stock-note" data-shirt-stock></small>
  </div>`;
}

function dtfShirtConfigurationHtml(product) {
  const { section } = configurationSections();
  const packages = `<div class="dtf-packages" role="group" aria-label="Paket sablon">${product.dtfPackages.map((pack, index) => `<div class="chip"><input type="radio" name="dtf-package" id="dtf-package-${escapeHtml(pack.id)}" value="${escapeHtml(pack.id)}" ${index === 0 ? "checked" : ""}><label for="dtf-package-${escapeHtml(pack.id)}"><strong>${escapeHtml(pack.label)}</strong><small><span class="config-price" data-dtf-package-price="${escapeHtml(pack.id)}">${rupiah.format(pack.price)}</span> / kaos</small></label></div>`).join("")}</div>`;
  const notice = inventoryNotice(state.inventoryCycle?.status);
  const variants = `<div id="dtf-shirt-rows">${dtfShirtRowHtml(product,0)}</div><button id="add-shirt-row" type="button" class="secondary dtf-add-row">+ Tambah kombinasi warna/ukuran</button><p class="product-note">Stok mengikuti warna dan ukuran. Tambahan harga ukuran, jika ada, dihitung per kaos.</p><div class="dtf-stock-feedback" data-dtf-stock-feedback hidden><span id="dtf-stock-feedback-message" data-dtf-stock-message role="status" aria-live="polite"></span><button type="button" class="text-button" data-dtf-stock-retry hidden>Cek ulang stok</button></div><p class="dtf-stock-help">Stok tersedia memperhitungkan pesanan aktif dan kaos di keranjang.</p>${notice ? `<p class="dtf-stock-help">${escapeHtml(notice)}</p>` : ''}`;
  return `<div class="product-config">${section("PILIH PAKET SABLON", packages)}${section("WARNA, UKURAN & JUMLAH KAOS", variants)}
    <section class="dtf-order-pricing" data-dtf-order-pricing aria-label="Perhitungan harga paket sablon" hidden></section>
    ${configurationNotes()}${configurationActions()}</div>`;
}

function renderPos({ animateTotal = false, preserveCheckout = false } = {}) {
  const checkout = preserveCheckout && root.querySelector('#checkout');
  if (checkout) syncDraft(checkout);
  state.cart = ensureCartIds(state.cart);
  const visibleProducts = productsForCategory(state.selectedCategory);
  if (!visibleProducts.some((product) => product.id === state.selectedProduct)) state.selectedProduct = null;
  const product = selectedProduct();
  const barcodeEnabled = posBarcodeActive();
  const searchPlaceholder = barcodeEnabled ? "Cari produk atau scan barcode..." : "Cari nama produk...";
  const barcodeIndicator = barcodeEnabled
    ? `<span class="pos-barcode-status"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 5v14M6 5v14M10 5v14M12.5 5v14M16 5v14M19 5v14M21 5v14"/></svg><span>Scan Aktif</span></span>`
    : "";
  const categories = productCategories();
  const categoryLabel = categories.find(([id]) => id === state.selectedCategory)?.[1];
  const catalogMode = productCatalogMode(state.selectedCategory);
  const a3Kind = a3CategoryKind(state.selectedCategory);
  const displayOrder = state.productDisplayOrder[state.selectedCategory];
  const categoryTabs = categories.map(([id, label]) => {
    const active = state.selectedCategory === id;
    const icon = posCategoryIcon(id, active, state.catalogOptions.paperProductCategoryId);
    return `<button type="button" role="tab" aria-selected="${active}" class="category-tab${active ? ' active' : ''}" data-category="${escapeHtml(id)}" title="${escapeHtml(label)}">
      <img class="pos-category-icon" src="${icon}" width="16" height="16" alt="" />
      <span class="pos-category-label">${escapeHtml(label)}</span>
    </button>`;
  }).join("");
  const intro = `<div class="catalog-heading pos-category-title"><h3>${escapeHtml(categoryLabel || "Produk")}</h3></div>`;
  const productContent = catalogMode === "home" ? allCatalogHtml() : catalogMode === "a3"
    ? intro+a3CatalogHtml(visibleProducts, product && isA3CatalogProduct(product) ? product : null, a3Kind, { order: displayOrder }) : catalogMode === "list"
    ? intro+flatCatalogHtml(visibleProducts, categoryLabel || "ATK") : visibleProducts.length
    ? `${intro}<div class="product-grid">${productCardsHtml(sortProductsByDisplayOrder(visibleProducts, displayOrder))}</div>`
    : `${intro}<div class="category-empty"><div>＋</div><strong>Belum ada produk</strong><p>Produk untuk kategori ${escapeHtml(productCategories().find(([id]) => id === state.selectedCategory)?.[1] || "ini")} akan ditambahkan kemudian.</p></div>`;
  root.innerHTML = `<div class="view-grid pos-layout">
    <aside class="pos-categories" aria-label="Kategori produk">
      <div class="pos-category-heading"><strong>Kategori</strong>${canManageSettings() ? '<button class="category-settings-button" type="button" id="configure-category-tabs" aria-label="Atur urutan kategori" title="Atur urutan kategori"><img src="/assets/icons/edit-category.svg" width="16" height="16" alt="" /></button>' : ""}</div>
      <button type="button" class="pos-category-toggle" aria-expanded="false" aria-controls="pos-category-list"><span class="pos-category-label" title="${escapeHtml(categoryLabel || 'Home')}">Kategori: ${escapeHtml(categoryLabel || 'Home')}</span><span class="ui-chevron" aria-hidden="true"></span></button>
      <div id="pos-category-list" class="category-tabs" role="tablist" aria-label="Kategori produk" aria-orientation="vertical">${categoryTabs}</div>
    </aside>
    <section class="pos-workspace" aria-label="Pencarian dan katalog produk">
      <div class="pos-search-shell">
        <div class="pos-search-row">
          <img class="pos-search-icon" src="/assets/icons/search.svg" width="40" height="40" alt="" />
          <input id="product-search" type="search" placeholder="${searchPlaceholder}" aria-label="${barcodeEnabled ? "Cari produk atau scan barcode di semua kategori" : "Cari nama produk di semua kategori"}" role="combobox" aria-autocomplete="list" aria-controls="pos-search-results" aria-expanded="false" autocomplete="off">${barcodeIndicator}<kbd>Ctrl K</kbd>
        </div>
        <div id="search-popover" class="search-popover" hidden><div id="pos-search-results" class="search-results" role="listbox" aria-label="Hasil pencarian produk"></div></div>
        <span class="visually-hidden" data-search-status role="status" aria-live="polite"></span>
      </div>
      ${state.editingOrderId?'<p class="pos-editing-label">Edit Draft Pesanan</p>':''}
      <div class="panel pos-catalog-panel"><div class="panel-body"><div class="category-content">${productContent}</div></div></div>
    </section>
    <aside><section class="panel sticky-summary"><div class="panel-head"><h2>Ringkasan Pesanan</h2><span data-cart-count>${state.cart.length} item</span></div><div class="panel-body"><div id="cart-list">${cartHtml()}</div>${checkoutHtml()}</div></section></aside>
  </div>`;
  if (checkout) root.querySelector('#checkout').replaceWith(checkout);
  updateCartTotal(animateTotal);
  bindPos(Boolean(checkout));
  syncPosBarcodeScanner();
  if (!state.cart.some(hasCappedFl280Snapshot)) {
    assistance.mountCheckout(state.cartCheck?.cart === state.cart && Date.now()-state.cartCheck.at < 5000 ? state.cartCheck.data : null);
  }
  syncCartBusy();
  if (checkout) checkout.dispatchEvent(new Event('cartchange'));
  else customersUI.mountCheckout();
  mountPosHome();

}

function imageSizeNote(item) {
  if (item.sheetCalculation) return sheetSpecification(item.sheetCalculation);
  const size = item.imageWidthCm > 0 && item.imageLengthCm > 0 ? `Ukuran gambar: ${Number(item.imageWidthCm).toLocaleString("id-ID")} × ${Number(item.imageLengthCm).toLocaleString("id-ID")} cm${item.allowanceCm > 0 ? ` · Lebihan ${Number(item.allowanceCm).toLocaleString("id-ID")} cm/sisi · Ukuran akhir ${Number(item.finalImageWidthCm).toLocaleString("id-ID")} × ${Number(item.finalImageLengthCm).toLocaleString("id-ID")} cm` : ""}` : "";
  return [size,rollPlacementNote(item)].filter(Boolean).join(' · ');
}

function posBarcodeActive() {
  return state.view === "pos" && state.posBarcodeEnabled && can("pos.view") && can("pos.create");
}

let stopBarcodeListener;
function stopPosBarcodeScanner() {
  stopBarcodeListener?.();
  stopBarcodeListener = null;
}

function syncPosBarcodeScanner() {
  if (!posBarcodeActive()) return stopPosBarcodeScanner();
  stopBarcodeListener ||= mountBarcodeScanner({
    root, active: posBarcodeActive,
    known: code => state.posBarcodeCodes.includes(code),
    onCode: scanPosProduct,
    onInvalid: () => { toast({ type: "warning", title: "Format barcode tidak valid", key: "pos:barcode-format" }); barcodeFeedback(false); }
  });
}

async function scanPosProduct(code) {
  const identity = state.currentUser?.id;
  try {
    const added = await mutateCart(async cart => {
      const lookupStarted = uiTiming?.now();
      const result = await api(`/api/pos-barcodes/lookup?code=${encodeURIComponent(code)}`, { signal: AbortSignal.timeout(10000) });
      finishUiTiming('barcode-lookup-request', lookupStarted);
      const product = state.products.find(row => row.id === result.productId);
      if (!product) throw new Error("Produk barcode belum ada di katalog. Muat ulang POS.");
      return addCartLine(cart, { productId: product.id, ...result.selection, quantity: 1, finishing: [], fileServiceId: "READY" }, product);
    }, { guard: () => posBarcodeActive() && !document.querySelector("dialog[open]"), summaryOnly: true, validateRetailStock: true, addition: "barcode" });
    if (!added) return;
    barcodeFeedback(true);
  } catch (error) {
    if (state.currentUser?.id !== identity || state.view !== "pos") return;
    if (error.code === "BARCODE_DISABLED") {
      state.posBarcodeEnabled = false;
      refreshPreservingView(root, renderPos);
    }
    const connectionFailed = error.name === "TimeoutError" || error.name === "AbortError" || error instanceof TypeError || error.status >= 500;
    const warning = [404, 409, 422].includes(error.status);
    const missing = error.code === "BARCODE_UNKNOWN";
    toast({
      type: warning ? "warning" : "error",
      title: connectionFailed ? "Gagal memproses barcode" : missing ? "Produk tidak ditemukan" : error.message,
      description: connectionFailed ? "Periksa koneksi, lalu pindai ulang." : missing ? "Periksa barcode produk atau cari produknya di katalog." : "",
      key: `pos:scan:${code}:${error.code || error.name}`
    });
    barcodeFeedback(false);
  }
}

function counterQuantityAvailable(line, product) {
  return posBarcodeActive() && isMerchandise(product) &&
    plainRetailLine({ ...line, sizeVariantId: "", materialVariantId: "", subVariantId: "" });
}

function cartHtml() {
  if (!state.cart.length) return '<div class="cart-empty">Belum ada produk.<br><small>Data pelanggan dapat diisi terlebih dahulu.</small></div>';
  return state.cart.map((line, i) => {
    const product = state.products.find(item => item.id === line.productId);
    const retail = isQuickSale(product) && plainRetailLine(line);
    const quantity = counterQuantityAvailable(line, product) ? `<div class="barcode-cart-quantity">
      <button type="button" data-cart-step="-1" aria-label="Kurangi jumlah ${escapeHtml(line.productName)}" ${line.quantity <= 1 ? "disabled" : ""}>−</button>
      <input type="number" inputmode="numeric" min="1" step="1" data-cart-quantity aria-label="Jumlah ${escapeHtml(line.productName)}" value="${line.quantity}">
      <button type="button" data-cart-step="1" aria-label="Tambah jumlah ${escapeHtml(line.productName)}">+</button>
    </div>` : "";
    const issue = cartRefreshIssues.get(line.cartId);
    const scanHighlight = line.cartId === lastScannedCartId ? " is-last-scanned" : "";
    const dimensions = line.imageWidthCm > 0 && line.imageLengthCm > 0 ? `Ukuran gambar: ${Number(line.imageWidthCm).toLocaleString("id-ID")} × ${Number(line.imageLengthCm).toLocaleString("id-ID")} cm${line.allowanceCm > 0 ? ` · Lebihan ${Number(line.allowanceCm).toLocaleString("id-ID")} cm/sisi` : ""}` : line.sheetCalculation ? sheetSpecification(line.sheetCalculation) : "";
    const design = line.fileServicePrice ? `${line.fileServiceName} × ${line.fileServiceQuantity || 1}${line.fileServiceNote ? ` · ${line.fileServiceNote}` : ""}` : line.templateDesign ? `Design Template ${line.templateDesign} × ${line.templateDesignQuantity || 1}` : "";
    return `<article class="cart-item${scanHighlight}" data-cart-row="${line.cartId}"><span class="cart-item-number" aria-hidden="true">${i + 1}</span><div class="cart-item-content"><div class="cart-item-heading"><h4><button class="cart-edit-button" type="button" aria-label="Edit ${escapeHtml(line.productName)}">${escapeHtml(line.productName)}</button></h4><strong>${rupiah.format(line.previewTotal)}</strong></div><p>${escapeHtml(line.displaySize || `${line.quantity} ${product?.unitName || "unit"}`)}</p>${dimensions ? `<p class="image-size-note">${escapeHtml(dimensions)}</p>` : ""}${design ? `<p>${escapeHtml(design)}</p>` : ""}${line.productionNote ? `<p class="cart-production-note">Catatan: ${escapeHtml(line.productionNote)}</p>` : ""}${issue ? `<p class="cart-refresh-issue">${escapeHtml(issue)}</p>` : ''}<div class="cart-item-footer"><div class="cart-item-detail">${quantity || (retail ? "" : `<p>${escapeHtml(line.finishingNames || "Tanpa finishing tambahan")}</p>`)}</div><button type="button" data-remove="${line.cartId}" aria-label="Hapus ${escapeHtml(line.productName)}">Hapus</button></div></div></article>`;
  }).join("");
}

function cartTotal() {
  return state.cart.reduce((sum, item) => sum + item.previewTotal, 0);
}

function updateCartTotal(animate) {
  const row = root.querySelector("[data-cart-total-row]");
  if (!animatedCartTotal) {
    const currency = mountAnimatedCurrency(row.querySelector("[data-cart-total]"), { formatter: rupiah, highlightRow: row });
    animatedCartTotal = { row, currency };
  } else if (row !== animatedCartTotal.row) {
    // A full POS render replaces the shell. Keep the same digit slots and live region.
    row.replaceWith(animatedCartTotal.row);
  }
  animatedCartTotal.currency.update(cartTotal(), { animate });
}

function unmountCartTotal() {
  animatedCartTotal?.currency.destroy();
  animatedCartTotal = null;
}

function checkoutHtml() {
  const taxEnabled = Boolean(state.draft.taxEnabled);
  return `<form id="checkout" class="order-form"><div class="form-grid checkout-customer">
    <div class="field full checkout-customer-name"><div class="customer-name-heading"><label for="checkout-customer-name">Nama pelanggan *</label>${can("customers.view")?'<button type="button" class="customer-search-trigger" data-choose-customer aria-haspopup="dialog">Cari Pelanggan</button>':""}</div><input id="checkout-customer-name" name="customerName" value="${escapeHtml(state.draft.customerName)}" required></div>
    <label class="field"><span>No. WhatsApp *</span><input id="checkout-phone" name="phone" type="text" autocomplete="tel" required value="${escapeHtml(state.draft.phone)}"></label>
    ${checkoutDeadlineHtml(state.draft.deadline, escapeHtml)}
  </div><div class="checkout-footer">${can("customers.view")?'<div class="checkout-deposit-balance deposit-balance" data-customer-deposit hidden></div>':""}<div class="summary-row total" data-cart-total-row><span>Total</span><span data-cart-total></span></div><button type="button" class="checkout-tax-action" data-tax-add aria-expanded="${taxEnabled}" aria-controls="checkout-tax-fields" ${taxEnabled?'hidden':''}>+ Gross-up Pajak</button><section class="checkout-tax" id="checkout-tax-fields" ${taxEnabled?'':'hidden'}><div class="checkout-tax-head"><strong>+ Gross-up Pajak</strong><button type="button" class="checkout-tax-action" data-tax-remove>Hapus</button></div><label class="field checkout-tax-rate"><span>Tarif Pajak</span><span class="input-with-unit"><input name="taxRate" inputmode="decimal" maxlength="6" placeholder="0" value="${escapeHtml(state.draft.taxRate ?? '')}"><b aria-hidden="true">%</b></span></label><div class="summary-row"><span>Penyesuaian Harga</span><strong data-tax-adjustment></strong></div></section><div class="summary-row total checkout-tax-total" data-tax-total-row ${taxEnabled?'':'hidden'}><span>Total Tagihan</span><strong data-tax-total></strong></div><p class="operation-error" data-checkout-error hidden></p><div class="checkout-actions"><button class="secondary full${state.editingOrderId ? "" : " checkout-save-draft"}" data-save-pos-draft type="${posBarcodeActive() ? "button" : "submit"}" ${state.cart.length ? "" : "disabled"}>${state.editingOrderId ? "Simpan Perubahan Draft" : "Simpan Draft"}</button><button id="pay-order" class="primary full" type="button" ${state.cart.length ? "" : "disabled"}>Pembayaran</button>${state.editingOrderId ? '<button id="cancel-edit" class="secondary full" type="button">Batal Edit</button>' : ""}</div></div></form>`;
}

let cartQueue = Promise.resolve(), cartPending = 0, configurationEditingLine = null;
function syncCartBusy() {
  root.querySelectorAll('#checkout .checkout-actions button,[data-remove]').forEach(button => {
    const submit = button.id === 'pay-order' || button.hasAttribute('data-save-pos-draft');
    button.disabled = cartPending > 0 || submit && (!state.cart.length || cartReviewBlocked);
  });
  root.querySelector('.sticky-summary')?.setAttribute('aria-busy', String(cartPending > 0));
}

function renderCartSummary({ animateTotal = false } = {}) {
  root.querySelector("#cart-list").innerHTML = cartHtml();
  root.querySelector("[data-cart-count]").textContent = `${state.cart.length} item`;
  updateCartTotal(animateTotal);
  root.querySelector("#checkout").dispatchEvent(new Event("cartchange"));
  const flatRows = root.querySelectorAll("[data-flat-row]");
  if (flatRows.length) {
    const products = new Map(state.products.map(product => [product.id, product]));
    for (const row of flatRows) {
      const product = products.get(row.dataset.flatRow);
      if (!product) continue;
      const line = flatCartLine(product);
      const input = row.querySelector("[data-flat-quantity]");
      if (input && line) {
        if (input !== document.activeElement || input.value === input.defaultValue) input.value = String(line.quantity);
        input.defaultValue = String(line.quantity);
        row.querySelector('[data-flat-qty="-1"]').disabled = line.quantity <= minimumQuantity(product);
      } else if (Boolean(input) !== Boolean(line)) {
        row.lastElementChild.outerHTML = flatQuantityHtml(product, line);
        row.classList.toggle("selected", Boolean(line));
      }
    }
  }
  if (!state.cart.some(hasCappedFl280Snapshot)) assistance.mountCheckout(state.cartCheck?.data);
  syncCartBusy();
}

function replaceOrderCart(items = []) {
  state.cart = items;
  lastScannedCartId = null;
}

const cartScrollBody = () => root.querySelector(".pos-layout .sticky-summary > .panel-body");

function showCartCommit({ summaryOnly, addedId, scanned }) {
  if (scanned && addedId) lastScannedCartId = addedId;
  else if (lastScannedCartId && !state.cart.some(line => line.cartId === lastScannedCartId)) lastScannedCartId = null;
  if (state.view !== "pos") return;

  const viewOptions = { animateTotal: true };
  if (summaryOnly) {
    const body = cartScrollBody();
    const top = body?.scrollTop ?? 0;
    renderCartSummary(viewOptions);
    // Replacing the active animation here makes the latest committed scan win.
    body?.scrollTo({ top, behavior: "instant" });
  } else {
    refreshPreservingView(root, () => renderPos(viewOptions));
  }
  if (addedId) revealCartLine(cartScrollBody(), addedId);
}

function mutateCart(plan, { guard = () => true, afterCommit, summaryOnly = false, validateRetailStock = false, correctedId, addition } = {}) {
  const uid = state.currentUser?.id, orderId = state.editingOrderId;
  const enqueuedAt = uiTiming?.now();
  cartPending += 1; syncCartBusy();
  const depth = cartPending;
  const task = cartQueue.then(async () => {
    finishUiTiming('cart-queue', enqueuedAt, depth);
    if (state.currentUser?.id !== uid || state.editingOrderId !== orderId || !guard()) return false;
    const proposalStarted = uiTiming?.now();
    const before = state.cart, proposal = await plan(before);
    finishUiTiming('cart-proposal', proposalStarted);
    if (state.currentUser?.id !== uid || state.editingOrderId !== orderId || state.cart !== before || !guard()) return false;
    if (proposal.length < before.length && proposal.every(line => before.includes(line)) && (cartReviewBlocked || cartRefreshIssues.size)) {
      state.cart = proposal;
      const visible = new Set(proposal.map(line => line.cartId));
      for (const id of cartRefreshIssues.keys()) if (!visible.has(id)) cartRefreshIssues.delete(id);
      if (!proposal.length) resetCartReview();
      showCartCommit({ summaryOnly: true });
      if (proposal.length && !cartRefreshIssues.size) setTimeout(() => { void dataSync.refresh({ checkout: true }); }, 0);
      return true;
    }
    const quoteTimeout = AbortSignal.timeout(10000);
    const encodingStarted = uiTiming?.now();
    const body = JSON.stringify({ items:proposal, editingOrderId:orderId, includeItems:true, includeRevision:true, validateRetailStock });
    finishUiTiming('cart-encode', encodingStarted);
    const requestStarted = uiTiming?.now();
    const quote = await api('/api/orders/check', { method:'POST', signal:quoteTimeout, body });
    finishUiTiming('cart-request', requestStarted);
    const acceptedAt = uiTiming?.now();
    if (state.currentUser?.id !== uid || state.editingOrderId !== orderId || state.cart !== before || !guard()) return false;
    if (before.length && (before.some(hasCappedFl280Snapshot) || changedRevisions(cartReviewRevision, quote.revision, CATALOG_REVISIONS).length)) {
      const remaining = new Set(proposal.map(line => line.cartId));
      const original = before.filter(line => remaining.has(line.cartId) && line.cartId !== correctedId);
      const review = original.length ? await requestCartReview(original, orderId) : { items: [], invalid: [] };
      if (state.currentUser?.id !== uid || state.editingOrderId !== orderId || state.cart !== before || !guard()) return false;
      if (review.invalid.length || cartReviewImpact(original, review).length ||
          original.length && changedRevisions(review.revision, quote.revision, CATALOG_REVISIONS).length) {
        cartReviewBlocked = true;
        if (review.revision) dataSync.observe(review.revision);
        throw Object.assign(new Error('Harga atau konfigurasi produk berubah. Gunakan Refresh untuk meninjau keranjang.'), { code: 'PRICE_CHANGED' });
      }
    }
    if (displayedCatalogRevision && changedRevisions(displayedCatalogRevision, quote.revision, CATALOG_REVISIONS).length &&
        proposal.some((line, index) => !before.some(previous => previous.cartId === line.cartId) &&
          (line.previewTotal == null || line.previewTotal !== quote.items[index].subtotal))) {
      dataSync.observe(quote.revision);
      throw Object.assign(new Error('Data katalog berubah. Gunakan Refresh sebelum menambahkan produk ini.'), { code: 'PRICE_CHANGED' });
    }
    const dtfIds = new Set(proposal.filter(line => state.products.find(p=>p.id===line.productId)?.dtfShirt).flatMap(line => line.shirtVariants || []).map(v=>v.materialId).filter(Boolean));
    const shirtRows = quote.items.filter(line => state.products.find(p=>p.id===line.productId)?.dtfShirt).flatMap(line=>line.materials || []);
    shirtRows.forEach(row=>dtfIds.add(row.materialId));
    const shortage = quote.stock.shortages.find(row=>dtfIds.has(row.materialId));
    if (shortage) throw new Error(`Stok ${shortage.name} tidak cukup untuk jumlah pesanan ini`);
    state.cart = quote.items.map((item,index) => ({ ...cartLineFromPricedItem({ ...item, itemId:proposal[index].itemId }), cartId:proposal[index].cartId }));
    resetCartReview();
    cartReviewRevision = quote.revision;
    state.cartCheck = { cart:state.cart, data:quote, at:Date.now() };
    afterCommit?.();
    const addedId = addition && committedCartAddition(before, proposal, state.cart);
    const renderStarted = uiTiming?.now();
    showCartCommit({ summaryOnly, addedId, scanned: addition === "barcode" });
    finishUiTiming('cart-render', renderStarted);
    finishUiTiming('cart-commit', acceptedAt);
    return true;
  }).finally(() => { cartPending -= 1; syncCartBusy(); });
  cartQueue = task.catch(() => {});
  return task;
}

function bindCartActions() {
  const list = root.querySelector("#cart-list");
  async function changeQuantity(cartId, update) {
    try {
      await mutateCart(cart => {
        const line = cart.find(row => row.cartId === cartId);
        if (!line) throw new Error("Item pesanan sudah tidak tersedia");
        return editCartLine(cart, cartId, { ...line, quantity: update(line.quantity) });
      }, { summaryOnly: true, validateRetailStock: true });
    } catch (error) {
      if (list.isConnected) renderCartSummary();
      toast(error.message, error.code === "RETAIL_STOCK_SHORTAGE" ? "warning" : "error");
    }
  }
  list.onclick = async event => {
    const row = event.target.closest("[data-cart-row]");
    if (!row) return;
    const id = row.dataset.cartRow;
    const step = event.target.closest("[data-cart-step]");
    if (step) return changeQuantity(id, quantity => Math.max(1, quantity + Number(step.dataset.cartStep)));
    if (event.target.closest("[data-cart-quantity]")) return;
    if (event.target.closest("[data-remove]")) {
      syncDraft(root.querySelector("#checkout"));
      try { await mutateCart(cart => cart.filter(line => line.cartId !== id), { summaryOnly: posBarcodeActive() }); }
      catch (error) { toast(error.message, "error"); }
    } else await openCartEditor(id);
  };
  list.onchange = event => {
    if (!event.target.matches("[data-cart-quantity]")) return;
    const quantity = event.target.valueAsNumber;
    changeQuantity(event.target.closest("[data-cart-row]").dataset.cartRow, () => quantity);
  };
  list.onkeydown = event => {
    if (event.key !== "Enter" || !event.target.matches("[data-cart-quantity]")) return;
    event.preventDefault();
    event.target.blur();
  };
}

async function openCartEditor(cartId) {
  await cartQueue;
  if (state.view !== 'pos') return;
  const line = state.cart.find(line => line.cartId === cartId);
  if (!line) return;
  if (!state.products.some(p=>p.id===line.productId)) return toast('Produk tidak tersedia untuk diedit', 'error');
  openProductConfigurator(line.productId, null, cartId);
}

function readCurrentLine() {
  const product = selectedProduct();
  if (product?.dtfShirt) {
    const pack = product.dtfPackages.find((item) => item.id === document.querySelector('input[name="dtf-package"]:checked')?.value) || product.dtfPackages[0];
    const shirtVariants = [...document.querySelectorAll("[data-shirt-row]")].map((row) => ({
      color: row.querySelector("[data-shirt-color]").value, size: row.querySelector("[data-shirt-size]").value,
      quantity: row.querySelector("[data-shirt-quantity]").value === "" ? null : Number(row.querySelector("[data-shirt-quantity]").value)
    }));
    const pricedVariants = shirtVariants.filter(row => row.color && row.size && Number.isSafeInteger(row.quantity) && row.quantity > 0);
    const quantity = pricedVariants.reduce((sum, item) => sum + item.quantity, 0);
    const group = dtfPackageKey(product.id, pack.id);
    const packageQuantity = state.cart.reduce((sum, line) => dtfPackageKey(line.productId, line.dtfPackageId) === group
      && line.cartId !== configurationEditingLine?.cartId ? sum + line.quantity : sum, quantity);
    const { unitPrice, subtotal: previewTotal, wholesaleTier, sizeCharges } = dtfLinePrice(product, pack, pricedVariants, packageQuantity);
    return { productId: product.id, productName: product.name, dtfPackageId: pack.id, shirtVariants,
      quantity, unitPrice, packageQuantity, wholesaleTier, sizeCharges, previewTotal, baseTotal: previewTotal, fileServiceId: "READY", fileServiceName: "File Siap Cetak", fileServicePrice: 0,
      displaySize: `${pack.label} · ${shirtVariants.map((item) => `${item.color} ${item.size} × ${item.quantity}`).join(", ")}`,
      productionNote: document.querySelector("#production-note")?.value.trim() || "" };
  }
  const sizeVariantId = document.querySelector('input[name="size-variant"]:checked')?.value || "";
  const fixedVariant = (product.fixedSizeVariants || []).find((item) => item.id === sizeVariantId) || null;
  const materialVariantId = document.querySelector('input[name="material-variant"]:checked')?.value || "";
  const materialVariant = (product.materialVariants || []).find((item) => item.id === materialVariantId) || null;
  const subVariantId = document.querySelector('[data-sub-options-for]:not(.hidden) input[name="sub-variant"]:checked')?.value || "";
  const subVariant = (product.subVariants || []).find((item) => item.id === subVariantId) || null;
  const combination = materialVariant?.combinations?.find((item) => item.subVariantId === subVariantId) || null;
  const isFixedSize = Boolean(fixedVariant);
  const isUnit = product.priceBasis === "unit" || isFixedSize;
  const templateSize = document.querySelector('input[name="template-size"]:checked')?.value?.split("x").map(Number);
  let width = product.templateProduct ? Number(templateSize?.[0]) : isUnit ? 1 : Number(document.querySelector('input[name="width"]:checked')?.value || product.widths[0]);
  let geometry = null;
  if (!isUnit && !product.templateProduct) {
    const allowance = document.querySelector("#allowance");
    const input = { imageWidthCm: Number(document.querySelector("#image-width")?.value), imageLengthCm: Number(document.querySelector("#image-length")?.value), allowanceCm: allowance ? allowance.valueAsNumber : 0 };
    try { geometry = imageGeometry(product,input); } catch { geometry = { ...input, billingLength: NaN }; }
  }
  let length = product.templateProduct ? Number(templateSize?.[1]) : isUnit ? 1 : geometry.billingLength;
  let rollPlacement = null, placementError = '';
  const old = configurationEditingLine;
  const quantity = Math.max(1, Number(document.querySelector("#quantity")?.value || 1));
  const fileService = designServiceAvailable(product) && document.querySelector("#design-enabled")?.checked
    ? fileServices.find((service) => service.id === document.querySelector('input[name="file-service"]:checked')?.value) || fileServices[0]
    : fileServices[0];
  const designCount = fileService.price ? Math.max(1, Math.floor(Number(document.querySelector(`[data-design-qty="${fileService.id}"]`)?.value || 1))) : 1;
  const designPerProduct = fileService.price && designFollowsProductQuantity(product);
  const fileServiceQuantity = designPerProduct ? designCount * quantity : designCount;
  const choices = (product.choiceGroups || []).map((group) => ({ groupId: group.id, optionId: document.querySelector(`input[name="choice-${group.id}"]:checked`)?.value || "" }));
  const printGrid = document.querySelector(".print-finishing-grid");
  const sameProductQuantity = old?.productId === product.id && Number(document.querySelector('#quantity')?.value) === Number(old.quantity);
  const unchangedSize = sameProductQuantity
    && geometry?.imageWidthCm === Number(old.imageWidthCm ?? Number(old.width)*100)
    && geometry?.imageLengthCm === Number(old.imageLengthCm ?? Number(old.length)*100)
    && geometry?.allowanceCm === Number(old.allowanceCm || 0);
  const lf = usesLfRollPlacement(product), rollSupported = supportsRollPlacement(product);
  const keptLfPrice = !isUnit && old?.itemId && unchangedSize && hasPreviousLfCalculation(product, old)
    && retainsLfDraftPrice(product, {
      width:old.width, length:old.length, imageWidthCm:old.imageWidthCm, imageLengthCm:old.imageLengthCm,
      quantity, materialVariantId, subVariantId, choices, fileServiceId:fileService.id, fileServiceQuantity,
      finishing:printFinishingInputs(printGrid, product)
    }, old);
  const legacyPlacement = !isUnit && rollSupported && unchangedSize && !old.rollPlacement && (!lf || keptLfPrice);
  const rollCalculationVersion = !isUnit && rollSupported && !legacyPlacement
    ? keptLfPrice ? old.rollCalculationVersion ?? 1 : rollCalculationVersionForLine(product, geometry, quantity, old?.itemId ? old : null)
    : undefined;
  if (keptLfPrice || legacyPlacement) { width=old.width; length=old.length; rollPlacement=old.rollPlacement || null; }
  else if (!isUnit && rollSupported) {
    try { rollPlacement = selectRollPlacement(product,{...geometry,rollCalculationVersion}); width = rollPlacement.nominalWidth; length = rollPlacement.actualLength; }
    catch(error) { placementError=error.message; }
  }
  const pricingContext={productId:product.id,materialVariantId,subVariantId,sizeVariantId:fixedVariant?.id || '',choices:choices.filter(c=>c.optionId)};
  const base = keptLfPrice ? {
    billed:old.billedLength, total:old.baseTotal, wholesaleQuantity:old.wholesaleQuantity,
    unitPrice:old.unitPrice, originalUnitPrice:old.originalUnitPrice, discountApplied:old.discountApplied
  } : productBase(product, width, length, quantity, fixedVariant, materialVariant, combination, {
    ...pricingContext, ...geometry, rollPlacement, rollCalculationVersion
  });
  if (rollSupported) base.total = Math.round(base.total);
  const fileServiceNote = fileService.price ? document.querySelector(`[data-design-note="${fileService.id}"]`)?.value.trim() || "" : "";
  const templateDesign = product.templateProduct ? document.querySelector('input[name="template-design"]:checked')?.value || "" : "";
  const savedTemplate = state.editingOrderId ? savedTemplateItems.get(old?.itemId) : null;
  const templateDesignQuantity = product.templateProduct ? templateDesignUnits({ quantity, width, length, templateDesign }, savedTemplate) : 0;
  const templateDesignTotal = product.templateProduct ? Number(product.templateDesignPrice || 35000) * templateDesignQuantity : 0;
  const area = isFixedSize ? Number(fixedVariant.area || 1) : isUnit ? Number(product.areaPerUnit || 1)
    : product.priceBasis === "sqm" ? width * base.billed : base.billed;
  const preserveFinishing = isUnit ? sameProductQuantity && (fixedVariant?.id || '') === (old.sizeVariantId || '')
    : product.templateProduct ? sameProductQuantity && width === old.width && length === old.length : unchangedSize;
  const printFinishing = printGrid ? readPrintFinishings(printGrid, product, {...geometry,width,length,area,billedLength:base.billed}, quantity, preserveFinishing, keptLfPrice ? old.finishing : undefined)
    : {finishing:[], total:0};
  const {finishing, total:finishTotal} = printFinishing;
  const choiceLabels = choices.map((choice) => product.choiceGroups.find((group) => group.id === choice.groupId)?.options.find((option) => option.id === choice.optionId)?.label).filter(Boolean);
  return {
    productId: product.id, productName: product.name, sheetCalculation: sheetController?.snapshot() || null, width, length, billedLength: base.billed, templateDesign,
    ...(rollSupported ? {rollPlacement, ...(legacyPlacement ? {legacyPlacement:true} : {rollCalculationVersion}), placementError} : {}),
    ...(printFinishing?.error ? {finishingError:printFinishing.error} : {}),
    imageWidthCm: legacyPlacement ? old.imageWidthCm ?? null : !isUnit && !product.templateProduct ? Number(document.querySelector("#image-width")?.value) : null,
    imageLengthCm: legacyPlacement ? old.imageLengthCm ?? null : geometry?.imageLengthCm ?? null,
    allowanceCm: geometry?.allowanceCm ?? 0, finalImageWidthCm: geometry?.finalImageWidthCm ?? null, finalImageLengthCm: geometry?.finalImageLengthCm ?? null,
    sizeVariantId: fixedVariant?.id || "", sizeVariantLabel: fixedVariant?.label || "", materialVariantId: materialVariant?.id || "", materialVariantLabel: materialVariant?.label || "", subVariantId: subVariant?.id || "", subVariantLabel: subVariant?.label || "", choices,
    baseTotal: base.total, templateDesignTotal, ...(product.templateProduct ? {templateDesignQuantity} : {}),
    fileServiceId: fileService.id, fileServiceName: fileService.name, fileServicePrice: fileService.price, fileServiceQuantity, fileServiceNote,
    ...(designPerProduct ? {fileServiceQuantityPerProduct:designCount} : {}),
    quantity, wholesaleQuantity:base.wholesaleQuantity, unitPrice: base.unitPrice, originalUnitPrice: base.originalUnitPrice, discountApplied: base.discountApplied, finishing,
    finishingNames: finishing.map((f) => {
      const finish = product.finishing.find((x) => x.id === f.id);
      return `${finish?.name} × ${f.units}${f.note ? ` (${f.note})` : ""}`;
    }).join(", "),
    displaySize: `${isFixedSize ? `${fixedVariant.label} · ${quantity} ${product.groupedProduct ? product.unitName || "unit" : "Lembar"}` : isUnit ? `${quantity} ${product.unitName || "unit"}` : `${width} × ${base.billed} m · ${quantity} Lembar${templateDesign ? ` · ${templateDesign}` : ""}`}${materialVariant ? ` · ${materialVariant.label}` : ""}${subVariant ? ` · ${subVariant.label}` : ""}${choiceLabels.length ? ` · ${choiceLabels.join(" · ")}` : ""}`,
    productionNote: document.querySelector("#production-note")?.value.trim() || "",
    previewTotal: keptLfPrice ? old.previewTotal : base.total + finishTotal + fileService.price * fileServiceQuantity + templateDesignTotal
  };
}

function configuratorQuantityError(product, quantity, line) {
  const previous = configurationEditingLine;
  const previousQuantity = previous?.itemId && previous.productId === product.id && (previous.materialVariantId || '') === line.materialVariantId
    ? Number(previous.quantity) : undefined;
  return minimumError(product, quantity) || purchaseMultipleError(product, quantity, previousQuantity);
}

function updatePreview() {
  const previewStarted = uiTiming?.now();
  sheetController?.sync();
  const line = readCurrentLine();
  finishUiTiming('configurator-calculate', previewStarted);
  const product = selectedProduct();
  if (product?.dtfShirt) {
    const money = amount => rupiah.format(amount);
    updateDtfWholesalePrices(document.querySelector('#order-detail'), product, line, { escapeHtml, money });
    document.querySelector("#item-price").textContent = Number.isSafeInteger(line.previewTotal) ? money(line.previewTotal) : '—';
    document.querySelector("#formula-text").textContent = `${line.quantity.toLocaleString('id-ID')} kaos`;
    shirtStockController?.sync();
    finishUiTiming('configurator-preview', previewStarted);
    return;
  }
  const fixedVariant = product.fixedSizeVariants?.find(item => item.id === line.sizeVariantId);
  if (supportsRollPlacement(product)) syncRollConfigurator(document.querySelector('#order-detail'),product,line);
  const quantityInput = document.querySelector('#quantity');
  const rawQuantity = quantityInput?.value ?? line.quantity;
  const multiple = purchaseMultiple(product);
  const message = configuratorQuantityError(product, rawQuantity, line);
  const invalidQuantity = usesPrintConfiguration(product) && (!Number.isSafeInteger(Number(rawQuantity)) || Number(rawQuantity) < 1);
  const blockingMessage = invalidQuantity ? 'Jumlah produk harus bilangan bulat minimal 1'
    : multiple > 1 && Number.isSafeInteger(roundPurchaseQuantity(product, rawQuantity)) ? '' : message;
  const printError = document.querySelector('[data-print-error]');
  if (printError) {
    printError.textContent = line.finishingError || '';
    printError.classList.toggle('hidden', !line.finishingError);
  }
  const minimumTarget = document.querySelector('[data-minimum-error]');
  if (minimumTarget) {
    minimumTarget.textContent = blockingMessage;
    minimumTarget.classList.toggle('hidden', !blockingMessage);
  }
  if (quantityInput) {
    quantityInput.setCustomValidity(blockingMessage);
    document.querySelector('[data-product-minus]')?.toggleAttribute('disabled', Number(rawQuantity) <= firstPurchaseQuantity(product));
  }
  if (!supportsRollPlacement(product)) document.querySelector('#add-item').disabled = Boolean(blockingMessage || line.finishingError);
  else if (blockingMessage) document.querySelector('#add-item').disabled = true;
  const materialVariant = product.materialVariants?.find(item => item.id === line.materialVariantId);
  const combination = materialVariant?.combinations?.find(item => item.subVariantId === line.subVariantId);
  const fixedPrintPrice = spandukTemplatePrintPrice(product, line.width, line.length);
  if (fixedPrintPrice === null) updateWholesalePrices({ scope: document.querySelector('#order-detail'), product, line, fixedVariant, materialVariant, combination });
  const finalSize = document.querySelector("#final-image-size");
  if (finalSize) finalSize.textContent = Number.isFinite(line.finalImageWidthCm) ? `Ukuran termasuk lebihan: ${line.finalImageWidthCm.toLocaleString("id-ID")} × ${line.finalImageLengthCm.toLocaleString("id-ID")} cm${line.allowanceCm > 0 && line.allowanceCm <= 5 ? " · Lebihan tidak menambah panjang tagihan" : ""}` : "";
  const billedInput = document.querySelector("#billed-length");
  if (billedInput) billedInput.value = `${line.billedLength} m`;
  const unit = purchaseUnit(product).replace(/^lbr$/i, "lembar");
  const quantityLabel = `${line.quantity} ${unit}`;
  document.querySelector("#item-price").textContent = line.placementError || line.finishingError ? '—' : rupiah.format(line.previewTotal);
  document.querySelector("#formula-text").textContent = usesPrintConfiguration(product)
    ? [line.sizeVariantLabel, quantityLabel].filter(Boolean).join(" · ")
    : fixedPrintPrice !== null
    ? `${line.width} × ${line.length} m · ${quantityLabel} × ${rupiah.format(fixedPrintPrice)} · ${line.templateDesign} + ${rupiah.format(line.templateDesignTotal)}`
    : line.sizeVariantId
    ? `${line.sizeVariantLabel} × ${quantityLabel} · ${rupiah.format(line.unitPrice)}/${unit}`
    : product.priceBasis === "unit"
    ? `${quantityLabel}${line.originalUnitPrice !== product.price ? ` · Grosir ${rupiah.format(line.originalUnitPrice)}` : ""}${line.discountApplied ? ` · Promo ${rupiah.format(line.unitPrice)}` : ""}`
    : `${line.width} m × ${line.billedLength} m × ${quantityLabel}${line.templateDesign ? ` · ${line.templateDesign} + ${rupiah.format(line.templateDesignTotal)}` : ""}${line.fileServicePrice ? ` · ${line.fileServiceName} × ${line.fileServiceQuantity || 1}` : ""}${line.originalUnitPrice !== product.price ? ` · Grosir ${rupiah.format(line.originalUnitPrice)}` : ""}${line.discountApplied ? ` · Promo ${rupiah.format(line.unitPrice)}` : ""}`;
  finishUiTiming('configurator-preview', previewStarted);
}

function syncFixedSizeUi() {
  const selected = document.querySelector('input[name="size-variant"]:checked')?.value || "custom";
  document.querySelector("[data-size-custom]")?.classList.toggle("hidden", selected !== "custom");
}

function syncMaterialVariantUi(scope) {
  const variantId = scope.querySelector('input[name="material-variant"]:checked')?.value;
  const previousOptionId = scope.querySelector('input[name="sub-variant"]:checked')?.value;
  for (const group of scope.querySelectorAll("[data-sub-options-for]")) {
    const visible = group.dataset.subOptionsFor === variantId;
    group.classList.toggle("hidden", !visible);
    const options = [...group.querySelectorAll('input[name="sub-variant"]')];
    if (visible) {
      const selected = options.find(option => option.value === previousOptionId) || options[0];
      if (selected) selected.checked = true;
    } else {
      options.forEach(option => { option.checked = false; });
    }
  }
}

function syncDraft(form) {
  const values = Object.fromEntries(new FormData(form));
  state.draft = { ...state.draft, customerName: values.customerName || "", phone: values.phone || "", deadline: values.deadline || "", fileStatus: values.fileStatus || "SIAP_CETAK", fileReadiness: values.fileReadiness || state.draft.fileReadiness || "UNCONFIRMED" };
}

function selectSearchProduct(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) return;
  syncDraft(document.querySelector("#checkout"));
  state.selectedProduct = product.id;
  state.selectedCategory = categoryKey(product);
  renderPos();
  openProductConfigurator(product.id);
  if (dialog.open) {
    const identity = state.currentUser?.id;
    dialog.addEventListener('close', () => {
      if (dialog.open || state.view !== 'pos' || state.currentUser?.id !== identity || !window.matchMedia('(pointer:fine)').matches) return;
      // The close event can arrive after the cashier has started using another input.
      if (document.activeElement === document.body || dialog.contains(document.activeElement)) {
        root.querySelector('#product-search')?.focus({ preventScroll: true });
      }
    }, { once: true });
  }
}

function bindProductSearch() {
  productSearchCleanup?.();
  productSearchCleanup = mountPosSearch({
    root, products: state.products, escapeHtml,
    price: product => rupiah.format(promoPrice(product, product.price)),
    onSelect: selectSearchProduct
  });
}

function bindProductConfiguration(onAdd, sheetSaved = null) {
  document.querySelectorAll('.configurator-body .chip:has(input[type="radio"])>label,.configurator-body .a3-option').forEach(chip => {
    if(chip.querySelector('.radio-chip-copy'))return;
    const copy=document.createElement('span');copy.className='radio-chip-copy';
    copy.append(...chip.childNodes);chip.append(copy);
  });
  document.querySelectorAll('.configurator-body .a3-field .chips').forEach(group => {
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', group.previousElementSibling.textContent);
    const buttons = [...group.querySelectorAll('button[aria-pressed]')];
    buttons.forEach(button => { button.setAttribute('role', 'radio'); button.setAttribute('aria-checked', button.getAttribute('aria-pressed')); });
    group.addEventListener('keydown', event => {
      if (!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(event.key)) return;
      const choices = buttons.filter(button => !button.disabled), index = choices.indexOf(document.activeElement);
      if(index<0) return;
      event.preventDefault();
      const next=choices[(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+choices.length)%choices.length];
      const attribute=[...next.attributes].find(attr=>attr.name.startsWith('data-a3-'));
      next.click();
      if(attribute)document.querySelector(`.configurator-body [${attribute.name}="${CSS.escape(attribute.value)}"]`)?.focus();
    });
  });
  if (selectedProduct()?.dtfShirt) {
    const product=selectedProduct();
    const rows = document.querySelector("#dtf-shirt-rows");
    const onVariantChange=event=>{
      if(event.target.matches('[data-shirt-color]')){
        const size=event.target.closest('[data-shirt-row]').querySelector('[data-shirt-size]');
        const sizes=dtfShirtSizes(product,event.target.value);
        size.innerHTML=dtfSizeOptions(sizes,!size.value || sizes.includes(size.value) ? size.value : sizes.includes('M') ? 'M' : sizes[0]);
        size.disabled=!sizes.length;
      }
      updatePreview();
    };
    rows.addEventListener("input", onVariantChange);
    rows.addEventListener("change", onVariantChange);
    document.querySelectorAll('input[name="dtf-package"]').forEach((input) => input.addEventListener("change", updatePreview));
    document.querySelector("#add-shirt-row").onclick = () => {
      if (rows.querySelectorAll("[data-shirt-row]").length >= MAX_DTF_VARIANTS) return toast(`Maksimal ${MAX_DTF_VARIANTS} kombinasi kaos`, "error");
      rows.insertAdjacentHTML("beforeend", dtfShirtRowHtml(product,rows.querySelectorAll("[data-shirt-row]").length,{color:"",size:"",quantity:""}));
      rows.querySelector("[data-shirt-row] button:disabled")?.removeAttribute("disabled");
      updatePreview();
      rows.lastElementChild.querySelector("[data-shirt-color]").focus();
    };
    rows.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-shirt]");
      if (!button) return;
      button.closest("[data-shirt-row]").remove();
      if (rows.querySelectorAll("[data-shirt-row]").length === 1) rows.querySelector("[data-remove-shirt]").disabled = true;
      updatePreview();
    });
    shirtStockController = bindShirtStockSelection({ scope: document.querySelector('#order-detail'), productId: selectedProduct().id,
      getStock: () => state.shirtStock, setStock: stock => { state.shirtStock = stock; }, getCart: () => state.cart.filter(line => line.cartId !== configurationEditingLine?.cartId),
      readLine: readCurrentLine, api, onAdd, toast, minimum:minimumQuantity(selectedProduct()) });
    return;
  }
  document.querySelectorAll("#image-width,#allowance").forEach(input => input.addEventListener("input", () => {
    const product = selectedProduct(); if (!supportsAutoRollWidth(product) || supportsRollPlacement(product)) return;
    const width = suggestedOutdoorWidth(product,document.querySelector("#image-width").value,document.querySelector("#allowance")?.value || 0);
    const radio = document.querySelector(`input[name="width"][value="${width}"]`); if (radio) radio.checked = true;
    updatePreview();
  }));
  const scope = document.querySelector('#order-detail');
  const printGrid = scope.querySelector('.print-finishing-grid');
  if (printGrid) bindPrintFinishings(printGrid, scope, updatePreview);
  bindRollDetails(scope);
  document.querySelectorAll('#image-width,#image-length,#allowance,input[name="width"],input[name="size-variant"],input[name="sub-variant"],input[name^="choice-"],input[name="template-size"],input[name="template-design"],input[name="file-service"]').forEach((input) => {
    input.addEventListener("input", updatePreview); input.addEventListener("change", updatePreview);
  });
  const product = selectedProduct();
  const quantityInput = document.querySelector('#quantity');
  const adjustment = document.querySelector('[data-purchase-adjustment]');
  const multiple = purchaseMultiple(product), first = firstPurchaseQuantity(product);
  const commitQuantity = () => {
    if (multiple > 1) {
      const raw = Number(quantityInput.value), adjusted = roundPurchaseQuantity(product, raw);
      if (Number.isSafeInteger(adjusted) && raw !== adjusted) {
        quantityInput.value = adjusted;
        const unit = purchaseUnit(product);
        adjustment.textContent = `Jumlah disesuaikan menjadi ${adjusted} ${unit}. Produk ini memiliki kelipatan pembelian ${multiple} ${unit}.`;
        adjustment.classList.remove('hidden');
      }
    }
    updatePreview();
  };
  const stepQuantity = direction => {
    const current = Math.floor(Number(quantityInput.value) || first);
    const rounded = roundPurchaseQuantity(product, current);
    const next = direction > 0
      ? rounded + (rounded === current ? multiple : 0) : Math.max(first, rounded - multiple);
    if (!Number.isSafeInteger(next)) return;
    quantityInput.value = next;
    adjustment?.classList.add('hidden');
    updatePreview();
  };
  quantityInput?.addEventListener('input', () => { adjustment?.classList.add('hidden'); updatePreview(); });
  quantityInput?.addEventListener('change', commitQuantity);
  if (multiple > 1) quantityInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); commitQuantity(); }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      stepQuantity(event.key === 'ArrowUp' ? 1 : -1);
    }
  });
  document.querySelectorAll('[data-product-minus],[data-product-plus]').forEach(button => {
    button.onclick = () => stepQuantity(button.hasAttribute('data-product-plus') ? 1 : -1);
  });
  document.querySelectorAll('input[name="size-variant"]').forEach((input) => input.addEventListener("change", syncFixedSizeUi));
  scope.querySelectorAll('input[name="material-variant"]').forEach(input => input.addEventListener("change", () => {
    syncMaterialVariantUi(scope);
    updatePreview();
  }));
  syncFixedSizeUi();
  syncMaterialVariantUi(scope);
  sheetController = bindSheetCalculator({ scope, product, kind: sheetCalculatorKind(product), profiles: state.catalogOptions.sheetCalculatorProfiles, update: updatePreview, saved: sheetSaved });
  const syncDesignControls = () => {
    const toggle = document.querySelector("#design-enabled");
    const active = Boolean(toggle?.checked);
    toggle?.setAttribute("aria-expanded", String(active));
    document.querySelector("#design-options")?.classList.toggle("hidden", !active);
    const selected = document.querySelector('input[name="file-service"]:checked')?.value;
    if (!selected) return;
    document.querySelectorAll("[data-design-controls]").forEach((control) => control.classList.toggle("hidden", !active || control.dataset.designControls !== selected));
    updatePreview();
  };
  document.querySelectorAll('input[name="file-service"]').forEach((input) => input.addEventListener("change", syncDesignControls));
  document.querySelectorAll("[data-design-qty]").forEach((input) => {
    input.addEventListener("input", updatePreview);
    input.addEventListener("change", () => { input.value = Math.max(1, Math.floor(Number(input.value) || 1)); updatePreview(); });
  });
  document.querySelectorAll("[data-design-minus],[data-design-plus]").forEach((button) => button.onclick = () => {
    const id = button.dataset.designMinus || button.dataset.designPlus;
    const input = document.querySelector(`[data-design-qty="${id}"]`);
    input.value = Math.max(1, Math.floor(Number(input.value) || 1) + (button.dataset.designPlus ? 1 : -1));
    updatePreview();
  });
  document.querySelectorAll("[data-design-note-toggle]").forEach((button) => button.onclick = () => {
    const row = document.querySelector(`[data-design-note-row="${button.dataset.designNoteToggle}"]`);
    row.classList.toggle("hidden"); if (!row.classList.contains("hidden")) row.querySelector("input").focus();
  });
  document.querySelector("#design-enabled")?.addEventListener("change", syncDesignControls);
  syncDesignControls();
  let submitting = false;
  document.querySelector("#add-item")?.addEventListener("click", async event => {
    if (submitting) return;
    const calculationError = sheetController?.validate();
    if (calculationError) return toast(calculationError, "error");
    let line = readCurrentLine();
    let quantityIssue = configuratorQuantityError(product, quantityInput?.value ?? line.quantity, line);
    if (quantityIssue && multiple > 1) {
      commitQuantity();
      line = readCurrentLine();
      quantityIssue = configuratorQuantityError(product, quantityInput?.value ?? line.quantity, line);
    }
    if (line.placementError || line.finishingError) return toast(line.placementError || line.finishingError,"error");
    if (quantityIssue) return toast(quantityIssue,"error");
    if (quantityInput && !quantityInput.reportValidity()) return;
    const controls = [...document.querySelectorAll(".configurator-body input:not([hidden])")].filter(input => !input.closest(".hidden"));
    if (controls.some(input => !input.reportValidity())) return;
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || !Number.isFinite(line.previewTotal)) return toast("Jumlah produk atau ukuran tidak valid", "error");
    submitting=true; const addButton=event.currentTarget;addButton.disabled=true;
    const quantityNotice = adjustment && !adjustment.classList.contains('hidden') ? adjustment.textContent : '';
    try { await onAdd(line, quantityNotice); } finally { submitting=false; if(dialog.open && addButton.isConnected) {addButton.disabled=false;updatePreview();} }
  });
}

const configurationDrafts = new Map();
const savedTemplateItems = new Map();
let sheetController = null;
let shirtStockController = null;
let configurationNotesCleanup = null;
function openProductConfigurator(productId, carryDraft = null, editCartId = null) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) return;
  if (product.hasMaterialVariants && !availableVariants(product).length) return toast("Belum ada varian produk yang tersedia", "error");
  if (!dialog.open) syncDraft(document.querySelector("#checkout"));
  configurationEditingLine = editCartId ? state.cart.find(line=>line.cartId===editCartId) : null;
  const editingLine=configurationEditingLine, token={active:true};
  const designIssue = designServiceIssue(product, editingLine?.fileServiceId);
  state.selectedProduct = product.id;
  sheetController = null;
  shirtStockController = null;
  configurationNotesCleanup?.(); configurationNotesCleanup = null;
  dialog.classList.add("configurator-dialog", "product-config-dialog");
  dialog.classList.toggle("automatic-roll-dialog",supportsRollPlacement(product));
  dialog.classList.toggle("outdoor-roll-dialog",supportsOutdoorPlacement(product));
  const printConfig = usesPrintConfiguration(product);
  const stickyQuantity = usesStickyQuantityFooter(product);
  dialog.classList.toggle("print-config-dialog", printConfig);
  const detail = document.querySelector("#order-detail");
  const capture = () => ({
    line: readCurrentLine(),
    fields: [...detail.querySelectorAll("input,textarea,select")].filter(input => !input.matches("[data-print-finish],[data-print-no-finish],[data-print-keep]")).map(input => {
      const attribute = [...input.attributes].find(attr => ["data-design-qty", "data-design-note", "data-finish-qty", "data-finish-note"].includes(attr.name));
      return { id: input.id, attribute: attribute?.name, key: attribute?.value, value: input.value, checked: input.checked };
    }).filter(field => field.id || field.attribute),
    sheetDraft: sheetController?.capture(),
    notesOpen: Boolean(detail.querySelector(".production-note-details")?.open)
  });
  const fixedSizePrices = (product.sizeVariants || []).map(size => spandukTemplatePrintPrice(product, size.width, size.length)).filter(price => price !== null);
  const unitLabel = productPriceUnitLabel(product);
  const priceLabel = product.dtfShirt
    ? `Harga paket <span data-dtf-selected-price>${rupiah.format(product.dtfPackages[0].price)}</span> ${escapeHtml(unitLabel)}`
    : fixedSizePrices.length ? `Mulai dari ${rupiah.format(Math.min(...fixedSizePrices))}`
    : !printConfig && discountActive(product) ? `<span class="discount-badge">DISKON</span> ${escapeHtml(discountLabel(product))}`
    : `${rupiah.format(product.price)} ${escapeHtml(unitLabel)}`;
  const htmlStarted = uiTiming?.now();
  detail.innerHTML = `<div class="detail-head configurator-head"><div class="configurator-title"><span class="product-category">${escapeHtml(product.category)}</span><h2>${escapeHtml(product.name)}</h2><p>${priceLabel}</p></div>${stickyQuantity && sheetCalculatorKind(product) ? '<div data-sheet-entry></div>' : ''}<button type="button" class="detail-close" aria-label="Tutup konfigurasi">×</button></div>
    <div class="detail-body configurator-body">${designIssue ? `<p class="operation-error" role="status">${escapeHtml(designIssue)} Pilih Simpan Tanpa Biaya Design untuk memperbarui item ini.</p>` : ''}${productInformationHtml(product, escapeHtml)}${productConfigurationHtml(product)}</div>${stickyQuantity ? configurationActions(quantitySelectorHtml(product)) : ''}`;
  finishUiTiming('configurator-html-dom', htmlStarted);
  const saved = carryDraft || (editingLine ? {line:editingLine,fields:[],sheetDraft:cartSheetDraft(editingLine)} : configurationDrafts.get(product.id));
  if (saved) {
    if (product.dtfShirt) {
      detail.querySelector("#dtf-shirt-rows").innerHTML = saved.line.shirtVariants.map((variant, index) => dtfShirtRowHtml(product,index,variant)).join("");
      detail.querySelectorAll('input[name="dtf-package"]').forEach(input => { input.checked = input.value === saved.line.dtfPackageId; });
    } else if (detail.querySelector(".print-finishing-grid")) {
      restorePrintFinishings(detail.querySelector(".print-finishing-grid"), saved.line);
    }
    if (editingLine && !carryDraft) restoreCartEditor(detail, editingLine);
    if (editingLine && carryDraft && !saved.fields?.some(field => field.id === 'design-enabled')) {
      restoreCartDesign(detail, editingLine);
    }
    (saved.fields || []).forEach(field => {
      const input = field.id ? document.getElementById(field.id) : detail.querySelector(`[${field.attribute}="${CSS.escape(field.key)}"]`);
      if (input && detail.contains(input)) {
        input.value = field.value;
        if (["checkbox", "radio"].includes(input.type)) input.checked = field.checked;
        if (input.matches("[data-finish-qty]") && field.value) input.dataset.finishInitialized = "";
      }
    });
    detail.querySelectorAll("[data-design-note]").forEach(input => { if (input.value) input.closest(".finish-note-row").classList.remove("hidden"); });
    if (detail.querySelector(".production-note-details")) detail.querySelector(".production-note-details").open = saved.notesOpen;
  }
  const close = () => { token.active=false; if(!editCartId) configurationDrafts.set(product.id, capture()); dialog.close(); detail.replaceChildren(); };
  detail.querySelector(".detail-close").onclick = close;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  let outsideDown = false;
  dialog.onpointerdown = event => { const rect = dialog.getBoundingClientRect(); outsideDown = event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom); };
  dialog.onclick = event => { const rect = dialog.getBoundingClientRect(); if (outsideDown && event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) close(); outsideDown = false; };
  dialog.onclose = () => { if (dialog.open) return; configurationNotesCleanup?.(); configurationNotesCleanup = null; sheetController = null; shirtStockController = null; configurationEditingLine = null; dialog.classList.remove("configurator-dialog","automatic-roll-dialog","outdoor-roll-dialog","product-config-dialog","print-config-dialog"); dialog.onclose = dialog.oncancel = dialog.onclick = dialog.onpointerdown = null; };
  if(product.dtfShirt && !saved)detail.querySelector('[data-shirt-quantity]').value=minimumQuantity(product);
  if (!dialog.open) dialog.showModal();
  bindProductConfiguration(async (line, quantityNotice) => {
    const body=detail.querySelector('.configurator-body');body.inert=true;
    const footer=detail.querySelector('.sticky-quantity-footer');
    if (footer) footer.inert=true;
    try {
      const changed = await mutateCart(cart => editCartId ? editCartLine(cart,editCartId,line) : addCartLine(cart,line,product), {
        guard:()=>token.active && dialog.open && detail.contains(body),
        addition: editCartId ? undefined : "manual",
        correctedId: cartRefreshIssues.has(editCartId) ? editCartId : undefined,
        afterCommit:()=>{token.active=false;configurationDrafts.delete(product.id);if(product.a3Family)a3FamilyProducts(product).forEach(p=>configurationDrafts.delete(p.id));if(needsFile(line,product))state.draft.fileReadiness='UNCONFIRMED';dialog.close();detail.replaceChildren();}
      });
      if (changed) {
        if (quantityNotice) toast(quantityNotice, "warning");
        if (editCartId) root.querySelector(`[data-cart-row="${CSS.escape(editCartId)}"] .cart-edit-button`)?.focus({ preventScroll: true });
      }
    } catch(error) { if(token.active)toast(error.message,'error'); }
    finally { if(body.isConnected)body.inert=false; if (footer?.isConnected) footer.inert=false; }
  }, saved?.sheetDraft);
  if (editCartId) detail.querySelector('#add-item').textContent = designIssue ? 'Simpan Tanpa Biaya Design' : 'Simpan Perubahan';

  configurationNotesCleanup = bindConfigurationNotes(detail);
  const switchA3 = next => { if (next) { const draft = capture(); configurationDrafts.set(product.id, draft); openProductConfigurator(next.id, draft, editCartId); } };
  detail.querySelectorAll("[data-a3-variant],[data-a3-print-mode],[data-a3-side]").forEach(button => button.onclick = () => {
    const variants = a3FamilyProducts(product);
    const desired = { a3Variant: button.dataset.a3Variant || product.a3Variant, a3PrintMode: button.dataset.a3PrintMode || product.a3PrintMode, a3Side: button.dataset.a3Side || product.a3Side };
    switchA3(variants.find(item => Object.entries(desired).every(([key,value]) => item[key] === value)));
  });
  updatePreview();
}

function bindPos(checkoutAlreadyBound = false) {
  bindProductSearch();
  const tabs = document.querySelector(".category-tabs");
  tabs.addEventListener("keydown", event => {
    const buttons = [...tabs.querySelectorAll('[data-category]')], index = buttons.indexOf(document.activeElement);
    if (index < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  document.querySelector('.pos-category-toggle').onclick = event => {
    const button = event.currentTarget, open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(open));
    button.closest('.pos-categories').classList.toggle('categories-open', open);
  };
  document.querySelector("#configure-category-tabs")?.addEventListener("click", openCategoryOrderForm);
  const setFlatQuantity = async (productId, change, absolute = false) => {
    const product = state.products.find(item=>item.id===productId && categoryKey(item)===state.selectedCategory && item.active!==false);
    if(!product)return;
    if (!allowsQuickQuantity(product)) return openProductConfigurator(productId);
    syncDraft(document.querySelector('#checkout'));
    try {
      await mutateCart(cart=>{
        const existing=cart.find(line=>line.productId===productId&&plainRetailLine(line));
        const quantity=absolute?change:existing?Math.max(minimumQuantity(product),Number(existing.quantity)+change):change>0?minimumQuantity(product):0;
        if(!Number.isSafeInteger(quantity)||quantity<0)throw new Error('Jumlah harus bilangan bulat nol atau lebih');
        if(!quantity)return cart.filter(line=>line!==existing);
        const line={productId,productName:product.name,width:1,length:1,quantity,fileServiceId:'READY',finishing:[],productionNote:''};
        return existing?editCartLine(cart,existing.cartId,line):addCartLine(cart,line,product);
      }, { addition: "manual" });
    }catch(error){if(state.view==='pos')refreshPreservingView(root, renderPos);toast(error.message,'error');}
  };

  document.querySelectorAll("[data-atk-group]").forEach((button) => button.addEventListener("click", () => {
    syncDraft(document.querySelector("#checkout")); state.atkGroup = button.dataset.atkGroup; renderPos();
  }));
  const catalog = root.querySelector(".category-content");
  catalog.addEventListener("mousedown", event => {
    if (event.target.closest("[data-flat-qty]")) event.preventDefault();
  });
  catalog.addEventListener("click", event => {
    const button = event.target.closest("[data-flat-product]");
    if (!button) return;
    if (button.hasAttribute("data-flat-qty")) {
      const input = button.parentElement.querySelector("[data-flat-quantity]");
      if (!/^\d+$/.test(input.value.trim()) || !Number.isSafeInteger(Number(input.value))) return toast("Jumlah harus bilangan bulat nol atau lebih", "error");
      const dirty = input.value !== input.defaultValue;
      const next = Math.max(0, Number(input.value) + Number(button.dataset.flatQty));
      input.value = String(next); input.defaultValue = String(next);
      setFlatQuantity(button.dataset.flatProduct, dirty ? next : Number(button.dataset.flatQty), dirty);
      return;
    }
    setFlatQuantity(button.dataset.flatProduct, state.cart.some(line => line.productId === button.dataset.flatProduct && plainRetailLine(line)) ? 0 : 1, true);
  });
  catalog.addEventListener("focusin", event => {
    if (event.target.matches("[data-flat-quantity]")) event.target.select();
  });
  catalog.addEventListener("change", event => {
    const input = event.target;
    if (!input.matches("[data-flat-quantity]")) return;
    if (!/^\d+$/.test(input.value.trim()) || !Number.isSafeInteger(Number(input.value))) {
      input.value = state.cart.find(line => line.productId === input.dataset.flatQuantity && plainRetailLine(line))?.quantity || 1;
      return toast("Jumlah harus bilangan bulat nol atau lebih", "error");
    }
    setFlatQuantity(input.dataset.flatQuantity, Number(input.value), true);
  });
  catalog.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.matches("[data-flat-quantity]")) {
      event.preventDefault();
      event.target.blur();
    }
  });
  const selectA3Family = (family) => {
    const candidates = productsForCategory(state.selectedCategory).filter(item => isA3CatalogProduct(item) && item.a3Family === family);
    state.selectedProduct = (candidates.find((item) => item.a3PrintMode === "BW" && item.a3Side === "1S")
      || candidates.find((item) => item.a3Side === "1S") || candidates[0])?.id || null;
    renderPos();
    if (state.selectedProduct) openProductConfigurator(state.selectedProduct);
  };
  document.querySelector("#a3-product-select")?.addEventListener("change", (event) => {
    syncDraft(document.querySelector("#checkout"));
    const value = event.target.value;
    if (value.startsWith("family:")) return selectA3Family(value.slice(7));
    state.selectedProduct = value.startsWith("product:") ? value.slice(8) : null;
    renderPos();
    if (state.selectedProduct) openProductConfigurator(state.selectedProduct);
  });
  document.querySelectorAll("[data-category]").forEach((button) => button.addEventListener("click", () => {
    syncDraft(document.querySelector("#checkout"));
    state.selectedCategory = button.dataset.category;
    state.selectedProduct = null;
    renderPos();
  }));
  catalog.addEventListener("click", event => {
    const button = event.target.closest("[data-config-product]");
    if (!button) return;
    syncDraft(document.querySelector("#checkout"));
    openProductConfigurator(button.dataset.configProduct);
  });
  document.querySelectorAll("[data-select-product]").forEach((label) => {
    const select = () => {
      syncDraft(document.querySelector("#checkout"));
      openProductConfigurator(label.dataset.selectProduct);
    };
    label.addEventListener("click", (event) => { event.preventDefault(); select(); });
    label.addEventListener("keydown", (event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); select(); } });
  });
  bindCartActions();
  if (checkoutAlreadyBound) return;

  const checkout = document.querySelector("#checkout");
  bindCheckoutDeadline(checkout);
  const taxInput = checkout.elements.taxRate;
  function syncCheckoutTax() {
    const enabled = Boolean(state.draft.taxEnabled);
    const total = state.cart.reduce((sum, item) => sum + item.previewTotal, 0);
    checkout.querySelector('[data-tax-add]').hidden = enabled;
    checkout.querySelector('[data-tax-add]').setAttribute('aria-expanded', String(enabled));
    checkout.querySelector('#checkout-tax-fields').hidden = !enabled;
    checkout.querySelector('[data-tax-total-row]').hidden = !enabled;
    taxInput.disabled = !enabled;
    taxInput.required = enabled;
    taxInput.setCustomValidity('');
    if (!enabled) return 0;
    try {
      const rate = taxRateBps(taxInput.value), quote = grossUpQuote(total, rate);
      checkout.querySelector('[data-tax-adjustment]').textContent = '+ ' + rupiah.format(quote.adjustment);
      checkout.querySelector('[data-tax-total]').textContent = rupiah.format(quote.total);
      return rate;
    } catch (error) {
      checkout.querySelector('[data-tax-adjustment]').textContent = '—';
      checkout.querySelector('[data-tax-total]').textContent = '—';
      taxInput.setCustomValidity(error.message);
      return null;
    }
  }
  taxInput.addEventListener('input', () => { state.draft.taxRate = taxInput.value; syncCheckoutTax(); });
  checkout.querySelector('[data-tax-add]').onclick = () => { state.draft.taxEnabled = true; syncCheckoutTax(); taxInput.focus(); };
  checkout.querySelector('[data-tax-remove]').onclick = () => { state.draft.taxEnabled = false; state.draft.taxRate = ''; taxInput.value = ''; syncCheckoutTax(); checkout.querySelector('[data-tax-add]').focus(); };
  syncCheckoutTax();
  checkout.addEventListener("cartchange", syncCheckoutTax);
  checkout.addEventListener("input", () => syncDraft(checkout));
  checkout.addEventListener("change", () => syncDraft(checkout));
  const createRequestId = crypto.randomUUID();
  const checkoutFeedback = checkout.querySelector('[data-checkout-error]');
  let savingOrder = false;
  async function savePosOrder(openPayment = false) {
    if (savingOrder || cartPending || cartReviewBlocked) return; savingOrder = true;
    const identity = state.currentUser?.id;
    const key = `checkout:${state.editingOrderId || createRequestId}`;
    let requestSent = false;
    let savedOrder;
    checkoutFeedback.hidden = true;
    syncDraft(checkout);
    try {
      state.draft.phone = requiredPhone(state.draft.phone);
      const rate = syncCheckoutTax();
      if (rate === null) { taxInput.reportValidity(); return; }
      const {taxEnabled, taxRate, ...draft} = state.draft;
      const payload = { ...draft, taxRateBps: rate, requestId: createRequestId, confirmed: openPayment, cartGuard: true, items: state.cart };
      const order = await customersUI.saveCheckout(values => {
        requestSent = true;
        return state.editingOrderId
          ? api(`/api/orders/${state.editingOrderId}`, { method: "PUT", body: JSON.stringify(values) })
          : api("/api/orders", { method: "POST", body: JSON.stringify(values) });
      }, payload);
      if(!order)return;
      if (!order.id || !order.code) throw new Error("Respons penyimpanan belum lengkap");
      savedOrder = order;
      toast.dismiss(key);
      unmountCartTotal();
      replaceOrderCart(); resetCartReview(); configurationDrafts.clear(); savedTemplateItems.clear(); state.editingOrderId = null;
      state.draft = { customerName: "", phone: "", deadline: "", fileStatus: "SIAP_CETAK", fileReadiness: "UNCONFIRMED" };
      await load();
      state.view = openPayment || !can("orders.view") ? "pos" : "order-history"; render();
      if (openPayment) openPaymentDialog(order);
      toast({ title: "Pesanan berhasil disimpan", description: order.code, key: `checkout:saved:${order.id}` });
    } catch (error) {
      if (identity !== state.currentUser?.id) return;
      if (savedOrder) {
        toast({ type: "warning", title: "Pesanan sudah tersimpan", description: `${savedOrder.code} · Muat ulang halaman untuk memperbarui tampilan.` });
        return;
      }
      if (['PRICE_CHANGED', 'STALE_PRODUCT_CONFIGURATION'].includes(error.code)) {
        cartReviewBlocked = true;
        syncCartBusy();
        void dataSync.refresh({ checkout: true });
        return;
      }
      const uncertain = requestSent && unconfirmedRequest(error);
      reportOperationError(toast, checkoutFeedback, {
        key, persistent: uncertain,
        title: uncertain ? "Status penyimpanan pesanan belum pasti" : "Pesanan gagal disimpan",
        description: uncertain ? "Periksa pesanan di Status Order sebelum mencoba lagi." : error.message
      });
    } finally { savingOrder = false; }
  }
  checkout.addEventListener("submit", async (event) => {
    event.preventDefault();
    await savePosOrder(false);
  });
  if (posBarcodeActive()) checkout.querySelector("[data-save-pos-draft]").onclick = () => {
    if (checkout.reportValidity()) savePosOrder(false);
  };
  document.querySelector("#pay-order")?.addEventListener("click", async () => {
    if (!checkout.reportValidity()) return;
    await savePosOrder(true);
  });
  document.querySelector("#cancel-edit")?.addEventListener("click", () => {
    unmountCartTotal();
    replaceOrderCart(); resetCartReview(); configurationDrafts.clear(); savedTemplateItems.clear(); state.editingOrderId = null;
    state.draft = { customerName: "", phone: "", deadline: "", fileStatus: "SIAP_CETAK" };
    renderPos();
  });
}

function paymentStatus(order) {
  if(cancelled(order))return "DIBATALKAN";
  if (settledOrder(order)) return "LUNAS";
  return "BELUM_LUNAS";
}

const projectStatuses = PROJECT_STAGES.map(([status]) => status);
const projectConnectionCopy = {
  live: ['Live', 'Tersinkronisasi secara real-time'],
  reconnecting: ['Menghubungkan ulang...', 'Menghubungkan ulang ke server...'],
  fallback: ['Tidak tersinkronisasi', 'Sinkronisasi otomatis setiap menit'],
  offline: ['Tidak tersinkronisasi', 'Tidak terhubung ke server']
};
let projectBoard, projectDom, projectConnection = 'reconnecting';

function updateProjectConnection(status) {
  projectConnection = status;
  const [label, footer] = projectConnectionCopy[status];
  const indicator = root.querySelector('[data-project-connection]');
  if (indicator) {
    indicator.dataset.projectConnection = status;
    indicator.textContent = label;
  }
  const syncText = root.querySelector('[data-project-sync-text]');
  if (syncText) syncText.textContent = footer;
}

const projectLive = createProjectLive({
  readSnapshot: signal => api('/api/projects/sync', { signal }),
  onSnapshot: ({ orders, pics, user }) => {
    projectBoard = { orders: new Map(orders.map(order => [order.id, order])), pics };
    state.currentUser = user;
    state.permissions = user.permissions;
    cancellationUI.connect('projects');
    document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('hidden', !canView(button.dataset.view)));
    document.querySelector('#current-user-name').textContent = user.name;
    document.querySelector('#current-user-role').textContent = user.roleLabel;
    updateProjectBoard();
  },
  onDeltas: deltas => {
    applyProjectDeltas(projectBoard, deltas);
    updateProjectBoard();
  },
  onStatus: updateProjectConnection,
  onNotification: cancellationUI.receive,
  onNotificationsReady: () => { void cancellationUI.recover(); },
  onMinute: () => renderProjectContent(),
  onAccessLost: async error => {
    if (error.status === 401 || state.view !== 'projects') return;
    closeProjectItems();
    closePickupDialogs();
    stopProjectLive();
    root.replaceChildren();
    const identity = state.currentUser?.id;
    try {
      const session = await api('/api/session');
      if (state.currentUser?.id !== identity || state.view !== 'projects') return;
      if (!session.authenticated) return showLogin();
      state.currentUser = session.user;
      state.permissions = session.user.permissions;
      state.view = firstAllowedView();
      await load();
    } catch (error) { toast(error.message, 'error'); }
  }
});

function stopProjectLive() {
  projectLive.stop();
  projectBoard = projectDom = undefined;
  projectConnection = 'reconnecting';
}

function projectOrders() { return projectBoard ? [...projectBoard.orders.values()] : state.orders; }
function findProjectOrder(id) { return projectBoard ? projectBoard.orders.get(id) : state.orders.find(order => order.id === id); }
function updateProjectBoard() {
  if (state.view !== 'projects') return;
  document.querySelector('#active-count').textContent = projectOrders().filter(order => ACTIVE_PRODUCTION_STATUSES.includes(order.status)).length;
  renderProjectContent();
  syncProjectItem(findProjectOrder);
}

function renderProjects() {
  root.innerHTML = `<section class="panel project-panel project-board project-single-category"><div class="project-toolbar">
    <div class="project-toolbar-main"><div class="project-heading"><h2 class="project-toolbar-title">Project Management</h2><span data-project-connection role="status"></span></div>
    <div class="project-controls"><label class="project-search-field"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="project-search" class="search" aria-label="Cari customer atau produk" value="${escapeHtml(state.projectSearch)}" placeholder="Cari pesanan…"></label>
    <div class="project-dropdowns"><select id="project-status" class="project-filter" aria-label="Filter status"><option value="all">Semua Status</option>${PROJECT_STAGES.map(([status, label]) => `<option value="${status}" ${state.projectStatus === status ? "selected" : ""}>${label}</option>`).join("")}</select>
    <select id="project-deadline-sort" class="project-filter" aria-label="Urutkan deadline"><option value="nearest" ${state.projectDeadlineSort === "nearest" ? "selected" : ""}>Deadline terdekat</option><option value="farthest" ${state.projectDeadlineSort === "farthest" ? "selected" : ""}>Deadline terjauh</option></select></div>
    <div class="project-view-toggle" role="group" aria-label="Tampilan Project Management"><button type="button" data-project-view="list" aria-pressed="${state.projectView === "list"}" class="${state.projectView === "list" ? "active" : ""}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 6h14M7 12h14M7 18h14M3 6h1M3 12h1M3 18h1"/></svg>List View</button><button type="button" data-project-view="kanban" aria-pressed="${state.projectView === "kanban"}" class="${state.projectView === "kanban" ? "active" : ""}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16M15 4v16"/></svg>Kanban</button></div></div></div>
    </div><div id="project-content"></div></section>`;
  const content = root.querySelector('#project-content');
  const refresh = () => renderProjectContent();
  root.querySelectorAll('[data-project-view]').forEach(button => button.onclick = () => {
    if (state.projectView === button.dataset.projectView) return;
    state.projectView = button.dataset.projectView;
    mountProjectContent(content);
    root.querySelectorAll('[data-project-view]').forEach(control => {
      const active = control.dataset.projectView === state.projectView;
      control.setAttribute('aria-pressed', String(active));
      control.classList.toggle('active', active);
    });
  });
  root.querySelector('#project-status').addEventListener('change', event => { state.projectStatus = event.target.value; refresh(); });
  root.querySelector('#project-deadline-sort').addEventListener('change', event => { state.projectDeadlineSort = event.target.value; refresh(); });
  root.querySelector('#project-search').addEventListener('input', event => { state.projectSearch = event.target.value; refresh(); });
  mountProjectContent(content);
  bindProjectContent(content);
  projectLive.start();
}

function witaDateKey(value = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

function projectDeadlineState(order) {
  return projectDeadlineInfo(order).state;
}

function projectDeadlineHtml(order) {
  const { label, state } = projectDeadlineInfo(order);
  const tooltip = state === "late" ? ` title="Deadline: ${escapeHtml(dateFormat.format(new Date(order.deadline)))} WITA"` : "";
  const warning = state === "late" ? '<svg class="project-deadline-warning" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18.5a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/></svg>' : "";
  const words = label.split(" ");
  const lastWord = words.pop();
  const content = warning ? `${escapeHtml(words.join(" "))} <span class="project-deadline-tail">${escapeHtml(lastWord)}${warning}</span>` : escapeHtml(label);
  return `<span class="project-deadline-label"${tooltip}>${content}</span>`;
}

function filteredProjectOrders() {
  const query = state.projectSearch.trim().toLowerCase();
  const pics = new Map((projectBoard?.pics || activePics()).map(pic => [pic.id, pic]));
  const jobs = projectJobs(projectOrders().filter(order => !cancelled(order))).flatMap(job => {
    const item = job.items[0], pic = pics.get(job.designPicId);
    if (!projectStatuses.includes(job.status) || item.stockTiming === 'SALE') return [];
    if (state.projectStatus !== 'all' && job.status !== state.projectStatus) return [];
    job.designPic = pic?.name || job.designPic;
    job.picTone = projectPicTone(pic ? { designPicColor: pic.color, designPicId: pic.id, designPic: pic.name } : item);
    if (query) {
      const searchText = `${job.code} ${job.customerName} ${job.phone || ''} ${job.designPic} ${holdLabel(job.hold?.reason)} ${item.productName} ${item.displaySize || ''} ${projectProductSpecification(item)} ${item.productionNote || ''}`;
      if (!searchText.toLowerCase().includes(query)) return [];
    }
    return [job];
  });
  return sortProjectDeadlines(jobs, state.projectDeadlineSort);
}

function mountProjectContent(content) {
  content.innerHTML = (state.projectView === 'kanban'
    ? `<div class="kanban-wrap"><div class="kanban">${projectStatuses.map(status => `<section class="kanban-column status-${status.toLowerCase()}" data-project-stage="${status}"><div class="column-head"><h3>${state.statusLabels[status]}</h3><span data-stage-count>0</span></div><div data-stage-empty class="cart-empty" style="padding:28px 5px">Kosong</div></section>`).join('')}</div></div>`
    : projectListHtml()) + '<div class="project-list-footer"><span data-project-count></span><span data-project-sync-text></span></div>';
  projectDom = createProjectBoardDom(content);
  renderProjectContent();
  updateProjectConnection(projectConnection);
}

function renderProjectContent(force) {
  if (!projectDom || state.view !== 'projects') return;
  const content = root.querySelector('#project-content');
  if (!content) return;
  const jobs = filteredProjectOrders(), list = state.projectView === 'list';
  const collapsed = list ? state.projectCollapsed : new Set();
  const permissionKey = state.permissions.join(',');
  const pics = projectBoard?.pics || activePics();
  const picsKey = JSON.stringify(pics);
  const now = Date.now();
  projectDom.update(jobs, { collapsed, rowHtml: list ? projectListRow : projectCardHtml, force,
    rowVersion: job => {
      const deadline = projectDeadlineInfo(job, now);
      return [job.items[0], job.customerName, job.phone, job.fileReadiness, job.designPic, job.picTone,
        job.status, cancellationLocked(job), state.currentUser.role, permissionKey, list && picsKey, deadline.state, deadline.label];
    }
  });

  let firstGroup = true;
  for (const group of content.querySelectorAll('[data-project-stage]')) {
    const status = group.dataset.projectStage;
    const count = jobs.filter(job => job.status === status).length;
    const displayed = group.querySelector('[data-project-row-item]');
    if (list) {
      const button = group.querySelector('[data-project-group]');
      group.hidden = !count && !displayed;
      group.classList.toggle('project-first-group', firstGroup && !group.hidden);
      if (!group.hidden) firstGroup = false;
      group.classList.toggle('collapsed', collapsed.has(status));
      const expanded = String(!collapsed.has(status));
      const label = `${collapsed.has(status) ? 'Buka' : 'Tutup'} kelompok ${button.textContent.trim()}, ${count} produk`;
      if (button.getAttribute('aria-expanded') !== expanded) button.setAttribute('aria-expanded', expanded);
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    } else {
      const number = group.querySelector('[data-stage-count]');
      if (number.textContent !== String(count)) number.textContent = count;
      group.querySelector('[data-stage-empty]').hidden = Boolean(displayed);
    }
  }
  if (list) {
    const table = content.querySelector('.project-table');
    table.hidden = !jobs.length && !table.querySelector('[data-project-row-item]');
    table.classList.toggle('project-table-pickup', !collapsed.has('SELESAI') && jobs.some(projectPickupAllowed));
    content.querySelector('.project-empty').hidden = !table.hidden;
  }
  const count = content.querySelector('[data-project-count]');
  const label = `Menampilkan ${jobs.length} produk dari ${new Set(jobs.map(job => job.id)).size} pesanan`;
  if (count.textContent !== label) count.textContent = label;
}

function bindProjectContent(content) {
  const rowSelector = '[data-project-row-order]';
  function openRow(event) {
    const row = event.target.closest(rowSelector);
    if (!row || event.target.closest('button, select, input, a')) return;
    if (event.type === 'keydown') {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
    }
    openProjectOrder(row.dataset.projectRowOrder, row.dataset.projectRowItem);
  }
  content.addEventListener('keydown', openRow);
  content.addEventListener('click', async event => {
    const group = event.target.closest('[data-project-group]');
    if (group) {
      const status = group.dataset.projectGroup;
      if (state.projectCollapsed.has(status)) state.projectCollapsed.delete(status); else state.projectCollapsed.add(status);
      return renderProjectContent();
    }
    if (!event.target.closest('[data-project-pickup]')) return openRow(event);

    const row = event.target.closest(rowSelector);
    const { projectRowOrder: orderId, projectRowItem: itemId } = row.dataset;
    try {
      const detail = await api(projectItemPath(orderId, itemId) + '/production-details');
      if (state.view !== 'projects') return;
      beginItemPickup(findProjectOrder(orderId), itemId, 'PROJECT_MANAGEMENT', () => {
        void projectLive.reconcile();
        (content.querySelector('[data-project-stage="SELESAI"]:not([hidden]) [data-project-group]') || root.querySelector('[data-project-view][aria-pressed="true"]'))?.focus({ preventScroll: true });
      }, detail.item);
    } catch (error) { toast(error.message, 'error'); }
  });
  content.addEventListener('focusout', event => {
    if (event.target.matches('select')) queueMicrotask(() => { if (content.isConnected) renderProjectContent(); });
  });
  content.addEventListener('change', async event => {
    const select = event.target;
    if (!select.matches('[data-project-pic-order], [data-project-status-order]')) return;
    const row = select.closest(rowSelector), target = select.value;
    const { projectRowOrder: orderId, projectRowItem: itemId } = row.dataset;
    const pic = select.hasAttribute('data-project-pic-order');
    const path = projectItemPath(orderId, itemId);
    const previous = select.dataset.projectPrevious;
    const body = pic ? { designPic: target, expectedDesignPic: previous } :
      { status: target, expectedStatus: previous, expectedHoldUpdatedAt: select.dataset.projectHoldUpdatedAt || null };
    const identity = state.currentUser.id;
    row.setAttribute('data-project-saving', '');
    select.disabled = true;
    try {
      await api(path + (pic ? '/design-pic' : '/project-status'), { method: 'PATCH', body: JSON.stringify(body) });
      if (state.currentUser?.id !== identity) return;
      if (!pic) state.projectCollapsed.delete(target);
      await projectLive.reconcile();
      toast(pic ? `PIC diubah menjadi ${target}` : `Produk dipindahkan ke ${productionStatusLabel(target)}`);
    } catch (error) {
      if (state.currentUser?.id !== identity) return;
      select.value = select.querySelector('option[selected]')?.value || previous;
      toast(error.code?.startsWith('STALE_ITEM_') ? PROJECT_CONFLICT_MESSAGE : error.message, 'error');
      await projectLive.reconcile();
    } finally {
      select.disabled = false;
      row.removeAttribute('data-project-saving');
      if (content.isConnected) renderProjectContent(row);
    }
  });
}

function projectItemPath(orderId, itemId) {
  return `/api/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}`;
}

function projectListHtml() {
  return `<div class="project-table-wrap"><table aria-label="Daftar produk pesanan" class="project-table"><colgroup><col><col><col><col><col><col></colgroup><thead class="project-accessible-head"><tr><th scope="col">Order</th><th scope="col">PIC</th><th scope="col">Produk</th><th scope="col">Jumlah</th><th scope="col">Deadline</th><th scope="col">Status</th></tr></thead>${PROJECT_STAGES.map(([status, label]) => `<tbody class="project-status-group status-${status.toLowerCase()}" data-project-stage="${status}"><tr class="project-group-row status-${status.toLowerCase()}"><td colspan="6"><button type="button" class="project-stage-toggle" data-project-group="${status}"><span class="project-stage-label"><span class="ui-chevron" aria-hidden="true"></span><strong>${escapeHtml(label)}</strong></span></button></td></tr></tbody>`).join('')}</table><div class="project-empty" hidden>Tidak ada pesanan yang sesuai dengan filter.</div></div>`;
}

function projectSignifier(order) {
  if (cancellationLocked(order)) return '<span class="assist-order-signifier cancellation-signifier">Pengajuan Pembatalan</span>';
  const label = holdLabel(order.hold?.reason);
  return order.hold ? `<span class="assist-order-signifier" title="${escapeHtml(label)}">Ⅱ ${escapeHtml(label)}</span>` : order.status === "DESAIN" && order.fileReadiness === "READY" ? '<span class="assist-order-signifier ready">✓ File siap cetak</span>' : "";
}

function projectPicHtml(job) {
  const color = job.designPic ? `project-pic-${job.picTone}` : "unassigned";
  return can("projects.assign") && PRODUCTION_STATUSES.includes(job.status)
    ? `<select class="project-pic-select ${color}" data-project-pic-order="${job.id}" data-project-pic-item="${job.itemId}" data-project-previous="${escapeHtml(job.items[0].designPic ?? job.designPic)}" aria-label="Pilih PIC untuk ${escapeHtml(job.items[0].productName)}" ${cancellationLocked(job) ? "disabled" : ""}><option value="" disabled ${job.designPic ? "" : "selected"}>-</option>${picSelectOptions(job, projectBoard?.pics || activePics())}</select>`
    : `<span class="project-pic-static ${color}">${escapeHtml(job.designPic || "-")}</span>`;
}

function projectListRow(order, position) {
  const item = order.items[0], product = item.productName || "—", specification = projectProductSpecification(item);
  const waitingApproval = Boolean(order.hold && holdLabel(order.hold.reason) === "Menunggu ACC");
  const approvalBadge = waitingApproval ? `<span class="project-deadline-divider" aria-hidden="true"></span><span class="project-approval-badge" title="${escapeHtml(order.hold.note || "Menunggu ACC")}">Menunggu ACC</span>` : "";
  return `<tr class="project-order-row status-${order.status.toLowerCase()}" data-project-row-order="${order.id}" data-project-row-item="${order.itemId}" tabindex="0" aria-label="Buka ${escapeHtml(product)} untuk ${escapeHtml(order.customerName)}"><td class="project-order-identity"><span class="project-row-number" aria-hidden="true">${position}</span><div class="project-customer"><strong title="${escapeHtml(order.customerName)}">${escapeHtml(order.customerName)}</strong><b class="project-phone">${escapeHtml(order.phone || "Walk-in")}</b></div></td><td class="project-pic-cell" data-label="PIC">${projectPicHtml(order)}</td><td class="project-product-cell" data-label="Produk"><div class="project-product-heading"><strong title="${escapeHtml(product)}">${escapeHtml(product)}</strong>${projectDriveLink(item)}</div><small class="project-product-summary"><span title="${escapeHtml(specification)}">${escapeHtml(specification)}</span></small>${waitingApproval && !cancellationLocked(order) ? "" : projectSignifier(order)}</td><td class="project-quantity" data-label="Jumlah">${escapeHtml(itemQuantityLabel(item))}</td><td class="project-deadline ${projectDeadlineState(order)}" data-label="Deadline"><div class="project-deadline-content">${projectDeadlineHtml(order)}${approvalBadge}</div></td><td class="project-status-cell" data-label="Status">${projectActionsHtml(order)}</td></tr>`;
}

function projectProductSpecification(item) { return item.specification ?? productionSpecification(item); }

function projectDriveLink(item) {
  let link=''; try { link=driveLink(item.driveUrl || ''); } catch {}
  return link ? `<a class="project-drive-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer" aria-label="Buka file Google Drive ${escapeHtml(item.productName)}" title="Buka Google Drive"><img src="/project-assets/link.svg" alt=""></a>` : '';
}
function projectStatusHtml(job) {
  const user={...state.currentUser,permissions:state.permissions};
  const editable=!cancellationLocked(job) && PRODUCTION_STATUSES.some(target=>target!==job.status && canMoveProduction(user,job.status,target));
  return `<span class="project-status-control"><span class="project-status-dot" aria-hidden="true"></span><select data-project-status-order="${job.id}" data-project-status-item="${job.itemId}" data-project-previous="${job.status}" data-project-hold-updated-at="${escapeHtml(job.hold?.updatedAt || "")}" aria-label="Ubah status ${escapeHtml(job.items[0].productName)}" ${editable?'':'disabled'}>${PRODUCTION_STATUSES.map(target=>`<option value="${target}" ${target===job.status?'selected':''} ${target!==job.status && !canMoveProduction(user,job.status,target)?'disabled':''}>${productionStatusLabel(target)}</option>`).join('')}</select></span>`;
}
function projectPickupAllowed(job) {
  const source = 'PROJECT_MANAGEMENT';
  return !cancellationLocked(job) && canPickUpOrders({ ...state.currentUser, permissions: state.permissions }, source) && pickupItemReady(job, job.items[0], source);
}
function projectActionsHtml(job) {
  const status = projectStatusHtml(job);
  return projectPickupAllowed(job) ? `<div class="project-row-actions">${status}<button type="button" class="primary project-pickup" data-project-pickup>Pesanan Diambil</button></div>` : status;
}
function openProjectOrder(orderId,itemId) {
  return openProjectItem({ orderId, itemId, api, toast, escapeHtml, currentUser: () => state.currentUser,
    latest: () => projectBoard && findProjectOrder(orderId)?.items.find(item => item.itemId === itemId),
    onChanged: () => projectLive.reconcile() });
}

function projectCardHtml(job) {
  return `<article class="order-card status-${job.status.toLowerCase()}" data-project-row-order="${job.id}" data-project-row-item="${job.itemId}" tabindex="0" aria-label="Buka ${escapeHtml(job.items[0].productName)}"><div class="order-card-head">${projectSignifier(job)}<span class="project-pic-static project-pic-${job.picTone}">${escapeHtml(job.designPic || "Belum ada PIC")}</span></div><h4>${escapeHtml(job.customerName)}</h4><b class="project-phone">${escapeHtml(job.phone || "Walk-in")}</b><div class="project-product-heading"><p class="project-card-product">${escapeHtml(job.items[0].productName)}</p>${projectDriveLink(job.items[0])}</div><p class="project-card-specification">${escapeHtml(projectProductSpecification(job.items[0]))}</p><strong class="project-card-quantity">${escapeHtml(itemQuantityLabel(job.items[0]))}</strong><p class="project-deadline ${projectDeadlineState(job)}">${projectDeadlineHtml(job)}</p>${projectActionsHtml(job)}</article>`;
}

function beginItemPickup(order, itemId, source, onSaved, detail) {
  const item = order?.items.find(item => item.itemId === itemId);
  const user = { ...state.currentUser, permissions: state.permissions };
  if (!canPickUpOrders(user, source) || !pickupItemReady(order, item, source)) {
    return toast('Produk tidak lagi tersedia untuk pengambilan.', 'error');
  }
  openPickupDialog({ order, item, detail, source, api, escapeHtml, rupiah, toast, currentUser: () => state.currentUser,
    onSaved: updated => {
      state.orders = state.orders.some(order => order.id === updated.id)
        ? state.orders.map(order => order.id === updated.id ? updated : order) : [...state.orders, updated];
      customersUI.invalidate();
      if (state.view !== 'projects') document.querySelector('#active-count').textContent = state.orders.filter(order => ACTIVE_PRODUCTION_STATUSES.includes(order.status)).length;
      if (state.view === 'order-history') orderHistory.refresh();
      onSaved(updated);
    }
  });
}

function openOrder(id) {
  const order=state.orders.find(item=>item.id===id);
  if(!order)return toast("Pesanan tidak ditemukan","error");
  showOrderDetail(order);
}

function showOrderDetail(order) {
  const detail=document.querySelector('#order-detail');
  const c={escapeHtml,rupiah,dateFormat,statusLabels:state.statusLabels,user:{...state.currentUser,permissions:state.permissions},
    showMoney:can('projects.money'),showPayments:can('projects.money') && can('orders.view') && paymentHistoryVisible(state.currentUser.role),
    canReturn:!cancellationLocked(order) && can('orders.return') && can('orders.view') && order.items.some(item=>returnableRetailItem(order,item))};
  detail.innerHTML=invoiceDetailHtml(order,c);
  const invoice=detail.querySelector('.invoice-detail'),returnUserId=state.currentUser.id;
  invoice.dataset.orderId = order.id;
  detail.querySelector('[data-request-cancellation]')?.addEventListener('click', () => cancellationUI.openRequest(order));
  detail.querySelector('[data-open-cancellation]')?.addEventListener('click', event => cancellationUI.openReview(event.currentTarget.dataset.openCancellation));
  const validReturn=()=>state.currentUser?.id===returnUserId && dialog.open && invoice.isConnected;
  let invoiceCashReceipts=[];
  detail.querySelector('.invoice-detail-close').onclick=()=>{if(!invoice.hasAttribute('data-saving'))dialog.close();};
  dialog.oncancel=event=>{if(invoice.hasAttribute('data-saving'))event.preventDefault();};
  dialog.onclose=()=>{if(dialog.open)return;if(invoice.isConnected)detail.replaceChildren();dialog.oncancel=dialog.onclose=null;};
  bindBackdropClose(dialog,{canClose:()=>!invoice.hasAttribute('data-saving')});
  detail.querySelector('#edit-order')?.addEventListener('click', async ({ currentTarget: button }) => {
    const identity = state.currentUser?.id;
    button.disabled = true;
    try {
      const fresh = await api(`/api/order-history/${encodeURIComponent(order.id)}?includeRevision=true`);
      if (identity === state.currentUser?.id && button.isConnected && dialog.open && !fresh.paymentConfirmed && can('pos.edit')) startEditOrder(fresh);
    } catch (error) {
      if (identity === state.currentUser?.id && button.isConnected) toast(error.message, 'error');
    } finally { button.disabled = false; }
  });
  detail.querySelector("#return-goods")?.addEventListener("click", () => openGoodsReturn({ order, api, escapeHtml, valid:validReturn, toast,
    onSaved:async record => {
      dialog.close();
      try {
        await load();
        const updated = await api(`/api/order-history/${order.id}`);
        if(state.currentUser?.id !== returnUserId)return;
        const index = state.orders.findIndex(o=>o.id===order.id);
        if(index>=0)state.orders[index]=updated;else state.orders.push(updated);
        openOrder(order.id);
        toast(`${record.code} berhasil dicatat`);
      } catch(error){toast(`Retur berhasil dicatat. ${error.message}`,"error");}
    }
  }));
  if(can("orders.view"))mountGoodsReturnHistory({scope:detail,order,api,escapeHtml,valid:validReturn}).catch(error=>{if(validReturn())toast(error.message,"error");});

  detail.querySelectorAll('[data-invoice-pickup]').forEach(button => button.onclick = () => {
    beginItemPickup(order, button.dataset.invoicePickup, 'STATUS_ORDER', updated => {
      if (!validReturn()) return;
      const scrollTop = detail.querySelector('.invoice-detail-body').scrollTop;
      showOrderDetail(updated);
      detail.querySelector('.invoice-detail-body').scrollTop = scrollTop;
      (detail.querySelector('[data-invoice-pickup]') || detail.querySelector('.invoice-detail-close')).focus({ preventScroll: true });
      if (state.view === 'projects') renderProjectContent();
    });
  });
  detail.querySelector('#print-spk')?.addEventListener('click',()=>printOrder(order,'spk'));
  detail.querySelector('#print-invoice')?.addEventListener('click',()=>printOrder(order,'invoice'));
  invoice.addEventListener("click", async event => {
    const button=event.target.closest("[data-print-payment]"); if(!button || button.disabled)return;
    if (!can("orders.view") || !can("projects.money") || !paymentHistoryVisible(state.currentUser.role)) return;
    const userId = state.currentUser.id;
    button.disabled = true;
    try {
      const [freshOrder,result] = await Promise.all([api(`/api/order-history/${encodeURIComponent(order.id)}`),api(`/api/order-history/${encodeURIComponent(order.id)}/payments/${encodeURIComponent(button.dataset.printPayment)}`)]);
      if (state.currentUser?.id !== userId) return;
      await printHelper.open({orderId:order.id,kind:'payment',paymentId:button.dataset.printPayment,browserPrint:()=>showPrintDocument(paymentReceiptHtml(freshOrder,result.payment),'thermal-print payment-receipt')});
    } catch (error) { toast(error.message,'error'); }
    finally { button.disabled = false; }
  });

  invoice.addEventListener('click',event=>{
    const refund=event.target.closest('[data-print-refund]');
    if(refund && c.showPayments){const record=invoiceCashReceipts.find(row=>row.id===refund.dataset.printRefund);if(record)showPrintDocument(cashReceiptHtml(record),'payment-receipt');}
    const po=event.target.closest('[data-invoice-po]');
    if(po && c.showPayments){const payment=(order.payments || []).filter(p=>p.type==='PO')[Number(po.dataset.invoicePo)];if(payment){dialog.close();openPurchaseOrder({row:{poNumber:payment.poNumber,code:order.code,customer:order.customerName,attachment:payment.poAttachment},dialog,escapeHtml,canDownload:false,toast});}}
  });
  detail.querySelector('#print-receipt')?.addEventListener('click',()=>printOrder(order,'receipt'));
  if (!dialog.open) dialog.showModal();
  customersUI.mountOrder(detail,order,{compact:true,onReceipts:records=>{
    if(!validReturn() || !c.showPayments)return;
    invoiceCashReceipts=records;invoice.querySelector('[data-invoice-payments]').innerHTML=invoicePaymentHistoryHtml(order,c,records);
  }}).catch(error=>{if(validReturn())toast(error.message,'error');});
}

function openPaymentDialog(order, initial={}) {
  if(cancellationLocked(order))return toast(CANCELLATION_LOCK_MESSAGE,'warning');
  if(cancelled(order))return toast("Pesanan dibatalkan tidak dapat menerima pembayaran","error");
  const detail = document.querySelector("#order-detail");
  dialog.classList.add("payment-dialog");
  dialog.setAttribute("aria-labelledby", "payment-title");
  detail.innerHTML = paymentDialogHtml(order, { escapeHtml, money:n=>rupiah.format(Number(n || 0)), moneyField, imageSizeNote });
  detail.querySelector(".detail-close").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (dialog.open) return;
    dialog.classList.remove("payment-dialog");
    dialog.removeAttribute("aria-labelledby");
    dialog.onclose = null;
    detail.replaceChildren();
  };
  bindPaymentForm(detail, order, initial);
  dialog.showModal();
}

function bindPaymentForm(detail, order, initial) {
  const paymentRequestId = crypto.randomUUID();
  const form = detail.querySelector("#payment-form");
  const discountSection = detail.querySelector(".payment-discount-summary");
  const { amount, poNumber } = form.elements;
  bindMoneyInputs(form);
  const discountController = bindPaymentDiscount(form, discountSection, order, { parseMoney, formatMoneyValue });
  const paymentOrder = discountController.order;
  const taxInput = form.elements.taxWithheld;
  const confirmButton = detail.querySelector('#confirm-payment');
  const paymentFeedback = detail.querySelector('[data-payment-error]');
  const paymentErrorKey = `payment:${order.id}:error`;
  const explicitConfirm = posBarcodeActive();
  form.querySelectorAll('input[name="type"]').forEach(input => input.addEventListener("change", () => {
    if (!input.checked) return;
    const po = input.value === "PO";
    form.querySelector("#payment-fields").classList.toggle("hidden", po);
    form.querySelector("#po-fields").classList.toggle("hidden", !po);
    setFieldRequired(amount, !po);
    amount.disabled = po;
    if (taxInput) taxInput.disabled = po;
    setFieldRequired(poNumber, po);
    confirmButton.textContent = po ? 'Catat Pembayaran PO' : 'Konfirmasi Pembayaran';
    form.dispatchEvent(new CustomEvent('payment:totalchange'));
  }));
  confirmButton.disabled = true;
  let depositError;
  const depositReady = customersUI.mountPayment(form, paymentOrder, initial).catch(error => {
    depositError = error;
    if (form.isConnected) reportOperationError(toast, paymentFeedback, {
      key: paymentErrorKey, title: "Data pembayaran gagal dimuat", description: "Buka kembali Pembayaran setelah memeriksa koneksi."
    });
    return null;
  }).finally(() => { if (form.isConnected && !submitting) confirmButton.disabled = false; });
  let previewUrl;
  dialog.addEventListener("close", () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, { once: true });
  form.elements.poFile.addEventListener("change", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const file = form.elements.poFile.files[0], preview = form.querySelector("#po-preview");
    if (!file) return preview.classList.add("hidden");
    previewUrl = URL.createObjectURL(file); preview.innerHTML = `<img src="${previewUrl}" alt="Preview PO"><span>${escapeHtml(file.name)}</span>`; preview.classList.remove("hidden");
  });
  let submitting = false;
  async function submit() {
    if (submitting) return;
    if (!form.reportValidity()) return;
    const identity = state.currentUser?.id;
    let requestSent = false, saved = false;
    if (!depositError) paymentFeedback.hidden = true;
    submitting = true;
    form.inert = true;
    confirmButton.disabled = true;
    try {
      const depositController=await depositReady;
      if(!form.isConnected)return;
      if(depositError)return;
      const depositValues=await depositController.confirm();
      if(!depositValues||!form.isConnected||!form.reportValidity())return;
      const values = {...Object.fromEntries(new FormData(form)),...depositValues,invoiceDiscountAmount:discountController.amount()};
      values.amount = values.type === "PO" ? 0 : parseMoney(values.amount);
      values.taxWithheld = values.type === "PO" || !taxInput ? 0 : parseMoney(values.taxWithheld);
      delete values.poFile;
      const file = form.elements.poFile.files[0];
      if (values.type === "PO" && file) values.poAttachment = await readPoAttachment(file);
      requestSent = true;
      const paidOrder = await api(`/api/orders/${order.id}/payments`, { method: "POST", body: JSON.stringify({ ...values, requestId: paymentRequestId }) });
      if (paidOrder.id !== order.id) throw new Error("Respons pembayaran belum lengkap");
      saved = true;
      toast.dismiss(paymentErrorKey);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      dialog.close(); await load(); if (can("orders.view")) { if (!state.orders.some(item => item.id === paidOrder.id)) state.orders.push(paidOrder); openOrder(order.id); }
      toast({ title: values.type === "PO" ? "Pembayaran PO berhasil dicatat" : "Pembayaran berhasil", description: order.code, key: `payment:${paymentRequestId}` });
    } catch (error) {
      if (identity !== state.currentUser?.id) return;
      if (saved) {
        toast({ type: "warning", title: "Pembayaran sudah tercatat", description: `${order.code} · Muat ulang halaman untuk memperbarui tampilan.` });
        return;
      }
      const uncertain = requestSent && unconfirmedRequest(error);
      reportOperationError(toast, paymentFeedback, {
        key: paymentErrorKey, persistent: uncertain,
        title: uncertain ? "Status pembayaran belum pasti" : "Pembayaran gagal",
        description: uncertain ? "Periksa riwayat pembayaran di Status Order sebelum mencoba lagi." : error.message
      });
    }
    finally {
      submitting = false;
      form.inert = false;
      confirmButton.disabled = false;
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!explicitConfirm) submit();
  });
  if (explicitConfirm) {
    confirmButton.type = "button";
    confirmButton.onclick = submit;
  }
}

function readPoAttachment(file) {
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) return Promise.reject(new Error("File PO harus berupa gambar JPG, PNG, atau WebP"));
  if (file.size > 2_500_000) return Promise.reject(new Error("Ukuran gambar PO maksimal 2,5 MB"));
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error("Gambar PO tidak dapat dibaca")); reader.onload = () => resolve({ name: file.name, type: file.type, dataUrl: reader.result }); reader.readAsDataURL(file); });
}

function cartLineFromPricedItem(item) {
  const line = {
    itemId: item.itemId, productId: item.productId, productName: item.productName, reviewKey: item.reviewKey, sheetCalculation: item.sheetCalculation || null, width: item.width,
    ...(item.rollPlacement ? {rollPlacement:structuredClone(item.rollPlacement), rollCalculationVersion:item.rollCalculationVersion || 1} : {}),
    dtfPackageId: item.dtfPackageId || "", shirtVariants: (item.shirtVariants || []).map((variant) => ({ ...variant })),
    length: item.actualLength, imageWidthCm: item.imageWidthCm ?? null, imageLengthCm: item.imageLengthCm ?? null, allowanceCm: item.allowanceCm || 0, finalImageWidthCm: item.finalImageWidthCm ?? null, finalImageLengthCm: item.finalImageLengthCm ?? null, billedLength: item.billedLength, quantity: item.quantity, stockConsumption:item.stockConsumption,
    sizeVariantId: item.sizeVariantId || "", sizeVariantLabel: item.sizeVariantLabel || "",
    materialVariantId: item.materialVariantId || "", materialVariantLabel: item.materialVariantLabel || "",
    subVariantId: item.subVariantId || "", subVariantLabel: item.subVariantLabel || "",
    choices: (item.choices || []).map((choice) => ({ groupId: choice.groupId, optionId: choice.optionId })),
    finishing: (item.finishing || []).map((finish) => ({ id: finish.id, name: finish.name, units: finish.units, unitPrice:finish.unitPrice, subtotal:finish.subtotal,
      ...(finish.unitsPerProduct == null ? {} : {unitsPerProduct:finish.unitsPerProduct}), note: finish.note || "" })),
    finishingNames: (item.finishing || []).map((finish) => `${finish.name} × ${finish.units}${finish.note ? ` (${finish.note})` : ""}`).join(", "),
    displaySize: item.displaySize, templateDesign: item.templateDesign || "", fileServiceId: item.fileService?.id || "READY",
    fileServiceName: item.fileService?.name || "File Siap Cetak", fileServicePrice: item.fileService?.price || 0, fileServiceQuantity: item.fileService?.quantity || 1, fileServiceNote: item.fileService?.note || "",
    ...(item.fileService?.quantityPerProduct == null ? {} : {fileServiceQuantityPerProduct:item.fileService.quantityPerProduct}),
    baseTotal: item.baseTotal, templateDesignTotal: item.templateDesignTotal || 0, templateDesignQuantity:item.templateDesignQuantity || 1,
    wholesaleQuantity:item.wholesaleQuantity, unitPrice:item.unitPrice, originalUnitPrice:item.originalUnitPrice, discountApplied:item.discountApplied, priceBasis:item.priceBasis,
    productionNote: item.productionNote || "", previewTotal: item.subtotal
  };
  const product = state.products.find(product => product.id === item.productId);
  if (product && !item.sizeVariantId && !hasPreviousLfCalculation(product, item) && supportsAutoRollWidth(product) && !product.widths.includes(item.width)) {
    line.width = suggestedOutdoorWidth(product, item.imageWidthCm || Number(item.width) * 100, item.allowanceCm || 0);
    const materialVariant = product.materialVariants?.find(variant => variant.id === item.materialVariantId);
    const combination = materialVariant?.combinations?.find(combination => combination.subVariantId === item.subVariantId);
    const base = productBase(product, line.width, line.length, line.quantity, null, materialVariant, combination);
    line.baseTotal = base.total; line.billedLength = base.billed;
    line.previewTotal = base.total + Number(item.subtotal) - Number(item.baseTotal);
    line.displaySize = `${line.width} × ${base.billed} m · ${line.quantity} ${product.unitName || "Lembar"}`;
  }
  return line;
}

function startEditOrder(order) {
  resetCartReview();
  unmountCartTotal();
  savedTemplateItems.clear();
  for (const item of order.items) if (item.templateDesign && item.itemId) savedTemplateItems.set(item.itemId, item);
  replaceOrderCart(ensureCartIds(order.items.map(cartLineFromPricedItem)));
  const products = new Map(state.products.map(product => [product.id, product]));
  for (const line of state.cart) {
    const product = products.get(line.productId);
    const issue = product && designServiceIssue(product, line.fileServiceId);
    if (issue) cartRefreshIssues.set(line.cartId, issue);
  }
  const rollPriceChanged = order.items.some(hasCappedFl280Snapshot);
  cartReviewBlocked = cartRefreshIssues.size > 0 || rollPriceChanged;
  state.draft = { customerId:order.customerId || null, customerName: order.customerName || "", phone: order.phone || "", deadline: localDateTimeInput(order.deadline), fileStatus: order.fileStatus || "SIAP_CETAK", fileReadiness: order.fileReadiness || "UNCONFIRMED" };
  if (order.taxGrossUp) {
    state.draft.taxEnabled = true;
    state.draft.taxRate = new Intl.NumberFormat('id-ID',{maximumFractionDigits:2}).format(order.taxGrossUp.rateBps / 100);
  }
  state.editingOrderId = order.id;
  state.selectedProduct = state.cart[0]?.productId || state.selectedProduct;
  state.selectedCategory = categoryKey(state.products.find((product) => product.id === state.selectedProduct) || {});
  state.view = "pos";
  dialog.close(); render(); window.scrollTo({ top: 0, behavior: "smooth" });
  if (rollPriceChanged) void dataSync.refresh({ checkout: true });
}

async function printOrder(order, type) {
  const isSpk = type === "spk";
  if (!isSpk && !can("projects.money")) return;
  const userId = state.currentUser?.id;
  try {
    // A project row may contain one item; print the complete invoice snapshot.
    order = can('orders.view') ? await api(`/api/order-history/${encodeURIComponent(order.id)}`)
      : (await api('/api/bootstrap?view=projects')).orders.find(full=>full.id===order.id);
    if (!order) throw new Error('Pesanan tidak ditemukan');
    if (state.currentUser?.id !== userId) return;
    if (isSpk) { await printHelper.open({orderId:order.id,kind:'work-order',browserPrint:()=>showPrintDocument(workOrderHtml(order),'thermal-print spk')}); return; }
    if (type === 'invoice') {
      const latest = paymentReceipts(order).at(-1);
      const receipt = latest && paymentHistoryVisible(state.currentUser.role)
        ? (await api(`/api/order-history/${encodeURIComponent(order.id)}/payments/${encodeURIComponent(latest.id)}`)).payment : null;
      if (state.currentUser?.id !== userId) return;
      await printHelper.open({orderId:order.id,kind:'invoice',browserPrint:()=>showPrintDocument(invoiceReceiptHtml(order,null,receipt),'thermal-print invoice')}); return;
    }
    const html = `<div class="print-brand">MANNA PRINT</div><div class="print-subtitle">TANDA TERIMA PESANAN</div><hr>
      <div class="print-meta"><b>${escapeHtml(order.code)}</b><span>${dateFormat.format(new Date(order.createdAt))} WITA</span></div>
      <p><b>Pelanggan:</b> ${escapeHtml(order.customerName)}<br><b>Deadline:</b> ${order.deadline ? dateFormat.format(new Date(order.deadline)) : "—"}</p><hr>
      ${order.items.map((item,index)=>`<div class="print-item"><b>${index+1}. ${escapeHtml(item.productName)}</b><br>${escapeHtml(item.displaySize || `${item.width} × ${item.billedLength} m · ${item.quantity}x`)}${imageSizeNote(item)?`<br>${escapeHtml(imageSizeNote(item))}`:''}<br>${escapeHtml(itemQuantityLabel(item))}<br>Status: ${escapeHtml(state.statusLabels[item.status] || item.status)} · PIC: ${escapeHtml(item.designPic || '—')}<br>Deadline: ${item.deadline?dateFormat.format(new Date(item.deadline))+' WITA':'—'}${item.templateDesign?`<br>Harga spanduk: ${rupiah.format(item.baseTotal)}<br>Design Template ${escapeHtml(item.templateDesign)}: ${rupiah.format(item.templateDesignTotal || 35000)}`:`<br>File: ${escapeHtml(item.fileService?.name || 'File Siap Cetak') + (item.fileService?.id && item.fileService.id !== 'READY' ? ` × ${item.fileService.quantity || 1}${item.fileService.note ? ` (${escapeHtml(item.fileService.note)})` : ''}` : '')}`}${(item.finishing || []).length?`<br>Finishing: ${item.finishing.map(f=>`${escapeHtml(f.name)} × ${f.units}${f.note?` (${escapeHtml(f.note)})`:''}`).join(', ')}`:''}<br><b>Catatan:</b> ${escapeHtml(item.productionNote || '—')}<br><span class="print-price">${rupiah.format(item.subtotal)}</span></div>`).join('<hr>')}
      <hr>${discountPrintLines(order,n=>rupiah.format(n))}<div class="print-total"><span>Total Tagihan</span><b>${rupiah.format(order.total)}</b></div>${depositInvoiceLines(order)}${taxWithheld(order) && !cancelled(order)?`<div class="print-total"><span>Potongan Pajak</span><b>${rupiah.format(taxWithheld(order))}</b></div>`:''}<div class="print-total"><span>${taxWithheld(order)?'Total Pelunasan':'Dibayar'}</span><b>${rupiah.format(order.paidAmount || 0)}</b></div><div class="print-total"><span>Sisa</span><b>${rupiah.format(cancelled(order)?0:Math.max(0,order.total-(order.paidAmount || 0)))}</b></div>
      <p><b>Status pembayaran: ${escapeHtml(paymentStatus(order).replaceAll('_',' '))}</b><br>WhatsApp: ${escapeHtml(order.phone || '—')}</p><hr><p class="print-footer">Manna Print · Labuan Bajo<br>Terima kasih</p>`;
    await showPrintDocument(html,type);
  } catch (error) { toast(error.message,'error'); }
}

let printBusy = false;
async function showPrintDocument(html, type) {
  if (printBusy) { toast({ type: 'info', title: 'Proses cetak masih berjalan', description: 'Tunggu proses cetak sebelumnya selesai.', key: 'print:busy' }); return; }
  printBusy = true;
  const printUserId = state.currentUser?.id;
  const cleanup = () => {
    document.body.classList.remove('printing'); printDocument.innerHTML = ''; printBusy = false;
    window.removeEventListener('afterprint',cleanup);
  };
  try {
    printDocument.className = `print-document ${type}`;
    printDocument.innerHTML = html;
    if (printDocument.classList.contains('thermal-print')) await prepareThermalPrint(printDocument);
    if (state.currentUser?.id !== printUserId) { cleanup(); return; }
    document.body.classList.add('printing');
    window.addEventListener('afterprint',cleanup,{once:true});
    window.print();
  } catch (error) { cleanup(); toast(error.message,'error'); }
}

const reportsUI = createReportsUI({root,api,escapeHtml,money:n=>rupiah.format(n),toast,
  identity:()=>state.currentUser?.id,isActive:()=>state.view==='reports',
  canOpenOrder:()=>can('orders.view'),canAssets:()=>canManageSettings() && can('reports.cost'),
  openAssets:()=>{state.view='master';state.masterTab='assets';render();},
  openOrder: order => { if (!dialog.open && can('orders.view')) showOrderDetail(order); },
  print:html=>showPrintDocument(html,'report-print')
});
function renderReports(){return reportsUI.mount();}

function masterHeader() {
  const canManageProducts = can("master.products");
  const labels = { products: "Produk", barcodes: "Registrasi Barcode", materials: "Bahan", finishings: "Finishing", machines: "Mesin", assets: "Aset", categories: "Kategori", campaigns: "Campaign", customers: "Pelanggan", users: "User & Akses", pics: "PIC", "pos-settings": "Pengaturan POS" };
  const allowed = { campaigns:state.currentUser?.role==="OWNER"&&canManageProducts,customers:can("customers.view"),products: canManageProducts, barcodes: canManageProducts, materials: can("master.materials"), categories: canManageSettings(), finishings: can("master.finishings"), machines: can("master.machines"), assets: canManageSettings(), users: can("users.manage"), pics: canManageSettings(), "pos-settings": canManageSettings() && can("master.view") };
  return `<div class="master-sticky-header"><header class="master-top page-toolbar"><h1>Master Data</h1></header>
    <nav class="master-tabs" aria-label="Tab Master Data">${Object.entries(labels).filter(([id]) => allowed[id]).map(([id, label]) => `<button type="button" ${state.masterTab === id ? 'class="active" aria-current="page"' : ""} data-master-tab="${id}">${label}</button>`).join("")}</nav></div>`;
}

function bindMasterTabs() {
  const header = root.querySelector('.master-sticky-header');
  const toolbar = root.querySelector('.master-data-page > .panel > .master-panel-head');
  if (toolbar) header.append(toolbar);
  const bar = header.querySelector('.master-tabs');
  const active = bar.querySelector('.active');
  if (active && bar.scrollWidth > bar.clientWidth) {
    const delta = active.getBoundingClientRect().right - bar.getBoundingClientRect().right;
    if (delta > 0) bar.scrollLeft += delta;
  }
  bar.querySelectorAll('[data-master-tab]').forEach(button => button.onclick = () => { state.masterTab = button.dataset.masterTab; renderMaster(); });
}

function masterAddButton(title) {
  return `<button id="add-master" type="button" class="primary" ${state.masterTab === "users" && state.currentUser?.role !== "OWNER" ? 'disabled title="Hanya Owner dapat menambahkan user dan menetapkan PIN"' : ""}>+ Tambah ${title}</button>`;
}

function assetContext() {
  return { root, dialog, printDocument, api, masterFilters, toast, escapeHtml, moneyField, parseMoney, bindMoneyInputs, rupiah, machines: state.machines,
    header: masterHeader(), showDialog: showMasterDialog,
    isActive: () => state.view === "master" && state.masterTab === "assets" && canManageSettings(),
    isReportActive: () => false,
    bindHeader: bindMasterTabs,
    afterSave: async () => { state.view = "master"; state.masterTab = "assets"; await load(); },
    manageAssets: () => { state.view = "master"; state.masterTab = "assets"; render(); }
  };
}

function posBarcodeContext() {
  return {
    root, state, header: masterHeader, bindHeader: bindMasterTabs, api, e: escapeHtml, toast,
    showDialog: showMasterDialog, switchHtml,
    showProducts: () => { state.masterTab = "products"; renderMaster(); },
    printLabels: rows => openBarcodePrint(rows, {
      e: escapeHtml, money: value => rupiah.format(value), toast, print: showPrintDocument,
      identity: () => state.currentUser?.id, allowed: () => state.view === "master" && state.masterTab === "barcodes" && can("master.products")
    })
  };
}

function renderMaster() {
  const allowedTabs = [["customers","customers.view"],["products", "master.products"], ["materials", "master.materials"], ["finishings", "master.finishings"], ["machines", "master.machines"], ["users", "users.manage"]].filter(([, permission]) => can(permission)).map(([id]) => id);
  if (canManageSettings()) allowedTabs.push("categories", "pics", "assets");
  if (canManageSettings() && can("master.view")) allowedTabs.push("pos-settings");
  if (allowedTabs.includes("products")) allowedTabs.push("barcodes");
  if(state.currentUser?.role==="OWNER"&&can("master.products"))allowedTabs.push("campaigns");
  if (!allowedTabs.includes(state.masterTab)) state.masterTab = allowedTabs[0] || "users";
  if(state.masterTab==="campaigns")return homeCampaignUI.mountSettings();
  if(state.masterTab==="barcodes")return mountBarcodeRegistration(posBarcodeContext());
  if(state.masterTab==="pos-settings")return posBarcodeSettings(posBarcodeContext());
  if (state.masterTab === "customers")return customersUI.mountMaster();
  if (state.masterTab === "assets") return mountAssets(assetContext());
  if (["categories", "pics"].includes(state.masterTab)) return renderSettingsMaster();
  const title = { products: "Produk", materials: "Bahan", finishings: "Finishing", machines: "Mesin", users: "User" }[state.masterTab];
  const sellingPrice = (price, hasWholesale) => `<strong>${rupiah.format(price)}</strong>${hasWholesale ? '<small class="blue-text">Harga grosir aktif</small>' : ""}`;
  const productRows = state.allProducts.map((product) => {
    const materials = (product.materialSources || []).map((source) => source.name).filter(Boolean).join(", ") || "—";
    const machines = (product.machineIds || []).map((id) => state.machines.find((item) => item.id === id)?.name).filter(Boolean).join(", ") || "—";
    return `<tr data-master-row data-product-name="${escapeHtml(product.name)}" data-category="${escapeHtml(product.category)}" data-machines="${escapeHtml((product.machineIds || []).join(","))}" data-promo="${discountActive(product)}"><td><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.sku || "—")}</small></td><td>${escapeHtml(product.category)}</td><td>${escapeHtml(product.saleUnit || product.unitName || "—")}</td><td class="compact-cell">${escapeHtml(materials)}</td><td class="compact-cell">${escapeHtml(machines)}</td><td>${sellingPrice(product.price, product.wholesaleEnabled)}${discountActive(product) ? `<small class="promo-text">DISKON · ${escapeHtml(discountLabel(product))}</small>` : ""}</td><td><span class="badge ${product.active === false ? "warn" : "ok"}">${product.active === false ? "NONAKTIF" : "AKTIF"}</span></td><td><button class="secondary" data-edit-product="${product.id}">Edit</button></td></tr>`;
  }).join("");
  const materialRows = state.materials.map((material) => {
    const stock = state.inventory.find((item) => item.materialId === material.id || item.sku === material.sku);
    return `<tr data-category="${escapeHtml(material.category)}" data-sort-category="${escapeHtml(material.category)}"><td><strong>${escapeHtml(material.name)}</strong><small>${escapeHtml(material.sku)}</small>${material.lfLegacyGroup?'<small>Bahan generik lama · saldo belum dibagi</small>':""}</td><td>${escapeHtml(material.category)}</td><td>${escapeHtml(material.unit)}<small>${material.stockMethod === "ROLL" ? "Per Roll" : "Per Satuan"}</small></td><td class="${!stock?.stockNeedsCount && Number(stock?.quantity || 0) <= Number(material.minStock || 0) ? "stock-negative" : ""}">${Number(stock?.quantity || 0).toLocaleString("id-ID")} ${escapeHtml(stock?.unit || material.stockUnit || material.unit)}${stock?.stockNeedsCount ? "<small>Saldo lama · perlu stok opname roll</small>" : ""}</td><td>${rupiah.format(material.cost)}</td><td>${escapeHtml(material.supplier || "—")}</td><td><span class="badge ${material.active === false ? "warn" : "ok"}">${material.active === false ? "NONAKTIF" : "AKTIF"}</span></td><td><button class="secondary" data-edit-material="${material.id}">Edit</button></td></tr>`;
  }).join("");
  const machineRows = state.machines.map((machine) => `<tr><td><strong>${escapeHtml(machine.name)}</strong><small>${escapeHtml(machine.code)}</small></td><td>${escapeHtml(machine.type)}</td><td>${escapeHtml(machine.capacity || "—")}</td><td>${rupiah.format(machine.costPerHour)}/jam</td><td><span class="badge ${machine.status === "AKTIF" ? "ok" : "warn"}">${escapeHtml(machine.status)}</span></td><td><button class="secondary" data-edit-machine="${machine.id}">Edit</button></td></tr>`).join("");
  const finishingRows = state.finishings.map((finishing) => {
    const categories = finishing.categories || [];
    const categoryChips = categories.map(category => `<span class="mini-chip">${escapeHtml(category)}</span>`).join(" ");
    const hasWholesale = Array.isArray(finishing.priceTiers) && finishing.priceTiers.length > 0;
    return `<tr data-finishing-type="${finishingType(finishing)}" data-categories="${escapeHtml(JSON.stringify(categories))}" data-sort-category="${escapeHtml([...categories].sort((a, b) => a.localeCompare(b, "id"))[0] || "")}"><td><strong>${escapeHtml(finishing.name)}</strong><small>${escapeHtml(finishing.code)}</small></td><td>${finishingTypeLabel(finishing)}</td><td class="compact-cell">${categoryChips}</td><td>${sellingPrice(finishing.price, hasWholesale)}</td><td>${escapeHtml({ free: "Per unit", area: "Per m²", point: "Per titik", perimeter: "Keliling", top_bottom: "Atas–bawah", left_right: "Kanan–kiri", length: "Meter lari" }[finishing.rule] || finishing.rule)}</td><td><span class="badge ${finishing.active === false ? "warn" : "ok"}">${finishing.active === false ? "NONAKTIF" : "AKTIF"}</span></td><td><button class="secondary" data-edit-finishing="${escapeHtml(finishing.id)}" data-finishing-edit-code="${escapeHtml(finishing.code)}">Edit</button></td></tr>`;
  }).join("");
  const userRows = state.users.map((user) => `<tr><td><strong>${escapeHtml(user.name)}</strong><small>@${escapeHtml(user.username)}</small>${user.pinRecoveryNeeded ? '<small class="badge warn">PIN perlu diatur Owner</small>' : ""}</td><td><span class="role-badge role-${user.role.toLowerCase()}">${escapeHtml(user.roleLabel)}</span></td><td>${user.permissions.length} permission</td><td>${escapeHtml({ all: "Semua periode", today: "Hari ini", own: "Pekerjaan sendiri" }[user.reportScope] || user.reportScope)}</td><td>${user.lastLoginAt ? dateFormat.format(new Date(user.lastLoginAt)) : "Belum pernah"}</td><td><span class="badge ${user.active === false ? "warn" : "ok"}">${user.active === false ? "NONAKTIF" : "AKTIF"}</span></td><td><button class="secondary" data-edit-user="${user.id}">Atur Akses</button></td></tr>`).join("");
  const tables = {
    products: `<table><thead><tr><th>Produk</th><th>Kategori</th><th>Satuan</th><th>Bahan terkait</th><th>Mesin</th><th>Harga jual</th><th>Status</th><th></th></tr></thead><tbody>${productRows}</tbody></table>`,
    materials: `<table><thead><tr><th>Bahan</th><th>Kategori</th><th>Satuan</th><th>Stok</th><th>Harga dasar</th><th>Supplier</th><th>Status</th><th></th></tr></thead><tbody>${materialRows}</tbody></table>`,
    finishings: `<table><thead><tr><th>Finishing</th><th>Tipe</th><th>Kategori sesuai</th><th>Harga</th><th>Perhitungan</th><th>Status</th><th></th></tr></thead><tbody>${finishingRows}</tbody></table>`,
    machines: `<table><thead><tr><th>Mesin</th><th>Jenis</th><th>Kapasitas</th><th>Biaya</th><th>Status</th><th></th></tr></thead><tbody>${machineRows}</tbody></table>`,
    users: `<table><thead><tr><th>User</th><th>Role</th><th>Akses</th><th>Scope Laporan</th><th>Login Terakhir</th><th>Status</th><th></th></tr></thead><tbody>${userRows}</tbody></table>`
  };
  const sortFilter = state.masterTab === "products" || ["materials", "finishings"].includes(state.masterTab)
    ? `<select id="sort-master" class="filter-select" aria-label="Urutkan daftar ${title.toLowerCase()}"><option value="name">Nama ${title} A–Z</option>${state.masterTab === "products" ? '<option value="name-desc">Nama Produk Z–A</option>' : '<option value="category-asc">Kategori A–Z</option><option value="category-desc">Kategori Z–A</option>'}</select>` : "";
  const productFilters = ["materials", "finishings"].includes(state.masterTab) ? `<select id="filter-category" class="filter-select"><option value="">Semua kategori</option>${[...(state.masterTab === "materials" ? state.catalogOptions.materialCategories : state.catalogOptions.categories)].sort((a, b) => a.localeCompare(b, "id")).map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}</select>` : state.masterTab === "products" ? `<select id="filter-category" class="filter-select"><option value="">Semua kategori</option>${productCategories().filter(([id]) => id !== "all").map(([, label]) => `<option>${escapeHtml(label)}</option>`).join("")}</select><select id="filter-machine" class="filter-select"><option value="">Semua mesin</option>${state.machines.map((machine) => `<option value="${machine.id}">${escapeHtml(machine.name)}</option>`).join("")}</select><button id="filter-promo" class="filter-chip" type="button">✦ Diskon</button>` : "";
  const audit = state.masterTab === "users" && can("audit.view") ? `<section class="panel audit-panel"><div class="panel-head"><h2>Audit Log Terakhir</h2><span>${state.auditLogs.length} aktivitas</span></div><div class="audit-list">${state.auditLogs.slice(0, 30).map((item) => `<div><span>${escapeHtml(item.action)}</span><p><strong>${escapeHtml(item.userName)}</strong> · ${escapeHtml(item.description)}</p><small>${dateFormat.format(new Date(item.createdAt))}</small></div>`).join("") || '<p class="note">Belum ada aktivitas.</p>'}</div></section>` : "";
  const searchLabel = state.masterTab === "products" ? "Cari nama produk" : `Cari ${title.toLowerCase()}`;
  const filters = `<input id="master-search" class="search" type="search" aria-label="${searchLabel}" placeholder="${searchLabel}…">${productFilters}${state.masterTab === "finishings" ? `<select id="filter-finishing-type" class="filter-select" aria-label="Filter tipe finishing"><option value="">Semua tipe</option>${FINISHING_TYPES.map(type=>`<option value="${type.id}">${type.label}</option>`).join("")}</select>` : ""}${sortFilter}`;
  const barcodeAction = state.masterTab === "products" ? '<button type="button" class="secondary" data-register-barcodes>Registrasi Barcode</button>' : "";
  const productOrderAction = state.masterTab === "products" && can("master.products") ? '<button type="button" class="secondary" data-product-order>Atur Urutan POS</button>' : "";
  const finishingOrderAction = state.masterTab === "finishings" ? '<button type="button" class="secondary" data-finishing-order>Atur Urutan POS</button>' : "";
  root.innerHTML = `<div class="master-page master-data-page">${masterHeader()}<section class="panel">${masterPanelHeader(`Daftar ${title}`, { filters, actions: barcodeAction + productOrderAction + finishingOrderAction + masterAddButton(title) })}<div class="table-wrap master-table master-readable-list">${tables[state.masterTab]}</div></section>${audit}</div>`;
  bindMasterTabs();
  const barcodeRegistration = root.querySelector("[data-register-barcodes]");
  if (barcodeRegistration) barcodeRegistration.onclick = () => { state.masterTab = "barcodes"; renderMaster(); };
  const finishingOrderButton = root.querySelector("[data-finishing-order]");
  if (finishingOrderButton) finishingOrderButton.onclick = openFinishingOrderForm;
  root.querySelector("[data-product-order]")?.addEventListener("click", openProductOrderForm);
  document.querySelector("#add-master").onclick = () => state.masterTab === "products" ? openProductForm() : state.masterTab === "materials" ? openMaterialForm() : state.masterTab === "finishings" ? openFinishingForm() : state.masterTab === "machines" ? openMachineForm() : openUserForm();
  document.querySelectorAll("[data-edit-product]").forEach((button) => button.onclick = () => openProductForm(state.allProducts.find((item) => item.id === button.dataset.editProduct)));
  document.querySelectorAll("[data-edit-material]").forEach((button) => button.onclick = () => openMaterialForm(state.materials.find((item) => item.id === button.dataset.editMaterial)));
  document.querySelectorAll("[data-edit-finishing]").forEach(button => button.onclick = () => {
    const matches = finishingRecords(state.finishings, { id: button.dataset.editFinishing, code: button.dataset.finishingEditCode });
    if (matches.length !== 1) return toast('Record finishing belum dapat dibedakan. Periksa ID dan kode pada Master Data.', 'error');
    openFinishingForm(matches[0]);
  });
  document.querySelectorAll("[data-edit-machine]").forEach((button) => button.onclick = () => openMachineForm(state.machines.find((item) => item.id === button.dataset.editMachine)));
  document.querySelectorAll("[data-edit-user]").forEach((button) => button.onclick = () => openUserForm(state.users.find((item) => item.id === button.dataset.editUser)));
  bindMasterFilters(masterFilters,state.masterTab,root,{query:'#master-search',category:'#filter-category',machine:'#filter-machine',type:'#filter-finishing-type',sortOrder:'#sort-master',promoOnly:{selector:'#filter-promo',toggle:true}},(filters,event)=>{
    const query=filters.query.toLocaleLowerCase('id-ID');
    root.querySelectorAll('.master-table tbody tr').forEach(row=>{
      const searchableText = row.dataset.productName ?? row.textContent;
      const matches=searchableText.toLocaleLowerCase('id-ID').includes(query)&&(!filters.category||row.dataset.category===filters.category||JSON.parse(row.dataset.categories||'[]').includes(filters.category))&&(!filters.machine||(row.dataset.machines||'').split(',').includes(filters.machine))&&(!filters.promoOnly||row.dataset.promo==='true')&&(!filters.type||row.dataset.finishingType===filters.type);
      row.classList.toggle('hidden',!matches);
    });
    if (!event || event.target.id === "sort-master") {
      const body = root.querySelector('.master-table tbody');
      const rows = [...body.rows].map(row => ({row,name:row.cells[0].querySelector('strong')?.textContent || '',category:row.dataset.sortCategory || ''}));
      const groupByCategory = filters.sortOrder?.startsWith('category-');
      const direction = filters.sortOrder === 'name-desc' ? -1 : 1;
      const groupDirection = filters.sortOrder === 'category-desc' ? -1 : 1;
      rows.sort((a,b) => (groupByCategory ? groupDirection * compareMasterNames(a.category,b.category) : 0) || direction * compareMasterNames(a.name,b.name));
      body.append(...rows.map(({row}) => row));
    }
  });
}

function renderSettingsMaster() {
  const categories = state.masterTab === "categories";
  const kind = state.categorySettingsKind;
  const names = categories ? [...state.catalogOptions[kind === "products" ? "categories" : "materialCategories"]].sort(compareMasterNames) : [];
  const rows = categories ? names.map((name) => {
    const count = (kind === "products" ? state.allProducts : state.materials).filter((item) => item.category === name).length;
    return `<tr><td><strong>${escapeHtml(name)}</strong></td><td>${count} ${kind === "products" ? "produk" : "bahan"}</td><td><button class="secondary" data-edit-category-name="${escapeHtml(name)}">Edit</button>${kind === "products" && a3CategoryKind(categoryId(name)) === "paper" && canManageSettings() ? ' <button class="secondary" data-sheet-profiles>Profil Kalkulator</button>' : ""}</td></tr>`;
  }).join("") : [...activePics()].sort((a,b)=>compareMasterNames(a.name,b.name)).map((pic) => `<tr><td><strong>${escapeHtml(pic.name)}</strong></td><td>${projectJobs(state.orders).filter(job => job.designPicId === pic.id && !["SELESAI", "DIAMBIL"].includes(job.status)).length} produk berjalan</td><td><button class="secondary" data-edit-pic="${escapeHtml(pic.id)}">Edit</button></td></tr>`).join("");
  const title = categories ? kind === "products" ? "Kategori Produk" : "Kategori Bahan" : "Daftar PIC";
  const searchName = categories ? "kategori" : "PIC";
  const controls = masterPanelHeader(title, { filters: `<input id="settings-search" class="search" type="search" aria-label="Cari ${searchName}" placeholder="Cari ${searchName}…">`, actions: masterAddButton(categories ? "Kategori" : "PIC") });
  const context = categories ? `<div class="settings-kind-tabs master-panel-context" aria-label="Jenis kategori">${[["products", "Kategori Produk"], ["materials", "Kategori Bahan"]].map(([id, name]) => `<button type="button" class="secondary ${kind === id ? "active" : ""}" aria-pressed="${kind === id}" data-settings-category-kind="${id}">${name}</button>`).join("")}</div>` : '<p class="product-note master-panel-context">PIC adalah daftar nama mandiri untuk kolom PIC pesanan, terpisah dari akun User.</p>';
  root.innerHTML = `<div class="master-page master-data-page">${masterHeader()}<section class="panel">${controls}${context}<div class="table-wrap master-table master-readable-list"><table><thead><tr><th>Nama</th><th>Penggunaan</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="3">Belum ada data.</td></tr>'}</tbody></table></div></section></div>`;
  bindMasterTabs();
  document.querySelectorAll("[data-settings-category-kind]").forEach((button) => button.onclick = () => { state.categorySettingsKind = button.dataset.settingsCategoryKind; renderSettingsMaster(); });
  document.querySelector("#add-master").onclick = () => categories ? openCategoryForm(kind) : openPicForm();
  document.querySelectorAll("[data-edit-category-name]").forEach((button) => button.onclick = () => openCategoryForm(kind, button.dataset.editCategoryName));
  document.querySelectorAll("[data-sheet-profiles]").forEach(button => button.onclick = () => openSheetProfiles({ getProfiles: () => state.catalogOptions.sheetCalculatorProfiles || [], showDialog: showMasterDialog, api, refresh: load, toast, escapeHtml }));
  document.querySelectorAll("[data-edit-pic]").forEach((button) => button.onclick = () => openPicForm(activePics().find((pic) => pic.id === button.dataset.editPic)));
  bindMasterFilters(masterFilters,categories?'categories:'+kind:'pics',root,{query:'#settings-search'},filters=>root.querySelectorAll('.master-table tbody tr').forEach(row=>row.classList.toggle('hidden',!row.textContent.toLocaleLowerCase('id-ID').includes(filters.query.toLocaleLowerCase('id-ID')))));
}

function openCategoryForm(kind, name = null) {
  const title = `Kategori ${kind === "products" ? "Produk" : "Bahan"}`;
  const detail = showMasterDialog(`${name ? "Edit" : "Tambah"} ${title}`, `<form id="category-form" class="master-form" data-compact-master-form><label class="field"><span>Nama kategori *</span><input name="name" required maxlength="100" value="${escapeHtml(name || "")}"></label><p class="product-note">${kind === "products" ? "Nama kategori diperbarui pada produk, tab POS, pilihan finishing, dan filter laporan." : "Nama kategori diperbarui pada bahan, stok, serta filter bahan."}</p><div class="form-footer">${deleteButtonHtml(name, "Kategori")}<button type="button" class="secondary" id="cancel-category-form">Batal</button><button class="primary" type="submit">Simpan Kategori</button></div></form>`);
  detail.querySelector("#cancel-category-form").onclick = () => dialog.close();
  detail.querySelector("[data-delete-record]")?.addEventListener("click", () => openDeleteCategoryDialog(kind, name));
  detail.querySelector("#category-form").onsubmit = async (event) => {
    event.preventDefault(); const updated = event.target.elements.name.value.trim();
    try { await api(`/api/categories/${kind}${name ? `/${encodeURIComponent(name)}` : ""}`, { method: name ? "PUT" : "POST", body: JSON.stringify({ name: updated }) }); dialog.close(); await load(); renderMaster(); toast("Kategori berhasil disimpan"); } catch (error) { toast(error.message, "error"); }
  };
}

function openDeleteCategoryDialog(kind, name) {
  const replacements = state.catalogOptions[kind === "products" ? "categories" : "materialCategories"].filter((label) => label !== name);
  const confirm = document.createElement("dialog"); confirm.className = "delete-confirm";
  confirm.innerHTML = `<form class="delete-confirm-body"><h3>Apakah anda yakin mau menghapus kategori ini?</h3><p>Semua ${kind === "products" ? "produk dan hubungan finishing" : "bahan dan stok"} pada kategori ${escapeHtml(name)} akan dipindahkan terlebih dahulu.</p><label class="field"><span>Kategori pengganti *</span><select name="replacement" required><option value="">Pilih kategori pengganti…</option>${replacements.map((label) => `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`).join("")}</select></label>${replacements.length ? "" : '<p>Tambahkan kategori lain sebelum menghapus kategori terakhir.</p>'}<div class="delete-confirm-actions"><button class="delete-trigger" type="submit" ${replacements.length ? "" : "disabled"}>Ya, Hapus</button><button class="secondary" type="button" data-cancel>Batal</button></div></form>`;
  document.body.append(confirm); const close = () => { confirm.close(); confirm.remove(); };
  confirm.oncancel = (event) => { event.preventDefault(); close(); };
  confirm.querySelector("[data-cancel]").onclick = close;
  confirm.querySelector("form").onsubmit = async (event) => {
    event.preventDefault(); const button = confirm.querySelector('[type="submit"]'); button.disabled = true;
    try { await api(`/api/categories/${kind}/${encodeURIComponent(name)}`, { method: "DELETE", body: JSON.stringify({ replacement: event.target.elements.replacement.value }) }); state.selectedCategory = "all"; state.selectedProduct = null; close(); dialog.close(); await load(); renderMaster(); toast("Kategori dipindahkan dan dihapus"); } catch (error) { toast(error.message, "error"); button.disabled = false; }
  };
  bindBackdropClose(confirm);confirm.showModal();
}

function openPicForm(pic = null) {
  const detail = showMasterDialog(pic ? "Edit PIC" : "Tambah PIC", `<form id="pic-form" class="master-form" data-compact-master-form><label class="field"><span>Nama PIC *</span><input name="name" required maxlength="100" value="${escapeHtml(pic?.name || "")}"></label><p class="product-note">Mengubah nama akan memperbarui PIC pada pesanan berjalan. Nama pada pesanan selesai tetap tersimpan sebagai riwayat.</p><div class="form-footer">${deleteButtonHtml(pic, "PIC")}<button type="button" class="secondary" id="cancel-pic-form">Batal</button><button class="primary" type="submit">Simpan PIC</button></div></form>`);
  bindDeleteRecord(detail, pic, "pics", "PIC", "pics");
  detail.querySelector("#cancel-pic-form").onclick = () => dialog.close();
  detail.querySelector("#pic-form").onsubmit = async (event) => {
    event.preventDefault();
    try { await api(`/api/pics${pic ? `/${encodeURIComponent(pic.id)}` : ""}`, { method: pic ? "PUT" : "POST", body: JSON.stringify({ name: event.target.elements.name.value.trim() }) }); dialog.close(); await load(); renderMaster(); toast("PIC berhasil disimpan"); } catch (error) { toast(error.message, "error"); }
  };
}

function showMasterDialog(title, body, section = "Master Data") {
  dialog.classList.add("master-dialog");
  const detail = document.querySelector("#order-detail");
  detail.innerHTML = `<div class="detail-head"><div><span class="eyebrow">${escapeHtml(section)}</span><h2 style="margin:5px 0 0">${title}</h2></div><button class="detail-close">×</button></div><div class="detail-body">${body}</div>`;
  detail.querySelector(".detail-close").onclick = () => dialog.close();
  dialog.onclose = () => { if(dialog.open)return;dialog.classList.remove("master-dialog"); dialog.onclose = null; };
  bindBackdropClose(dialog);
  dialog.showModal();
  return detail;
}

function deleteButtonHtml(item, label) {
  return item ? `<button type="button" class="delete-trigger" data-delete-record>Hapus ${label}</button>` : "";
}

function openProductOrderForm() {
  if (!can("master.products")) return;
  const key = PRODUCT_DISPLAY_ORDER_VERSION_KEY;
  const version = state.recordVersions?.[key];
  if (!version) return toast('Muat ulang Master Data sebelum mengatur urutan produk.', 'error');
  const identity = state.currentUser?.id;
  openProductDisplayOrder({
    products: state.allProducts, catalogOptions: state.catalogOptions, order: state.productDisplayOrder,
    selectedCategoryId: categoryId(root.querySelector('#filter-category')?.value),
    dialog, showDialog: showMasterDialog, renderCards: rows => productCardsHtml(rows, { preview: true }),
    renderA3: (rows, id, displayOrder) => a3CatalogHtml(rows, null, a3CategoryKind(id), { order: displayOrder, preview: true }),
    renderFeatured: rows => homeFeaturedSectionHtml(rows, productCardFormat, { preview: true }),
    escapeHtml, money: amount => rupiah.format(amount), toast,
    saveOrder: async groups => {
      const saved = await api('/api/products/display-order', {
        method: 'PUT',
        headers: { 'X-Manna-Record-Version': version },
        body: JSON.stringify({ groups })
      });
      if (state.currentUser?.id !== identity) return;
      state.productDisplayOrder = saved.productDisplayOrder;
      state.recordVersions[key] = saved.version;
      void refreshSection('master', 'catalog').then(snapshot => {
        if (state.currentUser?.id !== identity || state.view !== 'master' || dialog.open) return;
        Object.assign(state, snapshot.data);
        dataSync.accept(snapshot.revision);
      }).catch(() => {});
    }
  });
}

function openFinishingOrderForm() {
  if (!can("master.finishings")) return;
  const key = 'finishings/display-order';
  const version = state.recordVersions?.[key];
  if (!version) return toast('Muat ulang Master Data sebelum mengatur urutan finishing.', 'error');
  const identity = state.currentUser?.id;
  openFinishingOrder({
    finishings: state.finishings, order: state.finishingDisplayOrder, dialog, showDialog: showMasterDialog,
    escapeHtml, money: amount => rupiah.format(amount), toast,
    saveOrder: async groups => {
      const saved = await api('/api/finishings/display-order', {
        method: 'PUT',
        headers: { 'X-Manna-Record-Version': version },
        body: JSON.stringify({ groups })
      });
      state.finishingDisplayOrder = saved.finishingDisplayOrder;
      state.recordVersions[key] = saved.version;
      void refreshSection('master', 'catalog').then(snapshot => {
        if (state.currentUser?.id !== identity || state.view !== 'master' || dialog.open) return;
        Object.assign(state, snapshot.data);
        dataSync.accept(snapshot.revision);
      }).catch(() => {});
    }
  });
}

function openCategoryOrderForm() {
  if (!canManageSettings()) return;
  const ordered = [...state.catalogOptions.categories];
  const detail = showMasterDialog("Atur Tab Kategori", `<form id="category-order-form" class="master-form"><p class="product-note">Urutan berlaku untuk seluruh kasir. Tab Semua tetap berada di posisi pertama.</p><div class="category-order-fixed">Semua <small>Tetap di awal</small></div><div id="category-order-rows"></div><div class="form-footer"><button type="button" class="secondary" id="cancel-category-order">Batal</button><button class="primary" type="submit">Simpan Urutan</button></div></form>`);
  const rows = detail.querySelector("#category-order-rows");
  const draw = () => { rows.innerHTML = ordered.map((name, index) => `<div class="category-order-row"><span>${escapeHtml(name)}</span><button type="button" class="secondary" data-move-category="${index}" data-direction="-1" aria-label="Naikkan ${escapeHtml(name)}" ${index ? "" : "disabled"}>↑</button><button type="button" class="secondary" data-move-category="${index}" data-direction="1" aria-label="Turunkan ${escapeHtml(name)}" ${index === ordered.length - 1 ? "disabled" : ""}>↓</button></div>`).join(""); };
  rows.onclick = (event) => { const button = event.target.closest("[data-move-category]"); if (!button) return; const index = Number(button.dataset.moveCategory); const next = index + Number(button.dataset.direction); if (next < 0 || next >= ordered.length) return; [ordered[index], ordered[next]] = [ordered[next], ordered[index]]; draw(); };
  draw();
  detail.querySelector("#cancel-category-order").onclick = () => dialog.close();
  detail.querySelector("#category-order-form").onsubmit = async (event) => {
    event.preventDefault(); syncDraft(document.querySelector("#checkout"));
    try { state.catalogOptions = await api("/api/category-order", { method: "PUT", body: JSON.stringify({ categories: ordered }) }); dialog.close(); render(); toast("Urutan tab kategori disimpan"); } catch (error) { toast(error.message, "error"); }
  };
}

function bindDeleteRecord(detail, item, kind, label, tab) {
  if (!item) return;
  detail.querySelector("[data-delete-record]").onclick = () => {
    const confirm = document.createElement("dialog");
    confirm.className = "delete-confirm";
    confirm.innerHTML = `<div class="delete-confirm-body"><h3>Apakah anda yakin mau menghapus ${label.toLowerCase()} ini?</h3><p>${escapeHtml({ products: "Produk akan hilang dari POS dan daftar produk. Pesanan lama tetap tersimpan.", materials: "Bahan harus tidak dipakai produk aktif, stoknya nol, dan tidak dipakai pesanan berjalan.", finishings: "Finishing tidak tersedia lagi untuk pesanan baru. Pesanan lama tetap tersimpan.", machines: "Mesin harus dilepas dari semua produk aktif terlebih dahulu.", users: "Akses user akan dihentikan. Riwayat pekerjaan dan audit tetap tersimpan.", pics: "PIC hilang dari pilihan penugasan baru. Nama pada pesanan yang sudah ditugaskan tetap tersimpan." }[kind])}</p><div class="delete-confirm-actions"><button type="button" class="delete-trigger" data-confirm-delete>Ya, Hapus</button><button type="button" class="secondary" data-cancel-delete>Batal</button></div></div>`;
    document.body.append(confirm);
    const close = () => { confirm.close(); confirm.remove(); };
    confirm.oncancel = (event) => { event.preventDefault(); close(); };
    confirm.querySelector("[data-cancel-delete]").onclick = close;
    confirm.querySelector("[data-confirm-delete]").onclick = async (event) => {
      const button = event.currentTarget; button.disabled = true;
      try {
        await api(`/api/${kind}/${encodeURIComponent(item.id)}`, { method: "DELETE" });
        close(); dialog.close(); await load(); state.view = "master"; state.masterTab = tab; render(); toast(`${label} berhasil dihapus`);
      } catch (error) { toast(error.message, "error"); button.disabled = false; }
    };
    bindBackdropClose(confirm);confirm.showModal();
  };
}

function switchHtml(name, checked, label = "Aktif") {
  return `<label class="switch-row"><input type="checkbox" name="${name}" ${checked ? "checked" : ""}><span class="switch"></span><b>${label}</b></label>`;
}

let stockUi, stockUiPromise;
function getStockUi() {
  return stockUiPromise ||= import("./stock-ui.js").then(({ createStockUi }) => {
    stockUi = createStockUi({ state, root, dialog, api, escapeHtml, dateFormat, showMasterDialog, showOrderDetail,
      switchHtml, deleteButtonHtml, bindDeleteRecord, can, load, toast, acceptRevision: dataSync.accept });
    return stockUi;
  });
}
function openMaterialForm(material = null) { return getStockUi().then(ui => ui.openMaterialForm(material)); }

function finishingTierRowHtml(tier = {}) {
  return `<div class="builder-row" data-finishing-tier><label class="field"><span>Jumlah minimum</span><input data-finishing-min type="number" min="0.0001" step="any" value="${tier.min ?? ""}" required></label><label class="field"><span>Jumlah maksimum</span><input data-finishing-max type="number" min="0.0001" step="any" value="${tier.max ?? ""}" placeholder="Tanpa batas"></label><label class="field"><span>Harga / unit</span><span class="money-input"><b>Rp</b><input data-finishing-tier-price type="text" inputmode="numeric" value="${tier.price == null ? "" : formatMoneyValue(tier.price)}" required></span></label><button type="button" class="text-button" data-remove-finishing-tier aria-label="Hapus tingkat grosir">×</button></div>`;
}

function openFinishingForm(finishing = null) {
  const version = finishing ? state.recordVersions?.[finishingRecordVersionKey(finishing)] : undefined;
  if (finishing && !version) return toast('Muat ulang Master Data sebelum mengedit finishing ini.', 'error');
  const editPath = finishing ? `/api/finishings/${encodeURIComponent(finishing.id)}?originalFinishingCode=${encodeURIComponent(finishing.code ?? '')}` : '/api/finishings';
  const canArchive = finishing && finishingRecords(state.finishings, { id: finishing.id }).length === 1 ? finishing : null;
  const categories = productCategories().filter(([id]) => id !== "all").map(([, label]) => label);
  const tariffOptions = [['free','Unit'], ['sheet','Lembar'], ['length','Meter lari'], ['area','Meter persegi (m²)'], ['point','Titik']];
  const currentRule = finishing?.rule || 'free';
  const tariffRule = tariffOptions.some(([value]) => value === currentRule) ? currentRule
    : FINISHING_SIZE_RULES.some(([value]) => value === currentRule) ? 'length' : 'free';
  const options = (values, selected) => values.map(([value,label]) => `<option value="${value}" ${selected === value ? 'selected' : ''}>${label}</option>`).join('');
  const detail = showMasterDialog(finishing ? "Edit Finishing" : "Tambah Finishing", `<form id="finishing-form" class="master-form" data-compact-master-form><div class="form-grid">
    <label class="field"><span>Nama finishing *</span><input name="name" value="${escapeHtml(finishing?.name || "")}" required></label><label class="field"><span>Kode finishing *</span><input name="code" value="${escapeHtml(finishing?.code || "")}" required></label>
    <label class="field full"><span>Tipe finishing *</span><select name="type" required><option value="" disabled ${finishing ? "" : "selected"}>Pilih tipe finishing</option>${FINISHING_TYPES.map(type => `<option value="${type.id}" ${finishing && finishingType(finishing) === type.id ? "selected" : ""}>${type.label}</option>`).join("")}</select></label>
    <label class="field"><span>Harga / unit</span>${moneyField("price", finishing?.price || 0)}</label>
    <label class="field"><span>Satuan tarif</span><select name="tariffRule">${options(tariffOptions, tariffRule)}</select></label>
    <label class="field"><span>Sumber jumlah</span><select name="quantitySource">${options([['','Sesuai jenis produk'], ...FINISHING_SOURCES], finishing?.quantitySource || '')}</select></label>
    <label class="field hidden" data-finishing-size-rule><span>Dasar ukuran</span><select name="sizeRule">${options(FINISHING_SIZE_RULES, currentRule)}</select></label>
    <div class="field full"><div class="builder-head"><span>Harga grosir finishing (opsional)</span><button type="button" class="text-button" id="add-finishing-tier">+ Tingkat Grosir</button></div><small>Berdasarkan jumlah finishing per item pesanan, sesuai dasar perhitungan. Di luar rentang grosir, gunakan harga biasa. Maksimal 10 tingkat.</small><div id="finishing-tiers">${(finishing?.priceTiers || []).map(finishingTierRowHtml).join("")}</div></div>
    <div class="field full"><span>Kategori yang sesuai *</span><div class="category-checks">${categories.map(category => `<label><input type="checkbox" name="category" value="${escapeHtml(category)}" ${finishing?.categories?.includes(category) ? "checked" : ""}><span>${escapeHtml(category)}</span></label>`).join("")}</div><small>Finishing tersedia untuk produk dalam kategori yang dipilih.</small></div>
  </div><div class="form-footer">${switchHtml("active", finishing?.active !== false)}${deleteButtonHtml(canArchive, "Finishing")}<button class="primary" type="submit">Simpan Finishing</button></div></form>`);
  bindDeleteRecord(detail, canArchive, "finishings", "Finishing", "finishings");
  const form = detail.querySelector("#finishing-form");
  const syncSizeRule = () => {
    const {quantitySource, tariffRule:tariff, sizeRule} = form.elements;
    const measured = quantitySource.value === 'size';
    form.querySelector('[data-finishing-size-rule]').classList.toggle('hidden', !measured);
    for (const option of tariff.options) option.disabled = measured && !['length','area'].includes(option.value);
    if (measured && !['length','area'].includes(tariff.value)) tariff.value = 'length';
    for (const option of sizeRule.options) option.disabled = (option.value === 'area') !== (tariff.value === 'area');
    if (sizeRule.selectedOptions[0]?.disabled) sizeRule.value = tariff.value;
  };
  form.elements.quantitySource.addEventListener('change', syncSizeRule);
  form.elements.tariffRule.addEventListener('change', syncSizeRule);
  syncSizeRule();
  const selectedCategories = () => [...form.querySelectorAll('input[name="category"]:checked')].map(input => input.value);
  const tierList = detail.querySelector("#finishing-tiers");
  tierList.onclick = (event) => { const button = event.target.closest("[data-remove-finishing-tier]"); if (button) button.closest("[data-finishing-tier]").remove(); };
  detail.querySelector("#add-finishing-tier").onclick = () => {
    if (tierList.children.length >= 10) return toast("Maksimal 10 tingkat grosir", "error");
    tierList.insertAdjacentHTML("beforeend", finishingTierRowHtml());
    bindMoneyInputs(tierList.lastElementChild);
    tierList.lastElementChild.querySelector("[data-finishing-min]").focus();
  };
  bindMoneyInputs(detail);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const {tariffRule:tariff, sizeRule, ...values} = Object.fromEntries(new FormData(form));
    const rule = values.quantitySource === 'size' ? sizeRule : !values.quantitySource && tariff === tariffRule ? currentRule : tariff;
    const payload = { ...values, rule, price: parseMoney(values.price),
      active: form.elements.active.checked, categories: selectedCategories() };
    try {
      payload.priceTiers = normalizeFinishingTiers([...tierList.querySelectorAll("[data-finishing-tier]")].map(row => ({
        min: row.querySelector("[data-finishing-min]").value, max: row.querySelector("[data-finishing-max]").value,
        price: row.querySelector("[data-finishing-tier-price]").value.trim() === "" ? "" : parseMoney(row.querySelector("[data-finishing-tier-price]").value)
      })));
      await api(editPath, {
        method: finishing ? "PUT" : "POST",
        headers: version ? { 'X-Manna-Record-Version': version } : undefined,
        body: JSON.stringify(payload)
      });
      dialog.close(); await load(); state.view = "master"; state.masterTab = "finishings"; render(); toast("Finishing berhasil disimpan");
    } catch (error) { toast(error.message, "error"); }
  };
}

function openMachineForm(machine = null) {
  const detail = showMasterDialog(machine ? "Edit Mesin" : "Tambah Mesin", `<form id="machine-form" class="master-form" data-compact-master-form><div class="form-grid">
    <label class="field"><span>Nama mesin *</span><input name="name" value="${escapeHtml(machine?.name || "")}" required></label><label class="field"><span>Kode mesin *</span><input name="code" value="${escapeHtml(machine?.code || "")}" required></label>
    <label class="field"><span>Jenis mesin</span><input name="type" value="${escapeHtml(machine?.type || "")}" placeholder="Large Format, Finishing"></label><label class="field"><span>Status</span><select name="status">${["AKTIF", "MAINTENANCE", "NONAKTIF"].map((status) => `<option ${machine?.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></label>
    <label class="field"><span>Biaya operasional / jam</span><input name="costPerHour" type="number" min="0" value="${machine?.costPerHour || 0}"></label><label class="field"><span>Kapasitas</span><input name="capacity" value="${escapeHtml(machine?.capacity || "")}" placeholder="Contoh: 12 m²/jam"></label>
  </div><div class="form-footer">${switchHtml("active", machine?.active !== false)}${deleteButtonHtml(machine, "Mesin")}<button class="primary" type="submit">Simpan Mesin</button></div></form>`);
  if (machine && canManageSettings()) {
    const linked = (state.assetLinks || []).filter(row => row.machineId === machine.id);
    detail.querySelector("#machine-form .form-footer").insertAdjacentHTML("beforebegin", `<section class="builder-card machine-asset-summary"><div class="builder-head"><strong>Aset & Penyusutan</strong><button class="text-button" type="button" data-machine-asset>${linked.some(row => !row.disposedAt) ? "Lihat Aset" : "+ Catat sebagai Aset"}</button></div>${linked.map(row => `<p><strong>${escapeHtml(row.name)}</strong>${row.disposedAt ? " · Sudah dilepas" : ""}</p><div class="detail-meta"><div class="meta-card"><span>Harga Perolehan</span><strong>${rupiah.format(row.acquisitionCost)}</strong></div><div class="meta-card"><span>Penyusutan Bulan Ini</span><strong>${rupiah.format(row.depreciation)}</strong></div><div class="meta-card"><span>Nilai Buku</span><strong>${rupiah.format(row.bookValue)}</strong></div></div>`).join("") || '<p class="product-note">Belum ada catatan aset. Harga perolehan dan tanggal penggunaan diisi melalui Daftar Aset.</p>'}</section>`);
    detail.querySelector("[data-machine-asset]").onclick = () => { const active = linked.find(row => !row.disposedAt); if (active) openAssetDetail(assetContext(), active.id); else openAssetForm(assetContext(), null, machine); };
  }
  bindDeleteRecord(detail, machine, "machines", "Mesin", "machines");
  detail.querySelector("#machine-form").onsubmit = async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.target)); values.active = event.target.elements.active.checked; try { await api(machine ? `/api/machines/${machine.id}` : "/api/machines", { method: machine ? "PUT" : "POST", body: JSON.stringify(values) }); dialog.close(); await load(); state.view = "master"; state.masterTab = "machines"; render(); toast("Mesin berhasil disimpan"); } catch (error) { toast(error.message, "error"); } };
}

function openUserForm(user = null) {
  const owner = state.currentUser?.role === "OWNER";
  if (!user && !owner) return toast("Hanya Owner dapat menambahkan user dan menetapkan PIN", "error");
  const role = user?.role || "CASHIER";
  const selected = new Set(user?.permissions || state.rolePresets[role]?.permissions || []);
  const groups = state.permissionCatalog.reduce((map, permission) => { (map[permission.group] ||= []).push(permission); return map; }, {});
  const permissionHtml = Object.entries(groups).map(([group, permissions]) => `<section class="permission-group"><div><strong>${escapeHtml(group)}</strong><button type="button" data-check-group="${escapeHtml(group)}">Pilih semua</button></div>${permissions.map((permission) => `<label><input type="checkbox" name="permission" value="${permission.id}" ${selected.has(permission.id) ? "checked" : ""}><span><b>${escapeHtml(permission.label)}</b><small>${escapeHtml(permission.id)}</small></span></label>`).join("")}</section>`).join("");
  const detail = showMasterDialog(user ? "Atur User & Permission" : "Tambah User", `<form id="user-form" class="master-form user-form" data-compact-master-form><div class="form-grid"><label class="field"><span>Nama lengkap *</span><input name="name" value="${escapeHtml(user?.name || "")}" required></label><label class="field"><span>Username *</span><input name="username" value="${escapeHtml(user?.username || "")}" required></label><label class="field"><span>Role *</span><select name="role">${Object.entries(state.rolePresets).map(([id, preset]) => `<option value="${id}" ${role === id ? "selected" : ""}>${escapeHtml(preset.label)}</option>`).join("")}</select></label><label class="field"><span>${user ? "PIN baru (kosongkan jika tetap)" : "PIN *"}</span><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,12}" minlength="4" maxlength="12" autocomplete="new-password" ${!owner ? "disabled" : !user || user.pinRecoveryNeeded ? "required" : ""}></label><label class="field"><span>Scope laporan</span><select name="reportScope"><option value="all" ${user?.reportScope === "all" ? "selected" : ""}>Semua periode</option><option value="today" ${user?.reportScope === "today" ? "selected" : ""}>Hari ini saja</option><option value="own" ${user?.reportScope === "own" ? "selected" : ""}>Pekerjaan sendiri</option></select></label></div><div class="permission-heading"><div><h3>Permission Khusus</h3><p>Role memberikan template awal. Permission dapat disesuaikan untuk user ini.</p></div><button id="reset-role-permissions" class="secondary" type="button">Gunakan Template Role</button></div><div class="permission-grid">${permissionHtml}</div><div class="form-footer">${switchHtml("active", user?.active !== false)}${deleteButtonHtml(user, "User")}<button type="button" class="secondary" id="cancel-master">Batal</button><button class="primary" type="submit">Simpan User</button></div></form>`);
  const form = detail.querySelector("#user-form");
  form.elements.pin.closest("label").insertAdjacentHTML("beforeend", `<small>${!owner ? "PIN hanya dapat diubah oleh Owner." : user?.pinRecoveryNeeded ? "PIN awal belum dapat dipulihkan dari backup. Tetapkan kembali PIN akun ini." : "PIN 4–12 digit ditetapkan oleh Owner. Pengguna tidak dapat menggantinya sendiri."}</small>`);
  form.querySelector(".form-grid").insertAdjacentHTML("beforeend", `<label class="field"><span>Profil Briefing Pagi</span><select name="briefingProfile">${briefingProfileOptions.map(([value,label])=>`<option value="${value}" ${(user?.briefingProfile || "auto")===value?"selected":""}>${escapeHtml(label)}</option>`).join("")}</select><small>Isi briefing tetap dibatasi permission akun. Tim Finishing dapat memakai profil ini pada akun produksi.</small></label>`);
  bindDeleteRecord(detail, user, "users", "User", "users");
  const applyRole = () => { const preset = state.rolePresets[form.elements.role.value]; const allowed = new Set(preset?.permissions || []); form.querySelectorAll('input[name="permission"]').forEach((input) => input.checked = allowed.has(input.value)); form.elements.reportScope.value = preset?.reportScope || "all"; };
  form.elements.role.onchange = applyRole;
  detail.querySelector("#reset-role-permissions").onclick = applyRole;
  detail.querySelectorAll("[data-check-group]").forEach((button) => button.onclick = () => { const section = button.closest(".permission-group"); const inputs = [...section.querySelectorAll('input[name="permission"]')]; const select = inputs.some((input) => !input.checked); inputs.forEach((input) => input.checked = select); button.textContent = select ? "Batalkan semua" : "Pilih semua"; });
  detail.querySelector("#cancel-master").onclick = () => dialog.close();
  form.onsubmit = async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(form)); const payload = { ...values, active: form.elements.active.checked, permissions: [...form.querySelectorAll('input[name="permission"]:checked')].map((input) => input.value) }; try { await api(user ? `/api/users/${user.id}` : "/api/users", { method: user ? "PUT" : "POST", body: JSON.stringify(payload) }); dialog.close(); if(user?.id===state.currentUser?.id && payload.pin){securityUI.accept({}, {announce:true});showLogin();toast("PIN berhasil diperbarui. Silakan masuk kembali.");return;} await load(); state.view = "master"; state.masterTab = "users"; render(); toast("User dan permission berhasil disimpan"); } catch (error) { toast(error.message, "error"); } };
}

function referenceField(label, name, options, selected, kind, valueFor = (item) => item, labelFor = (item) => item) {
  return `<div class="field reference-field"><span>${label} *</span><div class="reference-control"><select name="${name}">${options.map((item) => `<option value="${escapeHtml(valueFor(item))}" ${valueFor(item) === selected ? "selected" : ""}>${escapeHtml(labelFor(item))}</option>`).join("")}</select><button type="button" class="secondary add-reference" data-reference-kind="${kind}" aria-label="Tambah ${label}">＋</button></div><div class="reference-editor hidden" data-reference-editor="${kind}"><input data-reference-label placeholder="Nama ${label.toLowerCase()}">${kind === "priceBases" ? '<select data-reference-mode><option value="unit">Per unit</option><option value="sqm">Luas m²</option><option value="linear_m">Meter lari</option></select>' : ""}<button type="button" class="primary" data-save-reference>Simpan</button><button type="button" class="secondary" data-cancel-reference>×</button></div></div>`;
}

function materialRowHtml(source = {}) {
  return `<div class="builder-row" data-material-row><select data-material-id><option value="">Pilih bahan</option>${state.materials.filter((item) => item.active !== false || item.id === source.materialId).map((item) => `<option value="${item.id}" ${item.id === source.materialId ? "selected" : ""}>${escapeHtml(item.name)} · ${escapeHtml(item.unit)}</option>`).join("")}</select><input data-material-qty type="number" min="0.0001" step="0.0001" value="${source.quantity || 1}" placeholder="Jumlah"><input data-material-waste type="hidden" value="${source.wastePercent || 0}" placeholder="Waste %"><button type="button" data-remove-builder>×</button></div>`;
}

function variantSourcesHtml(product) {
  if (!product) return "";
  const variants = [...(product.fixedSizeVariants || []).map((item) => ({ ...item, kind: "fixed" })), ...(product.sizeVariants || []).map((item) => ({ ...item, kind: "template" }))];
  const optionHtml = (selected) => `<option value="">Pilih bahan</option>${state.materials.filter((item) => item.active !== false || item.id === selected).map((item) => `<option value="${escapeHtml(item.id)}" ${selected === item.id ? "selected" : ""}>${escapeHtml(item.name)} · ${escapeHtml(item.unit)}</option>`).join("")}`;
  if (!variants.length && !(product.choiceGroups || []).length) return "";
  return `<div class="builder-card" id="variant-materials"><div class="builder-head"><div><strong>Sumber bahan per varian</strong><p>Roll dikeluarkan manual; bahan satuan berkurang saat mulai Proses Cetak. Bahan varian menggantikan bahan umum; kosong berarti memakai bahan umum. Bahan dari pilihan ditambahkan di luar bahan varian.</p></div></div>
    ${variants.map((variant) => `<div class="variant-material-group" data-variant-kind="${variant.kind}" data-variant-id="${escapeHtml(variant.id)}"><div class="builder-head"><strong>${escapeHtml(variant.label)}</strong><button type="button" class="text-button" data-add-variant-material>+ Tambah Bahan</button></div><div data-variant-material-rows>${(variant.materialSources || []).map(materialRowHtml).join("")}</div><small>${variant.materialSources?.length ? "Jumlah per satu produk varian." : "Mengikuti bahan umum dan luas varian jika kosong."}</small></div>`).join("")}
    ${(product.choiceGroups || []).map((group) => `<div class="variant-material-group" data-choice-group="${escapeHtml(group.id)}"><strong>${escapeHtml(group.label)} · bahan sesuai pilihan kasir</strong>${group.options.map((option) => `<div class="builder-row choice-material-row" data-choice-option="${escapeHtml(option.id)}"><span>${escapeHtml(option.label)}</span><select data-choice-material aria-label="Bahan ${escapeHtml(option.label)}">${optionHtml(option.materialId)}</select><input data-choice-quantity type="number" min="0.0001" step="0.0001" value="${Number(option.quantity || 1)}" aria-label="Jumlah bahan ${escapeHtml(option.label)}"><span>${escapeHtml(option.unit || "")}</span></div>`).join("")}</div>`).join("")}</div>`;
}

function readMaterialRows(container) {
  return [...container.querySelectorAll("[data-material-row]")].map((row) => ({ materialId: row.querySelector("[data-material-id]").value, quantity: row.querySelector("[data-material-qty]").value, wastePercent: row.querySelector("[data-material-waste]").value })).filter((item) => item.materialId);
}

function finishingRowHtml(item = {}) {
  return `<div class="builder-row finishing-builder" data-finishing-row><input data-finishing-name value="${escapeHtml(item.name || "")}" placeholder="Nama finishing"><input data-finishing-price type="number" min="0" value="${item.price || 0}" placeholder="Harga"><select data-finishing-rule>${[["free","Per unit"],["point","Per titik"],["perimeter","Keliling"],["top_bottom","Atas–bawah"],["left_right","Kanan–kiri"],["length","Meter lari"]].map(([value,label]) => `<option value="${value}" ${item.rule === value ? "selected" : ""}>${label}</option>`).join("")}</select><button type="button" data-remove-builder>×</button></div>`;
}

function finishingOptionsHtml(category, selectedIds, current) {
  const context = { category, categoryId: categoryId(category), current };
  const options = state.finishings.filter(item => canUseProductFinishing(item, context));
  if (!options.length) return '<p class="empty-inline">Belum ada finishing aktif yang sesuai. Atur melalui tab Finishing.</p>';
  const references = finishingReferences(state.finishings);
  return groupFinishingDisplay(options, state.finishings, state.finishingDisplayOrder).map(group => {
    const choices = group.items.map(item => {
      const selectable = references.get(item.id) === item;
      const checked = selectedIds.has(item.id) ? 'checked' : '';
      const rule = { free: 'per unit', area: 'per m²', point: 'per titik', perimeter: 'keliling',
        top_bottom: 'atas–bawah', left_right: 'kanan–kiri', length: 'meter lari' }[item.rule] || item.rule;
      return `<label class="finishing-master-option">
        <input type="checkbox" value="${escapeHtml(item.id)}" ${selectable ? `name="finishingId" ${checked}` : 'disabled'}>
        <span><strong>${escapeHtml(item.name)}</strong>
          <small>${item.price ? rupiah.format(item.price) : 'Gratis'} · ${escapeHtml(rule)}</small>
          ${selectable ? '' : '<small>Perlu pemetaan ID di Master Data</small>'}</span></label>`;
    });
    return `<fieldset class="finishing-type-group" data-finishing-type="${group.id}"><legend>${group.label}</legend><div class="finishing-type-grid">${choices.join('')}</div></fieldset>`;
  }).join('');
}

function minimumSettingsHtml(product) {
  return `<section class="builder-card minimum-settings"><div class="builder-head"><strong>Minimum Pembelian</strong>${switchHtml("minimumEnabled",Boolean(product?.minimumEnabled),"Aktif")}</div><div data-minimum-fields class="${product?.minimumEnabled?'':'hidden'}"><label class="field"><span>Jumlah minimum <small data-minimum-unit>${escapeHtml(purchaseUnit(product))}</small></span><input name="minimumQuantity" type="number" min="1" step="1" value="${minimumQuantity(product)}" ${product?.minimumEnabled?'required':'disabled'}></label><small>Jumlah berikutnya bertambah satu per satu. Minimum berlaku per item pesanan.</small></div></section>`;
}
function bindMinimumSettings(form) {
  const toggle=form.elements.minimumEnabled,input=form.elements.minimumQuantity;
  const sync=()=>{form.querySelector('[data-minimum-fields]').classList.toggle('hidden',!toggle.checked);input.disabled=!toggle.checked;input.required=toggle.checked;const mode=saleUnitBasis(form.elements.saleUnit?.value);form.querySelector('[data-minimum-unit]').textContent=mode==='unit'?(form.elements.saleUnit?.value || 'pcs'):'lembar';};
  toggle.onchange=sync;form.elements.saleUnit?.addEventListener('change',sync);sync();
}

function openProductForm(product = null) {
  if (product?.dtfShirt) return openDtfProductForm(product);
  return openProductEditor({
    state,dialog,api,e:escapeHtml,toast,showDialog:showMasterDialog,finishingOptionsHtml,materialRowHtml,readMaterialRows,variantSourcesHtml,deleteButtonHtml,bindDeleteRecord,parseMoney,load,render,atkGroups,categoryId,
    categories:()=>productCategories().filter(([id])=>id!=="all").map(([,label])=>label),
    mountBarcodes: (node, id) => mountProductBarcodes(node, id, posBarcodeContext())
  },product);
}

function openDtfProductForm(product) {
  const shirtMaterials = state.materials.filter(item=>categoryId(item.category,"materials")==="kaos-polos-dtf");
  const setting = (name, label, checked) => `<div class="pe-setting"><div class="pe-setting-head"><strong>${label}</strong>${switchHtml(name,checked,label)}</div></div>`;
  const settings = `<div class="pe-info-settings">${minimumSettingsHtml(product)}${setting("featured","Tampilkan di Home",Boolean(product.featured))}${setting("active","Produk Aktif",product.active!==false)}</div>`;
  const footer = `<div class="pe-footer">${deleteButtonHtml(product,"Produk")}<div class="pe-footer-actions"><button type="button" class="secondary" id="cancel-master">Batal</button><button class="primary" type="submit">Simpan Produk</button></div></div>`;
  const editor = dtfProductEditor(product, shirtMaterials, { e:escapeHtml, moneyField, bindMoneyInputs, parseMoney, settings, footer });
  const detail = showMasterDialog(`Edit ${escapeHtml(product.name)}`, editor.html);
  const form=detail.querySelector("#dtf-master-form");
  const readEditor = editor.bind(form);
  bindDeleteRecord(detail,product,"products","Produk","products");
  form.querySelector("#cancel-master").onclick=()=>dialog.close();
  bindMinimumSettings(form);
  form.onsubmit=async event=>{
    event.preventDefault();
    const button=form.querySelector('button[type="submit"]');
    if(button.disabled)return;
    try {
      const updates=readEditor();
      button.disabled=true;
      await api(`/api/products/${product.id}/dtf-packages`,{method:"PUT",body:JSON.stringify({...updates,minimumEnabled:form.elements.minimumEnabled.checked,minimumQuantity:Number(form.elements.minimumQuantity.value),active:form.elements.active.checked,featured:form.elements.featured.checked})});
      dialog.close();await load();state.view="master";state.masterTab="products";render();toast(`${product.name} berhasil disimpan`);
    } catch(error){toast(error.message,"error");}
    finally{button.disabled=false;}
  };
}

function renderStock() { return getStockUi().then(ui => { if (state.view === "stock") ui.renderStock(); }); }

document.querySelectorAll(".nav-item").forEach((button) => button.onclick = async () => { if (!canView(button.dataset.view)) return; if (state.view === "employees" && hasUnsavedPayroll()) { if (!window.confirm("Buang perubahan payroll yang belum disimpan?")) return; discardPayrollDrafts(); } closeNavigation(); state.view = button.dataset.view; try { await load(); } catch (error) { toast(error.message, "error"); } });
window.addEventListener("beforeunload", event => { if (hasUnsavedPayroll()) { event.preventDefault(); event.returnValue = ""; } });
function closeNavigation() {
  document.querySelector('#primary-navigation').classList.remove('navigation-open');
  document.querySelector('#nav-toggle').setAttribute('aria-expanded', 'false');
  document.querySelector('#account-menu').open = false;
  cancellationUI.closeBell();
}
document.querySelector('#nav-toggle').onclick = () => {
  const button = document.querySelector('#nav-toggle'), open = button.getAttribute('aria-expanded') !== 'true';
  document.querySelector('#account-menu').open = false;
  button.setAttribute('aria-expanded', String(open));
  document.querySelector('#primary-navigation').classList.toggle('navigation-open', open);
};
document.querySelector('#account-menu').addEventListener('toggle', event => {
  if (event.currentTarget.open) {
    document.querySelector('#primary-navigation').classList.remove('navigation-open');
    document.querySelector('#nav-toggle').setAttribute('aria-expanded', 'false');
  }
});
document.addEventListener('click', event => { if (!event.target.closest('.top-navigation')) closeNavigation(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && (document.querySelector('#account-menu').open || document.querySelector('#primary-navigation').classList.contains('navigation-open'))) { const target = document.querySelector('#account-menu').open ? document.querySelector('#account-menu summary') : document.querySelector('#nav-toggle'); closeNavigation(); target.focus(); } });
document.querySelector('.top-brand').onclick = event => { event.preventDefault(); document.querySelector(`.nav-item[data-view="${firstAllowedView()}"]`)?.click(); };
document.querySelector("#refresh-btn").onclick = () => { closeNavigation(); void dataSync.refresh(); };
document.querySelector("#today").textContent = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Makassar" }).format(new Date());
installFormValidation(document);
document.querySelector('#login-username').addEventListener('input',()=>{const form=document.querySelector('#login-form');clearInterval(form._countdown);form._countdown=null;form.querySelector('[type=submit]').disabled=false;form.querySelector('[data-security-error]').textContent='';});
document.querySelector('#login-form').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.target,button=form.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;form.querySelector('[data-security-error]').textContent='';
  try{const session=await api('/api/login',{method:'POST',body:JSON.stringify({username:document.querySelector('#login-username').value,pin:document.querySelector('#login-pin').value})});state.currentUser=session.user;document.querySelector('#login-pin').value='';securityUI.accept(session,{announce:true});await load();showApp();}
  catch(error){document.querySelector('#login-pin').value='';securityUI.countdown(form,error);}
  finally{if(!form._countdown)button.disabled=false;}
});
document.querySelector('#logout-btn').onclick=()=>securityUI.signOut();
document.querySelector('#security-btn').onclick=()=>securityUI.open();
document.querySelector('#notification-settings-btn').onclick=()=>{
  closeNavigation();
  void notificationSettings.open();
};

const session=await api('/api/session');
if(session.authenticated){state.currentUser=session.user;securityUI.accept(session);await load();showApp();}
else showLogin();
