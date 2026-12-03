import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { effectivePermissions, orderVisibleToUser, publicUser } from './access.js';
import { PRODUCTION_STATUSES, ACTIVE_PRODUCTION_STATUSES } from '../public/item-workflow.js';
import { productionSpecification } from '../public/project-item.js';
import { cancelled } from '../public/order-rules.js';
import { cancellationLocked } from '../public/cancellation-rules.js';
import { canReceiveApprovals, canUseCancellationStream } from './cancellation-requests.js';

const stages = new Set(PRODUCTION_STATUSES);
const inProgress = new Set(ACTIVE_PRODUCTION_STATUSES);
const HEARTBEAT_MS = 20_000;
const MAX_EVENT_BYTES = 64_000;

export function projectOrder(order) {
  if (cancelled(order) || !(stages.has(order.status) || order.status === 'MENUNGGU_PEMBAYARAN')) return null;
  const items = new Map();
  for (const [index, item] of (order.items || []).entries()) {
    const status = item.status ?? order.status;
    if (!stages.has(status) || item.stockTiming === 'SALE') continue;
    const itemId = item.itemId || `${order.id}-item-${index + 1}`;
    const hold = item.hold ?? (Object.hasOwn(item, 'hold') || order.itemHoldVersion ? null : order.hold);
    items.set(itemId, {
      itemId, status, productName: item.productName, quantity: item.quantity,
      displaySize: item.displaySize, unitName: item.unitName, saleUnit: item.saleUnit, priceBasis: item.priceBasis,
      specification: productionSpecification(item),
      designPic: item.designPic ?? order.designPic ?? '',
      designPicId: item.designPicId ?? order.designPicId ?? '',
      designPicColor: item.designPicColor ?? order.designPicColor,
      deadline: Object.hasOwn(item, 'deadline') ? item.deadline : order.deadline ?? null,
      hold: hold ? { reason: hold.reason, note: hold.note, updatedAt: hold.updatedAt } : null,
      completedAt: item.completedAt, statusEnteredAt: item.statusEnteredAt || order.statusEnteredAt || order.createdAt,
      productionNote: item.productionNote || '', driveUrl: item.driveUrl || '',
      productionRevision: item.productionRevision || 0, pickedUpAt: item.pickedUpAt || Boolean(item.pickedUpBy)
    });
  }
  if (!items.size && !inProgress.has(order.status)) return null;
  return { order: { id: order.id, status: order.status, code: order.code, createdAt: order.createdAt, customerName: order.customerName,
    phone: order.phone, fileReadiness: order.fileReadiness, cancellationPending: cancellationLocked(order) }, items };
}

const boardOrders = orders => new Map(orders.map(projectOrder).filter(Boolean).map(entry => [entry.order.id, entry]));
const boardPics = pics => pics.filter(pic => pic.active !== false && !pic.deletedAt).map(({ id, name, color }) => ({ id, name, color }));
const boardUsers = users => new Map(users.filter(user => user.active !== false && !user.deletedAt)
  .map(user => [user.id, { user: publicUser(user), version: Number(user.sessionVersion || 1) }]));
const boardSessions = sessions => new Map(Object.values(sessions).map(row => [row.id, row]));
const serialize = ({ order, items }) => ({ ...order, items: [...items.values()] });

function orderChanges(previous, next) {
  const changes = [];
  for (const [id, entry] of next) {
    const before = previous.get(id);
    const order = !before || !isDeepStrictEqual(before.order, entry.order) ? entry.order : undefined;
    const items = [...entry.items].filter(([key, item]) => !isDeepStrictEqual(item, before?.items.get(key))).map(([, item]) => item);
    const removedItems = before ? [...before.items.keys()].filter(key => !entry.items.has(key)) : [];
    if (order || items.length || removedItems.length) changes.push({ id, before, entry, order, items, removedItems });
  }
  for (const [id, before] of previous) if (!next.has(id)) changes.push({ id, before });
  return changes;
}

function visibleChanges(changes, user) {
  const result = [];
  for (const { id, before, entry, order, items, removedItems } of changes) {
    const wasVisible = before && orderVisibleToUser(before.order, user);
    if (entry && orderVisibleToUser(entry.order, user)) {
      if (!wasVisible) result.push({ id, order: entry.order, items: [...entry.items.values()] });
      else result.push({ id, order, items: items.length ? items : undefined, removedItems: removedItems.length ? removedItems : undefined });
    } else if (wasVisible) result.push({ id, removed: true });
  }
  return result;
}

