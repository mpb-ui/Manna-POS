import test from 'node:test';
import assert from 'node:assert/strict';
import {a3Choices,a3QuickProducts,a3QuickCount} from '../public/a3-selection.js';
import {initializeA3Presentation,productA3Settings} from '../lib/a3-presentation.js';
import {Store} from '../lib/store.js';
import {PAPER_PRODUCT_TABS,paperProductTab} from '../public/paper-product-tabs.js';
import {sortProductsByDisplayOrder} from '../public/product-display-order.js';

test('A3 choices group families within a category and omit archived, inactive and ready products',()=>{
 const products=[{id:'legacy1',name:'Art Paper 1',a3Kind:'paper',a3Family:'Art Paper'},{id:'legacy2',name:'Art Paper 2',a3Kind:'paper',a3Family:'Art Paper'},
  {id:'new',name:'Custom Paper',a3Kind:'paper'},{id:'old',name:'Old Paper'},{id:'ready',name:'Brosur',a3Kind:'ready',a3Family:'Brosur'},
  {id:'disabled',name:'Hidden',active:false},{id:'archived',name:'Archived',deletedAt:'2026-11-30'}];
 for(const product of products) Object.assign(product,{category:'Print A3+',a3Popular:true});
 assert.deepEqual(a3Choices(products).map(c=>c.value),['family:Art Paper','product:new','product:old']);
 assert.equal(a3QuickProducts(products).length,4);
 assert.equal(a3QuickCount(products,'Print A3+','new'),4);
 assert.equal(a3QuickCount(products,'Sticker A3+'),0);
});

test('manual A3 order ranks each family once and reorders only the existing four quick picks', () => {
  const products = [
    { id: 'glossy-one', name: 'Glossy 1 Sisi', a3Family: 'Glossy' },
    { id: 'albatros', name: 'Albatros' },
    { id: 'glossy-two', name: 'Glossy 2 Sisi', a3Family: 'Glossy' },
    { id: 'matte', name: 'Matte', a3Family: 'Matte' },
    { id: 'fifth', name: 'Fifth' },
    { id: 'inactive', name: 'Tidak Aktif', a3Family: 'Matte', active: false },
    { id: 'ready', name: 'Brosur', a3Kind: 'ready' },
    { id: 'new', name: 'A Baru', a3Popular: false }
  ].map(product => ({ a3Popular: true, ...product }));
  const order = ['inactive', 'ready', 'fifth', 'glossy-two', 'albatros', 'matte', 'glossy-one'];
  assert.deepEqual(a3Choices(products).map(row => row.value), ['product:new', 'product:albatros', 'product:fifth', 'family:Glossy', 'family:Matte']);
  const ranked = a3Choices(products, order);
  assert.deepEqual(ranked.map(row => row.value), ['product:fifth', 'family:Glossy', 'product:albatros', 'family:Matte', 'product:new']);
  assert.strictEqual(ranked[1].product, products[0]);
  const quick = a3QuickProducts(products);
  assert.deepEqual(quick.map(row => row.id), ['glossy-one', 'albatros', 'glossy-two', 'matte']);
  assert.deepEqual(sortProductsByDisplayOrder(quick, order).map(row => row.id), ['glossy-two', 'albatros', 'matte', 'glossy-one']);
});
test('editable shortcut defaults initialize once and leave prices, old classification, orders and stock untouched',async()=>{
 const store=new Store();const state=await store.read();delete state.a3QuickPicksVersion;for(const p of state.products)delete p.a3Popular;const prior=structuredClone(state);initializeA3Presentation(state);
 for(const key of ['orders','inventory','stockMovements'])assert.deepEqual(state[key],prior[key]);
 for (const category of ['Print A3+', 'Sticker A3+']) assert.equal(a3QuickProducts(state.products.filter(p=>p.category===category)).length,3);
 for(const p of state.products)if(p.a3Popular)p.a3Popular=false;
 const after=structuredClone(state);initializeA3Presentation(state);assert.deepEqual(state,after);
 const old=state.products.find(p=>p.id==='business-card');assert.equal(old.a3Kind,prior.products.find(p=>p.id==='business-card').a3Kind);
});
test('A3 settings follow renamed categories, reject a fifth pick and retain legacy families in place',()=>{
 const state={catalogOptions:{categoryKeys:{'Cetak A3':'print-a3','Cetak Sticker':'sticker-a3',Merchandise:'merchandise'}},products:Array.from({length:4},(_,i)=>({id:String(i),category:'Cetak A3',a3Kind:'paper',a3Popular:true}))};
 assert.throws(()=>productA3Settings(state,{a3Popular:true},null,'Cetak A3'),error=>error.code==='A3_QUICK_LIMIT');
 assert.equal(productA3Settings(state,{a3Popular:false},null,'Cetak A3').a3Popular,false);
 assert.equal(productA3Settings(state,{a3Popular:true},null,'Cetak Sticker').a3Kind,'sticker');
 assert.equal(productA3Settings(state,{a3Popular:true},state.products[0],'Cetak A3').a3Popular,true);
 assert.equal(productA3Settings(state,{},state.products[0],'Merchandise').a3Popular,false);
 const old={id:'paper',category:'Cetak A3',a3Kind:'paper',a3Family:'HVS'};
 assert.equal(productA3Settings(state,{},old,'Cetak Sticker').preserveLegacy,false);
 assert.equal(productA3Settings(state,{},old,'Cetak A3').preserveLegacy,true);
 assert.equal(productA3Settings(state,{}, {...old,a3Kind:'ready'},'Cetak A3').a3Kind,'ready');
});

