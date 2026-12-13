import { releaseAvailable, releaseConfiguration, releaseIdentity } from './release-runtime.js';
import { projectReportOrder } from './reports.js';
import { splitEventChannel } from './split-realtime.js';
import { assertStorageLayout, inSplitSnapshot, readSplitMutation, splitCustomerScope, splitDatedRecords, splitCore, splitCorePatch,
  splitHasLegacyInvoices, splitMetadata, splitOrder, splitPosOrders, splitReadBoard, splitReadState,
  splitRecords, splitReportOrders, splitRepeatOrders, splitShirtOrders, storageMode, writeSplitRecords } from './split-storage.js';
import { catalogNormalizationKeys, readLedgerForCustomers, projectBoardProjection, readMasterState, readOperationalWriteState } from './operational-state.js';
import { measurePerformance, startPerformance } from './performance-profile.js';
import { PosSnapshotCache, readPosVersion, readProjectedPosState, readProjectedPosUsers, selectPosState, posSnapshot, snapshotKeys } from './pos-state.js';
import { advanceMemoryRevisions, assertEditableVersion, ensureDataRevisionStorage, initDataRevisions, newDataRevisions, writeDataRevisions, writeOperationalChanges, writePatchWithRevisions } from './data-revisions.js';
import {initializeA3Presentation,splitA3Categories} from './a3-presentation.js';
import { A3_STICKER_CATEGORY } from '../public/a3-selection.js';
import {checkMutationActor,requestContext} from './request-context.js';
import { assertStockWritable, initialTestingBalances, tagInventoryMovements } from './inventory-cycle.js';
import { ACTUAL_STOCK_SETUP, inventoryRowKey } from '../public/inventory-cycle.js';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { readStartupState } from './jsonb-sections.js';
import {databaseConfig} from './database-config.js';
import { DEFAULT_VARIANT_TYPES, DEFAULT_OPTION_TYPES } from '../public/product-variants.js';
import { initializeFinishingTypes } from '../public/finishing-types.js';
import { SALE_UNIT_PRICING_VERSION, saleUnitProduct, normalizeSaleUnitOptions } from '../public/sale-units.js';
import { migrateSaleUnitPricing } from './sale-unit-migration.js';
import { customerRoots, migrateCustomerDirectory, CUSTOMER_DIRECTORY_VERSION } from './customer-directory.js';
import { initializeGoodsReturns } from "./goods-returns.js";
import { migrateCancellationAccess, migrateGoodsReturnAccess, publicUser, repairCancellationAccess } from "./access.js";
import { migrateInvoiceNumbers, INVOICE_NUMBER_VERSION } from "./invoice-numbers.js";
import { initializeCustomers, CUSTOMER_SCHEMA_VERSION } from './customer-deposits.js';
import { migrateCustomerAccess } from './access.js';
import { OUTDOOR_CAPACITIES } from "../public/outdoor-sizing.js";
import { initializeAssets } from "./assets.js";
import { initializePayroll } from "./payroll.js";
import pg from "pg";
import { initializeCatalogSettings } from "./catalog-settings.js";
import { migratePaperDisplayOrder, PAPER_DISPLAY_ORDER_VERSION } from './product-display-order.js';
import { initializeSheetCalculator } from "./sheet-calculator.js";
import { initializeItemWorkflow, PRODUCTION_STATUSES } from "../public/item-workflow.js";
import { migrateOrderHistoryAccess } from "./access.js";
import { A3_CATALOG_PRODUCTS, A3_PAPER_STOCK } from "./a3-catalog.js";
import { A3_READY_FINISHINGS, A3_READY_PRODUCTS } from "./a3-ready-catalog.js";
import { ATK_RETAIL_PRODUCTS } from "./atk-catalog.js";
import { initializeStockState, STOCK_SCHEMA_VERSION, migratePrintStock, PRINT_STOCK_VERSION } from "./physical-stock.js";
import { initializePosBarcodes } from "./pos-barcode-store.js";
import { STOCK_SCAN_BARCODE_VERSION, stockScanCode, stockScanEntity, syncStockScanBarcodes, validateStockScanBarcodes } from "./stock-scan-barcodes.js";
import { shirtReservations } from "./dtf-stock.js";
import { initializeLfRolls, LF_ROLL_VERSION } from "./lf-rolls.js";
import { DIRECT_PRODUCTS } from "./direct-catalog.js";
import { DTF_SHIRT_MATERIALS, DTF_SHIRT_PRODUCT, migrateDtfMerchandise, DTF_MERCHANDISE_VERSION, migrateDtfLongSleeve, DTF_LONG_SLEEVE_VERSION } from "./dtf-catalog.js";
import { usableDtfMaterial } from "../public/dtf-variants.js";

const { Pool } = pg;

// Increment when a release needs to persist new syncCatalog normalization at startup.
export const STARTUP_NORMALIZATION_VERSION = 1;
const initVersions = {
  stockSchemaVersion: STOCK_SCHEMA_VERSION,
  lfRollWidthVersion: LF_ROLL_VERSION,
  customerSchemaVersion: CUSTOMER_SCHEMA_VERSION,
  customerDirectoryVersion: CUSTOMER_DIRECTORY_VERSION,
  invoiceNumberVersion: INVOICE_NUMBER_VERSION,
  printStockVersion: PRINT_STOCK_VERSION,
  dtfMerchandiseVersion: DTF_MERCHANDISE_VERSION,
  saleUnitPricingVersion: SALE_UNIT_PRICING_VERSION,
  dtfLongSleeveVersion: DTF_LONG_SLEEVE_VERSION,
  paperDisplayOrderVersion: PAPER_DISPLAY_ORDER_VERSION,
};
export const splitStartupVersions = { ...initVersions, startupNormalizationVersion: STARTUP_NORMALIZATION_VERSION,
  catalogVersion: 17 };
const initKeys = [...Object.keys(initVersions), 'products', 'materials', 'employees', 'users',
  'stockScanBarcodes', 'posBarcodeRegistry', 'cancellationAccessVersion', 'cancellationAccessRepairVersion'];
const operationalKeys = [...new Set([...catalogNormalizationKeys, ...Object.keys(initVersions),
  'employees', 'stockScanBarcodes', 'nextGoodsReturnNumber'])];
const historyKeys = new Set(['orders', 'stockMovements', 'activities', 'auditLogs']);
const legacyInvoiceSql = `jsonb_path_exists(data, '$.orders[*].code ? (@ like_regex "^MP-[0-9]{8}-[0-9]+$")')`;
const projectOrderKeys = ['startupNormalizationVersion', 'invoiceNumberVersion', 'stockSchemaVersion',
  'users', 'pics', 'catalogOptions', 'products', 'inventory', 'materials'];

function comparisonValue(key, value) {
  if (!historyKeys.has(key) || !Array.isArray(value) || value.length < 256) return JSON.stringify(value);
  // Compare large JSON arrays without retaining their serialized before-images.
  // Revision classification only needs parsed before-images for other sections.
  const digest = createHash('sha256');
  for (const entry of value) digest.update(JSON.stringify(entry) ?? 'null').update(',');
  return digest.digest('hex');
}

function startupReady(state) {
  return state.startupNormalizationVersion === STARTUP_NORMALIZATION_VERSION &&
    Array.isArray(state.users) && state.users.length > 0;
}

const stockScanStaffSql = `((
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', employee->'id', 'name', employee->'name', 'code', employee->'code',
    'active', employee->'active', 'deletedAt', employee->'deletedAt', 'archivedAt', employee->'archivedAt',
    'barcode', data->'stockScanBarcodes'->'byEntity'->('staff:' || (employee->>'id'))
  )), '[]'::jsonb)
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(data->'employees') = 'array' THEN data->'employees' ELSE '[]'::jsonb END
  ) AS employee
) || (
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', account->'id', 'name', account->'name', 'role', account->'role',
    'active', account->'active', 'deletedAt', account->'deletedAt', 'archivedAt', account->'archivedAt',
    'barcode', data->'stockScanBarcodes'->'byEntity'->('owner:' || (account->>'id'))
  )), '[]'::jsonb)
  FROM jsonb_path_query(data, '$.users[*] ? (@.role == "OWNER")') AS account
))`;

const stockScanDtfOrdersSql = `(
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', order_row->'id', 'status', order_row->'status', 'paymentConfirmed', order_row->'paymentConfirmed',
    'cancelledAt', order_row->'cancelledAt', 'canceledAt', order_row->'canceledAt',
    'cancelled', order_row->'cancelled', 'canceled', order_row->'canceled', 'items', lines
  )), '[]'::jsonb)
  FROM jsonb_array_elements(data->'orders') AS order_row
  CROSS JOIN LATERAL jsonb_path_query_array(order_row,
    '$.items[*] ? (@.productId == $legacy || (@.dtfPackageId.type() == "string" && @.dtfPackageId != ""))',
    jsonb_build_object('legacy', $1::text)) AS lines
  WHERE order_row->>'paymentConfirmed' = 'true' AND order_row->>'stockCommitted' IS DISTINCT FROM 'true'
    AND lines <> '[]'::jsonb
)`;

export function stockScanStaffRows(state) {
  const staff = (state.employees || []).map(({ id, name, code, active, deletedAt, archivedAt }) => ({
    id, name, code, active, deletedAt, archivedAt, barcode: stockScanCode(state, "staff", id)
  }));
  for (const { id, name, role, active, deletedAt, archivedAt } of state.users || []) {
    if (role === "OWNER") staff.push({ id, name, role, active, deletedAt, archivedAt, barcode: stockScanCode(state, "owner", id) });
  }
  return staff;
}

export const DEFAULT_CATALOG_OPTIONS = {
  categories: ["Outdoor", "Print A3+", A3_STICKER_CATEGORY, "LF Poster", "LF Sticker", "Display & Banner", "Merchandise", "ATK", "Akrilik", "Stempel"],
  saleUnits: ["pcs", "lbr", "m²", "m lari", "pack", "rim", "set", "box", "paket"],
  priceBases: [
    { id: "unit", label: "Per unit", mode: "unit" },
    { id: "sqm", label: "Luas m²", mode: "sqm" },
    { id: "linear_m", label: "Meter lari", mode: "linear_m" }
  ]
};

