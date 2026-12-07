import { ALBATROS_CALCULATION_VERSION } from '../../public/albatros-sizing.js';
import { mixedThermalOrder } from './thermal-receipt-fixture.js';

export const earlyDeadline = '2026-12-07T02:00:00Z';
export const lateDeadline = '2026-12-07T06:00:00Z';

export function mixedWorkOrder() {
  const order = mixedThermalOrder();
  const [paper, outdoor, sticker, mug, acrylic, retail, banner] = order.items;
  return {
    ...order, code: 'INV-120626-SPK', customerName: 'Bajo Creative', phone: '082123456789',
    createdAt: '2026-12-06T02:30:00Z', deadline: earlyDeadline,
    items: [
      { ...paper, category: 'Print A3+', needsProduction: true, deadline: earlyDeadline,
        materialVariantLabel: 'AP150', sizeVariantLabel: 'A3+', subVariantLabel: 'Cetak 1 Sisi',
        finishing: [...paper.finishing, { name: 'Potong Pas Gambar', units: 10 }],
        productionNote: 'Jangan potong tepi putih.\nSimpan di meja finishing.' },
      { ...outdoor, category: 'Outdoor', needsProduction: true, deadline: lateDeadline,
        finishing: outdoor.finishing.map(finish => finish.rule === 'length' ? { ...finish, note: 'Lem sisi atas' } : finish),
        productionNote: 'Mata ayam di setiap sudut.' },
      { ...sticker, category: 'Sticker A3+', needsProduction: true, deadline: lateDeadline,
        productName: 'Sticker A3+ White Matte Edisi Festival Flores untuk Label Produk', productionNote: '' },
      { ...mug, category: 'Merchandise', needsProduction: true, deadline: null },
      { ...banner, category: 'Display & Banner', needsProduction: true, deadline: lateDeadline, materialVariantLabel: 'PVC' },
      { productName: 'LF Sticker White Matte', priceBasis: 'sqm', saleUnit: 'm²', quantity: 2,
        imageWidthCm: 80, imageLengthCm: 120, deadline: lateDeadline, category: 'LF Sticker',
        rollPlacement: { version: ALBATROS_CALCULATION_VERSION, acrossCm: 80, alongCm: 120, nominalWidth: 1.05, capacityCm: 105 },
        finishing: [{ name: 'Kisscut LF', rule: 'area', quantitySource: 'size', units: 1.92 }] },
      { productName: 'Sablon Kaos Lengan Panjang', quantity: 5, unitName: 'Kaos', priceBasis: 'unit', category: 'DTF',
        deadline: lateDeadline, dtfPackageLabel: 'Paket Depan Belakang', shirtVariants: [
          { color: 'Hitam', size: 'M', quantity: 2 }, { color: 'Putih', size: 'XL', quantity: 3 }
        ] },
      { productName: 'Print A3+ Concorde', quantity: 1000, unitName: 'Lembar', priceBasis: 'unit', category: 'Print A3+',
        materialVariantLabel: 'Cream', sizeVariantLabel: 'A3+', needsProduction: true },
      { ...acrylic, category: 'Akrilik', productKind: 'MERCHANDISE', stockTiming: 'SALE', needsProduction: false, deadline: lateDeadline },
      { ...retail, category: 'ATK', deadline: lateDeadline }
    ]
  };
}
