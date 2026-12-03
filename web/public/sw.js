// AE Global Attendance service worker.
// Only this site's own static files are cached. API responses (which come from
// another origin and contain personal data) are never cached or intercepted.
const CACHE = 'ae-attendance-v9';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  // Pages: network first so a new release is picked up immediately; cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/index.html')));
    return;
  }
  // Static assets (hashed by Vite): network first, cache as fallback.
  event.respondWith(fetch(request).then(response => {
    if (response.ok) { const copy = response.clone(); void caches.open(CACHE).then(cache => cache.put(request, copy)); }
    return response;
  }).catch(() => caches.match(request)));
});

// Phone notifications (announcements). The server sends { title, body, url, tag }.
self.addEventListener('push', event => {
  let message = {};
  try { message = event.data ? event.data.json() : {}; } catch { message = { body: event.data ? event.data.text() : '' }; }
  const title = message.title || 'AE Global Attendance';
  // Open pages refresh their bell count straight away.
  const tellPages = self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => windows.forEach(client => client.postMessage({ type: 'ae-announcement-push' })));
  event.waitUntil(Promise.all([tellPages, self.registration.showNotification(title, {
    body: message.body || 'You have a new announcement.',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    tag: message.tag || 'announcement',
    renotify: true,
    data: { url: message.url || '/#employee-announcements' }
  })]));
});

// Tapping a notification opens the announcement in an open window of the app, or a new one.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/#employee-announcements', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async windows => {
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      try { const navigated = await existing.navigate(target); if (navigated) return navigated.focus(); } catch { /* not controlled by this worker */ }
      // The page could not be navigated from here: ask it to open the announcement itself.
      existing.postMessage({ type: 'ae-open-url', url: target });
      return existing.focus();
    }
    return self.clients.openWindow(target);
  }));
});
