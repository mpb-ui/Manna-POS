import { internalBarcodePrefix, retailBarcodeFormat } from "./pos-barcode-rules.js";

export const labelPresets = {
  standard: { width: 40, height: 30 },
  compact: { width: 35, height: 13.5 }
};
export const barcodePapers = { a4: [210, 297], a3plus: [329, 483] };
export const paperMargin = 8;
export const labelGap = 2;
export const labelLimit = 2000;

const quietModules = 12;
const horizontalPadding = 2.2;
const maxPitch = 0.33;
const code128Pitch = 0.254;
const retailPitch = 0.264;
// Candidate for opt-in tests of registered Manna codes. Validate on the target printer and scanner.
const trialPitch = 0.22;
const retailHeights = { EAN13: 70, EAN8: 56, UPC: 70 };
const epsilon = 1e-8;
const mm = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
const nextTenth = size => mm.format(Math.ceil((size - epsilon) * 10) / 10);
const pxToMm = 25.4 / 96;
const nameFont = { size: 6.4, weight: 700, family: "Arial, sans-serif" };
const textFont = { size: 5.8, weight: 400, family: "Arial, sans-serif" };
const priceFont = { ...textFont, weight: 700 };
const codeFont = { size: 5.5, weight: 400, family: '"Courier New", monospace' };

export function readLabelDimension(value) {
  const text = value.trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(text)) return NaN;
  const size = Number(text.replace(",", "."));
  return Number.isFinite(size) && size > 0 ? size : NaN;
}

export function barcodeSheetCapacity(paper, width, height) {
  const [paperWidth, paperHeight] = barcodePapers[paper];
  const innerWidth = paperWidth - 2 * paperMargin;
  const innerHeight = paperHeight - 2 * paperMargin;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("Masukkan lebar dan tinggi label lebih dari 0 mm. Gunakan koma atau titik untuk desimal.");
  }
  if (width > innerWidth || height > innerHeight) {
    throw new Error("Ukuran label melebihi area cetak " + innerWidth + " × " + innerHeight + " mm pada kertas ini.");
  }
  // Work in micrometres so 0.1 mm steps at an exact fit do not lose a column or a row.
  const fit = (space, cell) => Math.floor((space + labelGap) * 1000 / (Math.round(cell * 1000) + labelGap * 1000));
  const columns = fit(innerWidth, width), rows = fit(innerHeight, height);
  return { columns, rows, capacity: columns * rows };
}

export function measureBarcodeSymbol(JsBarcode, code) {
  const options = {
    format: retailBarcodeFormat(code), width: 1, displayValue: false, margin: 0,
    marginLeft: quietModules, marginRight: quietModules, background: "#fff", lineColor: "#000", height: 0
  };
  const encoded = {};
  JsBarcode(encoded, code, options);
  const modules = encoded.encodings.reduce((sum, group) => sum + group.data.length, 2 * quietModules);
  const guard = Math.max(...encoded.encodings.map(group => group.options.height));
  return { options, modules, guard };
}

export function createLabelTextMeasure(canvas) {
  const cache = new Map();
  return (text, font) => {
    const css = font.weight + " " + font.size + "pt " + font.family;
    const key = css + "\n" + text;
    if (!cache.has(key)) {
      canvas.font = css;
      const m = canvas.measureText(text);
      const width = Math.max(m.width + Math.max(0, m.actualBoundingBoxLeft || 0), m.actualBoundingBoxRight || 0);
      const height = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
      cache.set(key, { width: width * pxToMm, height: height * pxToMm });
    }
    return cache.get(key);
  };
}

const normalize = text => (text.normalize("NFKC").toLocaleLowerCase("id").match(/[\p{L}\p{N}]+/gu) || []).join(" ");

export function distinctBarcodeVariant(name, variant = "") {
  const nameWords = " " + normalize(name) + " ";
  return variant.split(" · ").map(part => part.trim()).filter(part =>
    part && (!normalize(part) || !nameWords.includes(" " + normalize(part) + " "))
  ).join(" · ");
}