test('the catalog split reuses the existing sticker category and migrates legacy finishing without changing orders', async () => {
 const store = new Store();
 const state = await store.read();
 delete state.a3CategorySplitVersion;
 const paper = 'Print A3+';
 const sticker = 'Sticker A3+';
 state.catalogOptions.categories = state.catalogOptions.categories.filter(label => label !== sticker);
 state.catalogOptions.categories.push(sticker);
 state.catalogOptions.categoryKeys[sticker] = 'cat-owner-created';
 const categoryOrder = [...state.catalogOptions.categories];
 const bontak = state.products.find(p => p.a3Family === 'Bontak');
 const legacySticker = state.products.find(p => p.a3Family === 'White Glossy' && p.a3Kind === 'sticker');
 const concorde = state.products.find(p => p.a3Family === 'Concorde' && p.a3Side === '1S');
 const ready = state.products.find(p => p.a3Kind === 'ready');
 for (const product of state.products.filter(p => p.category === sticker && p.id !== bontak.id)) product.category = paper;
 bontak.a3Kind = null;
 Object.assign(legacySticker, { price: 17000, sheetCalculatorEnabled: false });
 const addFinishing = (id, a3Scope, categories = [paper]) => {
   state.finishings.push({ id, name: id, categories, a3Scope, price: 8000, rule: 'free', active: true });
   return id;
 };
 for (const finish of state.finishings.filter(item => item.id.startsWith('fin-a3-sticker-'))) finish.categories = [paper];
 const onlySticker = addFinishing('cut-sticker-only', 'sticker', [paper, 'ATK']);
 const onlyPaper = addFinishing('cut-paper-only', 'paper');
 const both = addFinishing('cut-shared', 'both');
 const assigned = addFinishing('cut-assigned', undefined);
 const unassigned = addFinishing('cut-unassigned', undefined);
 const moved = addFinishing('cut-already-moved', 'paper', [sticker]);
 legacySticker.finishingIds.push(onlySticker, both, assigned, onlyPaper);
 concorde.finishingIds.push(onlyPaper, both);
 bontak.finishingIds.push(moved);
 state.orders.push({ id: 'historic', status: 'DIAMBIL', items: [{ productId: legacySticker.id, category: paper, reportCategory: paper }], total: 17000 });
 store.memory = state;
 const before = await store.read();
 await store.mutate(() => {});
 const saved = await store.read();
 assert.deepEqual(saved.catalogOptions.categories, categoryOrder);
 assert.equal(saved.catalogOptions.categoryKeys[sticker], 'sticker-a3');
 assert.equal(saved.a3CategorySplitVersion, 1);
 const categoryOf = id => saved.finishings.find(finish => finish.id === id).categories;
 for (const [id, categories] of [[onlySticker, [sticker, 'ATK']], [onlyPaper, [paper]], [both, [paper, sticker]],
   [assigned, [paper, sticker]], [unassigned, [paper]], [moved, [sticker]], ['fin-a3-sticker-diecut', [sticker]]]) {
   assert.deepEqual(categoryOf(id), categories);
 }
 assert.ok(saved.finishings.every(finish => !Object.hasOwn(finish, 'a3Scope')));
 const product = id => saved.products.find(p => p.id === id);
 assert.equal(product(bontak.id).a3Kind, 'sticker');
 assert.ok(product(bontak.id).finishing.some(finish => finish.id === moved));
 assert.deepEqual(product(legacySticker.id).finishingIds, legacySticker.finishingIds);
 assert.deepEqual(product(legacySticker.id).finishing.map(finish => finish.id), legacySticker.finishingIds.filter(id => id !== onlyPaper));
 assert.equal(product(legacySticker.id).category, sticker);
 assert.equal(product(legacySticker.id).sku, legacySticker.sku);
 assert.equal(product(legacySticker.id).price, 17000);
 assert.equal(product(legacySticker.id).sheetCalculatorEnabled, false);
 assert.equal(product(ready.id).a3Kind, 'ready');
 assert.deepEqual(saved.orders, before.orders);
 assert.equal(saved.orders[0].items[0].reportCategory, paper);
 assert.deepEqual(saved.inventory, before.inventory);
 assert.deepEqual(saved.finishings, before.finishings);
});


test('legacy Produk Kertas metadata still resolves the original tab during migration',()=>{
 const category='Produk Kertas';
 assert.deepEqual(PAPER_PRODUCT_TABS.map(([,label])=>label),['Kartu Nama','Brosur','Buku Nota','Tent Card','Map Folder','Voucher']);
 for(const [name, tab] of [
   ['Kartu Nama AP260','kartu-nama'],['[RIM] Brosur A3','brosur'],['PAKET Brosur A3','brosur'],
   ['Nota 2 Ply','nota'],['[RIM] Buku Nota 1/2 Folio 1PLY','nota'],
   ['[3Pcs] Tent Card A6','tent-card'],['[5 Pcs] Map Folder A4','map-folder'],['Voucher Pad AP150','voucher'],
   ['[5 PAD] Karcis Pad HVS/BW',null],['Brosurlain',null]
 ]) assert.equal(paperProductTab({category,name}),tab);
 assert.equal(paperProductTab({category,name:'Brosur A3',paperProductTab:'voucher'}),'voucher');
 assert.equal(paperProductTab({category:'Print A3+',name:'Voucher Pad AP150'}),null);
});
