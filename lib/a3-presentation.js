import {A3_STICKER_CATEGORY,A3_STICKER_CATEGORY_ID,A3_QUICK_LIMIT,a3CategoryKind,a3QuickCount,isA3CatalogProduct} from '../public/a3-selection.js';
import {categoryKey} from './catalog-settings.js';

export function splitA3Categories(state) {
  if (state.a3CategorySplitVersion === 1) return false;
  const { categories, categoryKeys } = state.catalogOptions;
  const paper = categories.find(label => categoryKeys[label] === 'print-a3');
  let sticker = categories.find(label => categoryKeys[label] === A3_STICKER_CATEGORY_ID)
    ?? categories.find(label => label.toLowerCase() === A3_STICKER_CATEGORY.toLowerCase());
  if (!sticker) {
    sticker = A3_STICKER_CATEGORY;
    categories.splice(paper ? categories.indexOf(paper) + 1 : categories.length, 0, sticker);
  }
  categoryKeys[sticker] = A3_STICKER_CATEGORY_ID;

  const stickerFinishingIds = new Set();
  const paperFinishingIds = new Set();
  for (const product of state.products) {
    if (paper && product.category === paper && product.a3Kind === 'sticker') {
      for (const id of product.finishingIds || []) stickerFinishingIds.add(id);
      product.category = sticker;
    } else if (product.category === paper) {
      for (const id of product.finishingIds || []) paperFinishingIds.add(id);
    }
    if (product.category === sticker) product.a3Kind = 'sticker';
  }
  for (const finishing of state.finishings) {
    const { a3Scope, id } = finishing;
    if (paper && finishing.categories?.includes(paper)) {
      const stickerDefault = a3Scope === undefined && id.startsWith('fin-a3-sticker-');
      // Preserve explicit scopes and the assignments of unscoped legacy products.
      if (a3Scope === 'sticker' || (stickerDefault && !paperFinishingIds.has(id))) {
        finishing.categories = [...new Set(finishing.categories.map(label => label === paper ? sticker : label))];
      } else if (a3Scope === 'both' || stickerDefault || (a3Scope === undefined && stickerFinishingIds.has(id))) {
        if (!finishing.categories.includes(sticker)) finishing.categories.push(sticker);
      }
    }
    delete finishing.a3Scope;
  }
  state.a3CategorySplitVersion = 1;
  return true;
}

export function initializeA3Presentation(state){
  if(state.a3QuickPicksVersion===1)return;
  const products=state.products.filter(p=>a3CategoryKind(categoryKey(state.catalogOptions,p.category))&&p.a3Kind!=='ready');
  // Preserve the former family shortcuts as editable product defaults, once only.
  for(const [kind,families] of [['paper',['Art Paper (AP)','HVS','Bluishwhite']],['sticker',['White Glossy','White Matte','Bontak']]]){
    const rows=products.filter(p=>a3CategoryKind(categoryKey(state.catalogOptions,p.category))===kind);
    if(rows.some(p=>p.a3Popular!==undefined))continue;
    for(const family of families){const choices=rows.filter(p=>isA3CatalogProduct(p)&&p.a3Family===family);const p=choices.find(p=>p.a3PrintMode==='BW'&&p.a3Side==='1S')||choices.find(p=>p.a3Side==='1S')||choices[0];if(p)p.a3Popular=true;}
  }
  for(const p of products){p.a3Popular=p.a3Popular===true;}
  state.a3QuickPicksVersion=1;
}
export function productA3Settings(state,body,current,category){
  const kind=a3CategoryKind(categoryKey(state.catalogOptions,category));
  if(!kind)return {a3Kind:null,a3Popular:false,preserveLegacy:false};
  if(current?.category===category&&current.a3Kind==='ready')return {a3Kind:'ready',a3Popular:false,preserveLegacy:true};
  if(body.a3Popular!==undefined&&typeof body.a3Popular!=='boolean')throw new Error('Pilihan Sering Dipilih tidak valid');
  const popular=body.a3Popular??current?.a3Popular??false;
  if(popular&&a3QuickCount(state.products,category,current?.id)>=A3_QUICK_LIMIT)throw Object.assign(new Error(`Maksimal ${A3_QUICK_LIMIT} produk Sering Dipilih pada kategori ${category}. Nonaktifkan pilihan produk lain terlebih dahulu.`),{status:409,code:'A3_QUICK_LIMIT'});
  return {a3Kind:kind,a3Popular:popular,preserveLegacy:Boolean(current?.category===category&&current.a3Kind===kind&&current.a3Family)};
}
