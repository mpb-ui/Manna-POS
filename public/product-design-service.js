import { isQuickSale } from './product-kind.js';

export function supportsDesignService(product) {
  return Boolean(product && !isQuickSale(product) && !product.dtfShirt &&
    !product.templateProduct && product.a3Kind !== 'ready');
}

export function designServiceAvailable(product) {
  return supportsDesignService(product) && product.designServiceEnabled !== false;
}

export function designServiceIssue(product, serviceId) {
  return serviceId && serviceId !== 'READY' && !designServiceAvailable(product)
    ? `Jasa design untuk ${product.name} sudah tidak tersedia. Tinjau item pesanan sebelum melanjutkan.`
    : '';
}
