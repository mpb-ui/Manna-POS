import { saleUnitProduct } from '../public/sale-units.js';
import { PRODUCT_KIND } from '../public/product-kind.js';
import { designServiceIssue } from '../public/product-design-service.js';
import { WORKFLOW_STATUSES } from '../public/item-workflow.js';
import { minimumError, purchaseMultipleError, spandukTemplatePrintPrice, templateDesignUnits, wholesaleBasis, wholesaleUnits, wholesaleGroupKey, effectivePriceTiers, tierForUnits, usesPrintAreaTier } from '../public/product-pricing.js';
import { imageGeometry, supportsAutoRollWidth, suggestedOutdoorWidth, usesFl280RollPricing } from "../public/outdoor-sizing.js";
import { rollCalculationVersionForLine, supportsRollPlacement, selectRollPlacement, usesLfRollPlacement } from "../public/roll-placement.js";
import { retainsLfDraftPrice } from "../public/lf-draft-pricing.js";
import { pricedSheetSnapshot } from "./sheet-calculator.js";
import { calculateFinishingQuantity, finishingPriceForUnits } from "../public/finishing-pricing.js";
import { exclusiveFinishingType, groupFinishingTypes } from "../public/finishing-types.js";
import { activeFinishing } from "../public/finishing-availability.js";
import { DTF_SHIRT_PRODUCT, DTF_SHIRT_MATERIALS } from "./dtf-catalog.js";
import { LEGACY_DTF_SHIRT_ID, MAX_DTF_VARIANTS, dtfVariantKey, dtfPackageKey, dtfLinePrice } from "../public/dtf-variants.js";

export { STATUS, STATUS_LABEL } from '../public/item-workflow.js';
export const STATUS_SEQUENCE = WORKFLOW_STATUSES;

export const FILE_SERVICES = [
  { id: "READY", name: "File Siap Cetak", price: 0 },
  { id: "DESIGN_A", name: "Biaya Design A", price: 25000 },
  { id: "DESIGN_B", name: "Biaya Design B", price: 35000 },
  { id: "DESIGN_C", name: "Biaya Design C", price: 50000 },
  { id: "DESIGN_D", name: "Biaya Design D", price: 80000 }
];

export function assertDesignServiceSelection(product, serviceId) {
  const issue = designServiceIssue(product, serviceId);
  if (issue) throw Object.assign(new Error(issue), { status: 409, code: 'STALE_PRODUCT_CONFIGURATION' });
}

export function roundBillingLength(value, increment = 0.5) {
  const numeric = Number(value || 0);
  const step = Number(increment) > 0 ? Number(increment) : 0.5;
  const rounded = Math.ceil(numeric / step - 1e-9) * step;
  return Math.max(1, Number(rounded.toFixed(4)));
}

export function tierPriceForQuantity(product, quantity) {
  const retailPrice = Number(product.price || 0);
  if (!product.wholesaleEnabled) return retailPrice;
  const numericQuantity = Math.max(1, Number(quantity || 1));
  const tier = (product.priceTiers || [])
    .filter((item) => Number(item.min) <= numericQuantity && (item.max == null || item.max === "" || numericQuantity <= Number(item.max)))
    .sort((a, b) => Number(b.min) - Number(a.min))[0];
  return tier ? Number(tier.price) : retailPrice;
}

export function selectedVariantPrice(product, quantity, fixedVariant = null, materialVariant = null, combination = null, line = null) {
  const retail = Number(combination?.price ?? materialVariant?.price ?? fixedVariant?.price ?? product.price);
  const tier = tierForUnits(effectivePriceTiers(product, fixedVariant, materialVariant, combination, line), quantity);
  return tier ? Number(tier.price) : retail;
}

export function isDiscountActive(product, at = new Date()) {
  const discount = product.discount;
  if (!discount?.enabled || Number(discount.value || 0) <= 0) return false;
  const timestamp = at instanceof Date ? at.getTime() : new Date(at).getTime();
  const startsAt = discount.startsAt ? new Date(discount.startsAt).getTime() : null;
  const endsAt = discount.endsAt ? new Date(discount.endsAt).getTime() : null;
  return (!startsAt || timestamp >= startsAt) && (!endsAt || timestamp <= endsAt);
}

