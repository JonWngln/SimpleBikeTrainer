// Service worker for the installed / offline app. Built into dist/sw.js by the plugin in
// vite.config.ts, which fills in VERSION and PRECACHE. Not used by the dev server.
//
// - Page loads go to the network first, so a new deploy shows on the next open; offline they
//   fall back to the cached app shell of this version.
// - Built files have content hashes in their names, so they are served from the cache.
// - Other origins (map tiles, Strava, Overpass) are never touched.
// - No skipWaiting: a new version takes over only once every tab of the old one is closed,
//   so a running ride never loses files it still needs.

const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `sbt-${VERSION}`;
// Module scripts are requested with an Origin header and the precache without one; a server
// sending `Vary: Origin` would make every lookup miss. Hashed file names make Vary irrelevant.
const MATCH = { cacheName: CACHE, ignoreVary: true };

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('sbt-') && key !== CACHE).map((key) => caches.delete(key)))),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./', MATCH)));
    return;
  }
  event.respondWith(caches.match(request, MATCH).then((hit) => hit ?? fetch(request)));
});
