import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { canonical } from '../../lib/canonical-json.js';
import { basket, retailId } from './generate-fixtures.js';
import { get, login, summarize } from './support.js';

const pos = '/api/bootstrap?view=pos';
const cart = '/api/orders/check';
const catalog = '/api/data-refresh?view=pos&section=catalog';
const cashierNames = ['perf-00', 'perf-04', 'perf-08'];
const quote = (items, extra = {}) => ({ items, includeItems: true, includeRevision: true, validateRetailStock: true, ...extra });
const itemPath = (order, item) => '/api/orders/' + order.id + '/items/' + item.itemId;
const digest = data => createHash('sha256').update(canonical(data)).digest('hex');

function assertPrice(data, expected) {
  assert.equal(data.total, data.items.reduce((sum, item) => sum + item.subtotal, 0));
  if (expected !== undefined) assert.equal(data.total, expected);
}

function reviewedItems(items, calculated) {
  return items.map((item, index) => ({
    ...item, previewTotal: calculated.items[index].subtotal, unitPrice: calculated.items[index].unitPrice,
    reviewKey: calculated.items[index].reviewKey
  }));
}

export function summarizeRequests(events, stage, elapsedMs = null) {
  const entries = events.filter(event => event.stage === stage);
  const summaries = {};
  for (const name of ['all', ...new Set(entries.map(e => e.name))]) {
    const rows = name === 'all' ? entries : entries.filter(e => e.name === name);
    const success = rows.filter(e => e.status === 'ok');
    const errors = {};
    for (const row of rows.filter(e => e.status !== 'ok')) errors[row.status] = (errors[row.status] || 0) + 1;
    summaries[name] = {
      attempted: rows.length, succeeded: success.length, failed: rows.length - success.length,
      errorRate: rows.length ? (rows.length - success.length) / rows.length : null,
      ...summarize(success.map(({ elapsedMs, responseBytes, queueMs, timing }) => ({ elapsedMs, responseBytes, queueMs, timing })), errors)
    };
  }
  return { elapsedMs, requestsPerSecond: elapsedMs > 0 ? entries.length * 1000 / elapsedMs : null,
    successfulRequestsPerSecond: elapsedMs > 0 ? summaries.all.succeeded * 1000 / elapsedMs : null, operations: summaries };
}

