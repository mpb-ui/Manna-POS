import { suggestedOutdoorWidth, supportsAutoRollWidth } from "../public/outdoor-sizing.js";
import { currentRollCalculationVersion } from "../public/roll-placement.js";
import { calculateOrder } from "./domain.js";
import { calculateSheetCapacity, productSheetProfile, sheetSpecification } from "../public/sheet-calculator.js";
import { calculateStickerA3Layout, stickerA3Snapshot } from "../public/sticker-a3-calculator.js";
import { usesStickerA3Calculator } from "./sheet-calculator.js";
import { hasPermission, orderVisibleToUser } from "./access.js";
import { ACTIVE_PRODUCTION_STATUSES, isDesignStage, projectJobs, itemQuantityLabel } from "../public/item-workflow.js";
import { cancelled, unconfirmedDraft, needsFile, needsProduction, completeness, itemChecklist, witaDay } from "../public/order-rules.js";
import { stockSourcesForInventory, stockInventoryIndex, resolveStockInventory } from "./physical-stock.js";
import { isMerchandise } from "../public/product-kind.js";
import { isDtfShirtLine } from "./dtf-stock.js";

export function workflowSnapshot(items, products, machines = []) {
  return items.map(item => {
    const product = products.find(p => p.id === item.productId) || {};
    const merchandise = isMerchandise(product);
    return { ...item, reportCategory:product.category || item.category || 'Tanpa kategori', reportMachines:(product.machineIds || []).map(id=>({id,name:machines.find(m=>m.id===id)?.name || id})), saleUnit:product.saleUnit || product.unitName || 'pcs', stockCommitted: false, stockTiming: merchandise ? "SALE" : "PRODUCTION", retailStockSku: merchandise ? product.retailStockSku || "" : "", unitName: product.dtfShirt ? "Kaos" : product.priceBasis === "unit" || product.groupedProduct ? product.unitName || "Unit" : "Lembar", category: product.category || item.category || "", needsProduction: needsProduction(item, product), needsFile: needsFile(item, product), isBusinessCard: product.a3ReadyType === "card" || /kartu nama|business.card/i.test(product.name || "") };
  });
}
export function checklistForOrder(order, products) {
  return (order.items || []).map((item, index) => ({
    index, productName: item.productName, specification: [item.displaySize, sheetSpecification(item.sheetCalculation)].filter(Boolean).join(' · '),
    steps: itemChecklist(item, products.find(p => p.id === item.productId)).map(step => {
      const record = order.productionChecks?.[index]?.[step.key];
      return { ...step, done: Boolean(record?.done), actor: record?.actor || "", checkedAt: record?.checkedAt || null };
    })
  })).filter(item => item.steps.length);
}
export function pendingChecks(order, products, phase = order.status) {
  return checklistForOrder(order, products).flatMap(item => item.steps.filter(s => s.phase === phase && !s.done).map(s => ({ ...s, productName: item.productName })));
}

export function materialNeeds(state, order, index = stockInventoryIndex(state.inventory)) {
  const requirements = new Map();
  for (const item of order.items || []) {
    if (item.stockCommitted) continue;
    const sources = stockSourcesForInventory(state, item, index);
    for (const source of sources) {
      const amount = Number(source.units || 0);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const inventory = resolveStockInventory(index, source);
      if (inventory?.stockMethod === "ROLL") continue;
      const key = inventory ? `sku:${inventory.sku}` : `missing:${source.materialId || source.sku}`;
      const previous = requirements.get(key);
      requirements.set(key, { key, materialId: inventory?.materialId || source.materialId || "", sku: inventory?.sku || source.sku || "", name: inventory?.productName || source.name || item.productName, unit: inventory?.unit || source.unit || "unit", required: (previous?.required || 0) + amount, physical: inventory ? Number(inventory.quantity || 0) : null });
    }
  }
  return requirements;
}
export function stockReadiness(state, order, { excludeOrderId = order.id } = {}) {
  if (order.stockCommitted || ["SELESAI", "DIAMBIL"].includes(order.status)) return { committed: true, rows: [], shortages: [] };
  const reserved = new Map();
  const index = stockInventoryIndex(state.inventory);
  for (const other of state.orders || []) {
    if (other.id === excludeOrderId || other.stockCommitted || cancelled(other) || !other.paymentConfirmed) continue;
    const inProduction = ACTIVE_PRODUCTION_STATUSES.includes(other.status);
    const items = inProduction ? other.items : (other.items || []).filter(isDtfShirtLine);
    for (const [key, requirement] of materialNeeds(state, { items }, index)) reserved.set(key, (reserved.get(key) || 0) + requirement.required);
  }
  const round = n => Number(n.toFixed(4));
  const rows = [...materialNeeds(state, order, index).values()].map(row => {
    const allocated = reserved.get(row.key) || 0;
    const available = row.physical == null ? null : Math.max(0, row.physical - allocated);
    return { ...row, required: round(row.required), reserved: round(allocated), available: available == null ? null : round(available), shortage: available == null ? null : round(Math.max(0, row.required - available)), untracked: row.physical == null };
  });
  return { committed: false, rows, shortages: rows.filter(r => r.untracked || r.shortage > .0001) };
}
export function assistanceForOrder(state, order) {
  return { orderId: order.id, hold: order.hold || null, fileReadiness: order.fileReadiness || "UNCONFIRMED", issues: completeness(order, state.products), checklist: checklistForOrder(order, state.products), pending: pendingChecks(order, state.products), stock: stockReadiness(state, order), timeline: (order.timeline || []).slice(0,100) };
}

