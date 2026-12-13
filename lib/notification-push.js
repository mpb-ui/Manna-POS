import { createECDH, createHash, randomUUID } from 'node:crypto';
import { sendNotification } from 'web-push';
import { hasPermission } from './access.js';
import { canReceiveApprovals } from './cancellation-requests.js';

const providers = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
const providerSuffixes = ['.push.apple.com', '.notify.windows.com', '.push.services.mozilla.com'];
const isUuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const key = (value, size) => typeof value === 'string' && /^[\w-]+$/.test(value) && Buffer.from(value, 'base64url').length === size;
const problem = (error, status = 422) => Object.assign(new Error(error), { status });
const tries = 5;

export function validatePushSubscription(subscription) {
  if (typeof subscription?.endpoint !== 'string' || subscription.endpoint.length > 2048 ||
    !key(subscription.keys?.auth, 16) || !key(subscription.keys?.p256dh, 65)) {
    throw problem('Langganan Web Push tidak valid.');
  }
  let url;
  try { url = new URL(subscription.endpoint); } catch { throw problem('Alamat Web Push tidak valid.'); }
  const allowed = providers.includes(url.hostname) || providerSuffixes.some(suffix => url.hostname.endsWith(suffix));
  if (!allowed || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/') {
    throw problem('Penyedia Web Push tidak didukung.');
  }
  const curve = createECDH('prime256v1');
  curve.generateKeys();
  try { curve.computeSecret(Buffer.from(subscription.keys.p256dh, 'base64url')); }
  catch { throw problem('Kunci perangkat Web Push tidak valid.'); }
  return { endpoint: url.href, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } };
}

export function vapidConfiguration(env) {
  if (!['true', '1'].includes(env.WEB_PUSH_ENABLED) || !key(env.VAPID_PUBLIC_KEY, 65) || !key(env.VAPID_PRIVATE_KEY, 32) ||
    !/^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(env.VAPID_SUBJECT || '')) return null;
  try {
    const curve = createECDH('prime256v1');
    curve.setPrivateKey(Buffer.from(env.VAPID_PRIVATE_KEY, 'base64url'));
    if (curve.getPublicKey().toString('base64url') !== env.VAPID_PUBLIC_KEY) return null;
  } catch { return null; }
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
}

const deviceFields = `id, device_name AS name, platform, created_at AS "createdAt", last_seen AS "lastSeen",
  active, (session_id = $2) AS current`;

