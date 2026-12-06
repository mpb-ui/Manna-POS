const categoryIcons = new Map([
  ['all', 'home'],
  ['print-a3', 'print-a3-plus'],
  ['produk-kertas', 'produk-kertas'],
  ['sticker-a3', 'sticker-a3-plus'],
  ['dokumen', 'dokumen'],
  ['outdoor', 'print-outdoor'],
  ['print-outdoor', 'print-outdoor'],
  ['lf-poster', 'print-indoor'],
  ['print-indoor', 'print-indoor'],
  ['lf-sticker', 'lf-sticker'],
  ['display-banner', 'display-banner'],
  ['merchandise', 'merchandise-stationary'],
  ['atk', 'atk'],
  ['akrilik', 'akrilik'],
  ['stempel', 'stempel'],
  ['print-foto', 'print-foto'],
  ['frame-foto', 'frame-foto'],
  ['tambahan', 'tambahan'],
  // These catalog categories were created with persistent IDs instead of slug keys.
  ['cat-58268fa0-0d6f-438b-9a97-7663abe5b971', 'produk-kertas'],
  ['cat-7ef00d71-21b3-4b99-a8e4-a7cf2a57cc0e', 'dokumen'],
  ['cat-d80cf431-4885-455e-a4c7-85fd11f5fe16', 'frame-foto'],
  ['cat-8882d159-5085-43c6-b296-533f95fdea1f', 'print-foto'],
  ['cat-97eb8de7-9caf-414a-b573-3f423cc2d325', 'tambahan']
]);

export function posCategoryIcon(id, active, paperCategoryId) {
  const icon = id === paperCategoryId ? 'produk-kertas' : categoryIcons.get(id) ?? 'tambahan';
  return `/assets/icons/pos-categories/${icon}-${active ? 'active' : 'inactive'}.svg`;
}
