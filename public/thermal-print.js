// Fonts and the supplied logo must finish loading before Chrome opens print.
export async function prepareThermalPrint(element, fonts = document.fonts) {
  const sample = 'Manna 0123456789 Rp × ² — ≈';
  const faces = [500, 600, 700].map(weight => `${weight} 12px "Roboto Mono"`);
  const loaded = await Promise.all(faces.map(face => fonts.load(face, sample)));
  await fonts.ready;
  if (loaded.some(fonts => !fonts.length) || !faces.every(face => fonts.check(face, sample))) throw new Error('Font struk belum berhasil dimuat. Silakan coba cetak kembali.');
  await Promise.all([...element.querySelectorAll('img')].map(async img => {
    await img.decode();
    if (!img.naturalWidth) throw new Error('Logo struk belum berhasil dimuat. Silakan coba cetak kembali.');
  }));
}
