import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { picColor } from '../public/item-workflow.js';
import { thermalDate } from '../public/thermal-documents.js';
import { Store } from '../lib/store.js';
import { writePatchWithRevisions } from '../lib/data-revisions.js';
import { canonical } from '../lib/canonical-json.js';
import { captureSplitBackup, restoreSplitBackup } from '../lib/split-backups.js';
import { basket, retailId } from '../scripts/performance/generate-fixtures.js';
import { withRuntimeFixture } from '../scripts/performance/split-fixture.js';
import { login, withServer } from '../scripts/performance/support.js';

const skip = process.env.MANNA_PERF_ISOLATED !== '1' || !process.env.PERF_DATABASE_URL
  ? 'Requires the loopback synthetic PostgreSQL fixture' : false;
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const paymentPath = order => '/api/orders/' + order.id + '/payments';
const orderPath = order => '/api/order-history/' + order.id;
const itemPath = order => '/api/orders/' + order.id + '/items/' + order.items[0].itemId;
const startedAt = Date.now();

function comparePayloads(value) {
  const identities = new Map();
  function convert(value, key) {
    if (Array.isArray(value)) return value.map(entry => convert(entry));
    if (value && typeof value === 'object') {
      const view = { ...value };
      if (/^[a-f0-9-]{36}$/i.test(view.id || '') &&
          view.designPicColor === picColor({ id: view.id })) view.designPicColor = '<unassigned-generated-hue>';
      return Object.fromEntries(Object.entries(view).sort(([a], [b]) => a.localeCompare(b, 'en')).map(([k, v]) => [k, convert(v, k)]));
    }
    if (typeof value !== 'string') return value;
    if (key === 'balanceVersion' || key === 'version' && /^[a-f0-9]{64}$/.test(value)) return '<concurrency-token>';
    const time = Date.parse(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && time >= startedAt && time <= Date.now() + 1000) return '<generated-time>';
    if (key === 'occurredAt' || key === 'committedAt') return '<event-time>';
    if (key === 'launchUrl' && value.startsWith('mannaprint://open?job=')) return '<print-capability>';
    return value.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi, id => {
      if (!identities.has(id)) identities.set(id, 'uuid-' + identities.size);
      return identities.get(id);
    });
  }
  return convert(value);
}

function firstDifference(expected, actual, path = '') {
  if (expected === actual) return null;
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return path;
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const key of keys) {
    const found = firstDifference(expected[key], actual[key], path + '.' + key);
    if (found) return found;
  }
  return null;
}

async function response(client, path, method, payload, status = 200) {
  const result = await client.request(path, method, payload);
  assert.equal(result.status, status, path.replace(/\/[a-f0-9-]{36}/g, '/:id') + ' ' + JSON.stringify(result.data).slice(0, 350));
  return result.data;
}

async function withProjectStream(origin, client, work) {
  const abort = new AbortController();
  try {
    const reply = await fetch(origin + '/api/projects/events', {
      headers: { Cookie: client.cookie }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)])
    });
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('content-type'), /^text\/event-stream/);
    const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const read = async () => {
      while (!buffer.includes('\n\n')) {
        const next = await reader.read();
        assert.equal(next.done, false);
        buffer += next.value;
      }
      const end = buffer.indexOf('\n\n');
      const frame = buffer.slice(0, end).split('\n');
      buffer = buffer.slice(end + 2);
      return { name: frame.find(line => line.startsWith('event: '))?.slice(7),
        data: JSON.parse(frame.find(line => line.startsWith('data: '))?.slice(6) ?? 'null') };
    };
    assert.equal((await read()).name, 'project.ready');
    return await work(read);
  } finally { abort.abort(); }
}

const create = (client, customer, requestId, items, extra = {}) => response(client, '/api/orders', 'POST', {
  requestId, customerId: customer.id, customerName: customer.name, phone: customer.phone, items,
  fileReadiness: 'READY', confirmed: true, ...extra
}, 201);

