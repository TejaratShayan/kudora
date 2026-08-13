/*
 * The smallest service worker that makes this app installable and useful
 * offline — and deliberately no smaller, and no larger.
 *
 * ── What it does NOT do ──────────────────────────────────────────────────────
 *
 * It does not cache API responses. Every screen in Kudora shows a balance, a
 * queue or a feed, and a stale balance served from a cache is worse than an
 * error: somebody would send Kudos they no longer have and find out at the
 * counter. Only the SHELL is cached — the HTML, the bundle, the fonts — so the
 * app opens instantly and then asks the network for anything that is true.
 *
 * ── Why a network-first document strategy ────────────────────────────────────
 *
 * index.html names hashed bundles. Serving a cached index.html after a deploy
 * pins the browser to bundles that no longer exist, and the app opens to a blank
 * screen with a 404 in the console. So the document is always fetched fresh when
 * the network allows, and the cache is only the fallback.
 */

const VERSION = 'kudora-v1';
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/brand/kudora-icon-1024.svg',
];

self.addEventListener('install', (event) => {
  // `addAll` is atomic: if one shell file 404s the whole install fails, which is
  // what we want — a half-populated cache is a half-working app.
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The API is never cached, for the reason at the top of this file.
  if (url.pathname.startsWith('/api/')) return;

  // Navigations: network first, cache as a fallback, so a deploy is picked up
  // immediately and a tunnel does not produce a blank page.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          void caches.open(VERSION).then((cache) => cache.put('/index.html', copy));
          return response;
        })
        .catch(() => caches.match('/index.html').then((hit) => hit ?? Response.error())),
    );
    return;
  }

  // Hashed assets and fonts: cache first. Their names change when they change,
  // so a hit is always correct and a miss is always a real fetch.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/')) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            const copy = response.clone();
            void caches.open(VERSION).then((cache) => cache.put(request, copy));
            return response;
          }),
      ),
    );
  }
});
