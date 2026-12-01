import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { checksum, decryptBackup } from '../lib/backups.js';
import { databaseConfig } from '../lib/database-config.js';
import { stagingS3 } from './helpers/staging-s3.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const databaseUrl = process.env.TEST_SECURITY_DATABASE_URL;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const passphrase = 'isolated test archive passphrase';

async function image(color) {
  const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).png().toBuffer();
  return { name: 'berkas-uji.png', dataUrl: 'data:image/png;base64,' + bytes.toString('base64') };
}

function readMedia(base, path, user) {
  return fetch(base + path, { headers: user ? { cookie: user.cookie } : {} });
}

async function checkBrowserPo(base, owner, row) {
  const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const [name, value] = owner.cookie.split('=');
    await context.addCookies([{ name, value, url: base }]);
    const page = await context.newPage();
    // Mount the actual preview on the app origin without running the POS briefing.
    await page.goto(base + '/api/health');
    await page.evaluate(async purchaseOrder => {
      const { openPurchaseOrder } = await import('/po-documents.js');
      const dialog = document.createElement('dialog');
      dialog.innerHTML = '<div id="order-detail"></div>';
      document.body.append(dialog);
      const escapeHtml = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
      openPurchaseOrder({ row: purchaseOrder, dialog, escapeHtml, canDownload: true, toast: message => { throw new Error(message); } });
    }, row);
    await page.locator('dialog[open] .po-document-full').evaluate(image => image.decode());
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.getByRole('button', { name: 'Download Nota + PO (PDF)' }).click({ timeout: 8000 })
    ]);
    const pdf = await PDFDocument.load(await readFile(await download.path()));
    assert.equal(pdf.getPageCount(), 2);
  } finally {
    await browser.close();
  }
}

