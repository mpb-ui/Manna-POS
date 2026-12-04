import { duplicateProductIds, productDisplayGroups, productDisplayOrder } from '../public/product-display-order.js';

export function saveProductDisplayOrder(state, changes) {
  const groups = productDisplayGroups(state.products, state.catalogOptions);
  const invalid = () => Object.assign(new Error('Urutan harus memuat setiap produk tepat satu kali di kategori dan tab yang benar.'), { status: 422 });
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw invalid();
  const entries = Object.entries(changes);
  if (!entries.length || entries.length > groups.size) throw invalid();

  const duplicates = duplicateProductIds(state.products);
  for (const [key, ids] of entries) {
    const rows = groups.get(key);
    if (!rows || !Array.isArray(ids) || ids.length !== rows.length) throw invalid();
    if (rows.some(row => duplicates.has(row.id))) {
      throw Object.assign(new Error('Kategori atau tab ini memiliki ID produk duplikat. Periksa ID dan SKU di Master Data.'), {
        status: 422, code: 'DUPLICATE_PRODUCT_ID'
      });
    }
    const authorized = new Set(rows.map(row => row.id));
    if (ids.some(id => typeof id !== 'string' || !authorized.delete(id))) throw invalid();
  }
  state.productDisplayOrder = { ...state.productDisplayOrder, ...changes };
}

export function retainProductDisplayOrder(state, mutate) {
  const before = productDisplayOrder(state.products, state.catalogOptions, state.productDisplayOrder);
  const result = mutate();
  const after = productDisplayOrder(state.products, state.catalogOptions, before);
  const configured = new Map(Object.entries(state.productDisplayOrder || {}));
  let changed = false;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const previous = Object.hasOwn(before, key) ? before[key] : [];
    const next = Object.hasOwn(after, key) ? after[key] : [];
    if (previous.length === next.length && previous.every((id, index) => id === next[index])) continue;
    changed = true;
    if (next.length) configured.set(key, next);
    else configured.delete(key);
  }
  if (changed) state.productDisplayOrder = Object.fromEntries(configured);
  return result;
}
