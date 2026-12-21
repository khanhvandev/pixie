/* Pixie service worker: chỉ dùng để hiện thông báo và mở app khi bấm vào thông báo.
   Không cache gì, để bản mới trên GitHub Pages luôn được tải. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) { await c.focus(); c.navigate ? c.navigate(url) : c.postMessage({ goto: url }); return; }
    }
    await self.clients.openWindow(url);
  })());
});
