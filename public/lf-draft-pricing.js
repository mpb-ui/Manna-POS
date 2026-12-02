import { LF_ROLL_CALCULATION_VERSION } from './outdoor-sizing.js';
import { usesLfRollPlacement } from './roll-placement.js';

export function hasPreviousLfCalculation(product, saved) {
  return Boolean(saved && !saved.sizeVariantId && (saved.rollCalculationVersion ?? 1) < LF_ROLL_CALCULATION_VERSION
    && usesLfRollPlacement(product));
}

function sameSelections(input, saved, key, matches) {
  if ((input?.length ?? 0) !== (saved?.length ?? 0)) return false;
  const byId = new Map((saved || []).map(item => [item[key], item]));
  for (const item of input || []) {
    const previous = byId.get(item[key]);
    if (!previous || !matches(item, previous)) return false;
    byId.delete(item[key]);
  }
  return byId.size === 0;
}

export function retainsLfDraftPrice(product, input, saved) {
  if (!hasPreviousLfCalculation(product, saved) || input.sizeVariantId) return false;
  if (!saved.rollPlacement && (input.rollCalculationVersion || Number(input.width) !== saved.width
    || Number(input.length ?? input.actualLength) !== saved.actualLength)) return false;
  const numberOrNull = value => value == null ? null : Number(value);
  const quantity = Number(input.quantity ?? 1);
  if (quantity !== saved.quantity
    || numberOrNull(input.imageWidthCm) !== (saved.imageWidthCm ?? null)
    || numberOrNull(input.imageLengthCm) !== (saved.imageLengthCm ?? null)
    || (input.materialVariantId || '') !== (saved.materialVariantId || '')
    || (input.subVariantId || '') !== (saved.subVariantId || '')) return false;

  const design = input.fileServiceId || 'READY';
  const savedDesign = saved.fileServiceId || saved.fileService?.id || 'READY';
  const designQuantity = input.fileServiceQuantityPerProduct == null
    ? Number(input.fileServiceQuantity ?? 1) : Number(input.fileServiceQuantityPerProduct) * quantity;
  if (design !== savedDesign || (design !== 'READY' && designQuantity !== (saved.fileServiceQuantity ?? saved.fileService?.quantity))) return false;

  return sameSelections(input.choices?.filter(item => item.optionId), saved.choices, 'groupId', (a, b) => a.optionId === b.optionId)
    && sameSelections(input.finishing, saved.finishing, 'id', (a, b) =>
      (a.units == null || Number(a.units) === b.units)
      && (a.unitsPerProduct == null || Number(a.unitsPerProduct) === (b.unitsPerProduct ?? b.units / quantity)));
}
