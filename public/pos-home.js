import { discountIsActive } from './campaign-rules.js';
import { productCardContent } from './product-card.js';
import { HOME_FEATURED_GROUP, sortProductsByDisplayOrder } from './product-display-order.js';

function productCardHtml(product, format, promotionAt, preview = false) {
  const { e, money, promoPrice } = format;
  let content;
  if (promotionAt) {
    const { type, value } = product.discount;
    const label = type === 'nominal' ? money(value) : `${Number(value)}%`;
    content = productCardContent(product, format, {
      price: promoPrice(product, product.price, promotionAt),
      originalPrice: product.price,
      discountLabel: `Diskon ${label}`,
      promo: true
    });
  } else {
    content = productCardContent(product, format);
  }
  const title = e(product.name);
  if (preview) return `<div class="product-card" data-product-preview-id="${e(product.id)}" title="${title}">${content}</div>`;
  return `<button type="button" data-config-product="${e(product.id)}" title="${title}" class="product-card${promotionAt ? ' product-card--promo' : ''}">${content}</button>`;
}

const section = (title, cards, className = '') => cards.length
  ? `<section class="catalog-section ${className}"><div class="catalog-heading"><h3>${title}</h3></div><div class="catalog-grid">${cards.join('')}</div></section>`
  : '';

export function homeProductSection(product, at) {
  if (product.active === false || product.deletedAt) return null;
  if (discountIsActive(product, at)) return 'promo';
  return product.featured ? 'featured' : null;
}

export function homeFeaturedSectionHtml(products, format, { preview = false } = {}) {
  return section(HOME_FEATURED_GROUP.label, products.map(product => productCardHtml(product, format, undefined, preview)));
}

export function homeProductsHtml(products, format, at = new Date(), featuredOrder) {
  const promotions = [];
  const featured = [];
  for (const product of products) {
    const group = homeProductSection(product, at);
    if (group === 'promo') {
      promotions.push(productCardHtml(product, format, at));
    } else if (group === 'featured') {
      featured.push(product);
    }
  }
  return section('Produk Sedang Promo', promotions, 'promo-section')
    + homeFeaturedSectionHtml(sortProductsByDisplayOrder(featured, featuredOrder), format);
}
