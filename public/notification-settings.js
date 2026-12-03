import { cancellationDialog } from './cancellation-ui.js';

function vapidBytes(value) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), digit => digit.charCodeAt(0));
}

const supported = () => isSecureContext && Boolean(navigator.serviceWorker && window.PushManager && window.Notification);
const wita = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Makassar' });
const time = value => value ? wita.format(new Date(value)) + ' WITA' : '—';
const post = body => ({ method: 'POST', body: JSON.stringify(body) });

export function createNotificationSettings({ api, escapeHtml: h, currentUser }) {
  let dialog, audio, actor, configuredSound;
  const preference = () => 'manna-cancellation-sound:' + currentUser()?.id;
  function soundEnabled() {
    if (actor !== currentUser()?.id) {
      actor = currentUser()?.id;
      try { configuredSound = localStorage.getItem(preference()) === 'on'; }
      catch { configuredSound = false; }
    }
    return Boolean(actor && configuredSound && currentUser().permissions.includes('notifications.view'));
  }

  function unlock() {
    if (!soundEnabled() || !window.AudioContext) return;
    try { audio ||= new AudioContext(); void audio.resume().catch(() => {}); }
    catch { /* Notification sound can be unavailable on this device. */ }
  }
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock, { passive: true });

  function play() {
    if (!soundEnabled() || audio?.state !== 'running') return;
    const tone = audio.createOscillator(), gain = audio.createGain();
    tone.frequency.value = 622;
    gain.gain.setValueAtTime(.055, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .18);
    tone.connect(gain).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + .2);
  }

  async function open() {
    if (!currentUser()?.permissions.includes('notifications.manage')) return;
    if (dialog?.open) return;
    const panel = dialog = cancellationDialog('Pengaturan Notifikasi', '<div class="cancellation-body"><p>Memuat pengaturan…</p></div>');
    let data, registered;
    const body = panel.querySelector('.cancellation-body');
    const valid = () => panel.open && currentUser()?.permissions.includes('notifications.manage');
    const report = (message, error = false) => {
      if (!valid()) return;
      const status = body.querySelector('[data-push-status]');
      status.textContent = message;
      status.classList.toggle('cancellation-feedback', error);
    };

    async function read() {
      data = await api('/api/notifications/devices');
      registered = supported() ? await navigator.serviceWorker.getRegistration('/') : null;
      if (!valid()) return;
      const subscription = await registered?.pushManager.getSubscription();
      if (!valid()) return;
      const nativePermission = supported() ? Notification.permission : 'unsupported';
      const device = data.devices.find(device => device.current && device.active);
      const active = data.enabled && Boolean(device && subscription && nativePermission === 'granted');
      const hint = !data.enabled ? 'Web Push belum dikonfigurasi pada server.' :
        nativePermission === 'denied' ? 'Izin ditolak. Izinkan notifikasi Manna POS di pengaturan situs browser.' :
        nativePermission === 'unsupported' ? 'Web Push belum tersedia. Pada iPhone atau iPad, buka Safari, pilih Bagikan lalu Tambah ke Layar Utama. Buka Manna POS dari ikon tersebut dan masuk.' :
        active ? 'Notifikasi Aktif' : 'Notifikasi belum aktif pada perangkat ini.';
      body.innerHTML = `<h3>Pengajuan Pembatalan Pesanan</h3>
        <label class="notification-setting"><input type="checkbox" name="webPush" ${active ? 'checked' : ''}
          ${!data.enabled || !supported() || nativePermission === 'denied' ? 'disabled' : ''}> Web Push Notification</label>
        <p class="cancellation-muted">Terima notifikasi meskipun Manna POS tidak sedang dibuka.</p>
        <p data-push-status role="status">${h(hint)}</p>
        <label class="notification-setting"><input type="checkbox" name="notificationSound" ${soundEnabled() ? 'checked' : ''}> Suara notifikasi dalam aplikasi</label>
        <div><button type="button" class="secondary" data-test-push ${active ? '' : 'disabled'}>Kirim Notifikasi Percobaan</button></div>
        <h3>Perangkat</h3><div class="cancellation-list">${data.devices.length ? data.devices.map(row => `<article>
          <h3>${h(row.name)}${row.current ? ' · perangkat ini' : ''}</h3><p class="cancellation-muted">${h(row.platform)}</p>
          <p>Terdaftar ${h(time(row.createdAt))} · Aktivitas terakhir ${h(time(row.lastSeen))}</p>
          <p>${row.active && (!row.current || active) ? 'Aktif' : 'Nonaktif'}</p>${row.active
            ? '<button type="button" class="secondary" data-revoke-device="' + h(row.id) + '">Nonaktifkan</button>' : ''}</article>`).join('')
          : '<p class="cancellation-muted">Belum ada perangkat terdaftar.</p>'}</div>`;
      body.querySelector('[name=notificationSound]').onchange = event => {
        configuredSound = event.currentTarget.checked;
        try { localStorage.setItem(preference(), configuredSound ? 'on' : 'off'); } catch { /* Optional storage. */ }
        if (configuredSound) { unlock(); play(); }
      };
      body.querySelector('[name=webPush]').onchange = async event => {
        const toggle = event.currentTarget, enable = toggle.checked;
        const permission = enable ? Notification.requestPermission() : Promise.resolve(nativePermission);
        toggle.disabled = true;
        try {
          if (!enable) {
            if (device) await api('/api/notifications/devices/' + device.id, { method: 'DELETE' });
            await subscription?.unsubscribe();
          } else {
            if (await permission !== 'granted') { await read(); return; }
            registered = await navigator.serviceWorker.register('/notification-worker.js', { updateViaCache: 'none' });
            const ready = await navigator.serviceWorker.ready, applicationServerKey = vapidBytes(data.publicKey);
            let subscription = await ready.pushManager.getSubscription();
            if (subscription?.options.applicationServerKey &&
              !Uint8Array.from(new Uint8Array(subscription.options.applicationServerKey)).every((byte, index) => byte === applicationServerKey[index])) {
              await subscription.unsubscribe();
              subscription = null;
            }
            subscription ||= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
            await api('/api/notifications/devices', post({ subscription: subscription.toJSON(),
              name: navigator.userAgentData?.platform || 'Perangkat ini' }));
          }
          await read();
        } catch (error) { toggle.checked = !enable; report(error.message, true); }
        finally { toggle.disabled = false; }
      };
      body.querySelector('[data-test-push]').onclick = async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          await api('/api/notifications/test', post({ deviceId: device.id }));
          report('Notifikasi percobaan masuk antrean pengiriman.');
        } catch (error) { report(error.message, true); }
        finally { button.disabled = false; }
      };
      body.querySelectorAll('[data-revoke-device]').forEach(button => button.onclick = async () => {
        button.disabled = true;
        try {
          await api('/api/notifications/devices/' + button.dataset.revokeDevice, { method: 'DELETE' });
          if (device?.id === button.dataset.revokeDevice) await subscription?.unsubscribe();
          await read();
        } catch (error) { button.disabled = false; report(error.message, true); }
      });
    }

    const visible = () => { if (valid() && document.visibilityState === 'visible') void read().catch(() => {}); };
    document.addEventListener('visibilitychange', visible);
    panel.addEventListener('close', () => document.removeEventListener('visibilitychange', visible), { once: true });
    try { await read(); } catch (error) { if (valid()) body.textContent = error.message; }
  }

  return { open, play, close() { dialog?.close(); } };
}