const profileForRole = { OWNER: "all", ADMIN: "all", MANAGER: "all", CASHIER: "cashier", DESIGN: "design", PRINT: "print", WAREHOUSE: "none" };
const activeWork = new Set(ACTIVE_PRODUCTION_STATUSES);
const briefingItem = job => ({ itemId: job.itemId, productName: job.items[0].productName, quantityLabel: itemQuantityLabel(job.items[0]), status: job.status, pic: job.designPic || "Belum ada PIC", deadline: job.deadline || null });
const deadlineTime = job => Number.isFinite(Date.parse(job.deadline)) ? Date.parse(job.deadline) : Infinity;
export function briefingForUser(state, user, at = new Date()) {
  const date = witaDay(at), profile = user.briefingProfile && user.briefingProfile !== "auto" ? user.briefingProfile : profileForRole[user.role] || "none";
  const money = hasPermission(user, "projects.money"), canSeePayments = money && ["cashier", "all"].includes(profile);
  const orders = state.orders.flatMap(order => {
    if (cancelled(order) || unconfirmedDraft(order) || !orderVisibleToUser(order, user)) return [];
    const invoiceJobs = projectJobs([order]);
    const work = invoiceJobs.filter(job => {
      if (!activeWork.has(job.status) || job.items[0].stockTiming === "SALE") return false;
      if (profile === "cashier") return ["CETAK", "FINISHING"].includes(job.status);
      if (profile === "print") return job.status === "CETAK" || job.status === "DESAIN" && order.fileReadiness === "READY";
      if (profile === "finishing") return job.status === "FINISHING";
      if (profile === "design") return isDesignStage(job.status);
      return profile === "all";
    });
    const outstanding = Math.max(0, Number(order.total || 0) - Number(order.paidAmount || 0));
    const needsPayment = canSeePayments && outstanding > 0;
    if (!work.length && !needsPayment) return [];
    // The displayed product, status, PIC and deadline describe the same job.
    const lead = work.reduce((best, job) => !best || deadlineTime(job) < deadlineTime(best) ? job : best, null);
    const time = lead ? deadlineTime(lead) : Infinity;
    const priority = time < +at ? 0 : Number.isFinite(time) && witaDay(time) === date ? 1 : 2;
    const jobs = work.length ? work : invoiceJobs;
    return [{
      id: order.id, code: order.code, customerName: order.customerName, jobs: jobs.map(briefingItem),
      summary: jobs.map(job => { const item = job.items[0]; return `${item.productName} · ${item.displaySize || `${item.quantity} unit`}`; }).join("; "),
      workItemId: lead?.itemId || null, deadline: Number.isFinite(time) ? lead.deadline : null,
      status: lead?.status || order.status, pic: lead ? lead.designPic || "Belum ada PIC" : order.designPic || "Belum ada PIC",
      priority, waitingSince: lead?.hold?.since || lead?.statusEnteredAt || order.statusEnteredAt || order.createdAt,
      createdAt: order.createdAt, hold: lead?.hold || null,
      ...(money ? { outstanding } : {}),
      ...(needsPayment && invoiceJobs.length ? { paymentItem: { productName: invoiceJobs[0].items[0].productName, quantityLabel: itemQuantityLabel(invoiceJobs[0].items[0]), otherItems: invoiceJobs.length - 1 } } : {})
    }];
  }).sort((a, b) => a.priority - b.priority || (a.priority < 2 ? deadlineTime(a) - deadlineTime(b) : 0) || (Date.parse(a.waitingSince) || 0) - (Date.parse(b.waitingSince) || 0));
  return { date, profile, userName: user.name, canSeeMoney: money, canSeePayments, count: orders.length, overdueCount: orders.filter(o => o.priority === 0).length, todayCount: orders.filter(o => o.priority === 1).length, draftCount: hasPermission(user, "projects.waiting") ? state.orders.filter(o => !cancelled(o) && unconfirmedDraft(o)).length : 0, read: user.briefingState?.date === date && Boolean(user.briefingState?.readAt), orders };
}
export function claimBriefing(state, userId, at = new Date()) {
  const user = state.users.find(u => u.id === userId);
  const briefing = briefingForUser(state, user, at);
  const alreadyShown = user.briefingState?.date === briefing.date && Boolean(user.briefingState?.shownAt || user.briefingState?.readAt);
  if (!alreadyShown && briefing.count) user.briefingState = { date: briefing.date, shownAt: at.toISOString(), readAt: null };
  return { ...briefing, show: !alreadyShown && briefing.count > 0 };
}