async function printClaim(client, origin, kind, order, paymentId) {
  const job = await response(client, '/api/print-jobs', 'POST', { orderId: order.id, paymentId, kind }, 201);
  const token = new URL(job.launchUrl).searchParams.get('job');
  const reply = await fetch(origin + '/print-helper/claim', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(reply.status, 200);
  const { document } = await reply.json();
  assert.equal(document.date, thermalDate(order.createdAt));
  return { ...document, date: order.createdAt };
}

async function exercise(storage) {
  return withRuntimeFixture({ orders: 1000, storage }, (url, fixture) =>
    withServer(url, { storage }, async ({ origin }) => {
      const owner = await login(origin), cashier = await login(origin, 'perf-00'), printer = await login(origin, 'perf-01');
      const evidence = {};
      const check = async (label, client, path, method = 'GET', payload, status = 200) => {
        const data = await response(client, path, method, payload, status);
        evidence[label] = { status, data };
        return data;
      };
      const client = fixture.customer;
      await check('bootstrap', cashier, '/api/bootstrap?view=pos');
      await check('master', owner, '/api/bootstrap?view=master');
      await check('search-customer', cashier, '/api/customers/suggestions?name=' + encodeURIComponent(client.name) + '&strong=yes');
      await check('basket', cashier, '/api/orders/check', 'POST', { items: basket(5), includeItems: true, includeRevision: true });
      await check('forbidden-cart', printer, '/api/orders/check', 'POST', { items: basket(1) }, 403);
      await check('historical-invoice', owner, '/api/order-history/' + fixture.oldestId);
      await check('repeat-customer-history', cashier, '/api/repeat-order?customerName=' + encodeURIComponent(client.name)
        + '&phone=' + encodeURIComponent(client.phone));
      await check('repeat-old-invoice', cashier, '/api/orders/' + fixture.oldestId + '/repeat', 'POST', {});
      const production = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1, finishing: [] };
      const draft = await create(cashier, client, 'parity-create', [production, basket(1)[0]]);
      evidence.created = draft;
      const edited = await check('edit', cashier, '/api/orders/' + draft.id, 'PUT', {
        customerId: client.id, customerName: client.name, phone: client.phone,
        items: [{ ...production, itemId: draft.items[0].itemId, quantity: 2 }, { ...basket(1)[0], itemId: draft.items[1].itemId }]
      });
      const po = await check('po', cashier, paymentPath(draft), 'POST', {
        type: 'PO', poNumber: 'SYNTH-PO-24', requestId: 'parity-po'
      });
      assert.equal(po.paidAmount, 0);
      const dp = await check('partial', cashier, paymentPath(draft), 'POST', {
        method: 'QRIS', amount: 40000, requestId: 'parity-dp'
      });
      assert.equal(dp.paidAmount, 40000);
      const depositPath = '/api/customers/' + client.id + '/deposit';
      await check('deposit', owner, depositPath, 'POST', {
        kind: 'OPENING', amount: 20000, note: 'Saldo awal sintetis', requestId: 'parity-opening'
      });
      const payment = { method: 'TRANSFER', reference: 'SYNTH-REF-24', customerId: client.id,
        amount: edited.total - 50000, depositAmount: 10000, requestId: 'parity-settle' };
      const paid = await check('settle', cashier, paymentPath(draft), 'POST', payment);
      assert.equal(paid.paidAmount, paid.total);
      await check('retry-payment', cashier, paymentPath(draft), 'POST', payment);
      assert.equal((await check('receipts', owner, '/api/orders/' + draft.id + '/cash-receipts')).length, 2);
      await check('refund-deposit', owner, depositPath, 'POST', {
        kind: 'REFUND', method: 'TRANSFER', amount: 2500, note: 'Refund sintetis', requestId: 'parity-refund'
      });
      const receiptId = paid.payments.find(row => row.method === 'QRIS').id;
      evidence.invoice = await printClaim(owner, origin, 'invoice', paid);
      evidence.receipt = await printClaim(owner, origin, 'payment', paid, receiptId);
      evidence.workOrder = await printClaim(printer, origin, 'work-order', paid);
      await check('assign-pic', owner, itemPath(paid) + '/design-pic', 'PATCH', { designPic: 'Operator Simulasi A' });
      let item;
      for (const [from, status] of [['DESAIN', 'CETAK'], ['CETAK', 'FINISHING'], ['FINISHING', 'SELESAI']]) {
        item = await check('transition-' + status, owner, itemPath(paid) + '/project-status', 'PATCH', { expectedStatus: from, status });
        assert.equal(item.item.status, status);
      }
      const ready = await response(owner, orderPath(paid));
      await check('pickup', owner, itemPath(paid) + '/pickup', 'POST', {
        source: 'PROJECT_MANAGEMENT', pickedUpBy: 'Pengambil Simulasi', expectedStatusEnteredAt: ready.items[0].statusEnteredAt
      });
      const retail = await create(cashier, client, 'parity-retail', [{ productId: retailId, quantity: 3 }]);
      await check('retail-sale', cashier, paymentPath(retail), 'POST', { method: 'TUNAI', amount: retail.total, requestId: 'parity-retail-pay' });
      const returned = await check('return', cashier, '/api/orders/' + retail.id + '/returns', 'POST', {
        requestId: 'parity-return', reason: 'DEFECT', note: 'Barang retur simulasi',
        defectReceived: true, replacementDelivered: true, lines: [{ itemId: retail.items[0].itemId, quantity: 1 }]
      });
      assert.equal(returned.lines[0].quantity, 1);
      await check('return-history', owner, '/api/orders/' + retail.id + '/returns');
      const toCancel = await create(cashier, client, 'parity-cancel', [production]);
      await check('cancel-payment', cashier, paymentPath(toCancel), 'POST', { amount: toCancel.total, method: 'TUNAI', requestId: 'parity-cancel-pay' });
      const approval = await check('cancellation-request', cashier, '/api/orders/' + toCancel.id + '/cancellation-requests',
        'POST', { requestId: 'parity-approval', reasonCategory: 'CUSTOMER_CANCELLED', reason: 'Pembatalan simulasi' });
      await check('cancellation-decision', owner, '/api/cancellations/' + approval.id + '/decision', 'POST', {
        decision: 'APPROVED', confirmed: true, expectedDeposit: toCancel.total
      });
      const created = await create(cashier, { name: 'Pelanggan Baru Unik 24', phone: '085311223344' }, 'parity-new-customer', [production]);
      evidence.newCustomer = created;
      assert.ok(created.customerId);
      const staff = (await response(owner, '/api/stock/scan/staff')).staff.find(row => row.role === 'OWNER');
      const material = (await response(owner, '/api/stock/scan/catalog')).materials.find(row => row.sku.startsWith('PERF-MAT-') && row.barcode);
      const scanned = await response(owner, '/api/stock/scan/catalog/' + material.barcode);
      const scanInput = { direction: 'OUT', requestId: 'c12e251a-c7dc-4ca0-bc2c-513e22ba3412', staffBarcode: staff.barcode,
        items: [{ materialId: scanned.material.id ?? scanned.material.materialId, quantity: 2,
          version: scanned.material.version, barcode: material.barcode, reason: "INTERNAL" }] };
      const scan = await check('stock-scan', owner, '/api/stock/scan/commit', 'POST', scanInput);
      assert.equal(scan.movements[0].change, -2);
      await check('stock-scan-retry', owner, '/api/stock/scan/commit', 'POST', scanInput);
      await check('stock-history', owner, '/api/stock/scan/history');
      await check('order-detail', owner, orderPath(paid));
      await check('customer-history', owner, '/api/customers/' + client.id);
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar' }).format(new Date());
      await check('report', owner, '/api/reports?from=' + day + '&to=' + day);
      await check('report-historical-period', owner, '/api/reports?from=2026-12-01&to=2026-12-07');
      await check('report-historical-machine-filter', owner, '/api/reports?from=2026-12-01&to=2026-12-07&machineId=mach-mug');
      await check('report-historical-no-money', printer, '/api/reports?from=2026-12-01&to=2026-12-07', 'GET', undefined,
        printer.user.permissions.includes('reports.view') ? 200 : 403);
      await check('history-by-date', owner, '/api/order-history?from=' + day + '&to=' + day + '&q=' + paid.code);
      await check('stock-balances', owner, '/api/stock-balances');
      await check('revision', owner, '/api/data-revisions?view=pos&notifications=yes');
      return comparePayloads(evidence);
    }));
}

