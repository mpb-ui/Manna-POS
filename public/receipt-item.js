import { finishingUnit, totalFinishingUnits } from './finishing-pricing.js';
import { itemQuantityLabel } from './item-workflow.js';

export const RECEIPT_LAYOUT = 2;
const text = value => String(value ?? '').trim();
const number = value => Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 });
const money = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => Number.isFinite(value) && value > 0;
const identity = value => text(value).toLocaleLowerCase('id-ID').replace(/(\d)\s*[×x]\s*(?=\d)/g, '$1 ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function shirtReceiptDetails(item) {
  const { shirtVariants, shirtVariantSubtotals: amounts } = item;
  const canShowAmounts = Array.isArray(amounts) && amounts.length === shirtVariants.length && amounts.every(money)
    && amounts.reduce((total,amount)=>total+amount,0) === (item.baseTotal ?? item.subtotal);
  return shirtVariants.map((variant,index) => `${variant.color} · ${variant.size} × ${number(variant.quantity)} pcs${canShowAmounts ? ` · Rp${number(amounts[index])}` : ''}`);
}

function productDetails(item, name) {
  if (item.shirtVariants?.length) {
    return [item.dtfPackageLabel, ...shirtReceiptDetails(item)].filter(Boolean);
  }
  const title = ` ${identity(name)} `;
  const variants = [item.materialVariantLabel, item.sizeVariantLabel, item.subVariantLabel,
    ...(item.choices || []).map(choice => choice.optionLabel)].map(text).filter(Boolean);
  if (!item.sizeVariantLabel && !item.sheetCalculation && positive(item.imageWidthCm) && positive(item.imageLengthCm)) {
    variants.push(`${number(item.imageWidthCm)} × ${number(item.imageLengthCm)} cm`);
  }
  const seen = new Set();
  return variants.flatMap(detail => {
    const key = identity(detail).replace(/ cm$/, '');
    if (!key || seen.has(key) || title.includes(` ${key} `)) return [];
    seen.add(key);
    return [/\d\s*[×x]\s*\d/i.test(detail) ? `Ukuran: ${detail}` : detail];
  });
}

function perPurchasedUnit(finishing, quantity) {
  // Existing snapshots may record an explicit quantity per product even
  // when the original tariff rule was not stored on the invoice.
  return finishing.quantitySource === 'product' || finishing.quantitySource === 'size' ||
    positive(finishing.unitsPerProduct) && totalFinishingUnits(finishing.unitsPerProduct, quantity) === finishing.units;
}

function charge(name, subtotal, quantity, unit, rate, note = '') {
  const unitPrice = rate ?? (positive(quantity) ? subtotal / quantity : null);
  const calculation = positive(quantity) && Number.isFinite(unitPrice) && Math.round(unitPrice * quantity) === subtotal &&
    Number(unitPrice.toFixed(4)) === unitPrice ? `${number(unitPrice)} × ${number(quantity)} ${unit}` : '';
  return { name, calculation, subtotal: number(subtotal), note: text(note) };
}

function reconcile(item) {
  const { quantity, subtotal, finishing = [], fileService, templateDesign } = item;
  if (!money(subtotal) || !positive(quantity)) return null;
  const included = [], charges = [];
  let includedSubtotal = 0, finishingSubtotal = 0;
  for (const finish of finishing) {
    if (!money(finish.subtotal)) return null;
    finishingSubtotal += finish.subtotal;
    if (finish.subtotal === 0 || finish.quantitySource !== 'manual' && perPurchasedUnit(finish, quantity)) {
      included.push(finish);
      includedSubtotal += finish.subtotal;
    } else if (finish.quantitySource === 'manual') {
      const unit = finishingUnit(finish).replace('m lari', 'm');
      charges.push(charge(finish.name || 'Finishing', finish.subtotal, finish.units, unit, finish.unitPrice, finish.note));
    } else return null;
  }
  if (item.finishingTotal != null && item.finishingTotal !== finishingSubtotal) return null;
  const design = item.fileServiceTotal ?? 0, template = item.templateDesignTotal ?? 0;
  const base = item.baseTotal ?? (item.priceBasis === 'unit' && Number.isFinite(item.unitPrice) ? Math.round(item.unitPrice * quantity) : null);
  if (![base, design, template].every(money) || base + finishingSubtotal + design + template !== subtotal) return null;
  if (design) charges.push(charge(fileService?.name || 'Biaya Design', design, fileService?.quantity, 'desain', fileService?.price, fileService?.note));
  if (template) charges.push(charge(['Design Template', templateDesign].filter(Boolean).join(' '), template, item.templateDesignQuantity, 'desain'));

  const productSubtotal = base + includedSubtotal;
  const rate = productSubtotal / quantity;
  const heterogeneous = item.shirtVariantSubtotals?.some((amount, i) => amount !== rate * item.shirtVariants?.[i]?.quantity);
  const displayRate = heterogeneous ? '—' : `${Number(rate.toFixed(4)) === rate ? '' : '≈'}${number(rate)}`;
  return { included, charges, unitPrice: displayRate, productSubtotal: number(productSubtotal) };
}

// The browser and the opt-in Helper document consume the same printable fields.
// No catalogue lookup or recalculation of the transaction is involved.
export function receiptItemData(item) {
  const name = text(item.productName) || '—';
  const total = number(item.subtotal ?? 0);
  const data = reconcile(item);
  const details = productDetails(item, name);
  for (const f of data?.included ?? item.finishing ?? []) {
    if (f.name) details.push(`+ ${f.name}${text(f.note) ? ` (${text(f.note)})` : ''}`);
  }
  if (item.templateDesign && (!data || !item.templateDesignTotal)) details.push(`Design Template ${item.templateDesign}`);
  if (!data && item.fileService?.id && item.fileService.id !== 'READY' && item.fileService.name) details.push(item.fileService.name);
  const measured = ['sqm', 'linear_m'].includes(item.priceBasis);
  const tariffUnit = /^(m²|m2|m|m lari|meter lari)$/i.test(text(item.unitName || item.saleUnit));
  const purchase = measured && tariffUnit ? { ...item, unitName: undefined, saleUnit: undefined } : item;
  const quantity = itemQuantityLabel(purchase).replace(/ (Lembar|Lbr)$/i, ' lbr').replace(/ (Pcs|Kaos)$/i, ' pcs').replace(/ Unit$/i, ' unit');
  return { name, details, quantity: positive(Number(item.quantity)) ? quantity : '—', note: text(item.productionNote),
    unitPrice: data?.unitPrice ?? '—', productSubtotal: data?.productSubtotal ?? total,
    additionalCharges: data?.charges ?? [], itemTotal: data?.charges.length ? total : '' };
}