export function createNotificationPush({ store, authorizedDevice, env = process.env, send = sendNotification }) {
  const pool = store.pool;
  const vapid = vapidConfiguration(env);
  const available = Boolean(pool && vapid);
  let timer, inFlight, stopped = true;

  async function init() {
    if (!pool) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT id FROM app_state WHERE id = 'main' FOR UPDATE");
      const { rows } = await client.query("SELECT to_regclass('notification_push_outbox') AS ready");
      if (!rows[0].ready) {
        await client.query(`INSERT INTO app_state_backups(tag,data)
          SELECT 'cancellation-web-push-v1', data FROM app_state WHERE id = 'main' ON CONFLICT (tag) DO NOTHING`);
        const backup = await client.query(`SELECT b.data = a.data AS verified FROM app_state_backups b, app_state a
          WHERE b.tag = 'cancellation-web-push-v1' AND a.id = 'main'`);
        if (!backup.rows[0]?.verified) throw new Error('Backup sebelum migrasi notifikasi tidak dapat diverifikasi.');
        await client.query(`CREATE TABLE IF NOT EXISTS notification_push_devices (
          id uuid PRIMARY KEY, endpoint text NOT NULL UNIQUE, keys jsonb NOT NULL,
          user_id text NOT NULL, session_id text NOT NULL, revision integer NOT NULL DEFAULT 1,
          device_name text NOT NULL, platform text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
          last_seen timestamptz NOT NULL DEFAULT now(), active boolean NOT NULL DEFAULT true, last_test_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS notification_push_devices_user ON notification_push_devices(user_id, created_at);
        CREATE TABLE IF NOT EXISTS notification_push_outbox (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, notification_id text NOT NULL, request_id uuid,
          device_id uuid NOT NULL REFERENCES notification_push_devices(id), device_revision integer NOT NULL,
          status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0, last_status integer,
          available_at timestamptz NOT NULL DEFAULT now(), lease_id uuid, lease_until timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
          UNIQUE(notification_id, device_id)
        );
        CREATE INDEX IF NOT EXISTS notification_push_due ON notification_push_outbox(available_at, id)
          WHERE status IN ('queued','sending');
        CREATE INDEX IF NOT EXISTS notification_push_request ON notification_push_outbox(request_id)
          WHERE status IN ('queued','sending');`);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async function enqueue(client, request) {
    if (!available || !client) return;
    await client.query(`INSERT INTO notification_push_outbox(notification_id, request_id, device_id, device_revision)
      SELECT $1, $2::uuid, id, revision FROM notification_push_devices WHERE active
      ON CONFLICT (notification_id, device_id) DO NOTHING`, [request.notifications[0].id, request.id]);
  }

  async function resolve(client, id) {
    if (!client) return;
    await client.query(`UPDATE notification_push_outbox SET status='skipped', finished_at=now(), lease_id=NULL
      WHERE request_id=$1 AND status IN ('queued','sending')`, [id]);
  }

  async function claim() {
    if (store.release && !await store.canRunBackgroundJobs()) return [];
    return (await pool.query(`WITH next_jobs AS (
        SELECT id FROM notification_push_outbox
        WHERE (status='queued' AND available_at<=now()) OR (status='sending' AND lease_until<=now())
        ORDER BY available_at, id LIMIT 4 FOR UPDATE SKIP LOCKED
      )
      UPDATE notification_push_outbox q SET status='sending', attempts=q.attempts+1,
        lease_id=$1, lease_until=now()+interval '45 seconds'
      FROM next_jobs n WHERE q.id=n.id
      RETURNING q.id, q.lease_id, q.attempts, q.request_id, q.device_id, q.device_revision, q.created_at`, [randomUUID()])).rows;
  }

  async function deliver(job) {
    if (store.release && !await store.canRunBackgroundJobs()) return;
    const found = await pool.query(`SELECT d.* FROM notification_push_devices d JOIN notification_push_outbox q ON q.device_id=d.id
      WHERE q.id=$1 AND q.lease_id=$2 AND q.status='sending' AND d.active AND d.revision=q.device_revision`, [job.id, job.lease_id]);
    const device = found.rows[0];
    let status = 'skipped', providerStatus = null;
    if (device && Date.now() - new Date(job.created_at).getTime() < 6 * 60 * 60_000 &&
      job.attempts <= tries && authorizedDevice(device.user_id, device.session_id)) {
      try {
        const subscription = validatePushSubscription(device);
        const payload = JSON.stringify(job.request_id ? { kind: 'cancellation', requestId: job.request_id } : { kind: 'test' });
        const topic = createHash('sha256').update(job.request_id || 'manna-pos-push-test').digest('base64url').slice(0, 28);
        await send(subscription, payload, { vapidDetails: vapid, TTL: 120, timeout: 8000, urgency: 'normal', topic });
        status = 'sent';
      } catch (error) {
        providerStatus = Number.isInteger(error.statusCode) ? error.statusCode : null;
        if ([404, 410].includes(providerStatus)) {
          await pool.query('UPDATE notification_push_devices SET active=false WHERE id=$1 AND revision=$2', [job.device_id, job.device_revision]);
        }
        status = job.attempts < tries && (!providerStatus || providerStatus >= 500 || [408, 429].includes(providerStatus)) ? 'queued' : 'failed';
      }
    }
    await pool.query(`UPDATE notification_push_outbox SET status=$3,last_status=$4,lease_id=NULL,lease_until=NULL,
      finished_at=CASE WHEN $3='queued' THEN NULL ELSE now() END,
      available_at=now()+$5*interval '1 second' WHERE id=$1 AND lease_id=$2`,
    [job.id, job.lease_id, status, providerStatus, 10 * (2 ** (job.attempts - 1))]);
  }

  function wake(delay = 0) {
    if (stopped || !available || inFlight) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      inFlight = (async () => {
        const jobs = await claim();
        const outcomes = await Promise.allSettled(jobs.map(deliver));
        if (outcomes.some(result => result.status === 'rejected')) console.error('Gagal mencatat hasil Web Push.');
        return jobs.length === 4 ? 50 : 10_000;
      })().catch(() => { console.error('Outbox Web Push tidak dapat diproses.'); return 10_000; });
      inFlight.then(delay => { inFlight = undefined; wake(delay); });
    }, delay);
    timer.unref();
  }

  function register(app) {
    const route = (method, path, handler) => app[method](path, async (req, res, next) => {
      try {
        if (!canReceiveApprovals(req.user) || !hasPermission(req.user, 'notifications.manage')) throw problem('Akses pengaturan notifikasi tidak diizinkan.', 403);
        res.set('Cache-Control', 'no-store').json(await handler(req, req.security.row.id));
      } catch (error) { next(error); }
    });
    route('get', '/api/notifications/devices', async (req, session) => ({
      enabled: available,
      publicKey: available ? vapid.publicKey : undefined,
      devices: pool ? (await pool.query('SELECT ' + deviceFields + ' FROM notification_push_devices WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [req.user.id, session])).rows : []
    }));
    route('post', '/api/notifications/devices', async (req, session) => {
      if (!available) throw problem('Web Push belum dikonfigurasi.', 503);
      const { endpoint, keys } = validatePushSubscription(req.body.subscription);
      const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
      const platform = String(req.headers['user-agent'] || 'Browser').slice(0, 170);
      const { rows } = await pool.query(`INSERT INTO notification_push_devices(id, endpoint, keys, user_id, session_id, device_name, platform)
        VALUES($1,$3,$4,$5,$2,$6,$7)
        ON CONFLICT (endpoint) DO UPDATE SET keys=EXCLUDED.keys,user_id=EXCLUDED.user_id,session_id=EXCLUDED.session_id,
          device_name=EXCLUDED.device_name,platform=EXCLUDED.platform,last_seen=now(),active=true,
          revision=notification_push_devices.revision+CASE WHEN notification_push_devices.session_id<>EXCLUDED.session_id
            OR NOT notification_push_devices.active OR notification_push_devices.keys<>EXCLUDED.keys THEN 1 ELSE 0 END
        RETURNING ` + deviceFields, [randomUUID(), session, endpoint, JSON.stringify(keys), req.user.id, name || 'Perangkat ini', platform]);
      return rows[0];
    });
    route('delete', '/api/notifications/devices/:id', async req => {
      if (!pool || !isUuid(req.params.id)) throw problem('Perangkat tidak ditemukan.', 404);
      const result = await pool.query('UPDATE notification_push_devices SET active=false,revision=revision+1 WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
      if (!result.rowCount) throw problem('Perangkat tidak ditemukan.', 404);
      return { ok: true };
    });
    route('post', '/api/notifications/test', async (req, session) => {
      if (!available) throw problem('Web Push belum dikonfigurasi.', 503);
      if (!isUuid(req.body.deviceId)) throw problem('Aktifkan notifikasi pada perangkat ini terlebih dahulu.');
      const result = await pool.query(`WITH device AS (
        UPDATE notification_push_devices SET last_test_at=now() WHERE id=$1 AND session_id=$2 AND user_id=$3 AND active
          AND (last_test_at IS NULL OR last_test_at<now()-interval '1 minute') RETURNING id,revision
      )
      INSERT INTO notification_push_outbox(notification_id, device_id, device_revision)
        SELECT $4,id,revision FROM device`, [req.body.deviceId, session, req.user.id, 'test:' + randomUUID()]);
      if (!result.rowCount) throw problem('Perangkat belum aktif atau notifikasi percobaan baru saja dikirim.', 409);
      wake();
      return { queued: true };
    });
  }

  return {
    init, enqueue, resolve, register, wake,
    start() { stopped = false; wake(); },
    async stop() { stopped = true; clearTimeout(timer); await inFlight; },
    async revokeSession(sessionId) {
      if (pool) await pool.query('UPDATE notification_push_devices SET active=false,revision=revision+1 WHERE session_id=$1 AND active', [sessionId]);
    }
  };
}