test('legacy and split HTTP parity for POS, Deposit, approval, inventory, reports and print documents', { skip, timeout: 120000 }, async () => {
  const baseline = await exercise('legacy');
  const split = await exercise('split');
  const difference = firstDifference(baseline, split);
  if (difference) {
    const parts = difference.slice(1).split('.');
    const read = obj => parts.reduce((value, key) => value?.[key], obj);
    assert.fail('Semantic difference at ' + difference + ' (' + JSON.stringify(read(baseline)) +
      ' vs ' + JSON.stringify(read(split)) + ')');
  }
  assert.equal(hash(split), hash(baseline));
  console.log(JSON.stringify({ parityScenarios: Object.keys(split).length, semanticDigest: hash(split) }));
});

test('split runtime fails closed and restores payments, inventory and revisions after injected rollback', { skip, timeout: 120000 }, async () => {
  await withRuntimeFixture({ orders: 1000, storage: 'split' }, async (databaseUrl, fixture) => {
    const denied = new Store(databaseUrl, {});
    try { await assert.rejects(denied.init(), /Storage mode does not match/); }
    finally { await denied.pool.end(); }
    assert.throws(() => new Store(databaseUrl, { MANNA_STORAGE_MODE: 'split', NODE_ENV: 'production', MANNA_PERF_ISOLATED: '1' }));
    const source = new pg.Pool({ connectionString: databaseUrl });
    try {
      const order = await withServer(databaseUrl, { storage: 'split' }, async ({ origin }) => {
        const owner = await login(origin);
        const created = await create(owner, fixture.customer, 'recovery-create', basket(1));
        const payment = { requestId: 'recovery-payment', amount: created.total, method: 'TUNAI' };
        const stock = await response(owner, '/api/stock-balances');
        await source.query(`CREATE FUNCTION synthetic_fail_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.section = 'cashReceipts' THEN RAISE EXCEPTION 'synthetic receipt failure'; END IF;
          RETURN NEW; END $$;
          CREATE TRIGGER synthetic_fail_receipt BEFORE INSERT ON manna_runtime_records
          FOR EACH ROW EXECUTE FUNCTION synthetic_fail_receipt()`);
        const failed = await owner.request(paymentPath(created), 'POST', payment);
        assert.ok(failed.status >= 400);
        assert.equal((await response(owner, orderPath(created))).paidAmount, 0);
        const after = await response(owner, '/api/stock-balances');
        assert.deepEqual(after.inventory, stock.inventory);
        await source.query('DROP TRIGGER synthetic_fail_receipt ON manna_runtime_records');
        const accepted = await response(owner, paymentPath(created), 'POST', payment);
        const retry = await response(owner, paymentPath(created), 'POST', payment);
        assert.equal(retry.payments.length, 1);
        assert.equal(retry.paidAmount, accepted.total);
        return accepted;
      });
      const id = 'daily:2099-12-31';
      await source.query(`CREATE FUNCTION synthetic_fail_capture() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'synthetic backup capture failure'; END $$;
        CREATE TRIGGER synthetic_fail_capture BEFORE INSERT ON manna_runtime_backup_records
        FOR EACH STATEMENT EXECUTE FUNCTION synthetic_fail_capture()`);
      await assert.rejects(captureSplitBackup(source, id), /synthetic backup capture failure/);
      assert.equal((await source.query('SELECT digest FROM manna_runtime_backups WHERE id = $1', [id])).rowCount, 0);
      await source.query('DROP TRIGGER synthetic_fail_capture ON manna_runtime_backup_records');
      const snapshot = await captureSplitBackup(source, id);
      assert.equal(snapshot.summary.orders, fixture.counts.orders + 1);
      await withRuntimeFixture({ orders: 0, jobs: 0, storage: 'split', emptyRecoveryTarget: true }, async destinationUrl => {
        const destination = new pg.Pool({ connectionString: destinationUrl });
        try {
          await destination.query(`CREATE FUNCTION synthetic_fail_restore() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.section = 'cashReceipts' THEN RAISE EXCEPTION 'synthetic restore failure'; END IF;
            RETURN NEW; END $$;
            CREATE TRIGGER synthetic_fail_restore BEFORE INSERT ON manna_runtime_records
            FOR EACH ROW EXECUTE FUNCTION synthetic_fail_restore()`);
          const initialCore = (await destination.query('SELECT data FROM app_state')).rows;
          await assert.rejects(restoreSplitBackup(source, destination, id), /synthetic restore failure/);
          assert.equal((await destination.query('SELECT 1 FROM manna_runtime_records LIMIT 1')).rowCount, 0);
          assert.deepEqual((await destination.query('SELECT data FROM app_state')).rows, initialCore);
          await destination.query('DROP TRIGGER synthetic_fail_restore ON manna_runtime_records');
          await restoreSplitBackup(source, destination, id);
          const restored = await captureSplitBackup(destination, id);
          assert.deepEqual(restored.summary, snapshot.summary);
          const canonicalRows = "SELECT section, position, payload FROM manna_runtime_records ORDER BY section, position";
          const [before, after] = await Promise.all([source.query(canonicalRows), destination.query(canonicalRows)]);
          assert.equal(hash(after.rows), hash(before.rows));
          const state = "SELECT data FROM app_state WHERE id = 'main'";
          const revisions = "SELECT * FROM app_data_revisions WHERE id = 'main'";
          for (const query of [state, revisions, "SELECT code, product_id, target_key, kind FROM pos_product_barcodes ORDER BY code"]) {
            const [a, b] = await Promise.all([source.query(query), destination.query(query)]);
            assert.deepEqual(b.rows, a.rows);
          }
        } finally { await destination.end(); }
        await withServer(destinationUrl, { storage: 'split' }, async ({ origin }) => {
          const owner = await login(origin);
          const detail = await response(owner, orderPath(order));
          assert.equal(detail.total, order.total);
          assert.equal(detail.paidAmount, order.paidAmount);
          assert.equal(detail.payments[0].cashReceiptId, order.payments[0].cashReceiptId);
        });
      });
    } finally { await source.end(); }
  });
});