test('PO and promo storage survives retries, private access, isolated Postgres rollback and portable restore', {
  skip: !databaseUrl, timeout: 65_000
}, async t => {
  const fixture = await stagingS3(t);
  const schema = `media_${randomBytes(6).toString('hex')}`;
  const restoreSchema = `${schema}_restore`;
  const postgres = new pg.Pool(databaseConfig(databaseUrl));
  const inSchema = name => {
    const url = new URL(databaseUrl);
    url.searchParams.set('options', `-csearch_path=${name}`);
    return url.href;
  };
  await postgres.query(`CREATE SCHEMA ${schema}`);
  await postgres.query(`CREATE SCHEMA ${restoreSchema}`);
  t.after(async () => {
    await postgres.query(`DROP SCHEMA ${schema} CASCADE`);
    await postgres.query(`DROP SCHEMA ${restoreSchema} CASCADE`);
    await postgres.end();
  });

  const baseDisabled = await startStockTestServer(t, {
    databaseUrl: inSchema(schema), env: { ...fixture.env, R2_STORAGE_ENABLED: 'false' }
  });
  const ownerDisabled = await stockTestLogin(baseDisabled);
  const orderBody = {
    customerName: 'Pelanggan QA Storage', phone: '9876',
    items: [{ productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 }]
  };
  const legacyOrder = await ownerDisabled.ok('/api/orders', 'POST', orderBody);
  const legacyPo = await ownerDisabled.ok(`/api/orders/${legacyOrder.id}/payments`, 'POST', {
    type: 'PO', poNumber: 'QA-LEGACY', poAttachment: await image('white')
  });
  const legacyImage = legacyPo.payments.find(payment => payment.type === 'PO').poAttachment;
  assert.equal(legacyImage.storage, 'database');
  assert.match(legacyImage.dataUrl, /^data:image\/webp;base64,/);
  assert.equal(fixture.calls.length, 0);

  const base = await startStockTestServer(t, { databaseUrl: inSchema(schema), env: fixture.env });
  const owner = await stockTestLogin(base);
  await owner.ok('/api/users', 'POST', { name: 'QA Gudang', username: 'qa-gudang', pin: '4321', role: 'WAREHOUSE' });
  await owner.ok('/api/users', 'POST', { name: 'QA Kasir', username: 'qa-kasir', pin: '4321', role: 'CASHIER' });
  await owner.ok('/api/users', 'POST', { name: 'QA Laporan', username: 'qa-laporan', pin: '4321',
    role: 'WAREHOUSE', permissions: ['reports.view', 'reports.money'], reportScope: 'own' });
  const warehouse = await stockTestLogin(base, 'qa-gudang');
  const cashier = await stockTestLogin(base, 'qa-kasir');
  const reporter = await stockTestLogin(base, 'qa-laporan');
  const old = await owner.ok(`/api/order-history/${legacyOrder.id}`);
  assert.deepEqual(old.payments[0].poAttachment, legacyImage);

  const order = await owner.ok('/api/orders', 'POST', orderBody);
  const pay = `/api/orders/${order.id}/payments`;
  const poAttachment = await image('navy');
  const input = { type: 'PO', poNumber: 'QA-R2', requestId: randomUUID(), poAttachment };
  const [posted, replay] = await Promise.all([owner.ok(pay, 'POST', input), owner.ok(pay, 'POST', input)]);
  assert.equal(posted.code, order.code);
  assert.equal(posted.total, order.total);
  assert.equal(posted.paidAmount, 0);
  assert.equal(posted.payments.length, 1);
  assert.deepEqual(replay.payments, posted.payments);
  const file = posted.payments[0].poAttachment;
  assert.equal(file.storage, 'r2');
  assert.match(file.dataUrl, /^\/api\/media\/po\//);
  assert.equal(file.objectKey, undefined);
  assert.equal(fixture.objects.size, 1);

  const preview = await readMedia(base, file.dataUrl, cashier);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/webp');
  assert.match(preview.headers.get('cache-control'), /no-store/);
  assert.equal(digest(Buffer.from(await preview.arrayBuffer())), file.checksum);
  assert.equal((await readMedia(base, file.dataUrl)).status, 401);
  assert.equal((await readMedia(base, file.dataUrl, warehouse)).status, 404);
  assert.equal((await readMedia(base, file.dataUrl, reporter)).status, 404);
  assert.equal((await readMedia(baseDisabled, file.dataUrl, ownerDisabled)).status, 200);
  const rows = (await owner.ok('/api/reports')).purchaseOrders;
  const reportRow = rows.find(row => row.poNumber === 'QA-R2');
  assert.equal(reportRow.attachment.dataUrl, file.dataUrl);
  if (process.env.TEST_STOCK_SCAN_CHROME) await checkBrowserPo(base, owner, reportRow);
  assert.equal((await owner.ok(`/api/order-history/${order.id}`)).payments[0].poAttachment.dataUrl, file.dataUrl);

  // Exercise a real SQL UPDATE failure after the object upload succeeded.
  await postgres.query(`CREATE FUNCTION ${schema}.reject_test_media() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF position('QA-REJECT-STAGED-PO' in NEW.data::text) > 0 THEN RAISE EXCEPTION 'isolated write failure'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER reject_test_media BEFORE UPDATE ON ${schema}.app_state
      FOR EACH ROW EXECUTE FUNCTION ${schema}.reject_test_media();`);
  const failed = await owner.request(pay, 'POST', { type: 'PO', poNumber: 'QA-REJECT-STAGED-PO', poAttachment });
  assert.equal(failed.status, 503);
  assert.equal(fixture.objects.size, 1);
  assert.deepEqual((await owner.ok(`/api/order-history/${order.id}`)).payments, posted.payments);
  await postgres.query(`DROP TRIGGER reject_test_media ON ${schema}.app_state`);
  fixture.faults.set('PUT', 403);
  const denied = await owner.request(pay, 'POST', { type: 'PO', poNumber: 'QA-R2-DENIED', poAttachment });
  assert.equal(denied.status, 503);
  assert.equal(denied.body.code, 'R2_UNAVAILABLE');
  assert(!JSON.stringify(denied.body).includes('Upstream-only'));
  fixture.faults.delete('PUT');

  const campaignPath = '/api/home-campaign';
  const previous = (await owner.ok(campaignPath)).campaign;
  const banner = { id: 'test-promo', productId: 'poster-backlite-film', thumbnail: (await image('gold')).dataUrl };
  const saved = (await owner.ok(campaignPath, 'PUT', { ...previous, items: [banner] })).campaign;
  const row = saved.items[0];
  assert.match(row.thumbnail, /^\/api\/media\/campaign\//);
  assert.equal(row.thumbnailMeta.storage, 'r2');
  assert.equal(row.thumbnailMeta.objectKey, undefined);
  assert.equal((await readMedia(base, row.thumbnail, cashier)).status, 200);
  assert.equal((await readMedia(base, row.thumbnail, warehouse)).status, 404);
  const edited = (await owner.ok(campaignPath, 'PUT', {
    ...saved, items: [{ ...row, enabled: false, thumbnailMeta: { objectKey: 'untrusted', storage: 'r2' } }]
  })).campaign;
  assert.equal(edited.items[0].thumbnailMeta.id, row.thumbnailMeta.id);
  assert.equal(fixture.objects.size, 2);
  assert.equal((await readMedia(base, row.thumbnail, cashier)).status, 404);
  assert.equal((await readMedia(base, row.thumbnail, owner)).status, 200);

  const storedState = async () => (await postgres.query(`SELECT data FROM ${schema}.app_state WHERE id='main'`)).rows[0].data;
  const raw = await storedState();
  const stored = raw.orders.find(row => row.id === order.id).payments[0].poAttachment;
  assert.equal(stored.checksum, file.checksum);
  assert.match(stored.objectKey, /\/purchase-orders\//);
  assert.equal(stored.dataUrl, undefined);
  assert.equal(raw.homeCampaign.items[0].thumbnail, '');
  assert.match(raw.homeCampaign.items[0].thumbnailMeta.objectKey, /\/promotions\//);

  fixture.faults.set('GET', 500);
  assert.equal((await readMedia(base, file.dataUrl, owner)).status, 503);
  assert.equal((await owner.ok(`/api/order-history/${legacyOrder.id}`)).payments[0].poAttachment.dataUrl, legacyImage.dataUrl);
  const unavailableExport = await owner.request('/api/security/backups/export', 'POST', { pin: '4321', passphrase });
  assert.equal(unavailableExport.status, 503);
  fixture.faults.delete('GET');
  assert.deepEqual(await storedState(), raw);

  const snapshotId = 'daily:2001-01-01';
  await postgres.query(`INSERT INTO ${schema}.pos_daily_backups(id,data,digest) VALUES ($1,$2::jsonb,$3)`,
    [snapshotId, JSON.stringify(raw), checksum(raw)]);
  const archive = await owner.ok('/api/security/backups/export', 'POST', { pin: '4321', passphrase, snapshotId });
  const exported = (await decryptBackup(archive, passphrase)).data;
  const exportedImage = exported.orders.find(row => row.id === order.id).payments[0].poAttachment;
  assert.equal(exportedImage.storage, 'database');
  assert.equal(exportedImage.objectKey, undefined);
  assert.equal(digest(Buffer.from(exportedImage.dataUrl.split(',')[1], 'base64')), file.checksum);
  assert.match(exported.homeCampaign.items[0].thumbnail, /^data:image\/webp;base64,/);
  assert.deepEqual(exported.inventory, raw.inventory);
  assert.deepEqual(exported.products, raw.products);
  assert.deepEqual(await storedState(), raw);

  const directory = await mkdtemp(join(tmpdir(), 'manna-media-backup-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, 'storage-test.mannabackup');
  await writeFile(filename, JSON.stringify(archive));
  const restore = spawn(process.execPath, ['scripts/restore-backup.js', filename], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, DATABASE_URL: inSchema(schema), MANNA_RESTORE_DATABASE_URL: inSchema(restoreSchema),
      MANNA_BACKUP_PASSPHRASE: passphrase, MANNA_RESTORE_CONFIRM: 'EMPTY_DATABASE' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  const chunks = [];
  restore.stderr.on('data', data => chunks.push(data));
  const [code] = await once(restore, 'exit');
  assert.equal(code, 0, Buffer.concat(chunks).toString());
  const { rows: [restored] } = await postgres.query(`SELECT data FROM ${restoreSchema}.app_state WHERE id='main'`);
  assert.deepEqual(restored.data, exported);
});
