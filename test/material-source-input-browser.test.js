import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
const engine = process.env.TEST_MATERIAL_SOURCE_BROWSER || (executablePath ? 'chromium' : '');
const channel = process.env.TEST_MATERIAL_SOURCE_CHANNEL;
const screens = process.env.TEST_MATERIAL_SOURCE_SCREENSHOTS;
const baseline = process.env.TEST_MATERIAL_SOURCE_BASELINE;
const firstMaterial = 'mat-art150';
const secondMaterial = 'mat-a3-concorde-cream';
const sources = [{ materialId: firstMaterial, quantity: 125 }, { materialId: secondMaterial, quantity: 1000 }];

const baseProduct = {
  category: 'Merchandise', saleUnit: 'pcs', price: 12500, baseCost: 3500,
  productEditorVersion: 1, machineIds: ['mach-digital']
};

async function openProducts(browser, base, owner) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.context().addCookies([{ name: 'manna_session', value: owner.cookie.split('=')[1], url: base, httpOnly: true }]);
  page.setDefaultTimeout(9000);
  await page.goto(base);
  await page.locator('[data-view=master]').click();
  await page.locator('#add-master').waitFor();
  return page;
}

const sourceFields = page => page.locator('#product-form .pe-card-sources');
async function productionTab(page) {
  await page.getByRole('tab', { name: 'Kebutuhan Produksi' }).click();
  await sourceFields(page).first().waitFor();
}

async function checkWidths(page, expected) {
  const widths = await page.locator('#product-form [data-material-qty]:visible').evaluateAll(inputs => inputs.map(input => ({
    computed: getComputedStyle(input).width,
    actual: input.getBoundingClientRect().width,
    height: input.getBoundingClientRect().height,
    type: input.type, min: input.min, step: input.step, max: input.max
  })));
  assert.ok(widths.length);
  for (const sizes of widths) assert.deepEqual(sizes, {
    computed: `${expected}px`, actual: expected, height: 38, type: 'number', min: '0.0001', step: '0.0001', max: ''
  });
  assert.ok(await page.locator('.pe-scroll').evaluate(box => box.scrollWidth <= box.clientWidth + 1));
  return widths.length;
}

async function spin(input, engineName) {
  await input.fill('125');
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), '125.0001');
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), '125');
  if (engineName === 'chromium') {
    const padding = await input.evaluate(el => parseFloat(getComputedStyle(el).paddingRight));
    const { width } = await input.boundingBox();
    const x = width - padding - 7;
    await input.hover();
    await input.click({ position: { x, y: 13 } });
    assert.equal(await input.inputValue(), '125.0001', 'Native spinner increment with the pointer');
    await input.click({ position: { x, y: 25 } });
    assert.equal(await input.inputValue(), '125', 'Native spinner decrement with the pointer');
  }
}

async function screenshot(target, name) {
  if (screens) await target.screenshot({ path: join(screens, `${name}.png`), animations: 'disabled' });
}

