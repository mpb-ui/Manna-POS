import assert from 'node:assert/strict';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import express from 'express';
import { generateVAPIDKeys } from 'web-push';
import { Store } from '../lib/store.js';
import { createNotificationPush, validatePushSubscription, vapidConfiguration } from '../lib/notification-push.js';

const vapid = generateVAPIDKeys();
const env = { WEB_PUSH_ENABLED: 'true', VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey,
  VAPID_SUBJECT: 'mailto:staging@example.com' };
const subscription = endpoint => {
  const curve = createECDH('prime256v1');
  curve.generateKeys();
  return { endpoint, keys: { p256dh: curve.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
};

test('validasi VAPID dan penyedia Web Push menolak endpoint jaringan arbitrer', () => {
  assert.ok(vapidConfiguration(env));
  assert.equal(vapidConfiguration({ ...env, VAPID_PRIVATE_KEY: generateVAPIDKeys().privateKey }), null);
  assert.equal(vapidConfiguration({ ...env, WEB_PUSH_ENABLED: 'false' }), null);
  for (const endpoint of ['https://fcm.googleapis.com/fcm/send/staging', 'https://updates.push.services.mozilla.com/wpush/v2/staging',
    'https://web.push.apple.com/staging', 'https://wns2-db5p.notify.windows.com/staging']) {
    assert.equal(validatePushSubscription(subscription(endpoint)).endpoint, endpoint);
  }
  for (const endpoint of ['https://127.0.0.1/send', 'https://push.apple.com.example.com/send', 'http://fcm.googleapis.com/x',
    'https://fcm.googleapis.com:444/x', 'https://name@web.push.apple.com/send', 'https://notify.windows.com/x#key']) {
    assert.throws(() => validatePushSubscription(subscription(endpoint)), /tidak didukung/);
  }
  assert.throws(() => validatePushSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'invalid' } }), /tidak valid/);
});

test('service worker hanya menampilkan push aktif dan membuka deep link tanpa menimpa formulir', async () => {
  const text = await readFile(new URL('../public/notification-worker.js', import.meta.url), 'utf8');
  const handlers = {}, shown = [], links = [], messages = [];
  let pending = true, permitted = true, openWindow = true;
  const client = { url: 'https://pos.example.com/', postMessage: value => messages.push(value), focus: async () => {} };
  const self = {
    location: { origin: 'https://pos.example.com' },
    addEventListener: (name, fn) => { handlers[name] = fn; },
    registration: { showNotification: async (...args) => shown.push(args) },
    clients: { matchAll: async () => openWindow ? [client] : [], openWindow: path => links.push(path) }
  };
  runInNewContext(text, { self, URL, fetch: async () => ({ ok: permitted, json: async () => ({ pending }) }) });
  assert.deepEqual(Object.keys(handlers).sort(), ['notificationclick', 'push']);
  async function send(name, event) {
    let result;
    handlers[name]({ ...event, waitUntil: promise => { result = promise; } });
    await result;
  }
  const requestId = randomUUID();
  const pushEvent = { data: { json: () => ({ kind: 'cancellation', requestId, amount: 42000, customer: 'Data uji pribadi' }) } };
  await send('push', pushEvent);
  assert.equal(shown.length, 1);
  assert.doesNotMatch(JSON.stringify(shown), /42000|Data uji pribadi/);
  pending = false;
  await send('push', pushEvent);
  assert.equal(shown.length, 1);
  pending = true;
  permitted = false;
  await send('push', pushEvent);
  assert.equal(shown.length, 1);
  await send('push', { data: { json: () => ({ kind: 'test' }) } });
  assert.equal(shown.length, 2);
  const click = { notification: { close() {}, data: { requestId } } };
  await send('notificationclick', click);
  assert.equal(messages[0].requestId, requestId);
  assert.deepEqual(links, []);
  openWindow = false;
  await send('notificationclick', click);
  assert.deepEqual(links, ['/?cancellation=' + requestId]);
});

