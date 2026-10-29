// Service worker: makes the app installable, shows push notifications and opens the app when one is tapped.
// Nothing is cached, so people always get the current version; offline they see a short message.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const OFFLINE = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Roster Manager</title>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f8fafc;color:#334155">
<div style="text-align:center;padding:24px"><h1 style="font-size:18px">You're offline</h1><p>Connect to the internet to see your roster.</p>
<button onclick="location.reload()" style="padding:8px 16px;border-radius:8px;border:0;background:#2563eb;color:#fff">Try again</button></div>`;

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { 'content-type': 'text/html; charset=utf-8' } })));
});

self.addEventListener('push', (event) => {
  let msg = { title: 'Roster Manager', body: '' };
  try {
    msg = { ...msg, ...event.data.json() };
  } catch {
    if (event.data) msg.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(msg.title, {
      body: msg.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: msg.tag,
      renotify: !!msg.tag,
      data: { url: msg.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(self.location.origin));
      if (open) {
        open.navigate(url).catch(() => undefined);
        return open.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
