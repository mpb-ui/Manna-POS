import { productPriceUnitLabel } from './sale-units.js';

export function productCardContent(product, { e, money }, {
  price = product.price, unit = productPriceUnitLabel(product), startingFrom = false,
  originalPrice, discountLabel, promo = false
} = {}) {
  const name = `<strong class="product-card-name">${e(product.name)}</strong>`;
  const badge = discountLabel ? `<span class="product-card-discount-label">${e(discountLabel)}</span>` : '';
  const heading = promo ? `<span class="product-card-promo-heading">${badge}${name}</span>` : name;
  const original = originalPrice == null ? ''
    : `<span class="product-card-original-row"><s class="product-card-original-price">${e(money(originalPrice))}</s>${promo ? '' : badge}</span>`;
  const prefix = startingFrom ? '<span class="product-card-prefix" title="Mulai dari">Mulai dari</span> ' : '';
  const unitLabel = unit ? ` <small class="product-card-unit" title="${e(unit)}">${e(unit)}</small>` : '';
  return `${heading}<span class="product-card-price-group">${original}<span class="product-card-price-line">${prefix}<span class="product-card-current-price"><strong class="product-card-amount">${e(money(price))}</strong>${unitLabel}</span></span></span>`;
}
