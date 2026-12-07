import { a3CategoryKind } from './a3-selection.js';

export const PRODUCT_DISPLAY_ORDER_VERSION_KEY = 'products/display-order';
export const HOME_FEATURED_GROUP = { id: 'home/featured', label: 'Produk Terlaris', mode: 'home' };

export function productCategoryId(options, label) {
  return options?.categoryKeys?.[label] || String(label || '').toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function productCatalogMode(categoryId) {
  if (categoryId === 'all') return 'home';
  if (a3CategoryKind(categoryId)) return 'a3';
  if (['atk', 'akrilik', 'stempel'].includes(categoryId)) return 'list';
  return 'cards';
}

export function manualProductOrderCategories(options) {
  return (options?.categories || []).map(label => {
    const id = productCategoryId(options, label);
    return { id, label, mode: productCatalogMode(id) };
  }).filter(category => category.mode === 'cards' || category.mode === 'a3');
}

export function manualProductOrderGroups(options) {
  return [HOME_FEATURED_GROUP, ...manualProductOrderCategories(options)];
}

export const homeFeaturedMember = product => !product.deletedAt && Boolean(product.featured);

export function productDisplayGroup(product, options) {
  const id = productCategoryId(options, product.category);
  const mode = productCatalogMode(id);
  return mode === 'cards' || mode === 'a3' ? id : null;
}

export function productDisplayGroups(products, options, categories = manualProductOrderGroups(options)) {
  const groups = new Map(categories.map(({ id }) => [id, []]));
  for (const product of products) {
    if (!product.deletedAt) groups.get(productDisplayGroup(product, options))?.push(product);
    if (homeFeaturedMember(product)) groups.get(HOME_FEATURED_GROUP.id)?.push(product);
  }
  return groups;
}

export function duplicateProductIds(products) {
  const seen = new Set(), duplicates = new Set();
  for (const { id, deletedAt } of products) {
    if (deletedAt) continue;
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return duplicates;
}

export function sortProductsByDisplayOrder(products, ids) {
  if (!Array.isArray(ids) || !ids.length || products.length < 2) return products;
  const ranks = new Map(ids.map((id, index) => [id, index]));
  // Sort rows, so legacy duplicates still render and unlisted rows keep their relative order.
  return [...products].sort((a, b) => (ranks.get(a.id) ?? ids.length) - (ranks.get(b.id) ?? ids.length));
}

export function reconciledHomeFeaturedOrder(products, members, saved) {
  const existing = new Set(products.filter(product => !product.deletedAt).map(product => product.id));
  const previous = Array.isArray(saved) ? saved.filter(id => existing.has(id)) : [];
  return [...new Set([...previous, ...members.map(product => product.id)])];
}

export function productDisplayOrder(products, options, saved = {}) {
  const order = [];
  for (const [key, rows] of productDisplayGroups(products, options)) {
    const ids = key === HOME_FEATURED_GROUP.id
      ? reconciledHomeFeaturedOrder(products, rows, saved?.[key])
      : [...new Set(sortProductsByDisplayOrder(rows, saved?.[key]).map(product => product.id))];
    if (ids.length) order.push([key, ids]);
  }
  return Object.fromEntries(order);
}
