import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogRecordVersions } from '../lib/data-sync-routes.js';
import { editableVersion } from '../lib/data-revisions.js';
import { finishingRecordVersionKey } from '../public/finishing-types.js';
import { repairFinishingIdentity } from '../scripts/repair-finishing-identity.js';
import {
  cuttingCode, cuttingName, fixtureMapping, sharedFinishingId, smallCuttingCode, startLegacyFinishingStage, stickerProductId
} from './helpers/legacy-finishing.js';
import { stockTestLogin } from './helpers/stock-scan-server.js';

const databaseUrl = process.env.TEST_SECURITY_DATABASE_URL;
const master = '/api/data-refresh?view=master&section=catalog';
const editPath = row => `/api/finishings/${row.id}?originalFinishingCode=${encodeURIComponent(row.code)}`;
const match = value => ({ headers: { 'X-Manna-Record-Version': value } });
const token = (data, row) => data.recordVersions[finishingRecordVersionKey(row)];
const line = { productId: stickerProductId, quantity: 10, finishing: [{ id: sharedFinishingId }] };
const quote = owner => owner.ok('/api/orders/check', 'POST', { items: [line], includeItems: true });
const invoice = owner => owner.ok('/api/orders', 'POST', {
  customerName: 'Pelanggan Uji Identitas', phone: '081200000091', items: [line]
});

test('snapshot katalog dan versi backend menormalkan tipe finishing lama dengan cara yang sama', () => {
  const row = { id: 'fin-test-legacy', code: 'FIN-LAMA', name: 'Cutting Uji' };
  const catalog = catalogRecordVersions({ finishings: [row] });
  const normalized = { finishings: [{ ...row, type: 'CUTTING' }] };
  assert.equal(catalog[finishingRecordVersionKey(row)], editableVersion(normalized, { collection: 'finishings', ...row }));
});

for (const engine of ['memory', 'postgres']) {
  test(`edit finishing lama memvalidasi record yang dipilih dalam ${engine}`, {
    skip: engine === 'postgres' && !databaseUrl, timeout: 60_000
  }, async t => {
    const { base } = await startLegacyFinishingStage(t, engine === 'postgres' ? databaseUrl : '');
    const owner = await stockTestLogin(base);
    const other = await stockTestLogin(base);
    const { data: initial } = await owner.ok(master);
    const boot = await owner.ok('/api/bootstrap?view=master');
    const primary = initial.finishings.find(row => row.code === cuttingCode);
    const secondary = initial.finishings.find(row => row.code === smallCuttingCode);
    const product = initial.allProducts.find(row => row.id === stickerProductId);
    assert.equal(primary.id, secondary.id);
    assert.equal(product.finishing.find(row => row.id === primary.id).code, cuttingCode);
    assert.equal(initial.recordVersions['finishings/' + sharedFinishingId], undefined);
    assert.ok(token(initial, primary));
    assert.ok(token(initial, secondary));
    assert.notEqual(token(initial, primary), token(initial, secondary));
    assert.equal(token(initial, primary), token(boot, primary));
    assert.equal(token(initial, secondary), token(boot, secondary));
    assert.equal((await owner.request(editPath(primary), 'PUT', primary)).status, 428);
    for (const method of ['PUT', 'DELETE']) {
      const ambiguous = await owner.request('/api/finishings/' + primary.id, method, primary);
      assert.equal(ambiguous.status, 409);
      assert.equal(ambiguous.body.code, 'AMBIGUOUS_FINISHING_ID');
    }

    const originalQuote = (await quote(owner)).items[0];
    const savedInvoice = await invoice(owner);
    assert.equal(originalQuote.finishingTotal, 46_500);
    const editedSecondary = await other.ok(editPath(secondary), 'PUT', {
      ...secondary, name: 'Uji Laminating', price: 9000, type: 'LAMINATING',
      rule: 'length', quantitySource: 'size', categories: ['Print A3+'],
      priceTiers: [{ min: 5, max: 15, price: 8500 }], active: false
    }, match(token(initial, secondary)));
    assert.deepEqual([editedSecondary.id, editedSecondary.type, editedSecondary.active, editedSecondary.rule,
      editedSecondary.quantitySource, editedSecondary.price], [sharedFinishingId, 'LAMINATING', false, 'length', 'size', 9000]);
    assert.deepEqual(editedSecondary.priceTiers, [{ min: 5, max: 15, price: 8500 }]);
    assert.deepEqual(editedSecondary.categories, ['Print A3+']);

    const { data: beforeOrder } = await other.ok(master);
    assert.ok(beforeOrder.finishingDisplayOrder.CUTTING.includes(primary.id));
    assert.equal(beforeOrder.finishingDisplayOrder.LAMINATING.at(-1), secondary.id);
    const groups = { ...beforeOrder.finishingDisplayOrder, CUTTING: [...beforeOrder.finishingDisplayOrder.CUTTING].reverse() };
    await other.ok('/api/finishings/display-order', 'PUT', { groups }, match(beforeOrder.recordVersions['finishings/display-order']));
    const { data: ordered } = await owner.ok(master);
    assert.equal(token(ordered, primary), token(initial, primary));
    assert.notEqual(token(ordered, secondary), token(initial, secondary));

    const edited = await owner.ok(editPath(primary), 'PUT', { ...primary, code: cuttingCode + '-EDIT' }, match(token(initial, primary)));
    assert.equal(edited.id, primary.id);
    assert.equal(edited.code, cuttingCode + '-EDIT');
    const { data: renamed } = await owner.ok(master);
    const refreshedProduct = renamed.allProducts.find(row => row.id === product.id);
    assert.deepEqual(refreshedProduct.finishingIds, product.finishingIds);
    assert.deepEqual(refreshedProduct.finishing.find(row => row.id === primary.id), edited);
    assert.equal((await quote(owner)).items[0].subtotal, originalQuote.subtotal);
    assert.deepEqual((await owner.ok('/api/order-history/' + savedInvoice.id)).items[0].finishing, savedInvoice.items[0].finishing);

    const staleCode = await other.request(editPath(primary), 'PUT', primary, match(token(initial, primary)));
    assert.equal(staleCode.status, 409);
    assert.equal(staleCode.body.code, 'STALE_MASTER_DATA');
    const attempts = await Promise.all([owner, other].map((actor, index) => actor.request(editPath(edited), 'PUT', {
      ...edited, name: cuttingName + ' ' + index, price: edited.price + index + 1
    }, match(token(renamed, edited)))));
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
    assert.equal(attempts.find(result => result.status === 409).body.code, 'STALE_MASTER_DATA');
    const { data: afterConflict } = await owner.ok(master);
    assert.deepEqual(afterConflict.finishings.find(row => row.code === edited.code), attempts.find(result => result.status === 200).body);

    const codes = ['FIN-A3-CUT', 'FIN A3 CUT', 'FIN_A3_CUT'];
    const create = (code, index) => owner.request('/api/finishings', 'POST', {
      ...primary, id: sharedFinishingId, code, name: 'Cutting ID Uji ' + index
    });
    const created = await Promise.all(codes.map(create));
    assert.deepEqual(created.map(result => result.status), [201, 201, 201]);
    const ids = created.map(result => result.body.id);
    assert.equal(new Set(ids).size, codes.length);
    for (const id of ids) assert.match(id, /^fin-[0-9a-f-]{36}$/);
    assert.ok(!ids.includes(sharedFinishingId));
    assert.match((await create(codes[0].toLowerCase(), 4)).body.error, /Kode sudah digunakan/);
    const { data: afterCreate } = await owner.ok(master);
    assert.deepEqual(new Set(afterCreate.finishingDisplayOrder.CUTTING.slice(-3)), new Set(ids));
  });
}

