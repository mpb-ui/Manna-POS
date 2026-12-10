import { measurePerformance } from './performance-profile.js';
import { calculateOrder } from './domain.js';
import { recordVersion } from './data-revisions.js';
import { stockSources } from './physical-stock.js';
import { stockReadiness } from './order-assistance.js';
import { hasCappedFl280Snapshot } from '../public/outdoor-sizing.js';

const stale = (message, code = 'STALE_PRODUCT_CONFIGURATION') => Object.assign(new Error(message), { status: 409, code });

export function cartLineReviewKey(line) {
  return recordVersion([
    line.productId, line.quantity, line.unitPrice, line.subtotal, line.baseTotal,
    line.width, line.actualLength, line.billedLength, line.priceBasis,
    line.imageWidthCm, line.imageLengthCm, line.allowanceCm, line.rollPlacement,
    line.sizeVariantId || '', line.materialVariantId || '', line.subVariantId || '',
    (line.choices || []).map(item => [item.groupId, item.optionId]),
    (line.finishing || []).map(item => [item.id, item.unitPrice, item.subtotal, item.units, item.unitsPerProduct]),
    (line.materials || []).map(item => [item.materialId, item.units, item.unit]),
    line.sheetCalculation, line.fileService?.price, line.fileService?.quantity,
    line.templateDesignTotal, line.dtfPackageId,
    (line.shirtVariants || []).map(item => [item.color, item.size, item.quantity])
  ]);
}

export const quoteReviewKeys = quote => quote.items.map(item => ({ ...item, reviewKey: cartLineReviewKey(item) }));

function availableProducts(state) {
  return state.products.filter(item => item.active !== false && !item.deletedAt);
}

function validateSelections(inputs, priced) {
  for (const [index, input] of inputs.entries()) {
    const line = priced[index];
    if (!line) throw stale('Produk tidak tersedia. Periksa kembali item pesanan.');
    if ((input.finishing || []).some(choice => !line.finishing.some(item => item.id === choice.id))) {
      throw stale('Finishing yang dipilih sudah tidak tersedia. Periksa kembali item pesanan.');
    }
    if ((input.choices || []).some(choice => choice.optionId && !line.choices?.some(item => item.groupId === choice.groupId && item.optionId === choice.optionId))) {
      throw stale('Opsi produk sudah tidak tersedia. Silakan pilih opsi lain.');
    }
  }
}

export function reviewCart(state, inputs, historicalItems) {
  const products = availableProducts(state);
  const profiles = state.catalogOptions?.sheetCalculatorProfiles || [];
  const calculate = lines => {
    const quote = calculateOrder(products, lines, profiles, historicalItems);
    validateSelections(lines, quote.items);
    return quote;
  };
  try {
    const quote = calculate(inputs);
    return { total: quote.total, items: quoteReviewKeys(quote), invalid: [] };
  } catch (error) {
    const invalid = [];
    inputs.forEach((input, index) => {
      try { calculate([input]); } catch (lineError) {
        invalid.push({ index, reason: lineError.message });
      }
    });
    if (!invalid.length) throw error;
    return { total: null, items: [], invalid };
  }
}

export function checkoutQuote(state, request, historicalItems = []) {
  const inputs = request.items || [];
  // POS builds before this release already sent the displayed amounts. The
  // guarded path also compares selected variants, placements and material use.
  const hasDisplayedAmounts = request.requestId && inputs.length &&
    inputs.every(item => Number.isSafeInteger(item.previewTotal) && typeof item.unitPrice === 'number');
  const guarded = request.cartGuard === true || hasDisplayedAmounts;
  if (!guarded && historicalItems.some(hasCappedFl280Snapshot)) {
    throw stale('Harga cetak FL 280 perlu ditinjau ulang. Muat harga terbaru sebelum menyimpan draft.', 'PRICE_CHANGED');
  }
  let quote;
  try {
    quote = measurePerformance('pricing', () => calculateOrder(availableProducts(state), inputs, state.catalogOptions.sheetCalculatorProfiles, historicalItems));
    if (guarded) validateSelections(inputs, quote.items);
  } catch (error) {
    if (!guarded) throw error;
    throw stale(error.message);
  }
  if (guarded && quote.items.some((line, index) => {
    const input = inputs[index];
    return request.cartGuard === true && input.reviewKey && input.reviewKey !== cartLineReviewKey(line) ||
      input.previewTotal !== line.subtotal || input.unitPrice !== line.unitPrice;
  })) {
    throw stale('Harga atau konfigurasi produk berubah. Tinjau Ringkasan Pesanan sebelum melanjutkan.', 'PRICE_CHANGED');
  }
  return quote;
}

export function validateCheckoutStock(state, items, orderId) {
  const tracked = items.filter(item => item.dtfPackageId || state.posBarcodeEnabled === true && item.stockTiming === 'SALE').flatMap(stockSources);
  if (!tracked.length) return;
  const { shortages } = measurePerformance('stock', () => stockReadiness(state, { items }, { excludeOrderId: orderId }));
  const shortage = shortages.find(row => tracked.some(source => source.materialId && source.materialId === row.materialId || source.sku && source.sku === row.sku));
  if (shortage) throw stale(shortage.untracked ? `Stok ${shortage.name} belum terhubung.`
    : `Stok ${shortage.name} tidak cukup. Tersedia ${shortage.available} ${shortage.unit}.`, 'CART_STOCK_CHANGED');
}