test('perangkat dan outbox PostgreSQL bertahan restart dengan retry terbatas, pencabutan dan deduplikasi', {
  skip: !process.env.TEST_CANCELLATION_PUSH_DATABASE_URL, timeout: 40_000
}, async t => {
  const store = new Store(process.env.TEST_CANCELLATION_PUSH_DATABASE_URL);
  await store.init();
  const sent = [], attempts = new Map(), activeSessions = new Set(['device-1', 'device-2', 'device-3']);
  const push = createNotificationPush({ store, env,
    authorizedDevice: (user, session) => user === 'owner' && activeSessions.has(session),
    send: async (target, message) => {
      sent.push({ endpoint: target.endpoint, payload: JSON.parse(message) });
      const n = (attempts.get(target.endpoint) || 0) + 1;
      attempts.set(target.endpoint, n);
      if (target.endpoint.endsWith('/expired')) throw Object.assign(new Error('expired'), { statusCode: 410 });
      if (target.endpoint.endsWith('/retry') && n === 1) throw Object.assign(new Error('temporary'), { statusCode: 503 });
    } });
  await push.init();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const role = req.header('x-role') || 'OWNER';
    req.user = { id: role === 'OWNER' ? 'owner' : 'manager', role };
    req.security = { row: { id: req.header('x-test-session') || 'device-1' } };
    next();
  });
  push.register(app);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await push.stop(); await new Promise(resolve => server.close(resolve)); await store.pool.end(); });
  async function call(path, { method = 'GET', data, session = 'device-1', role = 'OWNER' } = {}) {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/notifications' + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-Test-Session': session, 'X-Role': role },
      body: data && JSON.stringify(data)
    });
    return { status: r.status, body: await r.json() };
  }
  const one = subscription('https://fcm.googleapis.com/send/retry');
  const join = (data, session) => call('/devices', { method: 'POST', data: { subscription: data, name: session }, session });
  const device = (await join(one, 'device-1')).body;
  assert.equal((await join(one, 'device-1')).body.id, device.id);
  await join(subscription('https://web.push.apple.com/expired'), 'device-2');
  await join(subscription('https://updates.push.services.mozilla.com/wpush/v2/success'), 'device-3');
  assert.equal((await call('/devices', { role: 'MANAGER' })).status, 403);
  const settings = (await call('/devices')).body;
  assert.equal(settings.devices.length, 3);
  assert.equal(settings.enabled, true);
  assert.equal(settings.publicKey, vapid.publicKey);
  assert.doesNotMatch(JSON.stringify(settings), /privateKey|https:\/\/fcm|p256dh/);
  const id = randomUUID(), cancelledId = randomUUID();
  const request = { id, notifications: [{ id: id + ':PENDING' }] };
  await assert.rejects(store.mutate(async (_state, client) => {
    await push.enqueue(client, request);
    throw new Error('rollback fixture');
  }), /rollback fixture/);
  assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM notification_push_outbox')).rows[0].n, 0);
  await store.mutate(async (_state, client) => {
    await push.enqueue(client, request);
    await push.enqueue(client, request);
    await push.enqueue(client, { id: cancelledId, notifications: [{ id: cancelledId + ':PENDING' }] });
    await push.resolve(client, cancelledId);
  });
  push.start();
  async function waitFor(predicate) {
    for (let i = 0; i < 160; i++) {
      const data = (await store.pool.query('SELECT request_id, status, attempts FROM notification_push_outbox ORDER BY id')).rows;
      if (predicate(data)) return data;
      await delay(25);
    }
    assert.fail('Outbox tidak mencapai kondisi yang diharapkan');
  }
  const rows = await waitFor(data => data.some(job => job.request_id === id && job.status === 'queued' && job.attempts === 1));
  assert.equal(rows.filter(job => job.request_id === id).length, 3);
  assert.equal(rows.filter(job => job.request_id === cancelledId && job.status === 'skipped').length, 3);
  await push.stop();
  assert.equal((await call('/devices')).body.devices.find(row => row.name === 'device-2').active, false);
  await store.pool.query("UPDATE notification_push_outbox SET available_at=now() WHERE status='queued'");
  push.start();
  await waitFor(data => data.some(job => job.request_id === id && job.attempts === 2 && job.status === 'sent'));
  assert.equal(sent.filter(row => row.payload.requestId === cancelledId).length, 0);
  await push.revokeSession('device-1');
  assert.equal((await call('/test', { method: 'POST', data: { deviceId: device.id } })).status, 409);
  const device3 = (await call('/devices', { session: 'device-3' })).body.devices.find(row => row.current);
  const testPush = await call('/test', { method: 'POST', session: 'device-3', data: { deviceId: device3.id } });
  assert.equal(testPush.body.queued, true);
  assert.equal((await call('/test', { method: 'POST', session: 'device-3', data: { deviceId: device3.id } })).status, 409);
  await waitFor(data => data.some(job => !job.request_id && job.status === 'sent'));
  assert.ok(sent.some(row => row.payload.kind === 'test'));
});
