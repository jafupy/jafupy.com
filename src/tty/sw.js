/* Replaced only in the production output by src/tty/assets.mjs. */
const BUILD_VERSION = null;
const CACHE_PREFIX = 'tty-precache-v1-';
const CACHE_NAME = CACHE_PREFIX + BUILD_VERSION;
const MANIFEST_URL = '/tty/precache.json';
const APP_SHELL = '/tty/snake/';
const inScope = pathname => pathname === '/tty' || pathname.startsWith('/tty/');
let manifest;

function validateManifest(value) {
  if (value.version !== BUILD_VERSION || !Array.isArray(value.urls) || !value.urls.includes(APP_SHELL)) {
    throw new Error('TTY precache manifest does not match this service worker');
  }
  for (const path of value.urls) {
    const url = new URL(path, self.location.origin);
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') ||
        url.origin !== self.location.origin || url.pathname + url.search !== path || url.hash) {
      throw new Error('TTY precache must contain only canonical same-origin URLs');
    }
  }
  if (new Set(value.urls).size !== value.urls.length) throw new Error('Duplicate TTY precache URL');
  return value;
}

function isolatedNavigation(response) {
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function readManifest() {
  if (!BUILD_VERSION) return null;
  if (manifest) return manifest;
  const cache = await caches.open(CACHE_NAME);
  const response = await cache.match(MANIFEST_URL);
  if (response) manifest = validateManifest(await response.json());
  return manifest ?? null;
}

self.addEventListener('install', event => {
  if (!BUILD_VERSION) return; // Dev never populates a cache or announces offline readiness.
  event.waitUntil((async () => {
    const response = await fetch(MANIFEST_URL, { cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new Error(`TTY manifest fetch failed: ${response.status}`);
    const next = validateManifest(await response.json());
    const cache = await caches.open(CACHE_NAME);
    try {
      // Bound concurrent downloads, including the runtime's large wasm binaries.
      for (let offset = 0; offset < next.urls.length; offset += 6) {
        await Promise.all(next.urls.slice(offset, offset + 6).map(async url => {
          const resource = await fetch(url, { cache: 'reload', redirect: 'error' });
          if (!resource.ok || resource.type === 'opaque') throw new Error(`TTY precache fetch failed: ${url}`);
          const html = resource.headers.get('Content-Type')?.includes('text/html');
          await cache.put(url, html ? isolatedNavigation(resource) : resource);
        }));
      }
      // The manifest is the commit marker: an incomplete install is never offline-ready.
      await cache.put(MANIFEST_URL, new Response(JSON.stringify(next), {
        headers: { 'Content-Type': 'application/json' },
      }));
      manifest = next;
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
    // No skipWaiting: an update must not replace workers beneath running WASI sessions.
  })());
});

async function offlineStatus() {
  const current = await readManifest();
  let offlineReady = false;
  if (current) {
    const cache = await caches.open(CACHE_NAME);
    const keys = new Set((await cache.keys()).map(request => {
          const url = new URL(request.url);
          return url.pathname + url.search;
        }));
    offlineReady = current.urls.every(url => keys.has(url));
  }
  return { type: 'TTY_OFFLINE_STATUS', offlineReady, version: BUILD_VERSION };
}

self.addEventListener('activate', event => {
  if (!BUILD_VERSION) return;
  event.waitUntil((async () => {
    const status = await offlineStatus();
    if (!status.offlineReady) return;
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    // Deliberately no clients.claim(); a first visit becomes controlled on its next navigation.
    for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      const url = new URL(client.url);
      if (url.origin === self.location.origin && inScope(url.pathname)) {
        client.postMessage({ ...status, type: 'TTY_OFFLINE_READY' });
      }
    }
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'TTY_GET_STATUS') return;
  event.waitUntil((async () => {
    const reply = event.ports[0] ?? event.source;
    reply?.postMessage(await offlineStatus());
  })());
});

self.addEventListener('fetch', event => {
  if (!BUILD_VERSION || event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const navigation = event.request.mode === 'navigate';
  if (navigation && !inScope(url.pathname)) return;
  if (url.pathname === '/tty/sw.js' || url.pathname === MANIFEST_URL) return;
  event.respondWith((async () => {
    const current = await readManifest();
    if (!current) return fetch(event.request);
    const cache = await caches.open(CACHE_NAME);
    const { pathname, search } = url;
    const page = pathname.endsWith('/') ? pathname : pathname + '/';
    const key = navigation ? page : pathname + search;
    if (current.urls.includes(key)) {
      const cached = await cache.match(key);
      if (cached) return navigation ? isolatedNavigation(cached) : cached;
    }
    try {
      const response = await fetch(event.request);
      return navigation && response.ok ? isolatedNavigation(response) : response;
    } catch (error) {
      if (!navigation) throw error;
      const shell = await cache.match(APP_SHELL);
      if (!shell) throw error;
      return isolatedNavigation(shell);
    }
  })());
});