test('perbaikan ID legacy PostgreSQL memverifikasi backup, menolak mapping ambigu dan mempertahankan snapshot', {
  skip: !databaseUrl, timeout: 60_000
}, async t => {
  const { base, pool } = await startLegacyFinishingStage(t, databaseUrl);
  const owner = await stockTestLogin(base);
  const savedInvoice = await invoice(owner);
  const originalQuote = (await quote(owner)).items[0];
  const read = async () => (await pool.query(
    "SELECT data, counters, updated_at FROM app_state CROSS JOIN app_data_revisions WHERE app_state.id = 'main' AND app_data_revisions.id = 'main'"
  )).rows[0];
  const setProducts = products => pool.query("UPDATE app_state SET data = data || $1::jsonb WHERE id = 'main'", [JSON.stringify({ products })]);
  const before = await read();
  const linkedProducts = fixtureMapping.expectedLinkedProducts;
  assert.deepEqual(await repairFinishingIdentity(pool, fixtureMapping), { status: 'dry-run', linkedProducts });
  await assert.rejects(repairFinishingIdentity(pool, { ...fixtureMapping, expectedLinkedProducts: linkedProducts + 1 }),
    /Jumlah produk terkait berubah/);
  assert.deepEqual(await read(), before);

  const conflicting = structuredClone(before.data.products);
  const product = conflicting.find(row => row.id === stickerProductId);
  product.finishing.find(row => row.id === sharedFinishingId).code = smallCuttingCode;
  await setProducts(conflicting);
  const withConflict = await read();
  await assert.rejects(repairFinishingIdentity(pool, fixtureMapping, { apply: true }), error => error.message.includes(product.sku));
  assert.deepEqual(await read(), withConflict);
  await setProducts(before.data.products);
  const tag = `finishing-identity-${sharedFinishingId}-v1`;
  const backup = async () => (await pool.query('SELECT data FROM app_state_backups WHERE tag = $1', [tag])).rows[0]?.data;
  assert.equal(await backup(), undefined);
  const results = await Promise.all([1, 2].map(() => repairFinishingIdentity(pool, fixtureMapping, { apply: true })));
  assert.deepEqual(results.map(result => result.status).sort(), ['already-split', 'applied']);
  const applied = results.find(result => result.status === 'applied');
  assert.equal(applied.linkedProducts, linkedProducts);
  assert.equal(applied.backupTag, tag);
  assert.deepEqual(await backup(), before.data);

  const after = await read();
  const expected = structuredClone(before.data);
  const renamed = expected.finishings.find(row => row.code === smallCuttingCode);
  renamed.id = applied.reassignedId;
  const order = expected.finishingDisplayOrder.CUTTING;
  order.splice(order.indexOf(sharedFinishingId) + 1, 0, renamed.id);
  assert.deepEqual(after.data, expected);
  assert.deepEqual(after.counters, { ...before.counters, finishings: before.counters.finishings + 1 });
  assert.deepEqual(await repairFinishingIdentity(pool, fixtureMapping), { status: 'already-split' });
  assert.deepEqual(await read(), after);
  const { data } = await owner.ok(master);
  const sticker = data.allProducts.find(row => row.id === stickerProductId);
  assert.ok(sticker.finishingIds.includes(sharedFinishingId));
  assert.ok(!sticker.finishingIds.includes(renamed.id));
  assert.deepEqual((await quote(owner)).items[0], originalQuote);
  assert.deepEqual((await owner.ok('/api/order-history/' + savedInvoice.id)).items[0].finishing, savedInvoice.items[0].finishing);
});
