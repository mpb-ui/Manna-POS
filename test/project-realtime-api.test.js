import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { startStockTestServer, stockTestLogin } from './helpers/stock-scan-server.js';

const testDatabase = process.env.TEST_SECURITY_DATABASE_URL;
async function isolatedDatabase(t) {
  const pool = new pg.Pool(databaseConfig(testDatabase));
  const schema = 'project_sse_' + randomBytes(8).toString('hex');
  await pool.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    try { await pool.query(`DROP SCHEMA ${schema} CASCADE`); } finally { await pool.end(); }
  });
  const url = new URL(testDatabase);
  url.searchParams.set('options', '-csearch_path=' + schema);
  return url.toString();
}

async function connect(t, base, actor) {
  const abort = new AbortController();
  t.after(() => abort.abort());
  const response = await fetch(base + '/api/projects/events', { headers: { cookie: actor.cookie }, signal: abort.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(response.headers.get('cache-control'), 'no-store, no-transform');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '', reading;
  async function next() {
    while (!buffer.includes('\n\n')) {
      const result = await reader.read().catch(() => ({ done: true }));
      if (result.done) return null;
      buffer += result.value;
    }
    const end = buffer.indexOf('\n\n');
    const frame = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    const fields = Object.fromEntries(frame.split('\n').map(line => [line.split(':', 1)[0], line.slice(line.indexOf(':') + 1).trim()]));
    return { event: fields.event, id: fields.id, data: JSON.parse(fields.data) };
  }
  return {
    async read(ms = 3000) {
      reading ||= next();
      const controller = new AbortController();
      try {
        const result = await Promise.race([reading, wait(ms, 'timeout', { signal: controller.signal })]);
        if (result !== 'timeout') reading = undefined;
        return result;
      } finally { controller.abort(); }
    }
  };
}

const itemFixture = { productId: 'poster-backlite-film', sizeVariantId: 'a3', quantity: 1, finishing: [] };

for (const engine of ['memory', 'postgres']) {
  test(`Project SSE publishes committed changes, filters scope and closes revoked streams (${engine})`, {
    skip: engine === 'postgres' && !testDatabase, timeout: 40_000
  }, async t => {
    const base = await startStockTestServer(t, engine === 'postgres' ? { databaseUrl: await isolatedDatabase(t) } : {});
    const owner = await stockTestLogin(base);
    const staff = await owner.ok('/api/users', 'POST', { name: 'Operator Uji', username: 'operator-sse', pin: '5678', role: 'PRINT', permissions: ['projects.orders'] });
    const warehouse = await owner.ok('/api/users', 'POST', { name: 'Gudang Uji', username: 'gudang-sse', pin: '5678', role: 'WAREHOUSE' });
    assert.ok(warehouse);
    const operator = await stockTestLogin(base, 'operator-sse', '5678');
    const other = await stockTestLogin(base, 'gudang-sse', '5678');
    assert.equal((await fetch(base + '/api/projects/events')).status, 401);
    assert.equal((await other.request('/api/projects/events')).status, 403);
    assert.equal((await other.request('/api/projects/sync')).status, 403);
    const stream = await connect(t, base, operator);
    const ready = await stream.read();
    assert.equal(ready.event, 'project.ready');

    const order = await owner.ok('/api/orders', 'POST', {
      customerName: 'SSE Project', phone: '081235550011', items: [itemFixture, itemFixture]
    });
    const path = item => `/api/orders/${order.id}/items/${item.itemId}`;
    const [first, second] = order.items;
    assert.notEqual(first.itemId, second.itemId);
    assert.equal(await stream.read(120), 'timeout');
    const orderPath = '/api/orders/' + order.id;
    await owner.ok(orderPath + '/payments', 'POST', { amount: 1, method: 'TUNAI' });
    const created = await stream.read();
    const createChange = created.data.delta.changes[0];
    assert.equal(createChange.id, order.id);
    assert.deepEqual(createChange.items.map(item => item.itemId), [first.itemId, second.itemId]);
    assert.doesNotMatch(JSON.stringify(created), /"(?:payments|total|paidAmount|unitPrice|baseCostTotal|depositBalance)"\s*:/i);
    const snapshot = await operator.ok('/api/projects/sync');
    assert.equal(snapshot.revision, created.data.delta.revision);
    assert.equal(snapshot.epoch, ready.data.epoch);
    assert.deepEqual(snapshot.orders.find(o => o.id === order.id).items.map(item => item.itemId), [first.itemId, second.itemId]);

    const assignments = await Promise.all(['Qori', 'Gema'].map(designPic =>
      owner.request(path(first) + '/design-pic', 'PATCH', { designPic, expectedDesignPic: '' })));
    assert.deepEqual(assignments.map(result => result.status).sort(), [200, 409]);
    const assigned = await stream.read();
    assert.equal(assigned.data.sequence, created.data.sequence + 1);
    assert.equal(assigned.data.delta.changes[0].items.length, 1);
    const pic = assigned.data.delta.changes[0].items[0].designPic;
    await owner.ok(path(first) + '/design-pic', 'PATCH', { designPic: pic, expectedDesignPic: pic });
    const invalid = await owner.request(path(first) + '/production-details', 'PATCH', {
      productionNote: 'Tidak tersimpan', driveUrl: 'https://example.invalid/', expectedRevision: 0
    });
    assert.equal(invalid.status, 400);
    assert.equal(await stream.read(120), 'timeout');
    assert.equal((await operator.ok('/api/projects/sync')).revision, assigned.data.delta.revision);

    const deadlines = await Promise.all(['2026-12-05T09:00:00+08:00', '2026-12-05T10:00:00+08:00'].map(deadline =>
      owner.request(path(first) + '/deadline', 'PATCH', { deadline, expectedDeadline: null })));
    assert.deepEqual(deadlines.map(result => result.status).sort(), [200, 409]);
    assert.equal((await stream.read()).data.sequence, assigned.data.sequence + 1);

    // Reject the stock commit inside the same transaction; a rolled-back status is never broadcast.
    const stock = (await owner.ok('/api/bootstrap?view=stock')).inventory.find(row => row.sku === 'BHN-BLF');
    if (stock.quantity) await owner.ok('/api/inventory/BHN-BLF', 'PATCH', { change: -stock.quantity, reason: 'Fixture rollback SSE' });
    assert.equal((await owner.request(path(first) + '/project-status', 'PATCH', { status: 'SELESAI', expectedStatus: 'DESAIN' })).status, 400);
    assert.equal(await stream.read(120), 'timeout');
    await owner.ok('/api/inventory/BHN-BLF', 'PATCH', { change: 10, reason: 'Fixture commit SSE' });
    assert.equal(await stream.read(120), 'timeout');
    const finished = await owner.ok(path(first) + '/project-status', 'PATCH', { status: 'SELESAI', expectedStatus: 'DESAIN' });
    assert.equal(finished.item.status, 'SELESAI');
    assert.equal((await stream.read()).data.delta.changes[0].items[0].status, 'SELESAI');

    await owner.ok('/api/users/' + staff.id, 'PUT', { name: staff.name, username: staff.username, role: 'PRINT', permissions: [] });
    assert.equal(await stream.read(), null);
    assert.equal((await operator.request('/api/projects/sync')).status, 401);
    const restricted = await stockTestLogin(base, 'operator-sse', '5678');
    assert.equal((await restricted.request('/api/projects/sync')).status, 403);

    const sameOwner = await stockTestLogin(base);
    const ownerStream = await connect(t, base, sameOwner);
    await ownerStream.read();
    await sameOwner.ok('/api/logout', 'POST', {});
    assert.equal(await ownerStream.read(), null);
    assert.equal((await sameOwner.request('/api/projects/sync')).status, 401);
  });
}

test('an open Project SSE stream closes at session expiry without another request', { timeout: 10_000 }, async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const directory = await mkdtemp('/tmp/manna-project-expiry-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const shortSession = directory + '/expiry.mjs';
  await writeFile(shortSession, `
    import { SecurityStore } from ${JSON.stringify(new URL('../lib/security-store.js', import.meta.url).href)};
    const mutate = SecurityStore.prototype.mutate;
    SecurityStore.prototype.mutate = function (fn) {
      return mutate.call(this, async state => {
        const existing = new Set(Object.keys(state.sessions));
        const value = await fn(state);
        for (const [id,row] of Object.entries(state.sessions)) {
          if (!existing.has(id)) row.expiresAt = Date.now() + 1500;
        }
        return value;
      });
    };
  `);
  const base = await startStockTestServer(t, { modules: [shortSession] });
  const owner = await stockTestLogin(base);
  const stream = await connect(t, base, owner);
  assert.equal((await stream.read()).event, 'project.ready');
  assert.equal(await stream.read(), null);
  assert.equal((await owner.request('/api/projects/sync')).status, 401);
});
