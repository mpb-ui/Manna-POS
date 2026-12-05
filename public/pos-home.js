import { discountIsActive } from './campaign-rules.js';
import { productCardContent } from './product-card.js';

function productCardHtml(product, format, promotionAt) {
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
  return `<button type="button" data-config-product="${e(product.id)}" title="${e(product.name)}" class="product-card${promotionAt ? ' product-card--promo' : ''}">${content}</button>`;
}

export function homeProductsHtml(products, format, at = new Date()) {
  const promotions = [];
  const featured = [];
  for (const product of products) {
    if (product.active === false || product.deletedAt) continue;
    if (discountIsActive(product, at)) {
      promotions.push(productCardHtml(product, format, at));
    } else if (product.featured) {
      featured.push(productCardHtml(product, format));
    }
  }

  const section = (title, cards, className = '') => cards.length
    ? `<section class="catalog-section ${className}"><div class="catalog-heading"><h3>${title}</h3></div><div class="catalog-grid">${cards.join('')}</div></section>`
    : '';
  return section('Produk Sedang Promo', promotions, 'promo-section') + section('Produk Terlaris', featured);
}