test('two split instances publish committed Project Management updates over SSE and deduplicate payments', { skip, timeout: 90000 }, async () => {
  await withRuntimeFixture({ orders: 1000, storage: 'split' }, async (url, fixture) => {
    await withServer(url, { storage: 'split' }, first => withServer(url, { storage: 'split' }, async second => {
      const [owner, remote] = await Promise.all([login(first.origin), login(second.origin)]);
      const draft = await create(owner, fixture.customer, 'two-instance-create', [
        { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1 }
      ]);
      const input = { amount: draft.total, method: 'TUNAI', requestId: 'two-instance-payment' };
      const [paid, retry] = await Promise.all([owner, remote].map(client =>
        response(client, paymentPath(draft), 'POST', input)));
      assert.equal(paid.payments[0].id, retry.payments[0].id);
      assert.equal(paid.paidAmount, draft.total);
      const picPath = itemPath(paid) + '/design-pic';
      const currentPic = async () => (await response(remote, '/api/projects/sync')).orders
        .find(row => row.id === draft.id)?.items[0]?.designPic;
      const eventPic = async (read, expected) => {
        for (;;) {
          const event = await read();
          const change = event.data?.delta?.changes?.find(row => row.id === draft.id);
          if (change?.items[0]?.designPic === expected) return;
        }
      };
      const candidates = ['Operator Simulasi A', 'Operator Simulasi B'];
      let assigned;
      await withProjectStream(second.origin, remote, async read => {
        const competing = await Promise.all([owner, remote].map((client, index) => client.request(picPath, 'PATCH', {
          designPic: candidates[index], expectedDesignPic: ''
        })));
        assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
        assigned = candidates[competing.findIndex(result => result.status === 200)];
        await eventPic(read, assigned);
        assert.equal(await currentPic(), assigned);
      });
      const otherPic = candidates.find(value => value !== assigned);
      await response(owner, picPath, 'PATCH', { designPic: otherPic, expectedDesignPic: assigned });
      await withProjectStream(second.origin, remote, async read => {
        const deadline = Date.now() + 3000;
        let snapshot = await currentPic();
        while (snapshot !== otherPic && Date.now() < deadline) {
          await sleep(25);
          snapshot = await currentPic();
        }
        assert.equal(snapshot, otherPic);
        await response(owner, picPath, 'PATCH', { designPic: assigned, expectedDesignPic: otherPic });
        await eventPic(read, assigned);
      });
    }));
  });
});