test('Lebar 80 px pada Sumber Bahan dan spinner native tetap mendukung bahan desimal', {
  skip: !engine, timeout: 100000
}, async t => {
  const { [engine]: engineType } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await engineType.launch(channel ? { channel } : executablePath && engine === 'chromium'
    ? { executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {});
  t.after(() => browser.close());
  if (screens) await mkdir(screens, { recursive: true });

  if (baseline) {
    const base = await startStockTestServer(t, { cwd: baseline });
    const owner = await stockTestLogin(base);
    const product = await owner.ok('/api/products', 'POST', {
      ...baseProduct, name: 'Produk Uji Sumber Bahan', sku: 'QA-SUMBER-BAHAN', materialSources: sources
    });
    const page = await openProducts(browser, base, owner);
    await page.locator(`[data-edit-product="${product.id}"]`).click();
    await productionTab(page);
    assert.equal(await checkWidths(page, 62), 2);
    await sourceFields(page).locator('[data-material-qty]').first().hover();
    await screenshot(sourceFields(page), '01-sumber-bahan-sebelum-62px');
    await page.close();
  }

  const base = await startStockTestServer(t);
  const owner = await stockTestLogin(base);
  const page = await openProducts(browser, base, owner);
  const form = page.locator('#product-form');
  const rows = sourceFields(page).locator('[data-material-row]');
  const input = row => row.locator('[data-material-qty]');
  const add = form.getByRole('button', { name: '+ Tambah Bahan', exact: true });
  const save = () => Promise.all([
    page.waitForResponse(res => /\/api\/products(?:\/[^/]+)?$/.test(new URL(res.url()).pathname) && /POST|PUT/.test(res.request().method())),
    form.getByRole('button', { name: 'Simpan Produk', exact: true }).click()
  ]).then(async ([res]) => {
    assert.equal(res.ok(), true, await res.text());
    await form.waitFor({ state: 'hidden' });
    return res.json();
  });
  const choose = async (row, id) => {
    await row.locator('.material-picker-trigger').click();
    await page.locator(`[data-material-option="${id}"]`).click();
  };

  await page.locator('#add-master').click();
  await form.locator('[name=sku]').fill('QA-SUMBER-BAHAN');
  await form.locator('[name=name]').fill('Produk Uji Sumber Bahan');
  await form.locator('[name=category]').selectOption(baseProduct.category);
  await form.locator('[name=saleUnit]').selectOption(baseProduct.saleUnit);
  await form.locator('[name=machineId]').selectOption(baseProduct.machineIds[0]);
  await productionTab(page);
  await form.locator('[data-card-price]').fill(String(baseProduct.price));
  await form.locator('[data-card-cost]').fill(String(baseProduct.baseCost));
  await choose(rows.first(), sources[0].materialId);
  await spin(input(rows.first()), engine);
  await add.click();
  await choose(rows.nth(1), sources[1].materialId);
  await input(rows.nth(1)).fill('1000');
  assert.equal(await checkWidths(page, 80), 2);
  await input(rows.first()).hover();
  await screenshot(sourceFields(page), '02-sumber-bahan-sesudah-80px');
  await add.click();
  assert.equal(await checkWidths(page, 80), 3);
  await rows.last().locator('[data-remove-builder]').click();
  assert.equal(await checkWidths(page, 80), 2);
  await input(rows.first()).fill('0.375');
  await screenshot(sourceFields(page), '03-sumber-bahan-desimal');

  const product = await save();
  const quantities = product => product.materialSources.map(({ materialId, quantity }) => ({ materialId, quantity }));
  const expected = [{ materialId: firstMaterial, quantity: 0.375 }, sources[1]];
  assert.deepEqual(quantities(product), expected);
  assert.equal(product.baseCost, baseProduct.baseCost);
  const edit = id => page.locator(`[data-edit-product="${id}"]`).click();
  await edit(product.id);
  await productionTab(page);
  assert.equal(await input(rows.first()).inputValue(), '0.375');
  assert.equal(await input(rows.nth(1)).inputValue(), '1000');
  for (const width of [768, 561, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await checkWidths(page, 80), 2);
  }
  await screenshot(sourceFields(page), '04-sumber-bahan-mobile-320px');
  const edited = await save();
  assert.deepEqual(quantities(edited), expected);
  assert.equal(edited.baseCost, product.baseCost);

  await page.setViewportSize({ width: 1440, height: 960 });
  for (const [variantType, combinations] of [['Varian Bahan', false], ['Varian Ukuran', false], ['Varian Bahan', true]]) {
    const variants = ['Varian Satu', 'Varian Dua'].map((label, index) => ({
      id: `variant-${index}`, label, price: 15000, baseCost: 4500,
      materialSources: [expected[index]],
      combinations: combinations ? ['one', 'two'].map(subVariantId => ({
        subVariantId, price: 15000, active: true, materialSources: [expected[index]]
      })) : []
    }));
    const variant = await owner.ok('/api/products', 'POST', {
      ...baseProduct, name: `Produk Uji ${variantType}${combinations ? ' dan Opsi' : ''}`,
      sku: `QA-${variantType}-${combinations}`, hasMaterialVariants: true, variantType,
      ...(combinations ? { optionType: 'Sisi Cetak', subVariants: [{ id: 'one', label: '1 Sisi' }, { id: 'two', label: '2 Sisi' }] } : {}),
      materialVariants: variants
    });
    await page.reload();
    await page.locator('[data-view=master]').click();
    await edit(variant.id);
    await productionTab(page);
    assert.equal(await checkWidths(page, 80), combinations ? 4 : 2);
    assert.deepEqual(await rows.locator('[data-material-qty]').evaluateAll(inputs => inputs.map(el => Number(el.value))),
      combinations ? [0.375, 0.375, 1000, 1000] : [0.375, 1000]);
    if (combinations) await screenshot(sourceFields(page).first(), '05-sumber-bahan-kartu-varian');
    await form.getByRole('button', { name: 'Batal', exact: true }).click();
  }
});
