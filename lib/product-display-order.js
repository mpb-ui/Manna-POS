import { a3CategoryKind } from '../public/a3-selection.js';
import { isPaperProductCategory, PAPER_PRODUCT_TABS, paperProductTab, UNASSIGNED_PAPER_PRODUCT_TAB } from '../public/paper-product-tabs.js';
import {
  duplicateProductIds, HOME_FEATURED_GROUP, productCatalogMode, productCategoryId, productDisplayGroups,
  productDisplayOrder, reconciledHomeFeaturedOrder, sortProductsByDisplayOrder
} from '../public/product-display-order.js';

export const PAPER_DISPLAY_ORDER_VERSION = 1;

export function migratePaperDisplayOrder(state) {
  if (state.paperDisplayOrderVersion >= PAPER_DISPLAY_ORDER_VERSION) return false;
  const options = state.catalogOptions;
  const saved = new Map(Object.entries(state.productDisplayOrder || {}));
  const products = state.products || [];
  const categories = new Set([...(options?.categories || []), ...products.map(row => row.category)]);
  const paperGroups = new Map();
  for (const label of categories) {
    const id = productCategoryId(options, label);
    if (productCatalogMode(id) === 'cards' && isPaperProductCategory(label, id, options?.paperProductCategoryId)) {
      paperGroups.set(id, []);
    }
  }
  for (const product of products) {
    if (!product.deletedAt) paperGroups.get(productCategoryId(options, product.category))?.push(product);
  }

  const tabs = [...PAPER_PRODUCT_TABS.map(([id]) => id), UNASSIGNED_PAPER_PRODUCT_TAB];
  let changed = false;
  for (const [categoryId, categoryProducts] of paperGroups) {
    const byTab = new Map(tabs.map(id => [id, []]));
    for (const product of categoryProducts) {
      const tab = paperProductTab(product, categoryId, options?.paperProductCategoryId) ?? UNASSIGNED_PAPER_PRODUCT_TAB;
      byTab.get(tab).push(product);
    }
    const combined = tabs.flatMap(tab => {
      const legacy = saved.get(`${categoryId}/${tab}`);
      return sortProductsByDisplayOrder(byTab.get(tab), Array.isArray(legacy) ? [...new Set(legacy)] : []);
    });
    const previous = saved.get(categoryId);
    const previousRank = Array.isArray(previous) ? [...new Set(previous)] : [];
    const ids = [...new Set(sortProductsByDisplayOrder(combined, previousRank).map(product => product.id))];
    if (ids.length && (!Array.isArray(previous) || ids.length !== previous.length || ids.some((id, index) => id !== previous[index]))) {
      saved.set(categoryId, ids);
      changed = true;
    }
    if (!ids.length && saved.delete(categoryId)) changed = true;
    for (const tab of tabs) {
      if (saved.delete(`${categoryId}/${tab}`)) changed = true;
    }
  }
  if (changed) state.productDisplayOrder = Object.fromEntries(saved);
  state.paperDisplayOrderVersion = PAPER_DISPLAY_ORDER_VERSION;
  return true;
}

export function saveProductDisplayOrder(state, changes) {
  const groups = productDisplayGroups(state.products, state.catalogOptions);
  const invalid = () => Object.assign(new Error('Urutan harus memuat setiap produk tepat satu kali pada pilihan yang sesuai.'), { status: 422 });
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw invalid();
  const entries = Object.entries(changes);
  if (!entries.length || entries.length > groups.size) throw invalid();

  const duplicates = duplicateProductIds(state.products);
  const nextOrder = { ...state.productDisplayOrder };
  for (const [key, ids] of entries) {
    const rows = groups.get(key);
    if (!rows || !Array.isArray(ids) || ids.length !== rows.length) throw invalid();
    if (rows.some(row => duplicates.has(row.id))) {
      throw Object.assign(new Error('Pilihan ini memiliki ID produk duplikat. Periksa ID dan SKU di Master Data.'), {
        status: 422, code: 'DUPLICATE_PRODUCT_ID'
      });
    }
    const authorized = new Set(rows.map(row => row.id));
    if (ids.some(id => typeof id !== 'string' || !authorized.delete(id))) throw invalid();
    nextOrder[key] = ids;
    if (key === HOME_FEATURED_GROUP.id) {
      const members = new Set(ids);
      const previous = reconciledHomeFeaturedOrder(state.products, rows, state.productDisplayOrder?.[key]);
      // Replace the editable slots while keeping the ranks of products hidden from the list.
      let index = 0;
      nextOrder[key] = previous.map(id => members.has(id) ? ids[index++] : id);
    }
  }
  state.productDisplayOrder = nextOrder;
}

export function retainProductDisplayOrder(state, mutate) {
  const before = productDisplayOrder(state.products, state.catalogOptions, state.productDisplayOrder);
  const result = mutate();
  const after = productDisplayOrder(state.products, state.catalogOptions, before);
  const configured = new Map(Object.entries(state.productDisplayOrder || {}));
  let changed = false;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    // An ordinary product edit must not switch an A3 category to manual ordering.
    const saved = configured.get(key);
    if (a3CategoryKind(key) && (!Array.isArray(saved) || !saved.length)) continue;
    const priorOrder = Object.hasOwn(before, key) ? before[key] : [];
    const previous = key === HOME_FEATURED_GROUP.id && Array.isArray(saved) ? saved : priorOrder;
    const next = Object.hasOwn(after, key) ? after[key] : [];
    if (previous.length === next.length && previous.every((id, index) => id === next[index])) continue;
    changed = true;
    if (next.length) configured.set(key, next);
    else configured.delete(key);
  }
  if (changed) state.productDisplayOrder = Object.fromEntries(configured);
  return result;
}
