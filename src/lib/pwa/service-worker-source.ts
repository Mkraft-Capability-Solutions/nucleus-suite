import {
  PWA_CACHE_PREFIX,
  PWA_CACHE_VERSION,
  PWA_NEVER_CACHE_PREFIXES,
  PWA_OFFLINE_PATH,
  PWA_PRECACHE_URLS,
} from './config';

/**
 * Service worker script. Scope of caching is deliberately tiny:
 * - precache: tenant-neutral shell assets + the self-contained offline document;
 * - navigations: network-first, never stored; offline document only when the network fails;
 * - /api/**, Next data/image and every other request: untouched (browser + HTTP cache rules apply).
 * A new worker activates immediately and is used from the next navigation or reload.
 */
export function buildServiceWorkerSource(): string {
  const config = {
    cache: `${PWA_CACHE_PREFIX}${PWA_CACHE_VERSION}`,
    prefix: PWA_CACHE_PREFIX,
    offline: PWA_OFFLINE_PATH,
    precache: PWA_PRECACHE_URLS,
    never: PWA_NEVER_CACHE_PREFIXES,
  };
  return `'use strict';
const CONFIG = ${JSON.stringify(config)};
const neverCache = (path) => CONFIG.never.some((p) => path === p.replace(/\\/$/, '') || path.startsWith(p));
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CONFIG.cache)
    .then((cache) => cache.addAll(CONFIG.precache.map((url) => new Request(url, { cache: 'reload', credentials: 'omit' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CONFIG.prefix) && k !== CONFIG.cache).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || neverCache(url.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(CONFIG.offline, { cacheName: CONFIG.cache })
      .then((hit) => hit || Response.error())));
    return;
  }
  if (CONFIG.precache.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname, { cacheName: CONFIG.cache }).then((hit) => hit || fetch(request)));
  }
});
`;
}
