import pg from 'pg';
import { hasCappedFl280Snapshot, printRollCapacity } from '../public/outdoor-sizing.js';
import { saleUnitProduct } from '../public/sale-units.js';
import { currentRollCalculationVersion, supportsRollPlacement } from '../public/roll-placement.js';
import { cancelled, unconfirmedDraft } from '../public/order-rules.js';

async function audit(client) {
  const catalog = await client.query(`
    SELECT product AS configuration
    FROM app_state AS s
    CROSS JOIN LATERAL jsonb_array_elements(s.data->'products') AS product
    WHERE s.id = 'main'
      AND (product->>'priceBasis' IN ('sqm', 'linear_m')
        OR product->>'category' IN ('Outdoor', 'LF Poster', 'LF Sticker')
        OR product->>'saleUnit' IN ('m²', 'm lari'))
    ORDER BY product->>'category', product->>'name'
  `);
  const products = catalog.rows.map(row => saleUnitProduct(row.configuration));
  const matte = products.find(product => product.id === 'lf-sticker-matte');
  const materialIds = [...new Set(Object.values(matte?.rollStockBindings || {}).flat().map(row => row.materialId))];
  const rollInventory = await client.query(`
    SELECT material->>'id' AS id, material->>'sku' AS sku, material->>'name' AS name,
           material->'rollWidthCm' AS "rollWidthCm", material->'active' AS active,
           stock->'quantity' AS balance, stock->>'unit' AS unit
    FROM app_state AS s
    CROSS JOIN LATERAL jsonb_array_elements(s.data->'materials') AS material
    LEFT JOIN LATERAL (
      SELECT stock
      FROM jsonb_array_elements(s.data->'inventory') AS stock
      WHERE stock->>'materialId' = material->>'id'
    ) AS inventory ON true
    WHERE s.id = 'main' AND material->>'id' = ANY($1::text[])
    ORDER BY material->>'sku'
  `, [materialIds]);
  const candidates = await client.query(`
    SELECT invoice->>'code' AS code, invoice->>'status' AS status, invoice->>'paymentStatus' AS "paymentStatus",
           invoice->'paidAmount' AS "paidAmount", invoice->'total' AS total,
           invoice->'paymentConfirmed' AS "paymentConfirmed", invoice->'confirmed' AS confirmed,
           invoice->>'confirmedAt' AS "confirmedAt", invoice->>'cancelledAt' AS "cancelledAt",
           invoice->>'canceledAt' AS "canceledAt", invoice->'cancelled' AS cancelled, invoice->'canceled' AS canceled,
           invoice->'invoiceDiscount'->'amount' AS "invoiceDiscount",
           item->>'productId' AS "productId", item->'rollCalculationVersion' AS "rollCalculationVersion",
           item->'rollPlacement' AS "rollPlacement", item->'billedLength' AS "billedLength",
           item->'imageWidthCm' AS "imageWidthCm", item->'imageLengthCm' AS "imageLengthCm",
           item->'allowanceCm' AS "allowanceCm", item->'quantity' AS quantity, item->'width' AS width,
           item->'stockConsumption' AS "stockConsumption", item->'unitPrice' AS "unitPrice",
           item->'baseTotal' AS "baseTotal", item->'priceBasis' AS "priceBasis"
    FROM app_state AS s
    CROSS JOIN LATERAL jsonb_array_elements(s.data->'orders') AS invoice
    CROSS JOIN LATERAL jsonb_array_elements(invoice->'items') AS item
    WHERE s.id = 'main'
      AND item->>'productId' = 'fl-280-glossy'
      AND item->>'rollCalculationVersion' = '2'
      AND item->'rollPlacement'->>'capacityCm' = '320'
      AND item->>'billedLength' = '3'
    ORDER BY invoice->>'code', item->>'itemId'
  `);

  const affected = candidates.rows.filter(hasCappedFl280Snapshot).map(row => {
    // Outdoor already stored the uncapped, rounded material length in this snapshot.
    const length = row.stockConsumption / row.quantity;
    const width = row.priceBasis === 'sqm' ? row.width : 1;
    const estimate = Math.round(width * length * row.quantity * row.unitPrice);
    const canEstimate = length > 3 && Number.isSafeInteger(row.unitPrice)
      && Number.isSafeInteger(row.baseTotal) && Number.isSafeInteger(estimate);
    const status = cancelled(row) ? 'Dibatalkan' : unconfirmedDraft(row) ? 'Draft'
      : row.paymentStatus === 'LUNAS' || row.paymentConfirmed && row.paidAmount >= row.total ? 'Lunas' : 'Belum Lunas';
    return {
      invoice:row.code, status, ukuranCm:[row.imageWidthCm,row.imageLengthCm], lebihanCm:row.allowanceCm,
      jumlah:row.quantity, tarifSnapshot:row.unitPrice, panjangTagihTercatatM:row.billedLength,
      panjangTagihSimulasiM:canEstimate ? length : null, hargaCetakTercatat:row.baseTotal,
      simulasiHargaCetak:canEstimate ? estimate : null, selisihCetak:canEstimate ? estimate - row.baseTotal : null,
      diskonNotaSnapshot: row.invoiceDiscount || 0
    };
  });

  return {
    catalog: products.map(product => {
      const version = currentRollCalculationVersion(product);
      return {
        id:product.id, sku:product.sku, name:product.name, category:product.category, active:product.active !== false,
        deleted:Boolean(product.deletedAt), saleUnit:product.saleUnit, price:product.price,
        billingIncrement:product.billingIncrement ?? .5, automaticPlacement:supportsRollPlacement(product),
        configuredRollCapacities:product.rollCapacities ?? product.outdoorCapacities ?? null,
        posRollCapacities:Object.fromEntries(product.widths.map(width => [width,printRollCapacity(product,width,version)])),
        wholesaleBasis:product.wholesaleBasis || 'quantity', wholesaleEnabled:Boolean(product.wholesaleEnabled),
        fixedSizes:(product.fixedSizeVariants || []).map(variant => variant.label), note:product.note
      };
    }),
    whiteMatte: { bindings:matte?.rollStockBindings ?? {}, inventory:rollInventory.rows },
    matchedSnapshots:candidates.rowCount,
    affected: Object.fromEntries(['Draft','Belum Lunas','Lunas','Dibatalkan']
      .map(status => [status,affected.filter(row => row.status === status)]))
  };
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL harus tersedia di lingkungan eksekusi audit.');
  process.exitCode = 1;
} else {
  const client = new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10_000});
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '15s'");
    const result = await audit(client);
    await client.query('COMMIT');
    console.log(JSON.stringify(result,null,2));
  } catch (error) {
    console.error('Audit read-only gagal.', /^[A-Z0-9_]+$/.test(error.code || '') ? error.code : '');
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