function wrapText(text, fits) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    // Keep full names, including a long uninterrupted word or model number.
    for (const char of word) {
      if (!fits(char)) throw new Error("Nama produk atau informasi varian tidak muat. Perbesar lebar label.");
      if (!fits(line + char)) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function textBlock(text, font, lineHeight, width, measure, compactName = false) {
  const metrics = measure(text, font);
  if (compactName && (metrics.width > width || metrics.height > lineHeight)) {
    const smaller = { ...font, size: 6 };
    const smallMetrics = measure(text, smaller);
    if (smallMetrics.width <= width && (metrics.width > width || smallMetrics.height < metrics.height)) {
      return { lines: [text], size: smaller.size, lineHeight: Math.max(lineHeight, smallMetrics.height) };
    }
  }
  if (metrics.width <= width) {
    return { lines: [text], size: font.size, lineHeight: Math.max(lineHeight, metrics.height) };
  }
  const lines = wrapText(text, value => measure(value, font).width <= width);
  return { lines, size: font.size, lineHeight: Math.max(lineHeight, ...lines.map(line => measure(line, font).height)) };
}

export function planRetailLabel(row, entry, symbol, size, price, measure) {
  const { preset, width, height } = size;
  const adaptive = preset !== "standard";
  const format = symbol.options.format;
  const retailHeight = retailHeights[format];
  const eligible = format === "CODE128" && entry.kind === "INTERNAL" && internalBarcodePrefix.test(entry.code);
  if (preset === "compact" && !eligible) {
    throw new Error("Barcode " + format + " ini membutuhkan label lebih besar. Pilih Standard atau Custom.");
  }

  const availableWidth = width - horizontalPadding;
  // The existing Standard border can occupy one CSS pixel per side at print scale.
  const textWidth = Math.min(availableWidth, adaptive ? availableWidth : width - 2 - 2 * pxToMm);
  const minimumPitch = retailHeight ? retailPitch : (eligible && adaptive) ? trialPitch : code128Pitch;
  const widthNeeded = horizontalPadding + symbol.modules * minimumPitch;
  if (width + epsilon < widthNeeded) {
    throw new Error("Perbesar label menjadi minimal " + nextTenth(widthNeeded) + " mm agar lebar modul dan area kosong barcode mencukupi.");
  }
  if (measure(entry.code, codeFont).width > textWidth) {
    throw new Error("Perbesar lebar label agar nomor barcode tampil lengkap.");
  }
  const name = textBlock(row.name.trim().replace(/\s+/g, " "), nameFont, adaptive ? 2.2 : 2.47, textWidth, measure, adaptive);
  const variantText = distinctBarcodeVariant(row.name, row.variant);
  const variant = variantText ? textBlock(variantText, textFont, 2.22, textWidth, measure) : null;
  const priceWidth = adaptive ? textWidth : textWidth - 1 - measure("Manna Print", priceFont).width;
  if (price && measure(price, priceFont).width > priceWidth) {
    throw new Error("Perbesar lebar label untuk menampilkan harga jual.");
  }

  const codeLine = Math.max(adaptive ? 2.05 : 2.22, measure(entry.code, codeFont).height);
  const priceLine = price ? Math.max(2.22, measure(price, priceFont).height) : 0;
  const variantSpace = variant ? variant.lines.length * variant.lineHeight : 0;
  const textHeight = name.lines.length * name.lineHeight + variantSpace + codeLine;
  const reservedHeight = adaptive
    ? 4 + textHeight + priceLine + 0.1 * (2 + Number(Boolean(variant)) + Number(Boolean(price)))
    : (variant ? 11.2 : 8.8) + textHeight - (variant ? 6.91 : 4.69) + Math.max(0, priceLine - 2.22);
  const availableHeight = height - reservedHeight;
  const relaxed = eligible && adaptive && (preset === "compact" || availableHeight < 8 || availableWidth / symbol.modules < code128Pitch);
  const minBarHeight = retailHeight ? retailHeight * retailPitch : relaxed ? 5 : 8;
  const pitch = Math.min(maxPitch, availableWidth / symbol.modules, retailHeight ? availableHeight / retailHeight : Infinity);
  const barHeight = preset === "compact" ? 5 : Math.min(16, availableHeight);
  const codeHeightUnits = barHeight / pitch;
  const heightUnits = retailHeight ?? (adaptive ? codeHeightUnits : Math.floor(codeHeightUnits));
  if (availableHeight + epsilon < minBarHeight || heightUnits * pitch + epsilon < minBarHeight) {
    const requiredHeight = nextTenth(reservedHeight + (adaptive || retailHeight ? minBarHeight : Math.ceil(8 / pitch) * pitch));
    const resolution = " Gunakan tinggi minimal " + requiredHeight + " mm pada lebar ini.";
    if (price) throw new Error("Perbesar tinggi label untuk menampilkan harga jual." + resolution);
    if (variant || name.lines.length > 1) {
      throw new Error("Nama produk atau informasi varian tidak muat pada ukuran label yang dipilih." + resolution);
    }
    throw new Error("Perbesar label agar tinggi garis barcode mencukupi." + resolution);
  }

  return {
    adaptive, relaxed, name, variant, price, priceLine, codeLine, code: entry.code,
    // JsBarcode adds the guard bars to the supplied height for EAN/UPC.
    bars: { width: symbol.modules * pitch, height: heightUnits * pitch, units: heightUnits - symbol.guard }
  };
}
