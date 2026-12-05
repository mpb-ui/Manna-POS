export async function seedProductCards(owner) {
  const catalog = async () => (await owner.ok('/api/data-refresh?view=master&section=catalog')).data;
  const initial = await catalog();
  const category = 'Produk Kertas';
  if (!initial.catalogOptions.categories.includes(category)) {
    await owner.ok('/api/categories/products', 'POST', { name: category });
  }
  const longUnit = 'paket (5 pad) edisi cetak produksi';
  if (!initial.catalogOptions.saleUnits.includes(longUnit)) {
    await owner.ok('/api/catalog-options/saleUnits', 'POST', { label: longUnit });
  }
  const create = (sku, name, price, saleUnit, settings = {}) => owner.ok('/api/products', 'POST', {
    sku: 'QA-POS-CARD-' + sku, name, category, price, saleUnit, productEditorVersion: 1,
    machineIds: ['mach-digital'], ...settings
  });
  const short = await create('SHORT', 'Kartu Nama AP260', 15000, 'pcs', { featured: true });
  const twoLines = await create('TWO', 'Brosur A3 Lipat untuk Informasi Produk', 14500, 'lbr', { featured: true });
  const nominal = await create('NOMINAL',
    'Paket Brosur 1/3 A4 – AP120 Cetak Dua Sisi Edisi Informasi Produk dan Panduan Pelanggan dengan Lipatan Khusus',
    6350000, longUnit, { featured: true, discount: { enabled: true, type: 'nominal', value: 180000 } });
  const percent = await create('PERCENT', 'Buku Nota A4', 10000, 'rim', {
    discount: { enabled: true, type: 'percent', value: 12 }
  });
  const special = await create('SPECIAL', 'Tent Card <A5> & "Edisi Untuk Informasi Produk"', 500, 'lbr');
  const campaignLong = await create('CAMPAIGN', 'Voucher AP310 Edisi Promosi Khusus dengan Nama Sangat Panjang', 2250000, longUnit);
  const { campaign } = await owner.ok('/api/home-campaign');
  await owner.ok('/api/home-campaign', 'PUT', {
    revision: campaign.revision, title: 'Produk Pilihan', subtitle: 'Rekomendasi produk',
    items: [special, campaignLong].map(product => ({ productId: product.id, enabled: true, startingPrice: product.price }))
  });
  const { catalogOptions, products } = await catalog();
  return {
    paperId: catalogOptions.categoryKeys[category], short, twoLines, nominal, percent, special, campaignLong,
    xBanner: products.find(product => product.id === 'display-x-banner'),
    printQuick: products.find(product => product.a3Kind === 'paper' && product.a3Popular),
    stickerQuick: products.find(product => product.a3Kind === 'sticker' && product.a3Popular)
  };
}