test('actual split worker loss before and after commit, lost acknowledgement and retry', { skip, timeout: 120000 }, async () => {
  await withRuntimeFixture({ orders: 1000, storage: 'split' }, async (url, fixture) => {
    for (const fault of ['before', 'after', 'ack']) {
      let original;
      const body = { method: 'TUNAI', requestId: 'fault-payment-' + fault };
      await withServer(url, { storage: 'split',
        probe: new URL('../scripts/performance/split-commit-probe.js', import.meta.url).href, commitFault: fault
      }, async ({ origin }) => {
        const client = await login(origin);
        original = await create(client, fixture.customer, 'fault-create-' + fault, basket(1));
        body.amount = original.total;
        const reply = await client.request(paymentPath(original), 'POST', body).catch(() => null);
        if (fault === 'ack') assert.equal(reply?.status, 503);
        else assert.equal(reply, null);
      });
      await withServer(url, { storage: 'split' }, async ({ origin }) => {
        const client = await login(origin);
        const before = await response(client, orderPath(original));
        assert.equal(before.paidAmount, fault === 'before' ? 0 : body.amount);
        const paid = await response(client, paymentPath(original), 'POST', body);
        const replay = await response(client, paymentPath(original), 'POST', body);
        assert.equal(paid.payments.length, 1);
        assert.equal(replay.payments[0].id, paid.payments[0].id);
        assert.equal(replay.paidAmount, body.amount);
        const receipts = await response(client, '/api/orders/' + original.id + '/cash-receipts');
        assert.equal(receipts.length, 1);
        assert.equal(receipts[0].id, paid.payments[0].cashReceiptId);
      });
    }
  });
});