export function discountedPrice(product, price, at = new Date()) {
  const numericPrice = Math.max(0, Number(price || 0));
  if (!isDiscountActive(product, at)) return numericPrice;
  const value = Math.max(0, Number(product.discount.value || 0));
  return product.discount.type === "nominal"
    ? Math.max(0, numericPrice - value)
    : Math.max(0, Math.round(numericPrice * (1 - Math.min(value, 100) / 100)));
}

export function allowedNextStatus(current) {
  const index = STATUS_SEQUENCE.indexOf(current);
  return index >= 0 && index < STATUS_SEQUENCE.length - 1
    ? STATUS_SEQUENCE[index + 1]
    : null;
}

export function calculateLine(product, input, profiles = [], historical = null, historicalItem = null) {
  product = saleUnitProduct(product);
  // A draft with a saved paid selection requires an explicit READY choice to remove it.
  assertDesignServiceSelection(product, input.fileServiceId || input.fileService?.id || historicalItem?.fileService?.id);
  if (product.dtfShirt) { const line=calculateDtfShirtLine(product,input); const error=minimumError(product,line.quantity); if(error)throw new Error(error); return line; }
  const merchandise = product.productKind === PRODUCT_KIND.MERCHANDISE;
  const fixedVariants = product.fixedSizeVariants || [];
  const fixedVariant = fixedVariants.find((item) => item.id === input.sizeVariantId);
  const materialVariants = product.hasMaterialVariants ? product.materialVariants || [] : [];
  const materialVariant = materialVariants.find((item) => item.id === input.materialVariantId);
  if (materialVariants.length && !materialVariant) throw new Error("Pilih varian bahan");
  if (materialVariant?.active === false) throw new Error("Varian tidak tersedia");
  if (input.materialVariantId && !materialVariant) throw new Error("Varian bahan tidak tersedia");
  const subVariants = materialVariant ? product.subVariants || [] : [];
  const subVariant = subVariants.find((item) => item.id === input.subVariantId);
  if (subVariants.length && !subVariant) throw new Error("Pilih sub-varian");
  if (input.subVariantId && !subVariant) throw new Error("Sub-varian tidak tersedia");
  const combination = subVariant ? materialVariant.combinations?.find((item) => item.subVariantId === subVariant.id) : null;
  if (subVariant && (!combination || combination.active === false)) throw new Error("Kombinasi varian tidak tersedia");
  const requiresFixedVariant = product.priceBasis === "unit" && fixedVariants.length > 0;
  if (requiresFixedVariant && !fixedVariant) throw new Error("Pilih ukuran produk");
  if (input.sizeVariantId && !fixedVariant) throw new Error("Ukuran produk tidak tersedia");
  const isFixedSize = Boolean(fixedVariant);
  const isUnit = product.priceBasis === "unit" || isFixedSize;
  let width = isUnit && !product.templateProduct ? 1 : input.width == null && input.imageWidthCm != null && supportsAutoRollWidth(product) ? suggestedOutdoorWidth(product,input.imageWidthCm,input.allowanceCm || 0) : Number(input.width);
  const hasImageSize = !isUnit && !product.templateProduct && (input.imageWidthCm != null || input.imageLengthCm != null);
  const lf = usesLfRollPlacement(product);
  const savedLf = retainsLfDraftPrice(product, input, historicalItem) ? historicalItem : null;
  if (!isUnit && supportsRollPlacement(product) && !hasImageSize
    && (input.rollCalculationVersion || usesFl280RollPricing(product) && input.rollPlacement)) throw new Error('Ukuran gambar tidak valid');
  const geometry = hasImageSize ? imageGeometry(product,input) : null;
  const imageWidthCm = geometry?.imageWidthCm ?? null;
  const imageLengthCm = geometry?.imageLengthCm ?? null;
  let actualLength = isUnit && !product.templateProduct ? 1 : geometry ? geometry.billingLength : Number(input.length);
  const requestedQuantity = input.quantity ?? 1;
  const rollCalculationVersion = savedLf ? savedLf.rollCalculationVersion ?? 1
    : rollCalculationVersionForLine(product, geometry, requestedQuantity, historicalItem);
  const quantityIssue = minimumError(product, requestedQuantity) || purchaseMultipleError(product, requestedQuantity, historicalItem?.quantity);
  if (quantityIssue) throw new Error(quantityIssue);
  const quantity = Math.max(1, Number(input.quantity || 1));
  const keepLegacyPlacement = !lf && historicalItem && !historicalItem.rollPlacement && !input.rollCalculationVersion
    && Number(input.width) === historicalItem.width && quantity === historicalItem.quantity
    && geometry?.imageWidthCm === historicalItem.imageWidthCm && geometry?.imageLengthCm === historicalItem.imageLengthCm
    && geometry?.allowanceCm === Number(historicalItem.allowanceCm || 0);
  let rollPlacement = null;
  if (savedLf) {
    width = savedLf.width;
    actualLength = savedLf.actualLength;
    rollPlacement = savedLf.rollPlacement ? structuredClone(savedLf.rollPlacement) : null;
  } else if (geometry && supportsRollPlacement(product) && !keepLegacyPlacement) {
    if (!Number.isSafeInteger(Number(input.quantity ?? 1)) || Number(input.quantity ?? 1) < 1) throw new Error('Jumlah produk harus bilangan bulat minimal 1');
    rollPlacement = selectRollPlacement(product,{...input, rollCalculationVersion});
    width = rollPlacement.nominalWidth;
    actualLength = rollPlacement.actualLength;
  }
  const rollStockBySource = new Map((!isFixedSize ? product.rollStockSources?.[width] || [] : []).map(binding=>[binding.sourceMaterialId,binding]));
  const materialLength = isUnit ? 1 : roundBillingLength(actualLength, product.billingIncrement);
  const billedLength = savedLf?.billedLength ?? rollPlacement?.billedLength ?? materialLength;
  const templateSize = product.templateProduct ? (product.sizeVariants || []).find((size) => Number(size.width) === width && Number(size.length) === actualLength) : null;

  if (!isUnit && !savedLf && !product.widths.includes(width) && !templateSize) throw new Error("Lebar bahan tidak tersedia");
  if (!isUnit && (!Number.isFinite(actualLength) || actualLength <= 0)) throw new Error("Panjang tidak valid");
  if (product.templateProduct) {
    if (!Number.isSafeInteger(Number(requestedQuantity)) || Number(requestedQuantity) < 1) throw new Error('Jumlah produk harus bilangan bulat minimal 1');
    if (!templateSize) throw new Error("Ukuran template tidak tersedia");
    if (!(product.designTemplates || []).includes(input.templateDesign)) throw new Error("Pilih design template");
  }

  const baseUnits = isUnit
    ? quantity
    : product.priceBasis === "sqm" ? width * billedLength * quantity : billedLength * quantity;
  const materialUnits = materialLength === billedLength ? baseUnits
    : materialLength * quantity * (product.priceBasis === 'sqm' ? width : 1);
  const pricingLine = {width, billedLength, quantity, sizeVariantId:fixedVariant?.id, imageWidthCm, imageLengthCm,
    rollCalculationVersion: rollPlacement ? rollCalculationVersion : undefined};
  const pricingQuantity = savedLf?.wholesaleQuantity ?? wholesaleUnits(product,pricingLine);
  const fixedPrintPrice = spandukTemplatePrintPrice(product, width, actualLength);
  const originalUnitPrice = savedLf?.originalUnitPrice ?? (fixedPrintPrice === null
    ? selectedVariantPrice(product, pricingQuantity, fixedVariant, materialVariant, combination, pricingLine)
    : fixedPrintPrice / (baseUnits / quantity));
  const unitPrice = savedLf?.unitPrice ?? (fixedPrintPrice === null ? discountedPrice(product, originalUnitPrice) : originalUnitPrice);
  const baseTotal = savedLf?.baseTotal ?? (fixedPrintPrice === null ? Math.round(baseUnits * unitPrice) : fixedPrintPrice * quantity);
  if ((rollPlacement || fixedPrintPrice !== null) && !Number.isSafeInteger(baseTotal)) throw new Error('Nilai perhitungan terlalu besar');
  const finishingArea = isFixedSize
    ? Number(fixedVariant.area || 1)
    : isUnit
    ? Number(product.areaPerUnit || 1)
    : product.priceBasis === "sqm" ? width * billedLength : billedLength;

  const requestedChoices = new Map((input.choices || []).map((choice) => [choice.groupId, choice.optionId]));
  const selectedChoices = (product.choiceGroups || []).map((group) => {
    const option = (group.options || []).find((item) => item.id === requestedChoices.get(group.id));
    if (!option && group.required) throw new Error(/^pilih\b/i.test(group.label) ? group.label : `Pilih ${group.label.toLowerCase()}`);
    return option ? { groupId: group.id, groupLabel: group.label, optionId: option.id, optionLabel: option.label, materialId: option.materialId || "" } : null;
  }).filter(Boolean);

  let finishingTotal = 0;
  const selectedFinishing = [];
  const finishingRequests = new Map();
  for (const request of input.finishing || []) {
    const existing = finishingRequests.get(request.id);
    if (existing) {
      existing.units += Number(request.units || 0);
      if (existing.unitsPerProduct != null && request.unitsPerProduct != null) existing.unitsPerProduct += Number(request.unitsPerProduct);
      else delete existing.unitsPerProduct;
      const note = String(request.note || "").trim();
      if (note && !existing.notes.includes(note)) existing.notes.push(note);
    } else finishingRequests.set(request.id, { id: request.id, units: Number(request.units || 0),
      unitsPerProduct: request.unitsPerProduct == null ? undefined : Number(request.unitsPerProduct),
      notes: [String(request.note || "").trim()].filter(Boolean) });
  }
  const availableFinishings = (product.finishing || []).filter(activeFinishing);
  const historicalFinishings = new Map((historicalItem?.finishing || []).map(finish => [finish.id, finish]));
  const unchangedFinishingSize = historicalItem && quantity === historicalItem.quantity
    && (fixedVariant?.id || '') === (historicalItem.sizeVariantId || '')
    && width === historicalItem.width && actualLength === historicalItem.actualLength
    && imageWidthCm === (historicalItem.imageWidthCm ?? null) && imageLengthCm === (historicalItem.imageLengthCm ?? null)
    && (geometry?.allowanceCm || 0) === (historicalItem.allowanceCm || 0);
  for (const group of groupFinishingTypes(availableFinishings.filter(finish => finishingRequests.has(finish.id)))) {
    if (!exclusiveFinishingType(group.id) || group.items.length < 2) continue;
    // Keep the quantities-only API compatible and allow genuine saved selections to round-trip.
    if (group.items.every(finish => !finish.quantitySource && finishingRequests.get(finish.id).unitsPerProduct == null)) continue;
    if (group.items.every(finish => historicalFinishings.has(finish.id))) continue;
    throw new Error(`Pilih maksimal satu ${group.label}`);
  }
  for (const grouped of finishingRequests.values()) {
    const request = { ...grouped, note: grouped.notes.join("; ") };
    const finish = availableFinishings.find(item => item.id === request.id);
    const saved = historicalFinishings.get(request.id);
    if (!finish) {
      if (saved) throw new Error(`Finishing ${saved.name || saved.id} sudah tidak tersedia. Tinjau item sebelum menyimpan.`);
      continue;
    }
    if (savedLf && saved) {
      finishingTotal += saved.subtotal;
      selectedFinishing.push({ ...saved, note:request.note });
      continue;
    }
    const preserveLegacyTotal = unchangedFinishingSize && saved && saved.unitsPerProduct == null && saved.units === request.units;
    const amount = calculateFinishingQuantity(finish, product,
      {width, length:actualLength, imageWidthCm, imageLengthCm, area:finishingArea}, quantity, request, {preserveLegacyTotal});
    const unitPrice = finishingPriceForUnits(finish, amount.units);
    const subtotal = Math.round(amount.units * unitPrice);
    finishingTotal += subtotal;
    selectedFinishing.push({
      id: finish.id,
      name: finish.name,
      rule: finish.rule,
      ...amount,
      unitPrice,
      subtotal,
      note: String(request.note || "").trim()
    });
  }

  const fileService = merchandise || product.templateProduct
    ? FILE_SERVICES[0]
    : FILE_SERVICES.find((item) => item.id === input.fileServiceId) || FILE_SERVICES[0];
  const designPerProduct = fileService.price && input.fileServiceQuantityPerProduct != null ? Number(input.fileServiceQuantityPerProduct) : null;
  if (designPerProduct != null && (!Number.isSafeInteger(designPerProduct) || designPerProduct < 1)) throw new Error("Jumlah biaya design harus bilangan bulat minimal 1");
  const fileServiceQuantity = designPerProduct != null ? designPerProduct * quantity : fileService.price ? Number(input.fileServiceQuantity ?? 1) : 1;
  if (!Number.isSafeInteger(fileServiceQuantity) || fileServiceQuantity < 1) throw new Error("Jumlah biaya design harus bilangan bulat minimal 1");
  const fileServiceNote = fileService.price ? String(input.fileServiceNote || "").trim().slice(0, 2000) : "";
  const fileServiceTotal = savedLf?.fileServiceTotal ?? fileService.price * fileServiceQuantity;
  const templateDesign = product.templateProduct ? String(input.templateDesign || "") : "";
  const templateDesignQuantity = product.templateProduct
    ? templateDesignUnits({ quantity, width, length: actualLength, templateDesign }, historicalItem) : 0;
  const templateDesignTotal = product.templateProduct ? Number(product.templateDesignPrice || 35000) * templateDesignQuantity : 0;
  const baseCostTotal = savedLf ? savedLf.baseCostTotal : product.productEditorVersion === 1
    ? Math.round(Number(combination?.baseCost ?? materialVariant?.baseCost ?? product.baseCost ?? 0) * materialUnits) : undefined;
  if (product.templateProduct && !Number.isSafeInteger(templateDesignTotal)) throw new Error('Nilai design template terlalu besar');
  if ((rollPlacement || fixedPrintPrice !== null) && !Number.isSafeInteger(baseTotal + finishingTotal + fileServiceTotal + templateDesignTotal)) throw new Error('Nilai perhitungan terlalu besar');

  return {
    productId: product.id,
    ...(rollPlacement ? {rollPlacement, rollCalculationVersion} : {}),
    sheetCalculation: pricedSheetSnapshot(product, input, profiles, selectedFinishing, historical),
    productName: product.name,
    width,
    actualLength,
    imageWidthCm,
    imageLengthCm,
    allowanceCm: geometry?.allowanceCm ?? 0,
    finalImageWidthCm: geometry?.finalImageWidthCm ?? null,
    finalImageLengthCm: geometry?.finalImageLengthCm ?? null,
    billedLength,
    quantity,
    priceBasis: product.priceBasis,
    unitPrice,
    originalUnitPrice,
    wholesaleQuantity:pricingQuantity, wholesaleBasis:savedLf?.wholesaleBasis ?? wholesaleBasis(product,pricingLine),
    discountApplied: savedLf?.discountApplied ?? unitPrice < originalUnitPrice,
    baseTotal,
    finishing: selectedFinishing,
    finishingTotal,
    fileService: { ...(savedLf?.fileService ?? { ...fileService, quantity: fileServiceQuantity,
      ...(designPerProduct == null ? {} : {quantityPerProduct:designPerProduct}) }), note: fileServiceNote },
    fileServiceTotal,
    templateDesign,
    templateDesignTotal,
    ...(product.templateProduct ? { templateDesignQuantity } : {}),
    sizeVariantId: fixedVariant?.id || "",
    sizeVariantLabel: fixedVariant?.label || "",
    materialVariantId: materialVariant?.id || "",
    materialVariantLabel: materialVariant?.label || "",
    subVariantId: subVariant?.id || "",
    subVariantLabel: subVariant?.label || "",
    ...(baseCostTotal == null ? {} : { baseCostTotal }),
    subtotal: savedLf?.subtotal ?? baseTotal + finishingTotal + fileServiceTotal + templateDesignTotal,
    materials: savedLf?.materials ? structuredClone(savedLf.materials) : merchandise ? [] : [
      ...((isFixedSize && fixedVariant.materialSources?.length) ? fixedVariant.materialSources : templateSize?.materialSources?.length ? templateSize.materialSources : product.productEditorVersion === 1 && materialVariant ? [] : product.materialSources || []).map((source) => ({
      materialId: rollStockBySource.get(source.materialId)?.materialId || source.materialId,
      sku: rollStockBySource.get(source.materialId)?.sku || source.sku,
      name: rollStockBySource.get(source.materialId)?.name || source.name,
      unit: source.unit,
      unitCost: Number(source.cost || 0),
      units: Number((Number(source.quantity || 0) * ((isFixedSize && fixedVariant.materialSources?.length) || templateSize?.materialSources?.length ? quantity : isFixedSize ? Number(fixedVariant.area || 1) * quantity : materialUnits) * (1 + Number(source.wastePercent || 0) / 100)).toFixed(4))
    })),
      ...((product.productEditorVersion === 1 && combination ? combination.materialSources : materialVariant?.materialSources) || []).map((source) => ({
        materialId: source.materialId, sku: source.sku, name: source.name, unit: source.unit, unitCost: Number(source.cost || 0),
        units: Number((Number(source.quantity) * materialUnits * (1 + Number(source.wastePercent || 0) / 100)).toFixed(4))
      })),
      ...selectedChoices.map((choice) => {
        const option = product.choiceGroups.find((group) => group.id === choice.groupId)?.options.find((item) => item.id === choice.optionId);
        return option?.materialId ? { materialId: option.materialId, sku: option.sku, name: option.name || option.label, unit: option.unit, unitCost: Number(option.cost || 0), units: Number((Number(option.quantity || 1) * Number(fixedVariant?.choiceMaterialQuantity || 1) * quantity).toFixed(4)) } : null;
      }).filter(Boolean),
      ...selectedFinishing.map((finish) => {
        const definition = product.finishing.find((item) => item.id === finish.id);
        return definition?.materialId ? { materialId: definition.materialId, sku: definition.sku, name: definition.name, unit: definition.unit || "set", unitCost: Number(definition.cost || 0), units: finish.units } : null;
      }).filter(Boolean)
    ],
    choices: selectedChoices,
    stockSku: `${isFixedSize ? `${product.id}-${fixedVariant.id}` : isUnit ? `${product.id}-unit` : `${product.id}-${String(width).replace(".", "_")}m`}${materialVariant ? `-${materialVariant.id}` : ""}${subVariant ? `-${subVariant.id}` : ""}`,
    stockConsumption: savedLf?.stockConsumption ?? (isFixedSize ? Number(fixedVariant.area || 1) * quantity : isUnit ? quantity : materialLength * quantity),
    displaySize: `${isFixedSize ? `${fixedVariant.label} · ${quantity} ${product.groupedProduct ? product.unitName || "unit" : "Lembar"}` : isUnit && !templateSize ? `${quantity} ${product.unitName || "unit"}` : `${width} × ${templateSize?.length ?? billedLength} m · ${quantity} Lembar${templateDesign ? ` · ${templateDesign}` : ""}`}${materialVariant ? ` · ${materialVariant.label}` : ""}${subVariant ? ` · ${subVariant.label}` : ""}${selectedChoices.length ? ` · ${selectedChoices.map((choice) => choice.optionLabel).join(" · ")}` : ""}`,
    productionNote: String(input.productionNote || "").trim()
  };
}