const LF_POSTER_STANDARD_FINISHING = [
  { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
  { id: "eyelets", name: "Ring Mata Ayam", price: 500, rule: "point" },
  { id: "manual-cut-lf", name: "Cutting Manual LF", price: 45000, rule: "area" }
];
const LF_POSTER_CANVAS_FINISHING = [
  { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
  { id: "extra", name: "Lebihan", price: 0, rule: "free" }
];
const LF_STICKER_STANDARD_FINISHING = [
  { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
  { id: "extra", name: "Lebihan", price: 0, rule: "free" },
  { id: "kisscut", name: "Kisscut LF", price: 45000, rule: "area" },
  { id: "manual-cut-lf", name: "Cutting Manual LF", price: 45000, rule: "area" },
  { id: "transfer", name: "Transfer Sticker", price: 30000, rule: "area" }
];
const LF_STICKER_SANDBLAST_FINISHING = [
  { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
  { id: "extra", name: "Lebihan", price: 0, rule: "free" },
  { id: "kisscut", name: "Kisscut LF", price: 45000, rule: "area" }
];
const FIXED_SIZE_CUT_FINISHING = [{ id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" }];

export const PRODUCTS = [
  {
    id: "fl-280-glossy", name: "FL 280 Glossy", category: "Outdoor",
    price: 30000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 2, 3],
    note: "Minimum 1×1 m. Panjang dibulatkan per 50 cm.",
    featured: true, recommendation: "Paling sering dipesan",
    finishing: [
      { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
      { id: "extra", name: "Lebihan 5 cm", price: 0, rule: "free" },
      { id: "seaming", name: "Seaming Lem", price: 2500, rule: "perimeter" },
      { id: "eyelets", name: "Ring Mata Ayam", price: 500, rule: "point" },
      { id: "sleeve-tb", name: "Selongsong Atas–Bawah", price: 10000, rule: "top_bottom" },
      { id: "sleeve-lr", name: "Selongsong Kanan–Kiri", price: 10000, rule: "left_right" },
      { id: "join", name: "Sambung Bahan", price: 10000, rule: "length" }
    ]
  },
  {
    id: "spanduk-template", name: "Spanduk Template", category: "Outdoor",
    price: 30000, priceBasis: "sqm", unitLabel: "/m²", widths: [1.5, 2, 3],
    note: "Ukuran dan design sudah tersedia. Pilih varian tanpa input ukuran manual.",
    templateProduct: true,
    templateDesignPrice: 35000,
    sizeVariants: [
      { id: "1-5x1", label: "1.5 × 1 meter", width: 1.5, length: 1 },
      { id: "2x1-5", label: "2 × 1.5 meter", width: 2, length: 1.5 },
      { id: "3x2", label: "3 × 2 meter", width: 3, length: 2 }
    ],
    designTemplates: ["SB-01", "SB-02", "SB-03", "SB-04", "SB-05", "KDR-01", "KDR-02", "KDR-03", "KDR-04", "KDR-05"],
    finishing: [
      { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
      { id: "seaming", name: "Seaming Lem", price: 2500, rule: "perimeter" },
      { id: "eyelets", name: "Mata Ayam", price: 500, rule: "point" },
      { id: "sleeve-tb", name: "Selongsong Atas–Bawah", price: 10000, rule: "top_bottom" },
      { id: "sleeve-lr", name: "Selongsong Kanan–Kiri", price: 10000, rule: "left_right" },
      { id: "join", name: "Sambung Bahan", price: 10000, rule: "length" }
    ]
  },
  {
    id: "fl-380-matte", name: "FL 380 Matte", category: "Outdoor",
    price: 55000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 2, 3],
    note: "Lebihan bahan 3–5 cm gratis. Panjang dibulatkan per 50 cm.",
    finishing: [
      { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
      { id: "seaming", name: "Seaming Lem Spanduk", price: 2500, rule: "perimeter" },
      { id: "eyelets", name: "Ring Mata Ayam", price: 500, rule: "point" },
      { id: "sleeve-tb", name: "Selongsong Atas–Bawah", price: 10000, rule: "top_bottom" },
      { id: "sleeve-lr", name: "Selongsong Kanan–Kiri", price: 10000, rule: "left_right" },
      { id: "join", name: "Sambung Bahan", price: 10000, rule: "length" }
    ]
  },
  {
    id: "fl-410-glossy", name: "FL 410 Glossy", category: "Outdoor",
    price: 55000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 2],
    note: "Lebihan >5 cm masuk ukuran tagihan. Panjang dibulatkan per 50 cm.",
    finishing: [
      { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
      { id: "seaming", name: "Seaming Lem Spanduk", price: 2500, rule: "perimeter" },
      { id: "eyelets", name: "Ring Mata Ayam", price: 500, rule: "point" },
      { id: "sleeve-tb", name: "Selongsong Atas–Bawah", price: 10000, rule: "top_bottom" },
      { id: "sleeve-lr", name: "Selongsong Kanan–Kiri", price: 10000, rule: "left_right" },
      { id: "join", name: "Sambung Bahan", price: 10000, rule: "length" }
    ]
  },
  {
    id: "fl-440-matte", name: "FL 440 Matte", category: "Outdoor",
    price: 65000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 2, 3],
    note: "Bahan outdoor tebal. Panjang dibulatkan per 50 cm.",
    finishing: [
      { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
      { id: "seaming", name: "Seaming Lem Spanduk", price: 2500, rule: "perimeter" },
      { id: "eyelets", name: "Ring Mata Ayam", price: 500, rule: "point" },
      { id: "sleeve-tb", name: "Selongsong Atas–Bawah", price: 10000, rule: "top_bottom" },
      { id: "sleeve-lr", name: "Selongsong Kanan–Kiri", price: 10000, rule: "left_right" },
      { id: "join", name: "Sambung Bahan", price: 10000, rule: "length" }
    ]
  },
  {
    id: "cloth-banner", name: "Cloth Banner", category: "Outdoor",
    price: 75000, priceBasis: "linear_m", unitLabel: "/m lari", widths: [1, 1.5],
    note: "Panjang dibulatkan per 50 cm.",
    finishing: [
      { id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" },
      { id: "eyelets", name: "Ring Mata Ayam", price: 500, rule: "point" },
      { id: "stitch-sleeve", name: "Jahit Selongsong T-Banner", price: 10000, rule: "top_bottom" }
    ]
  },
  {
    id: "nb-backlite-510", name: "NB Backlite 510", category: "Outdoor",
    price: 135000, priceBasis: "linear_m", unitLabel: "/m lari", widths: [1, 2, 3],
    note: "Lebihan 3–5 cm gratis. Panjang dibulatkan per 50 cm.",
    finishing: [{ id: "cut", name: "Potong Pas Gambar", price: 0, rule: "free" }]
  },
  {
    id: "art-paper-260", name: "Art Paper 260", category: "Print A3+",
    price: 4500, priceBasis: "unit", unitLabel: "/lembar A3+", unitName: "lembar",
    note: "Harga per lembar A3+. Jumlah cetak mengikuti quantity.", featured: true,
    recommendation: "Sering dipilih minggu ini",
    finishing: [
      { id: "print-2-side", name: "Cetak 2 Sisi", price: 2500, rule: "free" },
      { id: "lam-glossy", name: "Laminasi Glossy", price: 3000, rule: "free" },
      { id: "lam-matte", name: "Laminasi Doff", price: 3500, rule: "free" },
      { id: "cut-paper", name: "Potong Jadi", price: 500, rule: "free" }
    ]
  },
  {
    id: "poster-albatros", name: "Albatros", category: "LF Poster",
    price: 150000, priceBasis: "sqm", unitLabel: "/m²", widths: [0.9, 1.2, 1.5], billingIncrement: 0.1,
    fixedSizeVariants: [{ id: "a1", label: "A1", price: 100000, area: 0.5 }],
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", featured: true,
    recommendation: "Sering dipesan bersama",
    finishing: LF_POSTER_STANDARD_FINISHING
  },
  {
    id: "poster-luster", name: "Luster", category: "LF Poster",
    price: 180000, priceBasis: "sqm", unitLabel: "/m²", widths: [0.9, 1.2, 1.5], billingIncrement: 0.1,
    fixedSizeVariants: [{ id: "a1", label: "A1", price: 125000, area: 0.5 }],
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: LF_POSTER_STANDARD_FINISHING
  },
  {
    id: "poster-canvas", name: "Canvas", category: "LF Poster",
    price: 350000, priceBasis: "sqm", unitLabel: "/m²", widths: [1.2], billingIncrement: 0.1,
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: LF_POSTER_CANVAS_FINISHING
  },
  {
    id: "poster-backlite-film", name: "Backlite Film", category: "LF Poster",
    price: 100000, priceBasis: "unit", unitLabel: "/lembar", unitName: "lembar",
    fixedSizeVariants: [
      { id: "a4", label: "A4", price: 100000, area: 0.0625 },
      { id: "a3", label: "A3", price: 125000, area: 0.125 },
      { id: "a2", label: "A2", price: 150000, area: 0.25 },
      { id: "a1", label: "A1", price: 175000, area: 0.5 }
    ],
    note: "Pilih ukuran jadi A4, A3, A2, atau A1.", finishing: FIXED_SIZE_CUT_FINISHING
  },
  {
    id: "lf-sticker-transparent", name: "LF Sticker Transparant", category: "LF Sticker",
    price: 165000, priceBasis: "sqm", unitLabel: "/m²", widths: [1.5], billingIncrement: 0.1,
    fixedSizeVariants: [{ id: "a1", label: "A1", price: 125000, area: 0.5 }],
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: LF_STICKER_STANDARD_FINISHING
  },
  {
    id: "lf-sticker-white-glossy", name: "LF Sticker White Glossy", category: "LF Sticker",
    price: 165000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 1.5], billingIncrement: 0.1,
    fixedSizeVariants: [{ id: "a1", label: "A1", price: 125000, area: 0.5 }],
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: LF_STICKER_STANDARD_FINISHING
  },
  {
    id: "lf-sticker-matte", name: "LF Sticker White Matte", category: "LF Sticker",
    price: 165000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 1.5], billingIncrement: 0.1,
    fixedSizeVariants: [{ id: "a1", label: "A1", price: 125000, area: 0.5 }],
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", featured: true,
    recommendation: "Repeat order tinggi",
    finishing: LF_STICKER_STANDARD_FINISHING
  },
  {
    id: "lf-sticker-sandblast-print", name: "LF Sticker Sandblast Cetak", category: "LF Sticker",
    price: 135000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 1.5], billingIncrement: 0.1,
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: LF_STICKER_SANDBLAST_FINISHING
  },
  {
    id: "lf-sticker-sandblast-plain", name: "LF Sticker Sandblast Tanpa Cetak", category: "LF Sticker",
    price: 95000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 1.5], billingIncrement: 0.1,
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: LF_STICKER_SANDBLAST_FINISHING
  },
  {
    id: "lf-sticker-oneway-outdoor", name: "LF Sticker Oneway Outdoor", category: "LF Sticker",
    price: 150000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 1.5], billingIncrement: 0.1,
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: FIXED_SIZE_CUT_FINISHING
  },
  {
    id: "lf-sticker-oneway-hires", name: "LF Sticker Oneway HI-RES", category: "LF Sticker",
    price: 225000, priceBasis: "sqm", unitLabel: "/m²", widths: [1, 1.5], billingIncrement: 0.1,
    note: "Minimum 1×1 m. Panjang dibulatkan ke atas per 10 cm.", finishing: FIXED_SIZE_CUT_FINISHING
  },
  {
    id: "display-mockup", name: "Mockup", category: "Display & Banner", groupedProduct: true,
    price: 100000, priceBasis: "unit", unitLabel: "/pcs", unitName: "pcs",
    note: "Pilih ukuran dan satu jenis bahan.",
    fixedSizeVariants: [
      { id: "30x40", label: "30 × 40 cm", price: 100000 }, { id: "40x60", label: "40 × 60 cm", price: 185000 },
      { id: "60x80", label: "60 × 80 cm", price: 245000 }, { id: "60x120", label: "60 × 120 cm", price: 325000 },
      { id: "60x160", label: "60 × 160 cm", price: 385000 }
    ],
    choiceGroups: [{ id: "board", label: "Pilih bahan", required: true, options: [{ id: "foamboard", label: "Foamboard", materialId: "mat-foamboard" }, { id: "impraboard", label: "Impraboard", materialId: "mat-impraboard" }] }],
    finishing: []
  },
  {
    id: "display-tripod", name: "Tripod Banner", category: "Display & Banner", groupedProduct: true,
    price: 200000, priceBasis: "unit", unitLabel: "/set", unitName: "set",
    note: "Pilih ukuran, jumlah panel, dan satu jenis bahan.",
    fixedSizeVariants: [
      { id: "30x40-1", label: "30 × 40 cm · 1 pcs", price: 200000, choiceMaterialQuantity: 1 }, { id: "30x40-2", label: "30 × 40 cm · 2 pcs", price: 250000, choiceMaterialQuantity: 2 },
      { id: "40x60-1", label: "40 × 60 cm · 1 pcs", price: 275000, choiceMaterialQuantity: 1 }, { id: "40x60-2", label: "40 × 60 cm · 2 pcs", price: 365000, choiceMaterialQuantity: 2 },
      { id: "60x80-1", label: "60 × 80 cm · 1 pcs", price: 325000, choiceMaterialQuantity: 1 }, { id: "60x80-2", label: "60 × 80 cm · 2 pcs", price: 450000, choiceMaterialQuantity: 2 },
      { id: "60x120-1", label: "60 × 120 cm · 1 pcs", price: 425000, choiceMaterialQuantity: 1 }, { id: "60x120-2", label: "60 × 120 cm · 2 pcs", price: 585000, choiceMaterialQuantity: 2 },
      { id: "60x160-1", label: "60 × 160 cm · 1 pcs", price: 485000, choiceMaterialQuantity: 1 }, { id: "60x160-2", label: "60 × 160 cm · 2 pcs", price: 675000, choiceMaterialQuantity: 2 }
    ],
    choiceGroups: [{ id: "board", label: "Pilih bahan", required: true, options: [{ id: "foamboard", label: "Foamboard", materialId: "mat-foamboard" }, { id: "impraboard", label: "Impraboard", materialId: "mat-impraboard" }] }],
    finishing: [{ id: "tripod-clip", name: "Klip Tripod Atas Bawah", price: 20000, rule: "free" }]
  },
  {
    id: "display-roll-banner", name: "Roll Banner", category: "Display & Banner", groupedProduct: true,
    price: 295000, priceBasis: "unit", unitLabel: "/set", unitName: "set", note: "Pilih ukuran dan bahan cetak.",
    fixedSizeVariants: [
      { id: "60x160-albatros", label: "60 × 160 cm · Albatros HI-RES", price: 320000, materialSources: [{ materialId: "mat-roll-banner-60", quantity: 1 }, { materialId: "mat-albatros", quantity: 0.96 }] },
      { id: "60x160-luster", label: "60 × 160 cm · Luster HI-RES", price: 340000, materialSources: [{ materialId: "mat-roll-banner-60", quantity: 1 }, { materialId: "mat-luster", quantity: 0.96 }] },
      { id: "60x160-fl410", label: "60 × 160 cm · FL410 Glossy", price: 295000, materialSources: [{ materialId: "mat-roll-banner-60", quantity: 1 }, { materialId: "mat-flexi-410", quantity: 0.96 }] },
      { id: "85x200-albatros", label: "85 × 200 cm · Albatros HI-RES", price: 430000, materialSources: [{ materialId: "mat-roll-banner-85", quantity: 1 }, { materialId: "mat-albatros", quantity: 1.7 }] },
      { id: "85x200-luster", label: "85 × 200 cm · Luster HI-RES", price: 450000, materialSources: [{ materialId: "mat-roll-banner-85", quantity: 1 }, { materialId: "mat-luster", quantity: 1.7 }] },
      { id: "85x200-fl410", label: "85 × 200 cm · FL410 Glossy", price: 395000, materialSources: [{ materialId: "mat-roll-banner-85", quantity: 1 }, { materialId: "mat-flexi-410", quantity: 1.7 }] }
    ], finishing: []
  },
  {
    id: "display-x-banner", name: "X-Banner", category: "Display & Banner", groupedProduct: true,
    price: 175000, cardPrice: 175000, priceBasis: "unit", unitLabel: "/set", unitName: "set", note: "Pilih bahan cetak atau ukuran mini.", featured: true, recommendation: "Paket display populer",
    fixedSizeVariants: [
      { id: "albatros", label: "Albatros HI-RES", price: 220000, materialSources: [{ materialId: "mat-xstand", quantity: 1 }, { materialId: "mat-albatros", quantity: 0.8 }] },
      { id: "luster", label: "Luster HI-RES", price: 240000, materialSources: [{ materialId: "mat-xstand", quantity: 1 }, { materialId: "mat-luster", quantity: 0.8 }] },
      { id: "fl410", label: "FL410 Glossy", price: 175000, materialSources: [{ materialId: "mat-xstand", quantity: 1 }, { materialId: "mat-flexi-410", quantity: 0.8 }] },
      { id: "mini", label: "X-Banner Mini · 25 × 40 cm", price: 60000, materialSources: [{ materialId: "mat-mini-xstand", quantity: 1 }, { materialId: "mat-lmo-paper", quantity: 1 }] }
    ], finishing: []
  },
  {
    id: "display-standing-banner", name: "Standing Banner", category: "Display & Banner", groupedProduct: true,
    price: 525000, priceBasis: "unit", unitLabel: "/set", unitName: "set", note: "Pilih ukuran, jumlah sisi, dan satu jenis bahan.",
    fixedSizeVariants: [
      { id: "60x80-1", label: "60 × 80 cm · 1 sisi", price: 525000, choiceMaterialQuantity: 1 }, { id: "60x80-2", label: "60 × 80 cm · 2 sisi", price: 650000, choiceMaterialQuantity: 2 },
      { id: "80x120-1", label: "80 × 120 cm · 1 sisi", price: 975000, choiceMaterialQuantity: 1 }, { id: "80x120-2", label: "80 × 120 cm · 2 sisi", price: 1200000, choiceMaterialQuantity: 2 }
    ],
    choiceGroups: [{ id: "board", label: "Pilih bahan", required: true, options: [{ id: "foamboard", label: "Foamboard", materialId: "mat-foamboard" }, { id: "impraboard", label: "Impraboard", materialId: "mat-impraboard" }] }], finishing: []
  },
  {
    id: "display-h-banner", name: "H-Banner 60 × 80", category: "Display & Banner", groupedProduct: true,
    price: 550000, priceBasis: "unit", unitLabel: "/set", unitName: "set", note: "Pilih satu jenis bahan.",
    fixedSizeVariants: [{ id: "60x80", label: "60 × 80 cm", price: 550000, materialSources: [{ materialId: "mat-h-banner", quantity: 1 }] }],
    choiceGroups: [{ id: "board", label: "Pilih bahan", required: true, options: [{ id: "foamboard", label: "Foamboard", materialId: "mat-foamboard" }, { id: "impraboard", label: "Impraboard", materialId: "mat-impraboard" }] }], finishing: []
  },
  {
    id: "display-event-desk", name: "Event Desk Sticker Glossy", category: "Display & Banner", groupedProduct: true,
    price: 1500000, priceBasis: "unit", unitLabel: "/set", unitName: "set", note: "Harga satu set Event Desk dengan sticker glossy.",
    fixedSizeVariants: [{ id: "standard", label: "Event Desk + Sticker Glossy", price: 1500000, materialSources: [{ materialId: "mat-event-desk", quantity: 1 }, { materialId: "mat-sticker-white-glossy", quantity: 1 }] }], finishing: []
  },
  {
    id: "business-card", name: "Kartu Nama", category: "ATK",
    price: 75000, priceBasis: "unit", unitLabel: "/box", unitName: "box",
    note: "Harga per box. Jumlah box mengikuti quantity.", featured: true,
    recommendation: "Pesanan cepat",
    finishing: [
      { id: "print-2-side", name: "Cetak 2 Sisi", price: 15000, rule: "free" },
      { id: "lam-matte", name: "Laminasi Doff", price: 20000, rule: "free" },
      { id: "rounded-corner", name: "Sudut Bulat", price: 10000, rule: "free" }
    ]
  }
];

export const MATERIALS = [
  { id: "mat-flexi-280", sku: "BHN-FL280", name: "Flexi 280 gsm", category: "Roll Outdoor", unit: "m²", stock: 185, minStock: 30, cost: 14500, supplier: "Supplier Dummy A", active: true },
  { id: "mat-flexi-380", sku: "BHN-FL380", name: "Flexi 380 gsm", category: "Roll Outdoor", unit: "m²", stock: 96, minStock: 20, cost: 26000, supplier: "Supplier Dummy A", active: true },
  { id: "mat-flexi-410", sku: "BHN-FL410", name: "Flexi 410 gsm", category: "Roll Outdoor", unit: "m²", stock: 74, minStock: 20, cost: 29000, supplier: "Supplier Dummy A", active: true },
  { id: "mat-flexi-440", sku: "BHN-FL440", name: "Flexi 440 gsm", category: "Roll Outdoor", unit: "m²", stock: 62, minStock: 15, cost: 34000, supplier: "Supplier Dummy A", active: true },
  { id: "mat-cloth", sku: "BHN-CLOTH", name: "Cloth Banner", category: "Roll Outdoor", unit: "m lari", stock: 51, minStock: 10, cost: 33000, supplier: "Supplier Dummy B", active: true },
  { id: "mat-backlite", sku: "BHN-BACK510", name: "Backlite 510", category: "Roll Outdoor", unit: "m lari", stock: 28, minStock: 8, cost: 68000, supplier: "Supplier Dummy B", active: true },
  { id: "mat-art260", sku: "KRT-AP260", name: "Art Paper 260 gsm A3+", category: "Kertas", unit: "lbr", stock: 1200, minStock: 250, cost: 2100, supplier: "Supplier Dummy C", active: true },
  ...A3_PAPER_STOCK.filter((item) => item.id !== "mat-art260"),
  { id: "mat-albatros", sku: "BHN-ALB", name: "Albatros", category: "Roll Indoor", unit: "m²", stock: 88, minStock: 15, cost: 42000, supplier: "Supplier Dummy B", active: true },
  { id: "mat-luster", sku: "BHN-LUSTER", name: "Luster", category: "Roll Indoor", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-canvas", sku: "BHN-CANVAS", name: "Canvas", category: "Roll Indoor", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-backlite-film", sku: "BHN-BLF", name: "Backlite Film", category: "Sheet Large Format", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-sticker-transparent", sku: "BHN-STK-TR", name: "Sticker Transparant", category: "Sticker", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-sticker-white-glossy", sku: "BHN-STK-WG", name: "Sticker White Glossy", category: "Sticker", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-sticker", sku: "BHN-STK-M", name: "Sticker Vinyl Matte", category: "Sticker", unit: "m²", stock: 67, minStock: 15, cost: 70000, supplier: "Supplier Dummy D", active: true },
  { id: "mat-sticker-sandblast", sku: "BHN-STK-SB", name: "Sticker Sandblast", category: "Sticker", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-sticker-oneway-outdoor", sku: "BHN-STK-OW-OUT", name: "Sticker Oneway Outdoor", category: "Sticker", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-sticker-oneway-hires", sku: "BHN-STK-OW-HR", name: "Sticker Oneway HI-RES", category: "Sticker", unit: "m²", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-xstand", sku: "ACC-XBNR", name: "Kaki X-Banner", category: "Aksesori Display", unit: "pcs", stock: 32, minStock: 8, cost: 105000, supplier: "Supplier Dummy E", active: true },
  { id: "mat-roll-banner-60", sku: "ACC-RB60160", name: "Roll Banner 60×160", category: "Aksesori Display", unit: "pcs", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-roll-banner-85", sku: "ACC-RB85200", name: "Roll Banner 85×200", category: "Aksesori Display", unit: "pcs", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-mini-xstand", sku: "ACC-XMINI", name: "Kaki Mini X-Banner", category: "Aksesori Display", unit: "pcs", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-lmo-paper", sku: "BHN-LMO-PAPER", name: "LMO Paper", category: "Sheet Large Format", unit: "lbr", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-tripod", sku: "ACC-TRIPOD", name: "Tripod Banner", category: "Aksesori Display", unit: "pcs", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-foamboard", sku: "BHN-FOAMBOARD", name: "Foamboard", category: "Board", unit: "lbr", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-impraboard", sku: "BHN-IMPRABOARD", name: "Impraboard", category: "Board", unit: "lbr", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-h-banner", sku: "ACC-HBNR", name: "H-Banner", category: "Aksesori Display", unit: "pcs", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-event-desk", sku: "ACC-EVENTDESK", name: "Event Desk", category: "Aksesori Display", unit: "pcs", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-tripod-clip", sku: "ACC-TRIPOD-CLIP", name: "Klip Tripod", category: "Aksesori Display", unit: "set", stock: 0, minStock: 0, cost: 0, supplier: "", active: true },
  { id: "mat-eyelet", sku: "ACC-EYE", name: "Mata Ayam", category: "Aksesori Finishing", unit: "pcs", stock: 1850, minStock: 300, cost: 175, supplier: "Supplier Dummy E", active: true },
  { id: "mat-card", sku: "KRT-CARD", name: "Kertas Kartu Nama SRA3", category: "Kertas", unit: "lbr", stock: 420, minStock: 80, cost: 2400, supplier: "Supplier Dummy C", active: true }
];

export const MACHINES = [
  { id: "mach-eco", code: "ER-642", name: "Roland Ecosolvent", type: "Large Format Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-allwin", code: "C8i 4 Head", name: "Allwin Outdoor", type: "Large Format Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-digital", code: "Ineo+ C4065", name: "Develop Laser A3+", type: "Digtial Press A3+", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-canon-copy", code: "IR 2930i", name: "Canon Fotocopy", type: "Printer Fotocopy", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-laminating-sun", code: "Sun", name: "Laminating", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-laminator", code: "Telson WGK", name: "Mesin Laminasi Roll", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-diecut", code: "Telson 4065", name: "Mesin DieCut Flatbed", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-cut", code: "Saga 1604 Pro", name: "Mesin Cutting Saga", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-seaming", code: "FR 900H", name: "Mesin Seaming", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-eyelet", code: "Sun", name: "Alat Mata Ayam", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-roland-cutting", code: "GR 540", name: "Roland Cutting Plotter", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-ring-binding", code: "Grakitec CW2016R", name: "Jilid Ring", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-canon-plotter", code: "TM 5350", name: "Canon Plotter", type: "Large Format Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-dtf", code: "Riecat Alfa G0", name: "Printer DTF", type: "DTF Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-pin", code: "Sun", name: "Pin Maker", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-mug", code: "Sun", name: "Press Mug Tumbler", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-sublim", code: "Epson SC F130", name: "Printer Sublim", type: "Small Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-paper-trimmer", code: "Innovatec 4909", name: "Paper Trimmer", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-creasing-telson", code: "WHY", name: "Mesin Creasing Telson", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-creasing-sun", code: "YTH 500", name: "SUN Creasing Cutting", type: "Finishing", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-stamp", code: "BSP Morris", name: "Stempel", type: "Stempel Maker", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-photo", code: "Epson L18050", name: "Printer Foto", type: "Small Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true },
  { id: "mach-receipt", code: "Epson L5290", name: "Printer Nota", type: "Small Printer", status: "AKTIF", costPerHour: 0, capacity: "", active: true }
];

export const FINISHINGS = [
  { id: "fin-out-cut", code: "FIN-OUT-01", name: "Potong Pas Gambar", categories: ["Outdoor", "LF Poster", "LF Sticker"], price: 0, rule: "free", active: true },
  { id: "fin-out-extra", code: "FIN-OUT-02", name: "Lebihan 5 cm", categories: ["Outdoor"], price: 0, rule: "free", active: true },
  { id: "fin-out-seaming", code: "FIN-OUT-03", name: "Seaming Lem", categories: ["Outdoor"], price: 2500, rule: "perimeter", active: true },
  { id: "fin-out-eyelet", code: "FIN-OUT-04", name: "Ring Mata Ayam", categories: ["Outdoor", "LF Poster", "Display & Banner"], price: 500, rule: "point", active: true },
  { id: "fin-out-join", code: "FIN-OUT-05", name: "Sambung Bahan", categories: ["Outdoor"], price: 10000, rule: "length", active: true },
  { id: "fin-out-sleeve-tb", code: "FIN-OUT-06", name: "Selongsong Atas–Bawah", categories: ["Outdoor"], price: 10000, rule: "top_bottom", active: true },
  { id: "fin-out-sleeve-lr", code: "FIN-OUT-07", name: "Selongsong Kanan–Kiri", categories: ["Outdoor"], price: 10000, rule: "left_right", active: true },
  { id: "fin-lf-extra", code: "FIN-LF-EXTRA", name: "Lebihan", categories: ["LF Poster", "LF Sticker"], price: 0, rule: "free", active: true },
  { id: "fin-lf-manual", code: "FIN-LF-MANUAL", name: "Cutting Manual LF", categories: ["LF Poster", "LF Sticker"], price: 45000, rule: "area", active: true },
  { id: "fin-lf-kiss", code: "FIN-LFS-01", name: "Kisscut LF", categories: ["LF Sticker"], price: 45000, rule: "area", active: true },
  { id: "fin-lf-transfer", code: "FIN-LFS-02", name: "Transfer Sticker", categories: ["LF Sticker"], price: 30000, rule: "area", active: true },
  { id: "fin-lf-lam-gloss", code: "FIN-LF-03", name: "Laminasi Glossy", categories: ["LF Sticker", "LF Poster", "Display & Banner"], price: 30000, rule: "free", active: true },
  { id: "fin-lf-lam-matte", code: "FIN-LF-04", name: "Laminasi Doff", categories: ["LF Sticker", "LF Poster", "Display & Banner"], price: 35000, rule: "free", active: true },
  { id: "fin-lf-double-tape", code: "FIN-LFP-01", name: "Double Tape", categories: ["LF Poster"], price: 5000, rule: "free", active: true },
  { id: "fin-a3-two-side", code: "FIN-A3-01", name: "Cetak 2 Sisi", categories: ["Print A3+", "ATK"], price: 2500, rule: "free", active: true },
  { id: "fin-a3-manual", code: "FIN-A3-02", name: "Cutting Manual", categories: ["Print A3+", "ATK"], price: 500, rule: "free", active: true },
  { id: "fin-a3-diecut", code: "FIN-A3-03", name: "Die Cut", categories: ["Print A3+", "ATK"], price: 1500, rule: "free", active: true },
  { id: "fin-a3-perforation", code: "FIN-A3-04", name: "Perforasi", categories: ["Print A3+", "ATK"], price: 1000, rule: "free", active: true },
  { id: "fin-a3-lam-gloss-1", code: "FIN-A3-05", name: "Laminasi Glossy 1 Sisi", categories: ["Print A3+", "ATK"], price: 3000, rule: "free", active: true },
  { id: "fin-a3-lam-matte-1", code: "FIN-A3-06", name: "Laminasi Doff 1 Sisi", categories: ["Print A3+", "ATK"], price: 3500, rule: "free", active: true },
  { id: "fin-a3-lam-gloss-2", code: "FIN-A3-07", name: "Laminasi Glossy 2 Sisi", categories: ["Print A3+", "ATK"], price: 5500, rule: "free", active: true },
  { id: "fin-a3-lam-matte-2", code: "FIN-A3-08", name: "Laminasi Doff 2 Sisi", categories: ["Print A3+", "ATK"], price: 6500, rule: "free", active: true },
  { id: "fin-a3-laminating-a4", code: "FIN-A3-09", name: "Laminating A4", categories: ["Print A3+"], price: 6000, rule: "free", active: true },
  { id: "fin-a3-laminating-a3", code: "FIN-A3-10", name: "Laminating A3", categories: ["Print A3+"], price: 15000, rule: "free", active: true },
  { id: "fin-a3-sticker-diecut", code: "FIN-A3S-01", name: "Cutting Diecut Sticker A3+", categories: [A3_STICKER_CATEGORY], price: 10000, rule: "free", active: true },
  { id: "fin-a3-sticker-kisscut", code: "FIN-A3S-02", name: "Cutting Kisscut Sticker A3+", categories: [A3_STICKER_CATEGORY], price: 10000, rule: "free", active: true },
  { id: "fin-a3-sticker-knife8", code: "FIN-A3S-03", name: "Cutting Pisau MAX.8PCS Sticker A3+", categories: [A3_STICKER_CATEGORY], price: 1500, rule: "free", active: true },
  { id: "fin-a3-sticker-transfer", code: "FIN-A3S-04", name: "Transfer Sticker A3+", categories: [A3_STICKER_CATEGORY], price: 10000, rule: "free", active: true },
  { id: "fin-display-bag", code: "FIN-DSP-01", name: "Tas X-Banner", categories: ["Display & Banner"], price: 25000, rule: "free", active: true },
  { id: "fin-display-tripod-clip", code: "FIN-DSP-02", name: "Klip Tripod Atas Bawah", categories: ["Display & Banner"], price: 20000, rule: "free", materialId: "mat-tripod-clip", active: true },
  { id: "fin-rounded", code: "FIN-ATK-01", name: "Sudut Bulat", categories: ["ATK"], price: 10000, rule: "free", active: true },
  ...A3_READY_FINISHINGS
];

const PRODUCT_META = {
  "fl-280-glossy": { sku: "PRD-FL280", baseCost: 14500, saleUnit: "m²", machineIds: ["mach-eco", "mach-eyelet"], sources: [["mat-flexi-280", 1, 5]] },
  "spanduk-template": { sku: "PRD-SPTEMPLATE", baseCost: 14500, saleUnit: "m²", machineIds: ["mach-eco", "mach-eyelet"], sources: [["mat-flexi-280", 1, 5]] },
  "fl-380-matte": { sku: "PRD-FL380", baseCost: 26000, saleUnit: "m²", machineIds: ["mach-eco", "mach-eyelet"], sources: [["mat-flexi-380", 1, 5]] },
  "fl-410-glossy": { sku: "PRD-FL410", baseCost: 29000, saleUnit: "m²", machineIds: ["mach-eco", "mach-eyelet"], sources: [["mat-flexi-410", 1, 5]] },
  "fl-440-matte": { sku: "PRD-FL440", baseCost: 34000, saleUnit: "m²", machineIds: ["mach-eco", "mach-eyelet"], sources: [["mat-flexi-440", 1, 5]] },
  "cloth-banner": { sku: "PRD-CLOTH", baseCost: 33000, saleUnit: "m lari", machineIds: ["mach-eco"], sources: [["mat-cloth", 1, 5]] },
  "nb-backlite-510": { sku: "PRD-BACK510", baseCost: 68000, saleUnit: "m lari", machineIds: ["mach-eco"], sources: [["mat-backlite", 1, 5]] },
  "art-paper-260": { sku: "PRD-AP260", baseCost: 2100, saleUnit: "lbr", machineIds: ["mach-digital"], sources: [["mat-art260", 1, 2]] },
  "poster-albatros": { sku: "PRD-ALB-M2", baseCost: 42000, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-albatros", 1, 5]] },
  "poster-luster": { sku: "PRD-LUSTER-M2", baseCost: 0, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-luster", 1, 0]] },
  "poster-canvas": { sku: "PRD-CANVAS-M2", baseCost: 0, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-canvas", 1, 0]] },
  "poster-backlite-film": { sku: "PRD-BLF", baseCost: 0, saleUnit: "lbr", machineIds: ["mach-eco"], sources: [["mat-backlite-film", 1, 0]] },
  "lf-sticker-transparent": { sku: "PRD-STK-TR-M2", baseCost: 0, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-sticker-transparent", 1, 0]] },
  "lf-sticker-white-glossy": { sku: "PRD-STK-WG-M2", baseCost: 0, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-sticker-white-glossy", 1, 0]] },
  "lf-sticker-matte": { sku: "PRD-STK-WM-M2", baseCost: 70000, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-sticker", 1, 7]] },
  "lf-sticker-sandblast-print": { sku: "PRD-STK-SB-C", baseCost: 0, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-sticker-sandblast", 1, 0]] },
  "lf-sticker-sandblast-plain": { sku: "PRD-STK-SB-NC", baseCost: 0, saleUnit: "m²", machineIds: [], sources: [["mat-sticker-sandblast", 1, 0]] },
  "lf-sticker-oneway-outdoor": { sku: "PRD-STK-OW-OUT", baseCost: 0, saleUnit: "m²", machineIds: ["mach-allwin"], sources: [["mat-sticker-oneway-outdoor", 1, 0]] },
  "lf-sticker-oneway-hires": { sku: "PRD-STK-OW-HR", baseCost: 0, saleUnit: "m²", machineIds: ["mach-eco"], sources: [["mat-sticker-oneway-hires", 1, 0]] },
  "display-mockup": { sku: "PRD-DSP-MOCKUP", baseCost: 0, saleUnit: "pcs", machineIds: ["mach-eco"], sources: [] },
  "display-tripod": { sku: "PRD-DSP-TRIPOD", baseCost: 0, saleUnit: "set", machineIds: ["mach-eco"], sources: [["mat-tripod", 1, 0]] },
  "display-roll-banner": { sku: "PRD-DSP-ROLL", baseCost: 0, saleUnit: "set", machineIds: ["mach-eco"], sources: [] },
  "display-x-banner": { sku: "PRD-DSP-XBNR", baseCost: 0, saleUnit: "set", machineIds: ["mach-eco"], sources: [] },
  "display-standing-banner": { sku: "PRD-DSP-STANDING", baseCost: 0, saleUnit: "set", machineIds: ["mach-eco"], sources: [] },
  "display-h-banner": { sku: "PRD-DSP-HBNR", baseCost: 0, saleUnit: "set", machineIds: ["mach-eco"], sources: [] },
  "display-event-desk": { sku: "PRD-DSP-EVENT", baseCost: 0, saleUnit: "set", machineIds: ["mach-eco"], sources: [] },
  "business-card": { sku: "PRD-KNAME", baseCost: 36000, saleUnit: "box", machineIds: ["mach-digital"], sources: [["mat-card", 12, 3]], wholesale: true }
};

function defaultTiers(product, enabled = false) {
  const price = Number(product.price || 0);
  return {
    wholesaleEnabled: enabled,
    priceTiers: [
      { min: 1, max: 1, price },
      { min: 2, max: 10, price: Math.round(price * .9 / 500) * 500 },
      { min: 11, max: null, price: Math.round(price * .8 / 500) * 500 }
    ]
  };
}

function finishingIdFor(finish, category, finishings = FINISHINGS) {
  const direct = finishings.find((item) => item.name === finish.name && item.categories.includes(category));
  if (direct) return direct.id;
  if (["Print A3+", "ATK"].includes(category) && finish.name === "Laminasi Glossy") return "fin-a3-lam-gloss-1";
  if (["Print A3+", "ATK"].includes(category) && finish.name === "Laminasi Doff") return "fin-a3-lam-matte-1";
  if (["Print A3+", "ATK"].includes(category) && ["Potong Jadi", "Cutting Manual"].includes(finish.name)) return "fin-a3-manual";
  if (category === "LF Sticker" && finish.name === "Contour Cut") return "fin-lf-kiss";
  return null;
}

function applyOutdoorCapacities(products) {
  for (const product of products) {
    const capacities = OUTDOOR_CAPACITIES[product.id];
    if (!capacities) continue;
    product.widths = Object.keys(capacities).map(Number);
    product.outdoorCapacities = { ...capacities };
  }
  return products;
}

function seededProducts() {
  const products = [...PRODUCTS.map((product) => {
    const meta = PRODUCT_META[product.id] || {};
    const finishingIds = product.finishing.map((finish) => finishingIdFor(finish, product.category)).filter(Boolean);
    return {
      ...structuredClone(product), sku: meta.sku || product.id.toUpperCase(), baseCost: meta.baseCost || 0,
      saleUnit: meta.saleUnit || product.unitName || "pcs", active: true, machineIds: meta.machineIds || [],
      materialSources: (meta.sources || []).map(([materialId, quantity, wastePercent]) => ({ materialId, quantity, wastePercent })), finishingIds,
      discount: meta.discount || { enabled: false, type: "percent", value: 0, startsAt: "", endsAt: "" },
      ...defaultTiers(product, Boolean(meta.wholesale))
    };
  }), ...structuredClone(A3_CATALOG_PRODUCTS), ...structuredClone(A3_READY_PRODUCTS), structuredClone(DTF_SHIRT_PRODUCT), ...structuredClone(ATK_RETAIL_PRODUCTS), ...structuredClone(DIRECT_PRODUCTS)];
  return applyOutdoorCapacities(products);
}

let defaultProductIndex;
function productFinishings(product, finishings) {
  return product.finishingIds.map(id => finishings.find(item => item.id === id))
    .filter(item => item && item.active !== false && !item.deletedAt && item.categories.includes(product.category))
    .map(item => structuredClone(item));
}

function hydrateProduct(product, materials, finishings) {
  defaultProductIndex ||= new Map(seededProducts().map(item => [item.id, item]));
  const fallback = structuredClone(defaultProductIndex.get(product.id) || {});
  const merged = { active: true, widths: [], finishing: [], machineIds: [], materialSources: [], ...fallback, ...product };
  const hydrateSource = (source) => {
    const material = materials.find((item) => item.id === source.materialId);
    return { ...source, sku: material?.sku || source.sku, name: material?.name || source.name, unit: material?.unit || source.unit, cost: Number(material?.cost ?? source.cost ?? 0) };
  };
  merged.materialSources = (merged.materialSources || []).map(hydrateSource);
  merged.rollStockSources = Object.fromEntries(Object.entries(merged.rollStockBindings || {}).map(([width,bindings])=>[width,bindings.map(binding=>hydrateSource(binding))]));
  if (merged.dtfStockVariants) merged.dtfStockVariants = merged.dtfStockVariants.map(source=>{
    const hydrated=hydrateSource(source);
    delete hydrated.unavailable;
    if (!usableDtfMaterial(materials.find(material=>material.id===source.materialId))) hydrated.unavailable=true;
    return hydrated;
  });
  merged.fixedSizeVariants = (merged.fixedSizeVariants || []).map((variant) => ({ ...variant, materialSources: (variant.materialSources || []).map(hydrateSource) }));
  merged.materialVariants = (merged.materialVariants || []).map((variant) => ({ ...variant, materialSources: (variant.materialSources || []).map(hydrateSource), combinations:(variant.combinations || []).map(c => ({...c,...(Object.hasOwn(c,"materialSources") ? {materialSources:c.materialSources.map(hydrateSource)} : {})})) }));
  merged.sizeVariants = (merged.sizeVariants || []).map((variant) => ({ ...variant, materialSources: (variant.materialSources || []).map(hydrateSource) }));
  merged.choiceGroups = (merged.choiceGroups || []).map((group) => ({ ...group, options: (group.options || []).map((option) => option.materialId ? hydrateSource({ ...option, quantity: Number(option.quantity || 1), wastePercent: 0 }) : option) }));
  if (!merged.finishingIds?.length) {
    const masterIds = new Set(finishings.filter(item => item.categories.includes(merged.category)).map(item => item.id));
    merged.finishingIds = (merged.finishing || []).map(finish => masterIds.has(finish.id)
      ? finish.id : finishingIdFor(finish, merged.category, finishings)).filter(Boolean);
  }
  if (merged.finishingIds.length) merged.finishing = productFinishings(merged, finishings);
  merged.discount ||= { enabled: false, type: "percent", value: 0, startsAt: "", endsAt: "" };
  return saleUnitProduct(merged);
}

function inventoryRows(materials) {
  const timestamp = new Date().toISOString();
  return materials.map((material) => ({
    sku: material.sku, materialId: material.id, productName: material.name, width: null,
    category: material.category || "Lainnya", quantity: Number(material.stock || 0), minStock: Number(material.minStock || 0), unit: material.stockNeedsCount ? material.unit : material.stockUnit || material.unit, updatedAt: timestamp
  }));
}

export function syncCatalog(state) {
  migrateInvoiceNumbers(state);
  initializeGoodsReturns(state); migrateGoodsReturnAccess(state);
  initializeCustomers(state); migrateCustomerAccess(state);
  migrateCancellationAccess(state);
  const previousCatalogVersion = Number(state.catalogVersion || 0);
  state.materials ||= structuredClone(MATERIALS);
  state.machines ||= structuredClone(MACHINES);
  state.finishings ||= structuredClone(FINISHINGS);
  state.users ||= [];
  migrateOrderHistoryAccess(state);
  state.auditLogs ||= [];
  state.catalogOptions ||= structuredClone(DEFAULT_CATALOG_OPTIONS);
  state.catalogOptions.categories ||= structuredClone(DEFAULT_CATALOG_OPTIONS.categories);
  state.catalogOptions.saleUnits ||= structuredClone(DEFAULT_CATALOG_OPTIONS.saleUnits);
  state.catalogOptions.priceBases ||= structuredClone(DEFAULT_CATALOG_OPTIONS.priceBases);
  state.catalogOptions.variantTypes ||= [...DEFAULT_VARIANT_TYPES];
  state.catalogOptions.variantOptionTypes ||= [...DEFAULT_OPTION_TYPES];
  for (const product of state.products || []) {
    if (product.subVariantLabel && !state.catalogOptions.variantOptionTypes.includes(product.subVariantLabel)) state.catalogOptions.variantOptionTypes.push(product.subVariantLabel);
  }
  for (const product of state.products || []) {
    if (product.category && !state.catalogOptions.categories.includes(product.category)) state.catalogOptions.categories.push(product.category);
    const saleUnit = product.saleUnit || product.unitName;
    if (saleUnit && !state.catalogOptions.saleUnits.includes(saleUnit)) state.catalogOptions.saleUnits.push(saleUnit);
  }
  if (previousCatalogVersion < 5) {
    for (const seeded of MATERIALS) {
      if (!state.materials.some((item) => item.id === seeded.id)) state.materials.push(structuredClone(seeded));
    }
    state.machines = structuredClone(MACHINES);
    const lfFinishingIds = new Set(["fin-out-cut", "fin-out-eyelet", "fin-lf-extra", "fin-lf-manual", "fin-lf-kiss", "fin-lf-transfer"]);
    for (const seeded of FINISHINGS.filter((item) => lfFinishingIds.has(item.id))) {
      const current = state.finishings.find((item) => item.id === seeded.id);
      if (current) Object.assign(current, structuredClone(seeded)); else state.finishings.push(structuredClone(seeded));
    }
  }
  if (previousCatalogVersion < 7) {
    for (const seeded of MATERIALS) {
      if (!state.materials.some((item) => item.id === seeded.id)) state.materials.push(structuredClone(seeded));
    }
    const displayFinishing = FINISHINGS.find((item) => item.id === "fin-display-tripod-clip");
    const currentFinishing = state.finishings.find((item) => item.id === displayFinishing.id);
    if (currentFinishing) Object.assign(currentFinishing, structuredClone(displayFinishing)); else state.finishings.push(structuredClone(displayFinishing));
  }
  state.products = state.products?.length ? state.products : seededProducts();
  initializeLfRolls(state);
  state.products = state.products.map((product) => hydrateProduct(product, state.materials, state.finishings));
  if (previousCatalogVersion < 2) {
    const previousInventory = state.inventory || [];
    state.inventory = inventoryRows(state.materials).map((row) => {
      const current = previousInventory.find((item) => item.sku === row.sku);
      return current ? { ...row, quantity: Number(current.quantity || row.quantity), updatedAt: current.updatedAt || row.updatedAt } : row;
    });
  } else {
    state.inventory ||= [];
    for (const row of inventoryRows(state.materials)) {
      const current = state.inventory.find((item) => item.sku === row.sku);
      if (!current) state.inventory.push(row);
      else Object.assign(current, { materialId: row.materialId, productName: row.productName, category: row.category, minStock: row.minStock,
        unit: current.stockNeedsCount ? current.unit || row.unit : row.unit });
    }
  }
  if (previousCatalogVersion < 3) {
    const promoProduct = state.products.find((item) => item.id === "x-banner-albatros");
    if (promoProduct && !promoProduct.discount?.enabled) promoProduct.discount = { enabled: true, type: "percent", value: 10, startsAt: "", endsAt: "" };
  }
  if (previousCatalogVersion < 4 && !state.products.some((item) => item.id === "spanduk-template")) {
    const templateProduct = seededProducts().find((item) => item.id === "spanduk-template");
    if (templateProduct) state.products.push(hydrateProduct(templateProduct, state.materials, state.finishings));
  }
  if (previousCatalogVersion < 5) {
    const lfProducts = seededProducts().filter((item) => ["LF Poster", "LF Sticker"].includes(item.category));
    for (const seeded of lfProducts) {
      const product = state.products.find((item) => item.id === seeded.id);
      const hydrated = hydrateProduct(seeded, state.materials, state.finishings);
      if (product) Object.assign(product, hydrated); else state.products.push(hydrated);
    }
  }
  if (previousCatalogVersion < 6) {
    const mergedVariantIds = new Set([
      "poster-albatros-a1", "poster-luster-a1",
      "poster-backlite-a4", "poster-backlite-a3", "poster-backlite-a2", "poster-backlite-a1",
      "lf-sticker-transparent-a1", "lf-sticker-white-glossy-a1", "lf-sticker-white-matte-a1"
    ]);
    state.products = state.products.filter((item) => !mergedVariantIds.has(item.id));
    const variantProducts = seededProducts().filter((item) => [
      "poster-albatros", "poster-luster", "poster-backlite-film",
      "lf-sticker-transparent", "lf-sticker-white-glossy", "lf-sticker-matte"
    ].includes(item.id));
    for (const seeded of variantProducts) {
      const product = state.products.find((item) => item.id === seeded.id);
      const hydrated = hydrateProduct(seeded, state.materials, state.finishings);
      if (product) Object.assign(product, hydrated); else state.products.push(hydrated);
    }
  }
  if (previousCatalogVersion < 7) {
    state.products = state.products.filter((item) => item.id !== "x-banner-albatros");
    const displayProducts = seededProducts().filter((item) => item.category === "Display & Banner");
    for (const seeded of displayProducts) {
      const product = state.products.find((item) => item.id === seeded.id);
      const hydrated = hydrateProduct(seeded, state.materials, state.finishings);
      if (product) Object.assign(product, hydrated); else state.products.push(hydrated);
    }
  }
  if (previousCatalogVersion < 8) {
    const newFinishingIds = new Set([
      "fin-a3-laminating-a4", "fin-a3-laminating-a3", "fin-a3-sticker-diecut",
      "fin-a3-sticker-kisscut", "fin-a3-sticker-knife8", "fin-a3-sticker-transfer"
    ]);
    for (const finish of FINISHINGS.filter((item) => newFinishingIds.has(item.id))) {
      if (!state.finishings.some((item) => item.id === finish.id)) state.finishings.push(structuredClone(finish));
    }
    for (const seeded of A3_CATALOG_PRODUCTS) {
      if (!state.products.some((item) => item.id === seeded.id)) {
        state.products.push(hydrateProduct(seeded, state.materials, state.finishings));
      }
    }
  }
  if (previousCatalogVersion < 9) {
    if (!state.catalogOptions.categories.includes(DTF_SHIRT_PRODUCT.category)) state.catalogOptions.categories.push(DTF_SHIRT_PRODUCT.category);
    for (const seeded of DTF_SHIRT_MATERIALS) {
      if (!state.materials.some((item) => item.id === seeded.id || item.sku === seeded.sku)) state.materials.push(structuredClone(seeded));
    }
    if (!state.products.some((item) => item.id === DTF_SHIRT_PRODUCT.id)) {
      state.products.push(hydrateProduct(structuredClone(DTF_SHIRT_PRODUCT), state.materials, state.finishings));
    }
  }
  if (previousCatalogVersion < 10) {
    for (const seeded of A3_CATALOG_PRODUCTS.filter((item) => item.a3Family === "HVS")) {
      const existing = state.products.find((item) => item.id === seeded.id);
      if (existing) Object.assign(existing, { name: seeded.name, price: seeded.price, a3PrintMode: seeded.a3PrintMode });
      else state.products.push(hydrateProduct(seeded, state.materials, state.finishings));
    }
  }
  if (previousCatalogVersion < 11) {
    for (const seeded of ATK_RETAIL_PRODUCTS) {
      if (!state.products.some((item) => item.id === seeded.id || item.sku === seeded.sku || item.name === seeded.name)) {
        state.products.push(hydrateProduct(seeded, state.materials, state.finishings));
      }
    }
  }
  if (previousCatalogVersion < 12) {
    for (const finishing of A3_READY_FINISHINGS) {
      if (!state.finishings.some((item) => item.id === finishing.id)) state.finishings.push(structuredClone(finishing));
    }
    for (const seeded of A3_READY_PRODUCTS) {
      if (!state.products.some((item) => item.id === seeded.id || item.sku === seeded.sku || item.name === seeded.name)) {
        state.products.push(hydrateProduct(seeded, state.materials, state.finishings));
      }
    }
  }
  if (previousCatalogVersion < 13) {
    for (const category of ["Akrilik", "Stempel"]) {
      if (!state.catalogOptions.categories.includes(category)) state.catalogOptions.categories.push(category);
    }
    for (const seeded of DIRECT_PRODUCTS) {
      if (!state.products.some((item) => item.id === seeded.id || item.sku === seeded.sku || item.name === seeded.name)) {
        state.products.push(hydrateProduct(seeded, state.materials, state.finishings));
      }
    }
  }
  if (previousCatalogVersion < 14) {
    const paper = MATERIALS.find((item) => item.id === "mat-lmo-paper");
    if (!state.materials.some((item) => item.id === paper.id)) state.materials.push(structuredClone(paper));
    const mini = state.products.find((item) => item.id === "display-x-banner")?.fixedSizeVariants?.find((item) => item.id === "mini");
    if (mini && !(mini.materialSources || []).some((item) => item.materialId === paper.id)) {
      mini.materialSources ||= [];
      mini.materialSources.push({ materialId: paper.id, sku: paper.sku, name: paper.name, unit: paper.unit, cost: paper.cost, quantity: 1 });
    }
    const inventory = inventoryRows([paper])[0];
    if (!state.inventory.some((item) => item.materialId === paper.id || item.sku === paper.sku)) state.inventory.push(inventory);
  }
  if (previousCatalogVersion < 15) {
    for (const seeded of A3_PAPER_STOCK) {
      if (!state.materials.some((item) => item.id === seeded.id || item.sku === seeded.sku)) {
        state.materials.push(structuredClone(seeded));
      }
      const material = state.materials.find((item) => item.id === seeded.id);
      if (material && !state.inventory.some((item) => item.materialId === material.id || item.sku === material.sku)) {
        state.inventory.push(inventoryRows([material])[0]);
      }
    }
    for (const product of state.products.filter((item) => item.a3Kind === "paper")) {
      const material = A3_PAPER_STOCK.find((item) => item.family === product.a3Family && item.variant === product.a3Variant);
      if (!material || product.materialSources?.length) continue;
      const source = state.materials.find((item) => item.id === material.id);
      if (source) product.materialSources = [{ materialId: source.id, sku: source.sku, name: source.name, unit: source.unit, cost: Number(source.cost || 0), quantity: 1, wastePercent: 0 }];
    }
  }
  for (const row of inventoryRows(DTF_SHIRT_MATERIALS)) {
    if (!state.inventory.some((item) => item.materialId === row.materialId || item.sku === row.sku)) state.inventory.push(row);
  }
  if (previousCatalogVersion < 16) applyOutdoorCapacities(state.products);
  if (previousCatalogVersion < 17) {
    const banner = state.products.find(product => product.id === 'fl-280-glossy');
    const additions = ['fin-out-extra', 'fin-out-seaming'];
    const oldDefaults = ['fin-out-cut', 'fin-out-eyelet', 'fin-out-sleeve-tb', 'fin-out-sleeve-lr', 'fin-out-join'];
    if (banner?.category === 'Outdoor' && oldDefaults.every(id => banner.finishingIds?.includes(id))
      && banner.finishingIds.every(id => oldDefaults.includes(id) || additions.includes(id))) {
      const available = additions.filter(id => !banner.finishingIds.includes(id)
        && state.finishings.some(finish => finish.id === id && finish.active !== false && finish.categories.includes(banner.category)));
      if (available.length) {
        const [trim, ...otherFinishing] = banner.finishingIds;
        banner.finishingIds = [trim, ...available, ...otherFinishing];
        Object.assign(banner, hydrateProduct(banner, state.materials, state.finishings));
      }
    }
  }
  initializeFinishingTypes(state);
  state.catalogOptions.saleUnits = normalizeSaleUnitOptions(state.catalogOptions.saleUnits);
  state.catalogVersion = 17;
  migrateDtfMerchandise(state);
  initializeCatalogSettings(state);
  if (splitA3Categories(state)) {
    for (const product of state.products) {
      if (product.finishingIds?.length) product.finishing = productFinishings(product, state.finishings);
    }
  }
  initializeA3Presentation(state);
  initializeSheetCalculator(state);
  initializeItemWorkflow(state);
  initializePayroll(state);
  initializeAssets(state);
  initializeStockState(state);
  return state;
}

export function seedState() {
  const materials = [...structuredClone(MATERIALS), ...structuredClone(DTF_SHIRT_MATERIALS)];
  const inventory = inventoryRows(materials);
  const state = {
    products: seededProducts(),
    materials,
    machines: structuredClone(MACHINES),
    finishings: structuredClone(FINISHINGS),
    inventory,
    orders: [],
    customerDirectoryVersion: CUSTOMER_DIRECTORY_VERSION,
    activities: [],
    stockMovements: [],
    users: [],
    auditLogs: [],
    catalogOptions: structuredClone(DEFAULT_CATALOG_OPTIONS),
    nextOrderNumber: 1,
    saleUnitPricingVersion: SALE_UNIT_PRICING_VERSION, catalogVersion: 17, dtfMerchandiseVersion: DTF_MERCHANDISE_VERSION
  };
  migrateDtfLongSleeve(state);
  return state;
}

export async function verifyPreparedRuntime(client,{split,controlled}) {
  const keys = [...initKeys, 'startupNormalizationVersion', 'catalogVersion', 'pics', 'nextOrderNumber',
    'ownerPinPolicyVersion', 'ownerPinRecovery'];
  const core = await splitCore(client, keys);
  if (!startupReady(core) || core.catalogVersion !== 17 || !Array.isArray(core.pics) ||
      !Number.isSafeInteger(core.nextOrderNumber) || !core.stockScanBarcodes ||
      Object.entries(initVersions).some(([key, version]) => core[key] !== version) ||
      split && await splitHasLegacyInvoices(client) || !await splitMetadata(client)) {
    throw new Error('The storage layout requires a verified normalized core.');
  }
  validateStockScanBarcodes(core.stockScanBarcodes);
  if (controlled) {
    if (core.ownerPinPolicyVersion !== 1 || !core.users?.some(u=>u.role==='OWNER' && u.active!==false && !u.deletedAt)) {
      throw new Error('Missing prepared owner policy or active owner.');
    }
    const {rows:[prepared]} = await client.query(`SELECT
      EXISTS(SELECT 1 FROM pos_security WHERE id='main') AS security,
      to_regclass('public.pos_security_events') IS NOT NULL AS events,
      to_regclass('public.pos_product_barcodes') IS NOT NULL AS barcodes,
      to_regclass('public.notification_push_devices') IS NOT NULL AS devices,
      to_regclass('public.notification_push_outbox') IS NOT NULL AS outbox,
      to_regclass($1) IS NOT NULL AS backups,
      ($1='public.pos_daily_backups' OR to_regclass('public.manna_runtime_backup_records') IS NOT NULL) AS records`,
    [split?'public.manna_runtime_backups':'public.pos_daily_backups']);
    if (!Object.values(prepared).every(Boolean)) throw new Error('Missing prepared release dependencies.');
  }
  return core;
}

export class Store {
  constructor(connectionString, env = process.env) {
    this.release = releaseConfiguration(connectionString,env);
    this.split = (this.release?.mode ?? storageMode(connectionString, env)) === 'split';
    const config = this.release && !this.release.loopback
      ? databaseConfig(connectionString,{render:false,ca:env.PG_SSL_CA})
      : connectionString && databaseConfig(connectionString);
    this.pool = config ? new Pool({ ...config,
      ...(this.release && !this.release.loopback ? {ssl:{rejectUnauthorized:true,...(env.PG_SSL_CA?{ca:env.PG_SSL_CA}:{})}} : {}),
      ...(this.split ? { application_name: 'manna-split-v1' } : {}) }) : null;
    this.pool?.on('error', error => console.error('PostgreSQL idle connection:', error.code || 'DB_CONNECTION_LOST'));
    this.memory = seedState();
    this.dataRevisions = newDataRevisions(this.memory);
    this.mutationQueue = Promise.resolve();
    this.posSnapshots = new PosSnapshotCache();
  }

  async init() {
    if (!this.pool) {
      migrateSaleUnitPricing(this.memory); migrateCustomerDirectory(this.memory); migrateDtfMerchandise(this.memory); initializeItemWorkflow(this.memory); migratePrintStock(this.memory);
      migrateDtfLongSleeve(this.memory);
      repairCancellationAccess(this.memory);
      migratePaperDisplayOrder(this.memory);
      await syncStockScanBarcodes(this.memory);
      this.dataRevisions = newDataRevisions(this.memory);
      return;
    }
    if (this.release) await releaseIdentity(this.pool,this.release);
    else await assertStorageLayout(this.pool, this.split ? 'split' : 'legacy');
    if (this.split || this.release) {
      await inSplitSnapshot(this.pool, async client => {
        const core = await verifyPreparedRuntime(client,{split:this.split,controlled:Boolean(this.release)});
        if (this.release) {
          this.ownerPinPolicyVersion = core.ownerPinPolicyVersion;
          this.ownerPinRecovery = core.ownerPinRecovery;
        }
      });
      await this.readMigrationBackupStatus(this.pool);
      return;
    }
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_state (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.pool.query(
      "INSERT INTO app_state (id, data) VALUES ('main', $1::jsonb) ON CONFLICT (id) DO NOTHING",
      [JSON.stringify(seedState())]
    );
    // A durable logical backup is taken under the same lock, before migrating.
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE TABLE IF NOT EXISTS app_state_backups (tag TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
      await ensureDataRevisionStorage(client);
      await client.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
      const { rows: [prepared] } = await client.query(`
        SELECT (SELECT jsonb_object_agg(key, value) FROM jsonb_each(data) WHERE key = ANY($1::text[])) AS data,
          EXISTS (SELECT 1 FROM app_data_revisions WHERE id = 'main') AS "revisionsReady"
        FROM app_state WHERE id = 'main'
      `, [initKeys]);
      const needsFull = !prepared.revisionsReady || !prepared.data.stockScanBarcodes ||
        Object.entries(initVersions).some(([key, version]) => !(prepared.data[key] >= version));
      const selected = needsFull ? await readStartupState(client) : prepared.data;
      const restoredBarcodes = selected.posBarcodeRegistry;
      await initializePosBarcodes(client, restoredBarcodes);
      if (restoredBarcodes) {
        delete selected.posBarcodeRegistry;
        await client.query("UPDATE app_state SET data = data - 'posBarcodeRegistry' WHERE id = 'main'");
      }
      const stockMigration = (selected.stockSchemaVersion || 0) < STOCK_SCHEMA_VERSION;
      const lfMigration = (selected.lfRollWidthVersion || 0) < LF_ROLL_VERSION;
      const customerMigration=(selected.customerSchemaVersion || 0)<CUSTOMER_SCHEMA_VERSION;
      const customerDirectoryMigration=(selected.customerDirectoryVersion || 0)<CUSTOMER_DIRECTORY_VERSION;
      const invoiceMigration = (selected.invoiceNumberVersion || 0) < INVOICE_NUMBER_VERSION;
      const printMigration = (selected.printStockVersion || 0) < PRINT_STOCK_VERSION;
      const dtfCategoryMigration=(selected.dtfMerchandiseVersion || 0)<DTF_MERCHANDISE_VERSION;
      const saleUnitMigration=(selected.saleUnitPricingVersion || 0)<SALE_UNIT_PRICING_VERSION;
      if (saleUnitMigration || stockMigration || lfMigration || customerMigration || invoiceMigration || printMigration || dtfCategoryMigration || customerDirectoryMigration) {
        for (const tag of [saleUnitMigration && `sale-unit-pricing-v${SALE_UNIT_PRICING_VERSION}`,customerDirectoryMigration && `customer-directory-v${CUSTOMER_DIRECTORY_VERSION}`,stockMigration && `stock-methods-v${STOCK_SCHEMA_VERSION}`,lfMigration && `lf-roll-widths-v${LF_ROLL_VERSION}`,customerMigration && `customer-deposits-v${CUSTOMER_SCHEMA_VERSION}`,invoiceMigration && `invoice-numbers-v${INVOICE_NUMBER_VERSION}`,printMigration && `print-stock-v${PRINT_STOCK_VERSION}`,dtfCategoryMigration && `dtf-merchandise-v${DTF_MERCHANDISE_VERSION}`].filter(Boolean)) await client.query("INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb) ON CONFLICT (tag) DO NOTHING", [tag, JSON.stringify(selected)]);
        const migrated = selected;
        migrateSaleUnitPricing(migrated);
        migrateInvoiceNumbers(migrated);
        initializeCustomers(migrated); migrateCustomerAccess(migrated); migrateCustomerDirectory(migrated);
        initializeLfRolls(migrated);
        initializeItemWorkflow(migrated);
        initializeStockState(migrated);
        if (printMigration) migratePrintStock(migrated);
        migrateDtfMerchandise(migrated);
        await client.query("UPDATE app_state SET data = $1::jsonb, updated_at = NOW() WHERE id = 'main'", [JSON.stringify(migrated)]);
      }
      const scanState = selected;
      const scanBackupTag = `stock-scan-barcodes-v${STOCK_SCAN_BARCODE_VERSION}`;
      if (!scanState.stockScanBarcodes) {
        const snapshot = JSON.stringify(scanState);
        await client.query("INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb) ON CONFLICT (tag) DO NOTHING", [scanBackupTag, snapshot]);
        const { rows: [backup] } = await client.query("SELECT data = $2::jsonb AS verified FROM app_state_backups WHERE tag = $1", [scanBackupTag, snapshot]);
        if (!backup?.verified) throw new Error("Backup migrasi barcode stok belum terverifikasi");
      } else validateStockScanBarcodes(scanState.stockScanBarcodes);
      if (await syncStockScanBarcodes(scanState, client)) {
        await client.query("UPDATE app_state SET data = data || $1::jsonb, updated_at = NOW() WHERE id = 'main'",
          [JSON.stringify({ stockScanBarcodes: scanState.stockScanBarcodes })]);
      }
      if ((scanState.dtfLongSleeveVersion || 0) < DTF_LONG_SLEEVE_VERSION) {
        const tag = `dtf-long-sleeve-v${DTF_LONG_SLEEVE_VERSION}`;
        const snapshot = JSON.stringify(scanState);
        await client.query("INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb) ON CONFLICT (tag) DO NOTHING", [tag, snapshot]);
        const { rows: [backup] } = await client.query("SELECT data = $2::jsonb AS verified FROM app_state_backups WHERE tag = $1", [tag, snapshot]);
        if (!backup?.verified) throw new Error("Backup migrasi kaos lengan panjang belum terverifikasi");
        migrateDtfLongSleeve(scanState);
        await client.query("UPDATE app_state SET data = data || $1::jsonb, updated_at = NOW() WHERE id = 'main'",
          [JSON.stringify({ products: scanState.products, dtfLongSleeveVersion: scanState.dtfLongSleeveVersion })]);
      }
      if (!prepared.revisionsReady) await initDataRevisions(client, scanState);
      const previousOrder = scanState.productDisplayOrder;
      const previousPaperVersion = scanState.paperDisplayOrderVersion;
      if (migratePaperDisplayOrder(scanState)) {
        const patch = { paperDisplayOrderVersion: scanState.paperDisplayOrderVersion };
        if (previousOrder !== scanState.productDisplayOrder) {
          const snapshot = { ...scanState, productDisplayOrder: previousOrder, paperDisplayOrderVersion: previousPaperVersion };
          await client.query("INSERT INTO app_state_backups (tag, data) VALUES ($1, $2::jsonb) ON CONFLICT (tag) DO NOTHING",
            [`paper-display-order-v${PAPER_DISPLAY_ORDER_VERSION}`, JSON.stringify(snapshot)]);
          patch.productDisplayOrder = scanState.productDisplayOrder;
        }
        await writePatchWithRevisions(client, new Map([['productDisplayOrder', JSON.stringify(previousOrder)]]), patch);
      }
      const previousUsers = JSON.stringify(scanState.users || []);
      if (repairCancellationAccess(scanState)) {
        const { users, cancellationAccessVersion, cancellationAccessRepairVersion } = scanState;
        const accessPatch = { cancellationAccessVersion, cancellationAccessRepairVersion };
        if (JSON.stringify(users || []) !== previousUsers) accessPatch.users = users;
        await writePatchWithRevisions(client, new Map([['users', previousUsers]]), accessPatch);
      }
      await client.query("COMMIT");
      await this.readMigrationBackupStatus(client);
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  async canRunBackgroundJobs() {
    return !this.release || this.release.access==='public' && await releaseAvailable(this.pool,this.release);
  }

  async readMigrationBackupStatus(client) {
    const tags = {
      stockBackupVerified: `stock-methods-v${STOCK_SCHEMA_VERSION}`,
      lfRollBackupVerified: `lf-roll-widths-v${LF_ROLL_VERSION}`,
      customerBackupVerified: `customer-deposits-v${CUSTOMER_SCHEMA_VERSION}`,
      customerDirectoryBackupVerified: `customer-directory-v${CUSTOMER_DIRECTORY_VERSION}`,
      invoiceBackupVerified: `invoice-numbers-v${INVOICE_NUMBER_VERSION}`,
      printStockBackupVerified: `print-stock-v${PRINT_STOCK_VERSION}`,
      dtfMerchandiseBackupVerified: `dtf-merchandise-v${DTF_MERCHANDISE_VERSION}`,
      saleUnitPricingBackupVerified: `sale-unit-pricing-v${SALE_UNIT_PRICING_VERSION}`
    };
    const { rows } = await client.query('SELECT tag FROM app_state_backups WHERE tag = ANY($1::text[])', [Object.values(tags)]);
    const found = new Set(rows.map(row => row.tag));
    for (const [key, tag] of Object.entries(tags)) this[key] = found.has(tag);
  }

  async initializeStartupOwner(createOwner) {
    if (this.split) return;
    if (this.pool) {
      const { rows: [state] } = await this.pool.query(`
        SELECT data->'startupNormalizationVersion' AS "startupNormalizationVersion", data->'users' AS users,
          data->'invoiceNumberVersion' AS "invoiceNumberVersion", ${legacyInvoiceSql} AS "legacyInvoices"
        FROM app_state WHERE id = 'main'
      `);
      if (startupReady(state) && state.invoiceNumberVersion === INVOICE_NUMBER_VERSION && !state.legacyInvoices) return;
    }
    await this.mutate(state => {
      if (!state.users.length) state.users.push(createOwner());
      if (this.pool) state.startupNormalizationVersion = STARTUP_NORMALIZATION_VERSION;
    }, { startup: true });
  }

  async readRevisionSnapshot(keys = null, { hydrate = false, shirtOrders = false, orderId } = {}) {
    if (this.split) {
      return measurePerformance('db_read', () => inSplitSnapshot(this.pool, async client => {
        const data = await splitReadState(client, keys, { orderId, shirtOrders });
        const { meta } = posSnapshot(await splitMetadata(client));
        if (hydrate) data.products = measurePerformance('hydrate', () =>
          data.products.map(product => hydrateProduct(product, data.materials, data.finishings)));
        return { data: keys ? data : measurePerformance('hydrate', () => syncCatalog(data)), meta };
      }));
    }
    if (!this.pool) {
      const data = keys ? Object.fromEntries(keys.map(key => [key, this.memory[key]])) : this.memory;
      const { generation, counters, promotion_boundaries } = this.dataRevisions;
      if (orderId && keys?.includes('orders')) data.orders = data.orders.filter(order => order.id === orderId);
      const snapshot = structuredClone(data);
      if (hydrate) snapshot.products = snapshot.products.map(product => hydrateProduct(product, snapshot.materials, snapshot.finishings));
      return { data: keys ? snapshot : syncCatalog(snapshot), meta: structuredClone({ generation, counters, promotion_boundaries }) };
    }
    const orderRows = shirtOrders ? stockScanDtfOrdersSql.replaceAll('$1', '$2') : orderId ?
      `(SELECT COALESCE(jsonb_agg(entry), '[]'::jsonb) FROM jsonb_array_elements(data->'orders') AS items(entry) WHERE entry->>'id' = $2)` : null;
    const section = orderRows ? `CASE WHEN key = 'orders' THEN ${orderRows} ELSE data->key END` : 'data->key';
    const projection = keys ? `(SELECT jsonb_object_agg(key, ${section}) FROM unnest($1::text[]) AS key)` : 'data';
    const { rows: [row] } = await measurePerformance('db_read', () => this.pool.query(`
      SELECT ${projection} AS data, generation, counters, promotion_boundaries
      FROM app_state CROSS JOIN app_data_revisions
      WHERE app_state.id = 'main' AND app_data_revisions.id = 'main'
    `, orderRows ? [keys, shirtOrders ? DTF_SHIRT_PRODUCT.id : orderId] : keys ? [keys] : []));
    const { data, ...meta } = row;
    if (hydrate) data.products = measurePerformance('hydrate', () => data.products.map(product => hydrateProduct(product, data.materials, data.finishings)));
    return { data: keys ? data : measurePerformance('hydrate', () => syncCatalog(data)), meta };
  }

  async readMasterSnapshot() {
    if (this.split) return this.readSplitBootstrap({ master: true });
    if (!this.pool) return this.readRevisionSnapshot();
    const { data, legacy, stockMovementCount, meta } = await readMasterState(this.pool);
    // Invoice normalization needs a complete uniqueness check on legacy data.
    // A missing PIC list can also require reconstructing it from all orders.
    if (!startupReady(data) || legacy || data.invoiceNumberVersion !== INVOICE_NUMBER_VERSION ||
        data.stockSchemaVersion !== STOCK_SCHEMA_VERSION || !Array.isArray(data.pics)) return this.readRevisionSnapshot();
    return { data: measurePerformance('hydrate', () => syncCatalog(data)), stockMovementCount, meta };
  }

  async readSplitBootstrap({ master = false, stock = false } = {}) {
    return inSplitSnapshot(this.pool, async client => {
      const data = await splitCore(client, [...catalogNormalizationKeys, 'assets']);
      data.orders = await splitPosOrders(client, 'bootstrap');
      data.auditLogs = master ? (await splitRecords(client, 'auditLogs', 'true', [], { limit: 100 })).map(row => row.payload) : [];
      data.stockMovements = master || stock
        ? (await splitRecords(client, 'stockMovements', 'true', [], { limit: 15 })).map(row => row.payload) : [];
      for (const move of data.stockMovements) {
        if (move.orderId || !move.orderCode || data.orders.some(order => order.code === move.orderCode)) continue;
        const order = await splitOrder(client, { invoice: move.orderCode });
        if (order) data.orders.push(order);
      }
      const { rows: [count] } = master || stock
        ? await client.query("SELECT count(*) AS total FROM manna_runtime_records WHERE section = 'stockMovements'")
        : { rows: [{ total: 0 }] };
      const { meta } = posSnapshot(await splitMetadata(client));
      return { data: measurePerformance('hydrate', () => syncCatalog(data)), stockMovementCount: Number(count.total), meta };
    });
  }

  async readPosSnapshot(view, { orderId } = {}) {
    const load = async () => {
      const { generation, counters, promotion_boundaries } = this.dataRevisions;
      const snapshot = this.split ? await measurePerformance('db_read', () => inSplitSnapshot(this.pool, async client => {
        const keys = snapshotKeys(view, orderId);
        const data = await splitCore(client, keys.filter(key => key !== 'orders'));
        if (keys.includes('orders')) data.orders = await splitPosOrders(client, view, orderId);
        return posSnapshot({ ...await splitMetadata(client), data });
      })) : this.pool ? await readProjectedPosState(this.pool, view, orderId) : {
        data: selectPosState(this.memory, view, orderId),
        meta: structuredClone({ generation, counters, promotion_boundaries })
      };
      const { data } = snapshot;
      // These older states may derive PICs or convert invoice references using
      // data outside the POS view. Retain the complete read for that case.
      if (view === 'bootstrap' && (!Array.isArray(data.pics) || data.invoiceNumberVersion !== INVOICE_NUMBER_VERSION)) {
        return this.readRevisionSnapshot();
      }
      measurePerformance('hydrate', () => {
        if (view === 'catalog') {
          data.products = data.products.map(product => hydrateProduct(product, data.materials, data.finishings));
        } else syncCatalog(data);
      });
      return snapshot;
    };
    if (!this.pool || orderId) return load();
    return this.posSnapshots.read(view, () => readPosVersion(this.pool), load);
  }

  async readPosSessionUsers() {
    if (!this.pool) return this.readUsers();
    const load = async () => {
      const snapshot = await readProjectedPosUsers(this.pool);
      snapshot.data = (snapshot.data || []).filter(user => user.active !== false && !user.deletedAt)
        .map(user => ({ ...publicUser(user), sessionVersion: Number(user.sessionVersion || 1) }));
      return snapshot;
    };
    const { data } = await this.posSnapshots.read('session-users', () => readPosVersion(this.pool, 'auth_users'), load);
    return data;
  }

  async readRevisionSession(digest) {
    if (!this.pool) return null;
    const { rows: [result] } = await this.pool.query(`
      SELECT session.row, r.principals->(session.row->>'userId') AS principal,
        r.generation, r.counters, r.promotion_boundaries
      FROM pos_security s CROSS JOIN app_data_revisions r
      CROSS JOIN LATERAL (SELECT s.data->'sessions'->$1::text AS row) session
      WHERE s.id = 'main' AND r.id = 'main' AND session.row IS NOT NULL
    `, [digest]);
    return result;
  }

  async readProjectState(client = this.pool) {
    if (this.split) return client === this.pool
      ? inSplitSnapshot(this.pool, splitReadBoard)
      : splitReadBoard(client);
    if (!this.pool) return { orders: this.memory.orders, pics: this.memory.pics, users: this.memory.users, cancellationRevision: this.memory.cancellationRevision || 0 };
    return (await client.query(`
      SELECT data->'pics' AS pics, data->'users' AS users,
        COALESCE((data->>'cancellationRevision')::integer, 0) AS "cancellationRevision",
        ${projectBoardProjection} AS orders
      FROM app_state WHERE id = 'main'
    `, [PRODUCTION_STATUSES])).rows[0];
  }

  async readProjectOrder(id) {
    if (this.split) return splitOrder(this.pool, { id });
    if (!this.pool) return structuredClone(this.memory.orders.find(order => order.id === id));
    const result = await this.pool.query(`
      SELECT entry AS order FROM app_state, jsonb_array_elements(data->'orders') AS orders(entry)
      WHERE app_state.id = 'main' AND entry->>'id' = $1 LIMIT 1
    `, [id]);
    return result.rows[0]?.order;
  }

  notifyProjectCommit(patch) {
    try { this.onProjectCommit?.(patch); }
    catch (error) { console.error('Project Management synchronization:', error); }
  }

  async readUsers() {
    if (!this.pool) return structuredClone(this.memory.users || []);
    const result = await this.pool.query("SELECT data->'users' AS users FROM app_state WHERE id = 'main'");
    return result.rows[0]?.users || [];
  }

  async readCoreState(keys) {
    if (!this.split) return this.read();
    return splitCore(this.pool, keys);
  }

  async readRepeatCustomerState(name) {
    if (!this.split) return this.read();
    return { orders: await splitRepeatOrders(this.pool, name) };
  }

  async readBriefingState() {
    if (!this.split) return this.read();
    return (await this.readSplitBootstrap()).data;
  }

  async readOrderHistoryState({ from, to }) {
    if (!this.split) return this.readRevisionSnapshot(['orders']);
    const iso = (day, ending) => {
      const date = day && new Date(day + (ending ? 'T23:59:59.999+08:00' : 'T00:00:00.000+08:00'));
      return date && Number.isFinite(+date) ? date.toISOString() : null;
    };
    return inSplitSnapshot(this.pool, async client => ({
      data: { orders: await splitDatedRecords(client, 'orders', iso(from), iso(to, true)) },
      meta: posSnapshot(await splitMetadata(client)).meta
    }));
  }

  async readReportState(range) {
    if (!this.split) return this.read();
    return inSplitSnapshot(this.pool, async client => {
      const state = await splitCore(client, catalogNormalizationKeys.concat('customers'));
      const from = range.from.toISOString(), to = range.to.toISOString();
      state.orders = await splitReportOrders(client, to, order => projectReportOrder(order, range));
      state.cashReceipts = await splitDatedRecords(client, 'cashReceipts', from, to);
      state.goodsReturns = await splitDatedRecords(client, 'goodsReturns', from, to);
      state.depositLedger = await splitDatedRecords(client, 'depositLedger', null, to);
      return measurePerformance('hydrate', () => syncCatalog(state));
    });
  }

  async readStockMovementState({ start, canViewOrders }) {
    const keys = ['materials', 'inventory', 'stockMovements', 'catalogOptions'];
    if (!this.split) return (await this.readRevisionSnapshot(canViewOrders ? [...keys, 'orders'] : keys)).data;
    return inSplitSnapshot(this.pool, async client => {
      const state = await splitCore(client, keys.filter(key => key !== 'stockMovements'));
      const from = start === undefined ? null : new Date(start).toISOString();
      const to = start === undefined ? null : new Date(start + 86_400_000 - 1).toISOString();
      state.stockMovements = await splitDatedRecords(client, 'stockMovements', from, to);
      const codes = canViewOrders ? [...new Set(state.stockMovements.filter(row => !row.orderId && row.orderCode)
        .map(row => row.orderCode))] : [];
      state.orders = codes.length ? (await splitRecords(client, 'orders',
        "invoice_code = ANY($1::text[]) AND invoice_code <> ''", [codes])).map(row => row.payload) : [];
      return state;
    });
  }

  async readCustomerState(options) {
    if (!this.split) return this.readRevisionSnapshot();
    return inSplitSnapshot(this.pool, async client => ({
      data: await splitCustomerScope(client, options), meta: posSnapshot(await splitMetadata(client)).meta
    }));
  }

  async readOrderState(orderId, related = [], { reservations = false } = {}) {
    if (!this.split) return this.read();
    return inSplitSnapshot(this.pool, async client => {
      const state = await splitCore(client);
      state.orders = (await splitRecords(client, 'orders',
        reservations ? 'record_id = $1 OR reserves_stock' : 'record_id = $1', [orderId])).map(row => row.payload);
      for (const section of related) {
        const predicate = section === 'auditLogs' ? "payload->'metadata'->>'orderId' = $1" : 'order_id = $1';
        state[section] = (await splitRecords(client, section, predicate, [orderId])).map(row => row.payload);
      }
      return measurePerformance('hydrate', () => syncCatalog(state));
    });
  }

  async read() {
    if (this.split) return (await this.readRevisionSnapshot()).data;
    if (!this.pool) return syncCatalog(structuredClone(this.memory));
    const result = await measurePerformance('db_read', () => this.pool.query("SELECT data FROM app_state WHERE id = 'main'"));
    return measurePerformance('hydrate', () => syncCatalog(result.rows[0].data));
  }

  async readRawInventoryState() {
    if (this.split) return inSplitSnapshot(this.pool, client => splitReadState(client));
    if (!this.pool) return structuredClone(this.memory);
    const { rows: [row] } = await this.pool.query("SELECT data FROM app_state WHERE id = 'main'");
    return row.data;
  }

  async readInventoryCycle() {
    if (!this.pool) return structuredClone(this.memory.inventoryCycle);
    const { rows: [row] } = await this.pool.query("SELECT data->'inventoryCycle' AS cycle FROM app_state WHERE id = 'main'");
    return row.cycle;
  }

  async readStockScanCatalog() {
    const { materials, inventory, stockScanBarcodes, inventoryCycle } = this.memory;
    if (!this.pool) return structuredClone({ materials, inventory, stockScanBarcodes, inventoryCycle });
    const { rows: [row] } = await this.pool.query(`SELECT data->'materials' AS materials, data->'inventory' AS inventory,
      data->'stockScanBarcodes' AS "stockScanBarcodes", data->'inventoryCycle' AS "inventoryCycle" FROM app_state WHERE id = 'main'`);
    return row;
  }

  async readStockScanControls() {
    if (!this.pool) return structuredClone(this.memory.stockScanBarcodes.controls);
    const { rows: [row] } = await this.pool.query("SELECT data->'stockScanBarcodes'->'controls' AS controls FROM app_state WHERE id = 'main'");
    return row.controls;
  }

  async readStockScanMaterial(barcode) {
    if (!this.pool) {
      const entity = stockScanEntity(this.memory, barcode);
      const materialId = entity?.startsWith("material:") ? entity.slice(9) : null;
      const match = materialId && this.memory.materials.find(row => row.id === materialId);
      const matches = row => Boolean(materialId && (row.materialId === materialId || row.id === materialId || match && row.sku === match.sku));
      return structuredClone({ materialId, materials: this.memory.materials.filter(matches), inventory: this.memory.inventory.filter(matches) });
    }
    const { rows: [row] } = await this.pool.query(`
      WITH target AS MATERIALIZED (
        SELECT data->'materials' AS materials, data->'inventory' AS inventory,
          substring(data->'stockScanBarcodes'->'byCode'->>$1 FROM '^material:(.+)$') AS material_id
        FROM app_state WHERE id = 'main'
      ), identity AS MATERIALIZED (
        SELECT materials, inventory, material_id, jsonb_path_query_first(materials, '$[*] ? (@.id == $id)',
          jsonb_build_object('id', material_id))->>'sku' AS sku FROM target
      )
      SELECT material_id AS "materialId",
        jsonb_path_query_array(materials, '$[*] ? (@.id == $id || @.sku == $sku)', vars) AS materials,
        jsonb_path_query_array(inventory, '$[*] ? (@.materialId == $id || @.sku == $sku)', vars) AS inventory
      FROM identity CROSS JOIN LATERAL jsonb_build_object('id', material_id, 'sku', sku) AS vars
      WHERE material_id IS NOT NULL
    `, [barcode]);
    return row || { materialId: null, materials: [], inventory: [] };
  }

  async readStockScanStaff(barcode = null) {
    if (!this.pool) return stockScanStaffRows(this.memory).filter(person => barcode === null || person.barcode === barcode);
    const { rows: [row] } = await this.pool.query(`
      SELECT CASE WHEN $1::text IS NULL THEN ${stockScanStaffSql}
        ELSE jsonb_path_query_array(${stockScanStaffSql}, '$[*] ? (@.barcode == $code)', jsonb_build_object('code', $1::text))
        END AS staff FROM app_state WHERE id = 'main'
    `, [barcode]);
    return row.staff;
  }

  async readStockScanHistory(actorId, offset, limit) {
    if (this.split) return (await splitRecords(this.pool, 'stockMovements',
      "payload->>'source' = 'BARCODE' AND payload->>'actorId' = $1", [actorId], { offset, limit })).map(row => row.payload);
    if (!this.pool) {
      return structuredClone(this.memory.stockMovements.filter(move => move.source === "BARCODE" && move.actorId === actorId).slice(offset, offset + limit));
    }
    const { rows } = await this.pool.query(`
      SELECT move
      FROM app_state, jsonb_array_elements(data->'stockMovements') WITH ORDINALITY AS m(move, position)
      WHERE id = 'main' AND move->>'source' = 'BARCODE' AND move->>'actorId' = $1
      ORDER BY position OFFSET $2 LIMIT $3
    `, [actorId, offset, limit]);
    return rows.map(row => row.move);
  }

  async readStockScanCorrection(movementId) {
    if (this.split) return inSplitSnapshot(this.pool, async client => {
      const state = await splitCore(client, ['materials', 'inventory', 'stockScanBarcodes', 'inventoryCycle']);
      const rows = await splitRecords(client, 'stockMovements', "record_id = $1 OR payload->>'reversalOf' = $1", [movementId]);
      return { ...state, stockMovements: rows.map(row => row.payload) };
    });
    if (!this.pool) {
      const { materials, inventory, stockMovements, stockScanBarcodes, inventoryCycle } = this.memory;
      return structuredClone({ materials, inventory, stockScanBarcodes, inventoryCycle, stockMovements: stockMovements.filter(move => move.id === movementId || move.reversalOf === movementId) });
    }
    const { rows: [row] } = await this.pool.query(`
      SELECT data->'materials' AS materials, data->'inventory' AS inventory,
        data->'stockScanBarcodes' AS "stockScanBarcodes", data->'inventoryCycle' AS "inventoryCycle",
        jsonb_path_query_array(data, '$.stockMovements[*] ? (@.id == $movement || @.reversalOf == $movement)',
          jsonb_build_object('movement', $1::text)) AS "stockMovements"
      FROM app_state WHERE id = 'main'
    `, [movementId]);
    return row;
  }

  async withStateWrite(work) {
    const client = await measurePerformance('db_acquire', () => this.pool.connect());
    const finishMutation = startPerformance('db_mutation');
    let lockedWork, connectionFailure, result, splitChange;
    const onClientError = error => { connectionFailure ??= error; };
    client.on('error', onClientError);
    const onLocked = () => { lockedWork = startPerformance('locked_work'); };
    try {
      await client.query('BEGIN');
      const update = await work(client, onLocked);
      ({ result, splitChange } = update);
      const { projectPatch } = update;
      lockedWork?.();
      lockedWork = undefined;
      const committed = measurePerformance('commit', () => client.query('COMMIT'));
      if (this.onProjectCommit && (projectPatch?.orders || projectPatch?.pics || projectPatch?.users)) {
        const { orders, pics, users, cancellationRevision } = projectPatch;
        // Enqueue while holding the row lock so socket acknowledgement order cannot reorder events.
        const notify = (this.projectCommitQueue || Promise.resolve()).then(() =>
          committed.then(() => this.notifyProjectCommit({ orders, pics, users, cancellationRevision })));
        this.projectCommitQueue = notify.catch(() => {});
        await committed;
        await measurePerformance('postcommit', () => notify);
      } else await committed;
    } catch (error) {
      if (!connectionFailure) {
        try { await client.query('ROLLBACK'); }
        catch (rollbackError) { connectionFailure ??= rollbackError; }
      }
      if (connectionFailure && !error.code) {
        throw Object.assign(new Error('Koneksi database terputus', { cause: error }), { code: 'DB_CONNECTION_LOST' });
      }
      throw error;
    } finally {
      lockedWork?.();
      finishMutation();
      client.removeListener('error', onClientError);
      client.release(Boolean(connectionFailure));
    }
    if (splitChange) await measurePerformance('postcommit', () => this.onSplitCommit?.('projects'));
    return result;
  }

  async mutateUsers(mutator) {
    if (this.split) return this.mutate(mutator, { scope: { kind: 'login' } });
    if (!this.pool) return this.mutate(mutator);
    const update = await this.withStateWrite(async (client, onLocked) => {
      const { rows: [state] } = await measurePerformance('locked_read', () => client.query(`
        SELECT data->'startupNormalizationVersion' AS "startupNormalizationVersion", data->'users' AS users
        FROM app_state WHERE id = 'main' FOR UPDATE
      `));
      onLocked();
      if (!startupReady(state)) return {};
      checkMutationActor(state);
      const before = new Map([['users', JSON.stringify(state.users)]]);
      const value = await measurePerformance('mutation', () => mutator(state));
      const patch = JSON.stringify(state.users) === before.get('users') ? {} : { users: state.users };
      await measurePerformance('revision_write', () => writePatchWithRevisions(client, before, patch));
      return { result: { value }, projectPatch: patch };
    });
    return update ? update.value : this.mutate(mutator);
  }

  async mutateProjectPic(orderId, mutator) {
    if (this.split) return this.mutate(mutator, { scope: { kind: 'order', orderId } });
    if (!this.pool) return this.mutate(mutator);
    const update = await this.withStateWrite(async (client, onLocked) => {
      const { rows: [row] } = await measurePerformance('locked_read', async () => {
        // A joined projection evaluated before lock acquisition can still contain
        // the previous order after waiting on another instance's commit.
        await client.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
        onLocked();
        return client.query(`
        SELECT (SELECT jsonb_object_agg(key, value) FROM jsonb_each(data) WHERE key = ANY($1::text[])) AS state,
          chosen.position - 1 AS position, chosen.entry AS order,
          jsonb_path_query_array(data, '$.auditLogs[0 to 1999]') AS "auditLogs",
          ${legacyInvoiceSql} AS "legacyInvoices"
        FROM app_state
        LEFT JOIN LATERAL (
          SELECT entry, position FROM jsonb_array_elements(data->'orders') WITH ORDINALITY AS all_orders(entry, position)
          WHERE entry->>'id' = $2 ORDER BY position LIMIT 1
        ) AS chosen ON true
        WHERE id = 'main'
        `, [projectOrderKeys, orderId]);
      });
      const { state, order } = row;
      if (!startupReady(state) || row.legacyInvoices || state.invoiceNumberVersion !== INVOICE_NUMBER_VERSION ||
          state.stockSchemaVersion !== STOCK_SCHEMA_VERSION || !Array.isArray(state.pics)) return {};
      state.orders = order ? [order] : [];
      state.activities = [];
      state.auditLogs = row.auditLogs;
      checkMutationActor(state);
      const before = JSON.stringify(order);
      const beforeAudit = JSON.stringify(state.auditLogs);
      // These are the order-level portions of syncCatalog needed by PIC edits.
      // This route never changes stock reservations, invoice numbers, or payments.
      initializeCatalogSettings(state);
      initializeItemWorkflow(state);
      initializeStockState(state);
      const value = await measurePerformance('mutation', () => mutator(state));
      const nextOrder = JSON.stringify(order);
      const audit = JSON.stringify(state.auditLogs);
      if (nextOrder === before && !state.activities.length && audit === beforeAudit) return { result: { value } };

      await measurePerformance('revision_write', async () => {
        await client.query(`
          UPDATE app_state SET data = jsonb_set(
            jsonb_set(data, ARRAY['orders', $1::text], $2::jsonb),
            '{activities}', $3::jsonb || COALESCE(data->'activities', '[]'::jsonb)
          ) || CASE WHEN $4::jsonb IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('auditLogs', $4::jsonb) END,
          updated_at = NOW() WHERE id = 'main'
        `, [row.position, nextOrder, JSON.stringify(state.activities), audit === beforeAudit ? null : audit]);
        if (nextOrder !== before) await writeDataRevisions(client, { groups: ['orders'] });
      });
      // Read the complete board, including other instances' commits, within the
      // same transaction. Only the order that changed is written above.
      const projectPatch = this.onProjectCommit && nextOrder !== before
        ? { orders: (await this.readProjectState(client)).orders } : null;
      return { result: { value }, projectPatch };
    });
    return update ? update.value : this.mutate(mutator);
  }


  async mutateOperational(options, mutator) {
    if (!this.pool) return this.mutate(mutator);
    const { kind, orderId, requestId, creatorId, trackedQuote } = options;
    const checkout = kind === 'create' || kind === 'edit';
    const payment = kind === 'cash-payment';
    const stock = kind === 'stock';
    if (this.split) return this.mutate(mutator, { scope: { ...options, kind: payment ? 'payment' : kind,
      reservations: Boolean(stock || payment || checkout && trackedQuote) } });
    const keys = [...operationalKeys];
    if (checkout || payment) keys.push('customers');
    if (kind === 'create') keys.push('nextOrderNumber');
    const update = await this.withStateWrite(async (client, onLocked) => {
      const row = await measurePerformance('locked_read', async () => {
        await measurePerformance('lock_wait', () => client.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE"));
        onLocked();
        return readOperationalWriteState(client, keys, {
          orderId, creatorId, creationRequestId: kind === 'create' ? requestId : null,
          paymentRequestId: payment ? requestId : null, stockRequestId: stock ? requestId : null,
          stockReservations: Boolean(stock || payment || checkout && trackedQuote)
        });
      });
      const { state, orders, movement, operation } = row;
      if (!startupReady(state) || row.legacyInvoices || !Array.isArray(state.pics) ||
          state.catalogVersion !== 17 || state.inventoryCycle?.status === ACTUAL_STOCK_SETUP ||
          Object.entries(initVersions).some(([key, version]) => state[key] !== version)) return {};
      if (kind === 'create' && !Number.isSafeInteger(state.nextOrderNumber) || movement && movement.unit == null) return {};

      const before = measurePerformance('comparison', () => new Map(Object.entries(state)
        .map(([key, value]) => [key, JSON.stringify(value)])));
      const target = orders.find(row => row.position !== null);
      const original = target ? JSON.stringify(target.order) : null;
      const priorInventory = state.inventoryCycle?.status === 'TESTING' ? new Set(state.inventory.map(inventoryRowKey)) : null;
      state.orders = orders.map(row => row.order);
      state.activities = [];
      state.auditLogs = [];
      state.stockMovements = movement ? [movement] : [];
      if (payment) {
        const { roots } = customerRoots(state);
        const customerId = target?.order.customerId || options.customerId;
        const root = roots.get(customerId) || customerId;
        const ids = root ? [...new Set([root, ...[...roots].filter(([, id]) => id === root).map(([id]) => id)])] : [];
        state.depositLedger = await measurePerformance('locked_read', () => readLedgerForCustomers(client, ids));
        state.cashReceipts = [];
        state.customerOperations = operation ? [operation] : [];
      }
      measurePerformance('hydrate', () => syncCatalog(state));
      checkMutationActor(state);
      assertEditableVersion(state, requestContext.getStore()?.edit);
      const value = await measurePerformance('mutation', () => mutator(state));
      const actorId = requestContext.getStore()?.userId || null;
      const actor = state.users.find(user => user.id === actorId) || { id: null, name: 'Sistem' };
      if (priorInventory) initialTestingBalances(state, priorInventory, actor, new Date().toISOString());
      tagInventoryMovements(state, movement ? 1 : 0, actorId);
      await syncStockScanBarcodes(state, client);

      const { patch, additions, replacement } = measurePerformance('comparison', () => {
        const patch = Object.fromEntries(keys.filter(key => state[key] !== undefined && JSON.stringify(state[key]) !== before.get(key))
          .map(key => [key, state[key]]));
        const additions = {
          orders: state.orders.slice(0, state.orders.length - orders.length),
          activities: state.activities, auditLogs: state.auditLogs,
          stockMovements: state.stockMovements.slice(0, state.stockMovements.length - (movement ? 1 : 0)),
          cashReceipts: state.cashReceipts,
          customerOperations: state.customerOperations?.slice(operation ? 1 : 0)
        };
        const replacement = target && orderId && JSON.stringify(target.order) !== original ? target : null;
        return { patch, additions: Object.fromEntries(Object.entries(additions).filter(([, rows]) => rows?.length)), replacement };
      });
      await measurePerformance('revision_write', () => writeOperationalChanges(client, before, patch, additions, replacement));
      // Build the current board under the same row lock. withStateWrite publishes
      // it after commit and protects notification ordering within the instance.
      const projectPatch = this.onProjectCommit && (replacement || additions.orders)
        ? { orders: (await this.readProjectState(client)).orders, pics: patch.pics, users: patch.users }
        : { pics: patch.pics, users: patch.users };
      return { result: { value }, projectPatch };
    });
    return update ? update.value : this.mutate(mutator);
  }

  async mutateScoped(scope, mutator) {
    return this.mutate(mutator, { scope });
  }

  async mutate(mutator, { stockScan = false, checkStockReservations = true, rawInventory = false, startup = false, scope = null } = {}) {
    // Stock Scan locks the same row as manual adjustments and POS. Only DTF
    // reservation totals enter the scanner; order data stays on the server.
    const stockSections = ["materials", "inventory", "stockMovements", "auditLogs", "inventoryCycle"];
    const openingEntities = state => {
      const keys = new Set(state.inventoryCycle.openingKeys);
      return [...state.materials.filter(row => keys.has(`material:${row.id}`)),
        ...state.products.filter(row => keys.has(`product:${row.id}`))].map(row =>
        [row.id, row.sku, row.deletedAt, row.archivedAt, row.stock, row.stockMethod, row.stockUnit, row.stockNeedsCount]);
    };
    const finishStockWrite = (state, before, actorId) => {
      if (!before.cycle) return;
      if (before.cycle === ACTUAL_STOCK_SETUP && (state.stockMovements.length !== before.movements ||
          !isDeepStrictEqual(state.inventory, before.inventory) || !stockScan && (!isDeepStrictEqual(shirtReservations(state), before.reservations) ||
          !isDeepStrictEqual(openingEntities(state), before.entities)))) assertStockWritable(state);
      const actor = state.users.find(user => user.id === actorId) || { id: null, name: "Sistem" };
      if (!stockScan && before.keys) initialTestingBalances(state, before.keys, actor, new Date().toISOString());
      tagInventoryMovements(state, before.movements, actorId);
    };
    const inventoryBefore = state => {
      const cycle = !rawInventory && state.inventoryCycle?.status;
      return { cycle, movements: state.stockMovements?.length || 0,
        keys: !stockScan && cycle === "TESTING" ? new Set(state.inventory.map(inventoryRowKey)) : null,
        inventory: cycle === ACTUAL_STOCK_SETUP ? structuredClone(state.inventory) : null,
        reservations: !stockScan && cycle === ACTUAL_STOCK_SETUP ? shirtReservations(state) : null,
        entities: !stockScan && cycle === ACTUAL_STOCK_SETUP ? openingEntities(state) : null };
    };
    const actorId = requestContext.getStore()?.userId || null;
    if (!this.pool) {
      const pending = this.mutationQueue.then(async () => {
        const before = inventoryBefore(this.memory);
        const draft = stockScan
          ? { ...structuredClone(Object.fromEntries([...stockSections, "users", "stockScanBarcodes"].map(key => [key, this.memory[key]]))),
              stockScanStaff: stockScanStaffRows(this.memory),
              stockScanReservations: checkStockReservations ? shirtReservations(this.memory) : null }
          : rawInventory ? structuredClone(this.memory) : syncCatalog(structuredClone(this.memory));
        checkMutationActor(draft);
        assertEditableVersion(draft, requestContext.getStore()?.edit);
        const result = await mutator(draft);
        finishStockWrite(draft, before, actorId);
        if (!stockScan && !rawInventory) await syncStockScanBarcodes(draft);
        const keys = stockScan || rawInventory ? stockSections : Object.keys(draft);
        const previous = new Map(keys.map(key => [key, JSON.stringify(this.memory[key])]));
        const patch = Object.fromEntries(keys.filter(key => draft[key] !== undefined && previous.get(key) !== JSON.stringify(draft[key])).map(key => [key, draft[key]]));
        advanceMemoryRevisions(this.dataRevisions, previous, patch);
        if (stockScan || rawInventory) Object.assign(this.memory, patch);
        else { this.memory = draft; this.notifyProjectCommit(patch); }
        return result;
      });
      this.mutationQueue = pending.catch(() => {});
      return pending;
    }
    return this.withStateWrite(async (client, onLocked) => {
      let splitSelection;
      const selected = await measurePerformance('locked_read', async () => {
        if (this.split) {
          await measurePerformance('lock_wait', () => client.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE"));
          onLocked();
          splitSelection = await readSplitMutation(client, scope);
          if (stockScan) {
            splitSelection.state.stockScanStaff = stockScanStaffRows(splitSelection.state);
            splitSelection.state.dtfOrders = checkStockReservations ? await splitShirtOrders(client) : [];
          }
          return splitSelection.state;
        }
        if (startup) return readStartupState(client);
        const { rows: [row] } = await client.query(stockScan ? `
        SELECT jsonb_build_object('materials', data->'materials', 'inventory', data->'inventory',
          'stockMovements', data->'stockMovements', 'auditLogs', data->'auditLogs', 'users', data->'users',
          'stockScanBarcodes', data->'stockScanBarcodes', 'inventoryCycle', data->'inventoryCycle', 'stockScanStaff', ${stockScanStaffSql},
          'dtfOrders', CASE WHEN $2::boolean THEN ${stockScanDtfOrdersSql} ELSE '[]'::jsonb END) AS data
        FROM app_state WHERE id = 'main' FOR UPDATE
        ` : "SELECT data FROM app_state WHERE id = 'main' FOR UPDATE", stockScan ? [DTF_SHIRT_PRODUCT.id, checkStockReservations] : []);
        return row.data;
      });
      if (!this.split) onLocked();
      const before = measurePerformance('comparison', () => new Map(Object.entries(selected).map(([key, value]) => [key, comparisonValue(key, value)])));
      const beforeInventory = inventoryBefore(selected);
      const draft = stockScan || rawInventory ? selected : measurePerformance('hydrate', () => syncCatalog(selected));
      if (stockScan) {
        draft.stockScanReservations = shirtReservations({ orders: draft.dtfOrders });
        delete draft.dtfOrders;
      }
      checkMutationActor(draft);
      assertEditableVersion(draft, requestContext.getStore()?.edit);
      const result = await measurePerformance('mutation', () => mutator(draft, client));
      finishStockWrite(draft, beforeInventory, actorId);
      if (!stockScan && !rawInventory) await syncStockScanBarcodes(draft, client);
      // Send only changed top-level sections; retain the row lock and atomicity.
      // PostgreSQL still owns a single JSONB document; this is not a table split.
      const patch = measurePerformance('comparison', () => Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
        (!stockScan && !rawInventory || stockSections.includes(key)) && comparisonValue(key, value) !== before.get(key))));
      if (this.split) {
        await measurePerformance('revision_write', async () => {
          await writeSplitRecords(client, splitSelection.records, patch, Boolean(scope));
          await writePatchWithRevisions(client, before, patch, splitCorePatch(patch));
        });
        const splitChange = Boolean(patch.orders || patch.pics || patch.users && scope?.kind !== 'login' || patch.cancellationRevision !== undefined);
        if (splitChange) await client.query('SELECT pg_notify($1, $2)', [splitEventChannel, 'projects']);
        return { result, splitChange };
      }
      await measurePerformance('revision_write', () => writePatchWithRevisions(client, before, patch));
      return { result, projectPatch: patch };
    });
  }
}
