// ARMKCALL Service Worker — Web Push for the iPhone Home Screen web app.
const CACHE_NAME = 'armkcall-webpush-5.6';
const ASSETS = [
  './',
  './index.html',
  './v2.js',
  './extra.js',
  './push-config.js',
  './notify.js',
  './ios.js',
  './config.js',
  './quagga.min.js',
  './logo.png',
  './manifest.webmanifest'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Do not leave the old worker active if an optional asset is missing;
    // all files listed here must be committed to GitHub Pages together.
    await cache.addAll(ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith('armkcall-') && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      const network = await fetch(request);
      if (network && network.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, network.clone());
        return network;
      }
      const cached = await caches.match(request, { ignoreSearch: true });
      return cached || network;
    } catch (_) {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      if (request.mode === 'navigate') return caches.match('./index.html');
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'armkcall',
    body: 'У вас есть напоминание.',
    url: './'
  };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch (_) {
    if (event.data) payload.body = event.data.text();
  }

  const options = {
    body: String(payload.body || 'У вас есть напоминание.'),
    icon: './logo.png',
    badge: './logo.png',
    tag: String(payload.tag || `armkcall-${Date.now()}`),
    renotify: true,
    data: { url: payload.url || './' },
    ...(payload.options && typeof payload.options === 'object' ? payload.options : {})
  };

  // Safari requires every received Push to be shown as a visible notification.
  event.waitUntil(self.registration.showNotification(String(payload.title || 'armkcall'), options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const scopeUrl = new URL(self.registration.scope);
    let target;
    try { target = new URL(event.notification.data?.url || './', scopeUrl); }
    catch (_) { target = scopeUrl; }
    if (target.origin !== scopeUrl.origin || !target.pathname.startsWith(scopeUrl.pathname)) target = scopeUrl;

    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (!client.url.startsWith(scopeUrl.origin + scopeUrl.pathname)) continue;
      try {
        if (client.url !== target.href && 'navigate' in client) await client.navigate(target.href);
        return await client.focus();
      } catch (_) {
        return await client.focus();
      }
    }
    return self.clients.openWindow(target.href);
  })());
});