function calculateDtfShirtLine(product, input) {
  const pack = (product.dtfPackages || []).find((item) => item.id === input.dtfPackageId);
  if (!pack) throw new Error("Pilih paket sablon kaos yang valid");
  if (!Array.isArray(input.shirtVariants) || !input.shirtVariants.length || input.shirtVariants.length > MAX_DTF_VARIANTS) {
    throw new Error(`Isi 1–${MAX_DTF_VARIANTS} kombinasi warna dan ukuran kaos`);
  }
  const legacy = product.id === LEGACY_DTF_SHIRT_ID;
  const mappings = product.dtfStockVariants ?? (legacy ? DTF_SHIRT_PRODUCT.dtfStockVariants : []);
  const byVariant = new Map(mappings.map(row=>[dtfVariantKey(row.color,row.size),row]));
  const seen = new Set();
  const variants = input.shirtVariants.map((row) => {
    const quantity = Number(row?.quantity);
    const mapped = byVariant.get(dtfVariantKey(row?.color,row?.size));
    if (!mapped?.materialId || mapped.unavailable || !Number.isSafeInteger(quantity) || quantity < 1) throw new Error("Warna, ukuran, atau jumlah kaos tidak valid");
    const {color,size}=mapped;
    const material = mapped.sku ? { id: mapped.materialId, sku: mapped.sku, name: mapped.name }
      : legacy && DTF_SHIRT_MATERIALS.find(row => row.id === mapped.materialId);
    if (!material) throw new Error(`Bahan stok varian ${color} ${size} belum tersedia`);
    if (seen.has(material.id)) throw new Error(`Varian ${color} ${size} ditambahkan lebih dari sekali`);
    seen.add(material.id);
    return { color, size, quantity, materialId: material.id, sku: material.sku, materialName: material.name, materialCost: Number(mapped.cost ?? material.cost ?? 0) };
  });
  const quantity = variants.reduce((sum, item) => sum + item.quantity, 0);
  const { unitPrice, subtotal: baseTotal, variantSubtotals } = dtfLinePrice(product, pack, variants, quantity);
  const shirtCosts = new Map((product.dtfShirtCosts || []).map(({size,amount}) => [size,amount]));
  let baseCostTotal;
  if (pack.printCost == null && pack.baseCost != null) {
    // An older complete HPP remains intact until this package has a separate print cost.
    baseCostTotal = pack.baseCost * quantity;
  } else if (!legacy || pack.printCost != null || variants.some(({size}) => shirtCosts.has(size))) {
    // Snapshot the material-cost fallback for new DTF products as well.
    baseCostTotal = Math.round(variants.reduce((sum, row) => sum + row.quantity * (
      (pack.printCost ?? 0) + (shirtCosts.get(row.size) ?? row.materialCost)
    ), 0));
  }
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(baseTotal) || (baseCostTotal !== undefined && !Number.isSafeInteger(baseCostTotal))) throw new Error("Jumlah atau total harga kaos terlalu besar");
  return {
    productId: product.id, productName: product.name, priceBasis: "unit", width: 1, actualLength: 1, billedLength: 1,
    quantity, unitPrice, originalUnitPrice: unitPrice, discountApplied: false, baseTotal,
    ...(baseCostTotal === undefined ? {} : { baseCostTotal }),
    finishing: [], finishingTotal: 0, fileService: { ...FILE_SERVICES[0] }, fileServiceTotal: 0,
    templateDesign: "", templateDesignTotal: 0, subtotal: baseTotal,
    dtfPackageId: pack.id, dtfPackageLabel: pack.label,
    shirtVariants: variants.map(({ color, size, quantity }) => ({ color, size, quantity })),
    shirtVariantSubtotals: variantSubtotals,
    materials: variants.map(({ materialId, sku, materialName, quantity }) => ({ materialId, sku, name: materialName, unit: "pcs", units: quantity })),
    displaySize: `${pack.label} · ${variants.map((item) => `${item.color} ${item.size} × ${item.quantity}`).join(", ")}`,
    stockSku: "", stockConsumption: quantity,
    productionNote: String(input.productionNote || "").trim()
  };
}

