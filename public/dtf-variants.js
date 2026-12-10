import { defaultStockMethod, normalizedStockUnit } from './stock-methods.js';

export const DTF_SIZES = Object.freeze(['S', 'M', 'L', 'XL', 'XXL']);
export const LEGACY_DTF_SHIRT_ID = 'dtf-sablon-kaos';
export const MAX_DTF_TIERS = 10;
export const MAX_DTF_VARIANTS = 100;
export const DTF_LABEL_LENGTH = 40;
export const dtfLabel = value => typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g,' ') : '';
export const dtfSize = value => dtfLabel(value).toUpperCase();
export const dtfVariantKey = (color,size) => JSON.stringify([dtfLabel(color).toLocaleLowerCase('id-ID'),dtfSize(size)]);
export const dtfPackageKey = (productId, packageId) => JSON.stringify([productId, packageId]);
export const dtfSizeSurcharge = (product,size) => {
  const key=dtfSize(size);
  return product.dtfSizeSurcharges?.find(row=>row.size===key)?.amount ?? (product.id===LEGACY_DTF_SHIRT_ID && key==='XXL' ? 15000 : 0);
};

export function usableDtfMaterial(material) {
  return Boolean(material && !material.deletedAt && material.active!==false && !material.stockNeedsCount &&
    defaultStockMethod(material)==='UNIT' && normalizedStockUnit(material.unit)==='pcs' &&
    normalizedStockUnit(material.stockUnit || material.unit)==='pcs');
}

export function dtfWholesaleTier(product, quantity) {
  return product.dtfWholesaleTiers?.find(tier => quantity >= tier.min && (tier.max == null || quantity <= tier.max));
}

export function dtfLinePrice(product, pack, variants, packageQuantity) {
  const tier = dtfWholesaleTier(product, packageQuantity);
  const wholesalePrice = tier?.prices?.[pack.id];
  const unitPrice = wholesalePrice ?? pack.price;
  const sizeQuantities = new Map();
  const variantSubtotals = variants.map(row => {
    const size = dtfSize(row.size);
    const surcharge = dtfSizeSurcharge(product, size);
    if (surcharge > 0) {
      const charge = sizeQuantities.get(size) ?? { size, surcharge, quantity:0 };
      charge.quantity += row.quantity;
      sizeQuantities.set(size, charge);
    }
    return row.quantity * (unitPrice + surcharge);
  });
  const subtotal = variantSubtotals.reduce((sum, amount) => sum + amount, 0);
  return { unitPrice, subtotal, variantSubtotals, wholesaleTier:wholesalePrice == null ? null : tier,
    sizeCharges:[...sizeQuantities.values()] };
}