export function createProjectEvents({ clock = Date.now, cancellationIndex } = {}) {
  const epoch = randomUUID();
  const clients = new Set();
  let orders = new Map(), pics = [], users = new Map(), sessions = new Map(), revision = 0;
  let heartbeat, sessionRevision = 0;

  function access(ctx, notificationsOnly = false) {
    const current = users.get(ctx.user.id);
    if (!sessions.has(ctx.row.id) || ctx.row.expiresAt <= clock() || current?.version !== ctx.row.version) return 401;
    return (notificationsOnly ? cancellationIndex && canUseCancellationStream(current.user) :
      current.user.permissions.includes('projects.orders')) ? 200 : 403;
  }
  function remove(client) {
    clients.delete(client);
    clearTimeout(client.expiry);
    if (!clients.size) { clearInterval(heartbeat); heartbeat = undefined; }
  }
  function close(client) {
    remove(client);
    client.res.destroy();
  }
  function write(client, data) {
    try {
      if (client.res.writableLength < MAX_EVENT_BYTES) { client.res.write(data); return; }
    } catch { /* Disconnected socket. */ }
    // A slow reader can recover from a fresh snapshot instead of buffering deltas.
    close(client);
  }
  function checkClients() {
    for (const client of clients) {
      if (access(client.ctx, client.notificationsOnly) !== 200 || client.key !== accessKey(users.get(client.ctx.user.id).user)) close(client);
    }
  }
  function accessKey(user) {
    return `${user.role}:${effectivePermissions(user).slice().sort().join(',')}`;
  }
  function commit(patch) {
    if (patch.users) {
      users = boardUsers(patch.users);
      checkClients();
    }
    const notifications = patch.cancellationRevision !== undefined
      ? cancellationIndex?.commit(patch.orders, patch.cancellationRevision) : [];
    for (const request of notifications || []) {
      const committedAt = clock();
      const messages = new Map();
      for (const client of clients) {
        const { user } = users.get(client.ctx.user.id);
        if (!messages.has(user.id)) {
          const event = cancellationIndex.event(user, request);
          messages.set(user.id, event && ('event: cancellation.changed\ndata: ' + JSON.stringify({ ...event, committedAt }) + '\n\n'));
        }
        if (messages.get(user.id)) write(client, messages.get(user.id));
      }
    }
    const nextOrders = patch.orders ? boardOrders(patch.orders) : orders;
    const changedOrders = nextOrders !== orders ? orderChanges(orders, nextOrders) : [];
    const nextPics = patch.pics ? boardPics(patch.pics) : pics;
    const changedPics = nextPics !== pics && !isDeepStrictEqual(pics, nextPics);
    orders = nextOrders;
    pics = nextPics;
    if (!changedOrders.length && !changedPics) return;
    revision += 1;
    const occurredAt = new Date(clock()).toISOString();
    checkClients();
    // Most production accounts have identical access to the board. Reuse their
    // serialization while keeping sequence, backpressure, and expiry per stream.
    const payloads = new Map();
    for (const client of clients) {
      if (client.notificationsOnly) continue;
      const { user } = users.get(client.ctx.user.id);
      const canSeeWaiting = user.permissions.includes('orders.view') || user.permissions.includes('projects.waiting');
      if (!payloads.has(canSeeWaiting)) {
        const changes = visibleChanges(changedOrders, user);
        payloads.set(canSeeWaiting, changes.length || changedPics ? JSON.stringify({
          type: 'project.changed', epoch, revision, occurredAt, changes, ...(changedPics ? { pics } : {})
        }) : null);
      }
      const payload = payloads.get(canSeeWaiting);
      if (!payload) continue;
      if (Buffer.byteLength(payload) > MAX_EVENT_BYTES) {
        write(client, 'event: project.resync\ndata: {}\n\n');
        continue;
      }
      client.sequence += 1;
      const eventId = `${epoch}:${revision}`;
      write(client, `id: ${eventId}\nevent: project.changed\ndata: {"eventId":"${eventId}","sequence":${client.sequence},"delta":${payload}}\n\n`);
    }
  }
  function sessionsCommitted(current, version = 0) {
    if (version < sessionRevision) return;
    sessionRevision = version;
    sessions = boardSessions(current);
    checkClients();
  }
  function authorize(req, res, notificationsOnly = false) {
    const status = access(req.security, notificationsOnly);
    if (status === 200) return true;
    res.status(status).json({ error: status === 401 ? 'Sesi berakhir. Silakan masuk kembali.' : 'Anda tidak memiliki akses Project Management.' });
    return false;
  }
  function register(app) {
    app.get('/api/projects/sync', (req, res) => {
      if (!authorize(req, res)) return;
      const { user } = users.get(req.user.id);
      res.json({ epoch, revision, user, pics, orders: [...orders.values()].filter(entry => orderVisibleToUser(entry.order, user)).map(serialize) });
    });
    app.get('/api/projects/events', (req, res) => {
      if (req.method !== 'GET') return res.sendStatus(405);
      const notificationsOnly = req.query.scope === 'notifications';
      if (!authorize(req, res, notificationsOnly)) return;
      const client = { ctx: { user: { id: req.user.id }, row: req.security.row }, res,
        key: accessKey(users.get(req.user.id).user), sequence: 0, notificationsOnly };
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no'
      });
      res.setTimeout(0);
      res.socket?.setNoDelay(true);
      res.flushHeaders();
      clients.add(client);
      res.once('close', () => remove(client));
      client.expiry = setTimeout(() => close(client), Math.max(0, req.security.row.expiresAt - clock()));
      client.expiry.unref();
      if (!heartbeat) {
        heartbeat = setInterval(() => {
          checkClients();
          for (const subscriber of clients) write(subscriber, 'event: project.heartbeat\ndata: {}\n\n');
        }, HEARTBEAT_MS);
        heartbeat.unref();
      }
      if (!notificationsOnly) write(client, `event: project.ready\ndata: ${JSON.stringify({ epoch, revision })}\n\n`);
      if (notificationsOnly) write(client, 'event: cancellation.ready\ndata: {}\n\n');
    });
  }
  function authorizedDevice(userId, sessionId) {
    const row = sessions.get(sessionId), profile = users.get(userId);
    return Boolean(row?.userId === userId && row.expiresAt > clock() && row.version === profile?.version &&
      canReceiveApprovals(profile.user) && profile.user.permissions.includes('notifications.manage'));
  }
  return { commit, sessionsCommitted, register, authorizedDevice, close: () => { for (const client of clients) close(client); } };
}