export async function runReadinessWorkload(origin, url, fixture, options, report) {
  const { events, phases } = report;
  const table = (section, alias) => fixture.storage?.mode === 'split'
    ? "(SELECT payload AS " + alias + " FROM manna_runtime_records WHERE section = '" + section + "') split"
    : "app_state, jsonb_array_elements(data->'" + section + "') " + alias;
  const stateFilter = fixture.storage?.mode === 'split' ? '' : "id = 'main' AND ";
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  pool.on('error', error => console.error('Synthetic reconciliation connection:', error.code || 'DB_CONNECTION_LOST'));
  let stage = 'setup';
  const phase = name => {
    if (phases[stage]) phases[stage].endAt = Date.now();
    stage = name;
    phases[name] = { startAt: Date.now() };
  };
  async function hit(name, client, path, method = 'GET', payload, check, due, headers) {
    const at = Date.now();
    const event = { stage, name, at, queueMs: due === undefined ? 0 : Math.max(0, at - due) };
    try {
      const result = await client.request(path, method, payload, headers);
      event.elapsedMs = result.elapsedMs;
      event.responseBytes = result.responseBytes;
      if (options.runtimeSplitComparison) event.timing = result.timing;
      if (!(result.status >= 200 && result.status < 300)) {
        event.status = 'HTTP ' + result.status;
        if (/^[A-Z_]+$/.test(result.data?.code || '')) event.code = result.data.code;
        return undefined;
      }
      check?.(result.data);
      event.status = 'ok';
      return result.data;
    } catch (error) {
      event.status = error.name === 'AssertionError' ? 'mismatch' : (error.name || 'transport');
      event.elapsedMs = Date.now() - at;
      return undefined;
    } finally { events.push(event); }
  }

  try {
    phase('setup');
    const owner = await login(origin);
    const cashiers = [];
    for (const username of cashierNames) cashiers.push(await login(origin, username));
    const printer = await login(origin, 'perf-01');
    const warehouse = await login(origin, 'perf-02');
    const [cashier, second, navigator] = cashiers;
    const operations = new Map();
    const scheduled = name => operations.set(name, (operations.get(name) || 0) + 1);
    if (options.runtimeSplitComparison) report.scheduleRequired = operations;
    const master = await hit('master-bootstrap', owner, '/api/bootstrap?view=master');
    const balances = await hit('balances', owner, '/api/stock-balances');
    assert.ok(master && balances, 'Setup did not complete');
    const mug = master.allProducts.find(product => product.id === 'perf-mug');
    const retail = master.allProducts.find(product => product.id === retailId);
    const physical = balances.inventory.find(row => row.sku.startsWith('PERF-MAT-') && row.stockMethod === 'UNIT');
    assert.ok(mug && retail && physical, 'Fixture catalogue is incomplete');
    const retailStock = balances.inventory.find(row => row.sku === retail.retailStockSku);
    const readyJobs = master.orders.flatMap(order => order.items
      .filter(item => item.status === 'CETAK' && item.stockTiming !== 'SALE')
      .map(item => itemPath(order, item)));
    const picJobs = master.orders.flatMap(order => order.items
      .filter(item => item.status === 'DESAIN' && item.stockTiming !== 'SALE')
      .map(item => itemPath(order, item)));
    const writeInterval = options.writeIntervalSeconds * 1000;
    const cycles = Math.ceil(options.mixedSeconds / options.writeIntervalSeconds);
    assert.ok(readyJobs.length >= cycles && picJobs.length > cycles && retailStock, 'Fixture lacks eligible jobs or stock');
    const sku = physical.sku, stockPath = '/api/inventory/' + encodeURIComponent(sku);
    const mugItems = [{ productId: mug.id, quantity: 3 }];
    const retailItems = basket(1);
    const group = basket(5);
    const afterPrice = mug.price + 2_000;
    const counts = { created: new Map(), payments: 0, manualStock: 0, retailUsed: 0, deposit: 0 };
    const hashes = {};
    report.proof = hashes;
    const checkBootstrap = data => {
      assert.ok(data.products.some(row => row.id === retail.id));
      assert.ok(data.products.every(row => !Object.hasOwn(row, 'baseCost')));
      assert.ok(data.orders.every(row => !['DIAMBIL', 'BATAL', 'CANCELLED', 'CANCELED'].includes(row.status)));
    };
    const checkQuote = data => assertPrice(data);
    const adjust = async (id, due) => {
      const result = await hit('stock', warehouse, stockPath, 'PATCH', {
        change: 1, reason: 'Penyesuaian sintetis kesiapan POS', requestId: 'readiness-stock-' + id
      }, data => assert.equal(data.movement.change, 1), due);
      if (result) counts.manualStock++;
    };
    const readBurst = async (samples = 6) => {
      for (let i = 0; i < samples; i++) {
        await hit('cart', cashier, cart, 'POST', quote(group), checkQuote);
        await hit('bootstrap', navigator, pos, 'GET', undefined, checkBootstrap);
        await hit('catalog', second, catalog);
      }
    };

    if (options.masterSamples) {
      phase('master-isolated');
      for (let index = 0; index < options.masterSamples; index++) {
        await hit('master-bootstrap-isolated', owner, '/api/bootstrap?view=master', 'GET', undefined,
          data => assert.ok(data.allProducts.some(product => product.id === mug.id)));
      }
    }

    phase('warm');
    await readBurst(options.runtimeSplitComparison ? 24 : 6);
    phase('idle');
    await sleep(options.idleSeconds * 1000);

    phase('mixed');
    const start = phases.mixed.startAt;
    const mixedEnd = start + options.mixedSeconds * 1000;
    const cartPlan = async (offset, runner, cartLines, name) => {
      for (let due = start + offset; due < mixedEnd; due += 6000) {
        await sleep(Math.max(0, due - Date.now()));
        if (Date.now() >= mixedEnd) { events.push({ stage, name, at: Date.now(), status: 'slot-not-started' }); continue; }
        if (name === 'bootstrap') await hit(name, runner, pos, 'GET', undefined, checkBootstrap, due);
        else await hit(name, runner, cart, 'POST', quote(cartLines), checkQuote, due);
      }
    };
    const runCycle = async (i, due) => {
      const id = 'readiness-order-' + i;
      const customer = fixture.customer;
      const firstQuote = await hit('checkout-quote', cashier, cart, 'POST', quote(retailItems), checkQuote, due);
      if (!firstQuote) return;
      const body = {
        customerId: customer.id, customerName: customer.name, phone: customer.phone,
        fileReadiness: 'READY', confirmed: true, requestId: id, cartGuard: true,
        items: reviewedItems(retailItems, firstQuote)
      };
      const draft = await hit('order-create', cashier, '/api/orders', 'POST', body, data => {
        assert.ok(data.id);
        assert.equal(data.total, firstQuote.total);
      });
      if (!draft) return;
      counts.created.set(draft.id, null);
      const editItems = [{ ...retailItems[0], itemId: draft.items[0].itemId, quantity: 4 }];
      const editedQuote = await hit('cart-edit', cashier, cart, 'POST',
        quote(editItems, { editingOrderId: draft.id }), checkQuote);
      if (!editedQuote) return;
      const edited = await hit('order-edit', cashier, '/api/orders/' + draft.id, 'PUT', {
        ...body, items: reviewedItems(editItems, editedQuote)
      },
        data => assert.equal(data.total, editedQuote.total));
      if (!edited) return;
      const paid = await hit('payment', cashier, '/api/orders/' + draft.id + '/payments', 'POST', {
        amount: edited.total, method: 'TUNAI', requestId: 'readiness-payment-' + i
      }, data => {
        assert.equal(data.paidAmount, edited.total);
        assert.equal(data.paymentStatus, 'LUNAS');
      });
      if (paid) {
        counts.payments++;
        counts.retailUsed += editItems[0].quantity;
        counts.created.set(draft.id, edited.total);
        if (options.runtimeSplitComparison) {
          const returned = await hit('goods-return', cashier, '/api/orders/' + draft.id + '/returns', 'POST', {
            requestId: id + '-return', reason: 'DEFECT', note: 'Retur sintetis', defectReceived: true,
            replacementDelivered: true, lines: [{ itemId: draft.items[0].itemId, quantity: 1 }]
          }, data => assert.equal(data.lines[0].quantity, 1));
          if (returned) counts.retailUsed++;
        }
      }
    };
    const writePlan = async (offset, name, work) => {
      for (let index = 0, due = start + offset; due < mixedEnd; index++, due += writeInterval) {
        await sleep(Math.max(0, due - Date.now()));
        if (Date.now() >= mixedEnd) { events.push({ stage, name, at: Date.now(), status: 'slot-not-started' }); continue; }
        await work(index, due);
      }
    };
    const ownerPlan = async () => {
      const due = start + Math.floor(options.mixedSeconds * 500);
      await sleep(Math.max(0, due - Date.now()));
      const saved = await hit('master-edit', owner, '/api/products/' + mug.id, 'PUT',
        { ...mug, price: afterPrice, productEditorVersion: 1 },
        data => assert.equal(data.price, afterPrice), due,
        { 'X-Manna-Record-Version': master.recordVersions['products/' + mug.id] });
      if (!saved) return;
      await Promise.all(cashiers.map(client => hit('post-commit-price', client, cart, 'POST',
        quote(mugItems), data => assertPrice(data, afterPrice * 3))));
    };
    const additional = async () => {
      const customerPath = '/api/customers/' + fixture.customer.id;
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar' }).format(new Date());
      const interval = Math.max(60_000, writeInterval * 4);
      const loginClient = {
        request: (path, method, payload) => get(origin, path, { method, body: payload })
      };
      for (let index = 0, due = start + 15_000; due < mixedEnd; index++, due += interval) {
        await sleep(Math.max(0, due - Date.now()));
        if (Date.now() >= mixedEnd) { events.push({ stage, name: 'periodic-activity', at: Date.now(), status: 'slot-not-started' }); continue; }
        await hit('login', loginClient, '/api/login', 'POST', { username: 'perf-03', pin: '4321' },
          data => assert.equal(data.user.username, 'perf-03'), due);
        await hit('customer', owner, customerPath, 'GET', undefined, data => assert.equal(data.customer.id, fixture.customer.id));
        if (options.runtimeSplitComparison) {
          await hit('invoice-lookup', owner, '/api/order-history/' + fixture.oldestId, 'GET', undefined,
            data => assert.equal(data.id, fixture.oldestId));
          await hit('customer-suggestions', cashier, '/api/customers/suggestions?name=' + encodeURIComponent(fixture.customer.name)
            + '&phone=' + encodeURIComponent(fixture.customer.phone) + '&strong=yes');
        }
        await hit('report', owner, '/api/reports?from=' + date + '&to=' + date, 'GET', undefined, data => assert.ok(data));
        await hit('deposit', owner, customerPath + '/deposit', 'POST', {
          kind: 'OPENING', amount: 10000, note: 'Deposit sintetis', requestId: 'readiness-deposit-' + index
        }, data => {
          assert.equal(data.movement.amount, 10000);
          counts.deposit = (counts.deposit || 0) + 10000;
        });
        if (options.runtimeSplitComparison) {
          for (const name of ['new-customer-review', 'order-create-po', 'payment-po', 'payment-tax', 'cancellation-request', 'cancellation-decision', 'deposit-refund']) scheduled(name);
          const requestId = 'readiness-business-' + index;
          const line = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1, finishing: [] };
          const label = createHash('sha256').update(requestId).digest('hex').slice(0, 14);
          const customerName = 'Klien Simulasi PO ' + label, phone = '085996' + String(index).padStart(6, '0');
          const candidates = await hit('new-customer-review', cashier, '/api/customers/suggestions?strong=yes&name='
            + encodeURIComponent(customerName) + '&phone=' + encodeURIComponent(phone));
          const order = candidates && await hit('order-create-po', cashier, '/api/orders', 'POST', {
            customerName, phone, newCustomerConfirmedIds: candidates.rows.map(row => row.id),
            items: [line, { productId: mug.id, quantity: 3 }], taxRateBps: 250, confirmed: true, requestId
          });
          if (order) {
            const paymentUrl = '/api/orders/' + order.id + '/payments';
            await hit('payment-po', cashier, paymentUrl, 'POST', { type: 'PO', poNumber: 'SIM-PO-' + index, requestId: requestId + '-po' },
              data => assert.equal(data.paidAmount, 0));
            await hit('payment-tax', cashier, paymentUrl, 'POST', {
              method: 'TRANSFER', amount: order.total - 2500, taxWithheld: 2500, requestId: requestId + '-settle'
            }, data => assert.equal(data.paidAmount, order.total));
            const cancellation = await hit('cancellation-request', cashier, '/api/orders/' + order.id + '/cancellation-requests',
              'POST', { requestId: requestId + '-cancel', reasonCategory: 'CUSTOMER_CANCELLED', reason: 'Pembatalan sintetis' });
            if (cancellation) await hit('cancellation-decision', owner, '/api/cancellations/' + cancellation.id + '/decision', 'POST', {
              decision: 'APPROVED', confirmed: true, expectedDeposit: order.total - 2500
            }, data => assert.equal(data.status, 'APPROVED'));
          }
          await hit('deposit-refund', owner, customerPath + '/deposit', 'POST', {
            kind: 'REFUND', amount: 2500, method: 'TRANSFER', note: 'Refund sintetis', requestId: requestId + '-refund'
          }, data => {
            assert.equal(data.movement.amount, -2500);
            counts.deposit -= 2500;
          });
        }
        await hit('backup', owner, '/api/security/backups/check', 'POST', {}, data => assert.equal(data.verified, true));
      }
    };
    if (options.runtimeSplitComparison) {
      const countSlots = offset => Math.max(0, Math.ceil((options.mixedSeconds * 1000 - offset) / writeInterval));
      for (const name of ['checkout-quote', 'order-create', 'cart-edit', 'order-edit', 'payment', 'goods-return']) {
        operations.set(name, countSlots(800));
      }
      for (const [name, offset] of [['project-status', 3200], ['pic', 5700], ['stock', 8200]]) {
        operations.set(name, countSlots(offset));
      }
    }
    await Promise.all([
      ...(options.coverage === 'extended' ? [additional()] : []),
      cartPlan(0, second, group, 'cart'),
      cartPlan(1400, navigator, [], 'bootstrap'),
      cartPlan(2900, cashier, retailItems, 'cart'),
      writePlan(800, 'order-create', runCycle),
      writePlan(3200, 'project-status', (i, due) => hit('project-status', printer,
        readyJobs[i] + '/project-status', 'PATCH', { expectedStatus: 'CETAK', status: 'FINISHING' },
        data => assert.equal(data.item.status, 'FINISHING'), due)),
      writePlan(5700, 'pic', (i, due) => hit('pic', owner, picJobs[i] + '/design-pic', 'PATCH',
        { designPic: 'Operator Simulasi A' }, undefined, due)),
      writePlan(8200, 'stock', (i, due) => adjust(i, due)),
      ownerPlan(),
      sleep(Math.max(0, mixedEnd - Date.now()))
    ]);
    phases.mixed.scheduledEndAt = mixedEnd;
    if (options.runtimeSplitComparison) report.scheduleRequired = Object.fromEntries(operations);

    phase('pre-write');
    await readBurst();
    await sleep(1100);

    phase('post-write');
    await hit('isolated-pic', owner, picJobs[cycles] + '/design-pic', 'PATCH', { designPic: 'Operator Simulasi B' });
    const stablePrice = await hit('cart', cashier, cart, 'POST', quote(group), checkQuote);
    const stableBootstrap = await hit('bootstrap', navigator, pos, 'GET', undefined, checkBootstrap);
    await hit('catalog', second, catalog);
    if (stablePrice && stableBootstrap) {
      hashes.quote = digest(stablePrice.items);
      hashes.products = digest(stableBootstrap.products.map(({ createdAt, updatedAt, ...product }) => product));
      hashes.display = digest(stableBootstrap.productDisplayOrder);
    }
    await sleep(1100);
    let denied = false;
    try { denied = (await printer.request(cart, 'POST', quote(group))).status === 403; } catch {}
    report.assertions.permissionDenied = denied;
    const { rows: [stock] } = await pool.query(`
      SELECT (SELECT (row->>'quantity')::numeric FROM jsonb_array_elements(data->'inventory') row WHERE row->>'sku' = $1) AS manual,
        (SELECT (row->>'quantity')::numeric FROM jsonb_array_elements(data->'inventory') row WHERE row->>'sku' = $2) AS retail
      FROM app_state WHERE id = 'main'
    `, [sku, retailStock.sku]);
    const { rows: invoices } = await pool.query(`
      SELECT row->>'id' AS id, row->>'code' AS code, (row->>'paidAmount')::numeric AS paid
      FROM ${table('orders', 'row')}
      WHERE ${stateFilter} row->>'id' = ANY($1::text[])
    `, [[...counts.created.keys()]]);
    report.assertions.orders = { created: counts.created.size, paid: counts.payments, reconciled: invoices.length === counts.created.size &&
      invoices.every(row => Number(row.paid) === (counts.created.get(row.id) ?? 0)) };
    if (options.coverage === 'extended') {
      const { rows: receipts } = await pool.query(`
        SELECT entry->>'orderId' AS id, count(*) AS entries, sum((entry->>'amount')::numeric) AS total
        FROM ${table('cashReceipts', 'entry')}
        WHERE ${stateFilter} entry->>'orderId' = ANY($1::text[])
        GROUP BY entry->>'orderId'
      `, [[...counts.created.keys()]]);
      report.assertions.cash = receipts.length === counts.payments &&
        receipts.every(row => Number(row.entries) === 1 && Number(row.total) === counts.created.get(row.id));
      report.assertions.invoiceUnique = new Set(invoices.map(row => row.code)).size === invoices.length;
      const { rows: [wallet] } = await pool.query(`
        SELECT COALESCE(sum((entry->>'amount')::integer), 0) AS deposit
        FROM ${table('depositLedger', 'entry')}
        WHERE ${stateFilter} entry->>'customerId' = $1 AND entry->>'note' IN ('Deposit sintetis', 'Refund sintetis')
      `, [fixture.customer.id]);
      report.assertions.deposit = Number(wallet.deposit) === counts.deposit;
    }
    report.assertions.stock = { manual: Number(stock.manual) === Number(physical.quantity) + counts.manualStock,
      retail: Number(stock.retail) === Number(retailStock.quantity) - counts.retailUsed };
  } finally {
    phases[stage].endAt = Date.now();
    await pool.end();
  }
}
