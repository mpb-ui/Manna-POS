import { STICKER_A3_CALCULATOR } from '../../public/sticker-a3-calculator.js';

const merchandise = (productName, quantity, unitPrice, unitName = 'pcs') => ({
  productName, quantity, unitName, priceBasis: 'unit', unitPrice,
  baseTotal: unitPrice * quantity, subtotal: unitPrice * quantity
});

// Shared synthetic order for browser output, Helper output and snapshot tests.
export function mixedThermalOrder() {
  return {
    id: 'thermal-qa', code: 'INV-120626-UJI', createdAt: '2026-12-06T01:00:00Z', deadline: '2026-12-08T03:00:00Z',
    customerName: 'Pelanggan Uji Thermal', phone: '9364', createdByName: 'Kasir Uji', printRole: 'OWNER',
    confirmed: true, paymentConfirmed: true, status: 'ANTRIAN_LAYOUT', grossTotal: 1_246_000,
    invoiceDiscount: { amount: 46_000 }, total: 1_200_000, paidAmount: 0, payments: [],
    items: [
      {
        ...merchandise('Print A3+ AP150', 10, 6_000, 'Lembar'),
        finishing: [{ name: 'Laminating A3', rule: 'sheet', quantitySource: 'product', units: 10, unitPrice: 5_000, subtotal: 50_000 }], finishingTotal: 50_000,
        fileService: { id: 'DESIGN_A', name: 'Biaya Design A', quantity: 1, price: 25_000 }, fileServiceTotal: 25_000, subtotal: 135_000
      },
      {
        productName: 'FL 280 Glossy', priceBasis: 'sqm', saleUnit: 'm²', unitName: 'Lembar', quantity: 2, unitPrice: 30_000,
        width: 3.2, billedLength: 2, imageWidthCm: 300, imageLengthCm: 200, allowanceCm: 5, finalImageWidthCm: 310, finalImageLengthCm: 210,
        baseTotal: 360_000, subtotal: 386_000, finishingTotal: 26_000,
        finishing: [
          { name: 'Potong Pas Gambar', units: 2, subtotal: 0 },
          { name: 'Mata Ayam', rule: 'point', quantitySource: 'manual', units: 12, unitPrice: 500, subtotal: 6_000 },
          { name: 'Seaming Lem', rule: 'length', quantitySource: 'manual', units: 8, unitPrice: 2_500, subtotal: 20_000 }
        ]
      },
      {
        ...merchandise('Sticker A3+ White Matte', 5, 13_000, 'Lembar'), subtotal: 85_000, finishingTotal: 20_000,
        finishing: [{ name: 'Kisscut', rule: 'sheet', quantitySource: 'product', units: 5, unitPrice: 4_000, subtotal: 20_000 }],
        sheetCalculation: { calculator: STICKER_A3_CALCULATOR, widthCm: 5, lengthCm: 5, capacity: 52, gapMm: 3 },
        productionNote: 'Jangan potong tepi putih.'
      },
      merchandise('Mug Custom', 3, 40_000), merchandise('Akrilik A4 Portrait', 2, 85_000), merchandise('Map Plastik A4', 10, 5_000),
      { ...merchandise('X-Banner 60 × 160', 2, 150_000, 'unit'), sizeVariantLabel: '60 × 160 cm' }
    ]
  };
}
