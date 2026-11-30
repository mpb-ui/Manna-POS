import { A3_STICKER_CATEGORY } from '../public/a3-selection.js';

// Prices and names supplied for the A3+ catalog. Each side is a separate SKU so
// the existing server-side order pricing can remain authoritative.
export const A3_PAPER_FAMILIES = [
  { name: "Akasia", variants: [["Cream", "A3", 10000, 20000], ["White", "A3", 10000, 20000]] },
  { name: "Art Paper (AP)", variants: [["AP 120", "A3", 8000, 15000], ["AP 150", "A3+", 8000, 15000], ["AP 210", "A3+", 9000, 18000], ["AP 230", "A3", 9000, null], ["AP 260", "A3+", 10000, 20000], ["AP 310", "A3+", 15000, 30000]] },
  { name: "BC Manila", variants: [["BC Manila", "A3+", 7000, 14000]] },
  { name: "BC Tik", variants: [["BC Tik", "A3+", 8500, 16000]] },
  { name: "Bluishwhite", variants: [["Bluishwhite", "A3+", 12000, 24000]] },
  { name: "Concorde", variants: [["Cream", "A3", 12000, 24000], ["White", "A3", 12000, 24000]] },
  { name: "Copenhagen", variants: [["Cream", "A3", 10000, 20000], ["White", "A3", 10000, 20000]] },
  { name: "Hammer", variants: [["Cream", "A3", 12000, 24000], ["White", "A3", 12000, 24000]] },
  { name: "HVS", variants: [["HVS", "A3+", 4000, 8000]] },
  { name: "Jasmine", variants: [["Jasmine", "A3", 10000, 20000]] },
  { name: "Java", variants: [["Cream", "A3+", 12000, 24000]] },
  { name: "Kraft", variants: [["Kraft", "A3", 10000, 20000]] },
  { name: "Linen", variants: [["Linen", "A3", 10000, 20000]] }
];

export const A3_STICKERS = [
  ["Bontak", 15000], ["Gold", 20000], ["Hologram", 20000],
  ["Hologram Glitter", 20000], ["Kraft", 17500], ["Metallize", 20000],
  ["Metallize Matte", 20000], ["Tafetta", 18000], ["Transparant", 17500],
  ["White Glossy", 17500], ["White Matte", 17500]
];

const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const stockFamilies = new Set(["Akasia", "Art Paper (AP)", "Concorde", "Copenhagen", "Hammer", "Java"]);
export const A3_PAPER_STOCK = A3_PAPER_FAMILIES.filter((family) => stockFamilies.has(family.name)).flatMap(({ name, variants }) => variants.map(([variant, size]) => {
  const artPaper = name === "Art Paper (AP)";
  const grade = artPaper ? variant.replace(/[^0-9]/g, "") : "";
  return {
    family: name, variant, id: artPaper ? `mat-art${grade}` : `mat-a3-${slug(name)}-${slug(variant)}`,
    sku: artPaper ? `KRT-AP${grade}` : `KRT-${slug(name).toUpperCase()}-${slug(variant).toUpperCase()}`,
    name: artPaper ? `Art Paper ${grade} gsm ${size}` : `${name} ${variant} ${size}`,
    category: "Kertas", unit: "lbr", stock: 0, minStock: 0, cost: 0, supplier: "", active: true
  };
}));
const paperFinishes = (side) => [
  "fin-a3-manual", "fin-a3-diecut", "fin-a3-perforation",
  `fin-a3-lam-gloss-${side === "1S" ? "1" : "2"}`,
  `fin-a3-lam-matte-${side === "1S" ? "1" : "2"}`,
  "fin-a3-laminating-a4", "fin-a3-laminating-a3"
];
const stickerFinishes = ["fin-a3-sticker-diecut", "fin-a3-sticker-kisscut", "fin-a3-sticker-knife8", "fin-a3-sticker-transfer"];

function product({ family, variant, size, side, price, kind, printMode = "" }) {
  // Retain the original HVS IDs as color SKUs so existing orders keep their references.
  const key = slug(`${kind}-${family}-${variant}-${size}-${side || "single"}${printMode === "BW" ? "-bw" : ""}`);
  const materialName = family === "Art Paper (AP)" ? variant.replace("AP ", "AP") :
    variant === family ? family : `${family} ${variant}`;
  const paperStock = kind === "paper" ? A3_PAPER_STOCK.find((item) => item.family === family && item.variant === variant) : null;
  return {
    id: `a3-${key}`, sku: `A3-${key.toUpperCase()}`, name: kind === "sticker"
      ? `Sticker A3+ ${variant}`
      : `${size} ${materialName}${printMode ? ` ${printMode === "BW" ? "Print BW" : "Print Warna"}` : ""} /${side}`,
    category: kind === "sticker" ? A3_STICKER_CATEGORY : "Print A3+", a3Kind: kind, a3Family: family, a3Variant: variant, a3Size: size, a3Side: side, a3PrintMode: printMode,
    price, priceBasis: "unit", unitName: "lembar", unitLabel: "/lembar", saleUnit: "lbr",
    widths: [], materialSources: paperStock ? [{ materialId: paperStock.id, quantity: 1, wastePercent: 0 }] : [], machineIds: ["mach-digital"],
    finishingIds: kind === "sticker" ? stickerFinishes : paperFinishes(side),
    note: "",
    active: true, featured: false, wholesaleEnabled: false, priceTiers: [],
    discount: { enabled: false, type: "percent", value: 0, startsAt: "", endsAt: "" }
  };
}

export const A3_CATALOG_PRODUCTS = [
  ...A3_PAPER_FAMILIES.flatMap(({ name, variants }) => variants.flatMap(([variant, size, one, two]) => [
    product({ family: name, variant, size, side: "1S", price: one, kind: "paper", printMode: name === "HVS" ? "Warna" : "" }),
    ...(two == null ? [] : [product({ family: name, variant, size, side: "2S", price: two, kind: "paper", printMode: name === "HVS" ? "Warna" : "" })])
  ])),
  product({ family: "HVS", variant: "HVS", size: "A3+", side: "1S", price: 1500, kind: "paper", printMode: "BW" }),
  product({ family: "HVS", variant: "HVS", size: "A3+", side: "2S", price: 3000, kind: "paper", printMode: "BW" }),
  ...A3_STICKERS.map(([variant, price]) => product({ family: variant, variant, size: "A3+", side: "", price, kind: "sticker" }))
];
