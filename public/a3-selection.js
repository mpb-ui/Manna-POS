export const A3_STICKER_CATEGORY='Sticker A3+';
export const A3_STICKER_CATEGORY_ID='sticker-a3';
export const A3_QUICK_LIMIT=4;

export function a3CategoryKind(categoryId) {
  if (categoryId === 'print-a3') return 'paper';
  if (categoryId === A3_STICKER_CATEGORY_ID) return 'sticker';
  return null;
}

export const isA3CatalogProduct=product=>product.active!==false&&!product.deletedAt&&product.a3Kind!=='ready';
const compare=(a,b)=>a.localeCompare(b,'id',{numeric:true,sensitivity:'base'});
export function a3Choices(products, displayOrder) {
  const choices = new Map();
  const ranks = Array.isArray(displayOrder) && displayOrder.length
    ? new Map(displayOrder.map((id, index) => [id, index])) : null;
  const choiceRanks = new Map();
  for (const [index, product] of products.entries()) {
    if (!isA3CatalogProduct(product)) continue;
    const family = product.a3Family;
    const value = family ? 'family:' + family : 'product:' + product.id;
    if (!choices.has(value)) choices.set(value, { value, label: family || product.name, product, family: family || null });
    // Keep the same representative product while ranking families by their first visible member.
    if (ranks) {
      const rank = ranks.get(product.id) ?? displayOrder.length + index;
      choiceRanks.set(value, Math.min(choiceRanks.get(value) ?? Infinity, rank));
    }
  }
  return [...choices.values()].sort((a, b) =>
    (ranks ? choiceRanks.get(a.value) - choiceRanks.get(b.value) : 0) || compare(a.label, b.label) || compare(a.value, b.value));
}
export function a3QuickProducts(products){return products.filter(p=>p.a3Popular===true&&isA3CatalogProduct(p)).slice(0,A3_QUICK_LIMIT);}
export function a3QuickCount(products,category,exceptId){return products.filter(p=>p.category===category&&p.id!==exceptId&&!p.deletedAt&&p.a3Kind!=='ready'&&p.a3Popular===true).length;}