export function phoneKey(value) {
  const raw = String(value || "").trim();
  if (/[^\d\s+().-]/.test(raw)) return `text:${raw.toLocaleLowerCase("id")}`;
  let result = raw.replace(/\D/g, "");
  if (!result && raw) return `text:${raw.toLocaleLowerCase("id")}`;
  if (result.startsWith("62") && result.length >= 10) result = "0" + result.slice(2);
  return result;
}
export function lastCustomerOrder(state, user, name, phone) {
  const key = String(name || "").trim().toLocaleLowerCase("id");
  if (!key) return { order: null };
  let orders = state.orders.filter(o => !cancelled(o) && !unconfirmedDraft(o) && orderVisibleToUser(o, user) && o.customerName.trim().toLocaleLowerCase("id") === key);
  if (phoneKey(phone)) orders = orders.filter(o => phoneKey(o.phone) === phoneKey(phone));
  else if (new Set(orders.map(o => phoneKey(o.phone))).size > 1) return { order: null, ambiguous: true };
  orders.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const o = orders[0];
  return { order: o ? { id: o.id, code: o.code, customerName: o.customerName, phone: o.phone || "", createdAt: o.createdAt, summary: o.items.map(i => i.productName).join(", "), ...(hasPermission(user, "projects.money") ? { total: o.total } : {}) } : null };
}
export function repeatQuote(state, order, user) {
  const products = state.products.filter(p => p.active !== false && !p.deletedAt), issues = [], inputs = [];
  for (const item of order.items) {
    const product = products.find(p => p.id === item.productId);
    if (!product) { issues.push(`${item.productName}: produk tidak lagi tersedia.`); continue; }
    const input = { productId: item.productId, width: supportsAutoRollWidth(product) && !product.widths.includes(item.width) ? suggestedOutdoorWidth(product,item.imageWidthCm || Number(item.width)*100,item.allowanceCm || 0) : item.width, length: item.actualLength, allowanceCm: item.allowanceCm || 0, imageWidthCm: item.imageWidthCm ?? null, imageLengthCm: item.imageLengthCm ?? null, quantity: item.quantity, sizeVariantId: item.sizeVariantId || "", materialVariantId: item.materialVariantId || "", subVariantId: item.subVariantId || "", dtfPackageId: item.dtfPackageId || "", shirtVariants: structuredClone(item.shirtVariants || []), choices: (item.choices || []).map(c => ({ groupId: c.groupId, optionId: c.optionId })), finishing: (item.finishing || []).map(f => ({ id: f.id, units: f.units, note: f.note || "" })), templateDesign: item.templateDesign || "", fileServiceId: "READY", productionNote: item.productionNote || "" };
    const unavailable = input.finishing.find(f => !product.finishing?.some(current => current.id === f.id));
    if (unavailable) { issues.push(`${item.productName}: salah satu finishing tidak lagi tersedia.`); continue; }
    const rollVersion = currentRollCalculationVersion(product);
    if (rollVersion > 1 && !input.sizeVariantId && input.imageWidthCm > 0 && input.imageLengthCm > 0) input.rollCalculationVersion = rollVersion;
    input.finishing.forEach((finish,index) => {
      const unitsPerProduct = item.finishing[index].unitsPerProduct;
      if (unitsPerProduct != null) finish.unitsPerProduct = unitsPerProduct;
    });
    for (const choice of input.choices) if (!product.choiceGroups?.some(g => g.id === choice.groupId && g.options?.some(o => o.id === choice.optionId))) issues.push(`${item.productName}: pilihan produk berubah.`);
    try {
      const profiles = state.catalogOptions?.sheetCalculatorProfiles || [];
      if (item.sheetCalculation && product.sheetCalculatorEnabled) {
        if (usesStickerA3Calculator(product)) {
          input.sheetCalculation = stickerA3Snapshot(calculateStickerA3Layout(item.sheetCalculation));
        } else {
          const profile = productSheetProfile(product, profiles, input.materialVariantId);
          input.sheetCalculation = calculateSheetCapacity(profile, item.sheetCalculation);
        }
      }
      calculateOrder([product], [input], profiles); inputs.push(input);
    } catch (error) { issues.push(`${item.productName}: ${error.message}`); }
  }
  if (issues.length) return { canRepeat: false, issues, sourceOrderId: order.id, code: order.code };
  const quote = calculateOrder(products, inputs, state.catalogOptions?.sheetCalculatorProfiles || []);
  if (!hasPermission(user,"reports.cost")) quote.items.forEach(item => delete item.baseCostTotal);
  return { canRepeat: true, issues: [], sourceOrderId: order.id, code: order.code, customerId:order.customerId || null,customerName: order.customerName, phone: order.phone || "", inputs, items: workflowSnapshot(quote.items, products), total: quote.total, ...(hasPermission(user, "projects.money") ? { previousTotal: order.total } : {}), stock: stockReadiness(state, { items: quote.items }) };
}

