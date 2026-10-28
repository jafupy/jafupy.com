# `/tty/` build, offline support, and hosting

## Runtime interface (for the terminal implementation)

- Load Wasmer as **native browser ESM**, not a bundled package import:
  `await import(/* @vite-ignore */ '/tty/vendor/wasmer/dist/index.js')`.
  Its `Wasmer` initialization derives the SDK glue, wasm, and module worker URLs
  from `import.meta.url`; the integration preserves the `dist/`–`pkg/` tree.
  Do not import `@wasmer/sdk` into a Vite-managed worker or bundle the glue.
- Ghostty's wasm URL is **`/tty/vendor/ghostty-vt.wasm`**. Pass it explicitly
  to the terminal's initialization; its JS library may be bundled normally.
- Link `/tty/manifest.webmanifest`; icons live at `/tty/icon.svg`,
  `/tty/icon-192.png`, and `/tty/icon-512.png`.
- Register **only when `import.meta.env.PROD`**:
  `navigator.serviceWorker.register('/tty/sw.js', { scope: '/tty/', updateViaCache: 'none' })`.
  HTTPS or localhost is required. The source worker in `src/tty/sw.js` intentionally has no
  build version: it does not cache or announce offline readiness in development.

### Offline-status messages

Send `{ type: 'TTY_GET_STATUS' }` to `registration.active` (or the controller).
It replies through `event.ports[0]` if a `MessageChannel` port is supplied,
otherwise through the sending client's service-worker message event:

```js
{ type: 'TTY_OFFLINE_STATUS', offlineReady: true, version: '<sha256>' }
```

`offlineReady` requires a committed cache containing every listed resource;
`version` is `null` in dev. Registration alone, `navigator.onLine`, and even
`navigator.serviceWorker.ready` are **not** proof of a complete offline cache.
Installation can fail because of network, headers, HTTP errors, or storage quota.

After activation, scoped window clients also receive
`{ type: 'TTY_OFFLINE_READY', offlineReady: true, version: '<sha256>' }`.
Query status as well: the activation message may precede the UI's listener.
There are deliberately **no** skip-waiting/activate-now message commands.

Neither `skipWaiting()` nor `clients.claim()` is used. A first visit becomes
controlled on its next navigation, not immediately after registration. Before
promising the current tab can reload offline, require both a successful status
and `navigator.serviceWorker.controller`. Updates stay waiting while older
controlled tabs/PWA windows (and their WASI sessions) are open. Close all of them
and reopen to activate an update; merely reloading one of several tabs may not
suffice. Do not install an automatic `controllerchange` reload handler.

## Build output

The `ttyAssets()` Astro integration in `src/tty/assets.mjs` stages vendor
files in `.astro/tty-vendor/`, serves them through dev middleware, and copies them
into the build output's `tty/vendor/`. It also publishes `src/tty/sw.js` as
`dist/tty/sw.js` before injecting the build version. In development the source
worker is served directly by the same middleware. No generated vendor files or precache
manifest belong in `public/` or source control. Dependencies must be installed
before dev/build; no network/CDN runtime substitutes are used.

The installed Wasmer 0.19.1 snippet includes `acorn.mjs` beside its glue. If the
snippet spells that import as bare `acorn`, the copy step rewrites it to the
sibling file, also working in module workers where document import maps do not
apply. The optional WISP bridge's bare dependency is rewritten to a local copy of
the dependency's published browser ESM artifact, `dist/wisp-client.mjs` (with its
license). No SDK code is bundled or rewritten into Vite chunks. Source maps and
TypeScript declarations are omitted from the copied `pkg/` tree.

After Astro finishes generating pages, the integration writes
`dist/tty/precache.json` with this schema:

```json
{ "version": "<64-character SHA-256>", "urls": ["/tty/snake/", "/_astro/example.js"] }
```

The actual list is generated from real output files: all `/tty/` files except
`sw.js` and `precache.json`, all `/_astro/` files (including JS, CSS, and fonts),
and other public non-HTML assets such as shared root favicons. Non-tty HTML,
hosting metadata, and dotfiles are excluded. The build fails if
`dist/tty/snake/index.html` is absent. The version hashes sorted resource URLs and bytes
plus the source worker. It is injected into the built worker, so any resource or
worker change triggers the browser's normal update lifecycle. The worker and
manifest are excluded from the resource list to avoid a circular hash; the
manifest itself is stored last in the cache as the successful-install marker.

Only same-origin GET resources in this list are cached. Cached listed resources
are served cache-first, keeping a running build coherent. Unknown `/tty/`
navigations go to the network, falling back to `/tty/snake/` on network failure;
queries on known app-shell navigations use the same cached HTML. Other
navigations and cross-origin requests are not intercepted. Unknown assets are
never added at runtime. Cached HTML always has isolation headers, even if the
hosting layer omitted them. All non-tty public assets are included for coverage;
review cache size if the rest of the site's public directory grows substantially.
Offline readiness covers shipped local assets, not registry packages, external
services, WISP/DNS traffic, or arbitrary network commands.

## Hosting configuration

Use the project's normal `npm run build` and deploy the **entire** `dist/` tree
atomically. Serve at the origin root with Astro's default directory-format static
output (`/tty/snake/index.html`); a non-root Astro `base` is rejected. Don't copy only
`dist/tty/`: shared `/_astro/` chunks/fonts and root public assets are precached.

`public/_headers` is copied into the output for Netlify and Cloudflare Pages.
It adds `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` to `/tty` and `/tty/*` only, and
requires revalidation of the worker, manifest, and stable-name vendor files.
There is **no site-wide isolation** and no need for a root-scope service worker
or `Service-Worker-Allowed: /`. Astro dev and preview use Vite middleware for the
same scoped COOP/COEP behavior; `_headers` alone is not interpreted by Vite.
The middleware plugin has both `configureServer` and `configurePreviewServer`
hooks. **Installed Astro 7 strips user Vite plugins in its static preview path**,
so the integration also supplies a `/tty`-only `vite.preview.proxy` bypass rule:
it sets the headers and immediately continues to static serving without
forwarding any request. Preserve this rule when customizing preview configuration;
a `configurePreviewServer` plugin by itself is insufficient for this Astro version.

For other static hosts configure equivalent response rules. Return JS/MJS as
JavaScript and wasm as `application/wasm`; never SPA-rewrite missing vendor or
precache URLs to HTML. Avoid long-lived immutable caching for stable `/tty/`
URLs. CDN/edge-function responses may bypass `_headers`; confirm the deployed
HTML **and module workers** receive the headers. External dependencies used by
an isolated page must meet CORS/CORP requirements. Test a full reload with
`crossOriginIsolated === true`, then disconnect and reload after the worker
controls the page. COOP can sever cross-origin opener relationships.

Regenerate the checked-in PNG icons with Node built-ins only:
`node src/tty/assets.mjs icons`.
