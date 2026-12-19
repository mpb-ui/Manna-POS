import assert from 'node:assert/strict';

// Cloned merchandise must own a distinct inventory identity, not inherit
// the source productId while changing only its SKU.
export function cloneFixtureRetail(pen, penStock, suffix) {
  const id = 'perf-product-' + suffix, sku = 'PERF-PRD-' + suffix;
  const product = { ...pen, id, sku, retailStockSku: sku, name: 'Produk Simulasi Alat Tulis ' + suffix, barcode: '', active: true, featured: false };
  return { product, inventory: { ...penStock, productId: id, sku, productName: product.name } };
}

export function assertFixtureStockLinks(state) {
  const bySku = new Map(), byProduct = new Map();
  for (const row of state.inventory) {
    assert.ok(row.sku && !bySku.has(row.sku), 'Duplicate or missing synthetic inventory SKU');
    bySku.set(row.sku, row);
    if (row.productId) {
      assert.ok(!byProduct.has(row.productId), 'Duplicate synthetic inventory productId');
      byProduct.set(row.productId, row);
    }
  }
  for (const product of state.products.filter(p => p.retailStockSku)) {
    assert.equal(bySku.get(product.retailStockSku)?.productId, product.id, 'Synthetic retail SKU/product linkage mismatch');
    assert.equal(byProduct.get(product.id)?.sku, product.retailStockSku, 'Synthetic retail product/SKU linkage mismatch');
  }
}