test('locked split mutation revalidates permissions and rolls back on database connection loss', { skip, timeout: 90000 }, async () => {
  await withRuntimeFixture({ orders: 1000, storage: 'split' }, (url, fixture) => withServer(url, { storage: 'split' }, async ({ origin }) => {
    const owner = await login(origin);
    const cashier = await login(origin, 'perf-00');
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const checkWaiting = async () => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const { rows } = await pool.query(`SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query = 'SELECT id FROM app_state WHERE id = ''main'' FOR UPDATE'`);
        if (rows.length === 1) return rows[0].pid;
        await sleep(25);
      }
      throw new Error('Expected a payment blocked on the business state lock.');
    };
    try {
      for (const fault of ['connection', 'permission']) {
        const draft = await create(owner, fixture.customer, 'lock-case-' + fault, basket(1));
        const pay = { requestId: 'locked-payment-' + fault, method: 'TUNAI', amount: draft.total };
        const blocker = await pool.connect();
        let attempt;
        try {
          await blocker.query('BEGIN');
          await blocker.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
          attempt = cashier.request(paymentPath(draft), 'POST', pay);
          const backend = await checkWaiting();
          if (fault === 'connection') {
            const terminated = await pool.query('SELECT pg_terminate_backend($1) AS terminated', [backend]);
            assert.equal(terminated.rows[0].terminated, true);
          } else {
            const { rows: [row] } = await blocker.query("SELECT data->'users' AS users FROM app_state WHERE id = 'main'");
            const before = new Map([['users', JSON.stringify(row.users)]]);
            const user = row.users.find(user => user.id === cashier.user.id);
            user.sessionVersion += 1;
            await writePatchWithRevisions(blocker, before, { users: row.users });
          }
          await blocker.query('COMMIT');
        } catch (error) {
          await blocker.query('ROLLBACK');
          throw error;
        } finally { blocker.release(); }
        const rejected = await attempt;
        if (fault === 'permission') assert.equal(rejected.status, 401);
        else assert.ok(rejected.status >= 400);
        assert.equal((await response(owner, orderPath(draft))).paidAmount, 0);
        assert.equal((await response(owner, '/api/orders/' + draft.id + '/cash-receipts')).length, 0);
        const authorized = fault === 'permission' ? await login(origin, 'perf-00') : cashier;
        const paid = await response(authorized, paymentPath(draft), 'POST', pay);
        assert.equal(paid.paidAmount, draft.total);
        assert.equal(paid.payments.length, 1);
      }
    } finally { await pool.end(); }
  }));
});