export function calculateOrder(products, lines, profiles = [], historicalItems = []) {
  products = products.map(saleUnitProduct);
  const historicalById = new Map(historicalItems.filter(item => item.itemId).map(item => [item.itemId, item]));
  const retainedLfItems = new Set();
  const normalized = lines.map((line) => {
    const product = products.find((item) => item.id === line.productId);
    if (!product) throw new Error("Produk tidak ditemukan");
    const original = historicalById.get(line.itemId);
    const historicalItem = original?.productId === line.productId && (original.materialVariantId || "") === (line.materialVariantId || "") ? original : null;
    if (historicalItem) historicalById.delete(historicalItem.itemId);
    const priced = calculateLine(product, line, profiles, historicalItem?.sheetCalculation, historicalItem);
    if (retainsLfDraftPrice(product, line, historicalItem)) retainedLfItems.add(priced);
    return priced;
  });
  // A shirt tier applies to the same package across all rows in the invoice.
  const shirtGroups = new Map();
  const productsById = new Map(products.map(product => [product.id, product]));
  for (const line of normalized) if (line.dtfPackageId) {
    const key = dtfPackageKey(line.productId, line.dtfPackageId);
    const quantity = (shirtGroups.get(key) || 0) + line.quantity;
    if (!Number.isSafeInteger(quantity)) throw new Error("Jumlah kaos terlalu besar");
    shirtGroups.set(key, quantity);
  }
  for (const line of normalized) if (line.dtfPackageId) {
    const product = productsById.get(line.productId);
    const pack = product.dtfPackages.find(({id}) => id === line.dtfPackageId);
    if (!product.dtfWholesaleTiers?.length) continue;
    const quantity = shirtGroups.get(dtfPackageKey(line.productId, line.dtfPackageId));
    const { unitPrice, subtotal, variantSubtotals } = dtfLinePrice(product, pack, line.shirtVariants, quantity);
    if (!Number.isSafeInteger(subtotal)) throw new Error("Total harga kaos terlalu besar");
    Object.assign(line, { unitPrice, originalUnitPrice: unitPrice, baseTotal: subtotal, subtotal, shirtVariantSubtotals: variantSubtotals });
  }
  // Measured wholesale accumulates across matching product/variant rows.
  // Use server-calculated dimensions; client totals/threshold quantities are ignored.
  const groups = new Map();
  for (const line of normalized) {
    const product=products.find(p=>p.id===line.productId);
    if (product.dtfShirt || wholesaleBasis(product)==='quantity' || usesPrintAreaTier(product,line) || line.sizeVariantId || spandukTemplatePrintPrice(product, line.width, line.actualLength) !== null) continue;
    const key=wholesaleGroupKey(line);
    groups.set(key,Number(((groups.get(key)||0)+wholesaleUnits(product,line)).toFixed(8)));
  }
  for (const line of normalized) {
    const product=products.find(p=>p.id===line.productId), quantity=groups.get(wholesaleGroupKey(line));
    if (quantity == null || retainedLfItems.has(line) || product.dtfShirt || usesPrintAreaTier(product,line) || line.sizeVariantId || spandukTemplatePrintPrice(product, line.width, line.actualLength) !== null) continue;
    const material=product.materialVariants?.find(v=>v.id===line.materialVariantId);
    const combination=material?.combinations?.find(c=>c.subVariantId===line.subVariantId);
    line.wholesaleQuantity=quantity;
    line.originalUnitPrice=selectedVariantPrice(product,quantity,null,material,combination);
    line.unitPrice=discountedPrice(product,line.originalUnitPrice);
    line.discountApplied=line.unitPrice<line.originalUnitPrice;
    line.baseTotal=Math.round(wholesaleUnits({...product,wholesaleBasis:product.priceBasis==='sqm'?'area':'length'},line)*line.unitPrice);
    line.subtotal=line.baseTotal+line.finishingTotal+line.fileServiceTotal+line.templateDesignTotal;
    if(!Number.isSafeInteger(line.subtotal))throw new Error('Nilai perhitungan terlalu besar');
  }
  const total = normalized.reduce((sum, line) => sum + line.subtotal, 0);
  if (!Number.isSafeInteger(total) && normalized.some(line => line.rollPlacement || line.dtfPackageId)) throw new Error('Nilai perhitungan terlalu besar');
  return { items:normalized, total };
}
