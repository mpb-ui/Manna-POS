const requestId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data?.json(); } catch { return; }
    if (data?.kind === 'test') {
      await self.registration.showNotification('Manna POS', {
        body: 'Notifikasi percobaan berhasil diterima.', icon: '/manna-app-192.png', tag: 'manna-pos-push-test'
      });
    } else if (data?.kind === 'cancellation' && requestId(data.requestId)) {
      // A notification can reach the browser after another device has decided.
      // The server checks the current session, permission and request status.
      try {
        const response = await fetch('/api/cancellations/' + data.requestId + '/push-state', { cache: 'no-store', credentials: 'same-origin' });
        if (!response.ok || !(await response.json()).pending) return;
      } catch { return; }
      await self.registration.showNotification('Manna POS', {
        body: 'Terdapat pengajuan pembatalan invoice yang membutuhkan persetujuan Anda.',
        icon: '/manna-app-192.png', tag: 'cancellation:' + data.requestId, data: { requestId: data.requestId }
      });
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const id = event.notification.data?.requestId;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(tab => new URL(tab.url).origin === self.location.origin);
    if (client) {
      if (requestId(id)) client.postMessage({ type: 'review-cancellation', requestId: id });
      await client.focus();
    } else {
      await self.clients.openWindow(requestId(id) ? '/?cancellation=' + id : '/');
    }
  })());
});
