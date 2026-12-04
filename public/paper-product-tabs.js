export const PAPER_PRODUCT_CATEGORY_ID = 'produk-kertas';
export const UNASSIGNED_PAPER_PRODUCT_TAB = 'unassigned';

export const PAPER_PRODUCT_TABS = [
  ['kartu-nama', 'Kartu Nama'],
  ['brosur', 'Brosur'],
  ['nota', 'Buku Nota'],
  ['tent-card', 'Tent Card'],
  ['map-folder', 'Map Folder'],
  ['voucher', 'Voucher']
];

export const isPaperProductCategory = (category, categoryId, savedCategoryId) =>
  categoryId === PAPER_PRODUCT_CATEGORY_ID || Boolean(categoryId && categoryId === savedCategoryId) ||
  String(category || '').trim().toLowerCase() === 'produk kertas';

const isPaperTab = value => PAPER_PRODUCT_TABS.some(([id]) => id === value);

export function paperProductTab(product, categoryId, savedCategoryId) {
  if (!product || !isPaperProductCategory(product.category, categoryId, savedCategoryId)) return null;
  if (product.paperProductTab === UNASSIGNED_PAPER_PRODUCT_TAB) return null;
  if (isPaperTab(product.paperProductTab)) return product.paperProductTab;
  // Existing products can have names prefixed with a sale unit such as [RIM] or PAKET.
  const name = String(product.name || '').trim().toLowerCase()
    .replace(/^(?:\[[^\]]+\]\s*|paket\s+)+/, '').replace(/[^a-z0-9]+/g, '-')
    .replace(/^buku-nota(?=-|$)/, 'nota');
  return PAPER_PRODUCT_TABS.find(([id]) => name === id || name.startsWith(id + '-'))?.[0] ?? null;
}

export function normalizePaperProductTab(category, value, categoryId, savedCategoryId) {
  if (!isPaperProductCategory(category, categoryId, savedCategoryId) || value == null || value === '') return null;
  if (value === UNASSIGNED_PAPER_PRODUCT_TAB) return value;
  if (!isPaperTab(value)) throw new Error('Pilih tab Produk Kertas yang tersedia');
  return value;
}
