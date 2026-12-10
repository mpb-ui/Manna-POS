import { DTF_LONG_SLEEVE_ID, DTF_SHIRT_PRODUCT } from '../../lib/dtf-catalog.js';
import { DTF_SIZES } from '../../public/dtf-variants.js';

export const shortId = DTF_SHIRT_PRODUCT.id;
export const longId = DTF_LONG_SLEEVE_ID;
export const shirtProducts = [shortId,longId];
export const logoA4 = 'logo-a4';
export const xxlMixed = [
  {color:'Hitam',size:'M',quantity:10},
  {color:'Putih',size:'L',quantity:10},
  {color:'Hitam',size:'XXL',quantity:5}
];
export const regularMixed = [
  {color:'Hitam',size:'S',quantity:3},
  {color:'Hitam',size:'M',quantity:5},
  {color:'Hitam',size:'L',quantity:4},
  {color:'Putih',size:'M',quantity:8},
  {color:'Putih',size:'XL',quantity:5}
];

export function wholesaleTiers(packages) {
  return [[10,24,10_000],[25,49,20_000],[50,null,25_000]].map(([min,max,discount]) => ({
    min, max, prices:Object.fromEntries(packages.map(pack=>[pack.id,pack.price-discount]))
  }));
}

export function shirtLine(productId, shirtVariants, extra = {}) {
  return { productId, dtfPackageId:logoA4, shirtVariants, ...extra };
}

export async function configureDtfWholesaleFixture(owner) {
  const { allProducts } = await owner.ok('/api/bootstrap?view=master');
  const configured = {};
  for (const id of shirtProducts) {
    const product = allProducts.find(row=>row.id===id);
    const packages = product.dtfPackages.map(pack=>({...pack,printCost:5_000}));
    const stockVariants = product.dtfStockVariants.map(({color,size,materialId})=>({color,size,materialId}));
    if (id===shortId) {
      for (const row of product.dtfStockVariants) {
        await owner.ok('/api/inventory/'+row.sku,'PATCH',{change:150,reason:'Saldo fixture DTF'});
      }
    } else {
      for (const [index,color] of ['Hitam','Putih'].entries()) for (const size of DTF_SIZES) {
        const material = await owner.ok('/api/materials','POST',{
          name:`Fixture Lengan Panjang ${color} ${size}`,sku:`DTF-LP-UJI-${index}-${size}`,
          category:'Kaos Polos DTF',unit:'pcs',stockMethod:'UNIT',stockUnit:'pcs',stock:150,cost:23_000
        });
        stockVariants.push({color,size,materialId:material.id});
      }
    }
    configured[id] = await owner.ok('/api/products/'+id+'/dtf-packages','PUT',{
      active:true, packages, stockVariants, wholesaleTiers:wholesaleTiers(packages),
      sizeSurcharges:[{size:'XXL',amount:15_000}],
      shirtCosts:DTF_SIZES.map(size=>({size,amount:size==='XXL'?32_000:23_000}))
    });
  }
  return configured;
}
