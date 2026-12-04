import { a3CategoryKind } from './a3-selection.js';
import { isPaperProductCategory, PAPER_PRODUCT_TABS, paperProductTab, UNASSIGNED_PAPER_PRODUCT_TAB } from './paper-product-tabs.js';

export const PRODUCT_DISPLAY_ORDER_VERSION_KEY = 'products/display-order';
export const PRODUCT_ORDER_PAPER_TABS = [...PAPER_PRODUCT_TABS, [UNASSIGNED_PAPER_PRODUCT_TAB, 'Belum masuk tab']];

export function productCategoryId(options, label) {
  return options?.categoryKeys?.[label] || String(label || '').toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function productCatalogMode(categoryId, label, paperCategoryId) {
  if (categoryId === 'all') return 'home';
  if (a3CategoryKind(categoryId)) return 'a3';
  if (['atk', 'akrilik', 'stempel'].includes(categoryId)) return 'list';
  if (isPaperProductCategory(label, categoryId, paperCategoryId)) return 'paper-tabs';
  return 'cards';
}

export function manualProductOrderCategories(options) {
  return (options?.categories || []).map(label => {
    const id = productCategoryId(options, label);
    return { id, label, mode: productCatalogMode(id, label, options.paperProductCategoryId) };
  }).filter(category => category.mode === 'cards' || category.mode === 'paper-tabs');
}

export function productDisplayOrderKey(categoryId, tab) {
  return tab ? `${categoryId}/${tab}` : categoryId;
}

export function productDisplayGroup(product, options) {
  const id = productCategoryId(options, product.category);
  const paperCategoryId = options?.paperProductCategoryId;
  const mode = productCatalogMode(id, product.category, paperCategoryId);
  if (mode === 'paper-tabs') return productDisplayOrderKey(id, paperProductTab(product, id, paperCategoryId) ?? UNASSIGNED_PAPER_PRODUCT_TAB);
  return mode === 'cards' ? id : null;
}

export function productDisplayGroups(products, options, categories = manualProductOrderCategories(options)) {
  const groups = new Map();
  for (const { id, mode } of categories) {
    const tabs = mode === 'paper-tabs' ? PRODUCT_ORDER_PAPER_TABS : [[null]];
    for (const [tab] of tabs) groups.set(productDisplayOrderKey(id, tab), []);
  }
  for (const product of products) {
    if (!product.deletedAt) groups.get(productDisplayGroup(product, options))?.push(product);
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

export function productDisplayOrder(products, options, saved = {}) {
  const order = [];
  for (const [key, rows] of productDisplayGroups(products, options)) {
    if (!rows.length) continue;
    order.push([key, [...new Set(sortProductsByDisplayOrder(rows, saved?.[key]).map(product => product.id))]]);
  }
  return Object.fromEntries(order);
}
