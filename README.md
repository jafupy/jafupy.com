# jafupy.com

Jacob's personal website. Pages and posts are rendered from the CMS, with a
small set of prerendered routes for the homepage extras, CV, Tally, and the
browser terminal.

## CMS and Vercel

Set `CMS_URL` to the CMS origin and `CMS_WEBHOOK_SECRET` to a shared secret
in the Vercel project. Set those same variables in `.env` for local development.
Manage the `blog`, `projects`, and `links` schemas in the CMS. The site's live
schemas in `src/live.config.ts` validate the API responses. Publish the entries
with their existing slugs to preserve links.

Set the CMS webhook URL to `https://jafupy.com/api/cms-webhook` and enter the
same shared secret. The webhook clears Vercel's ISR cache for affected articles
and indexes. The next request renders each affected page from published CMS
content. The production build does not fetch CMS content.

Publish miscellaneous destinations in `links` with a `title`, `href`, and
optional `keywords`. The Search button and Cmd/Ctrl+K open the command
palette. Search loads `/api/search-index.json` once and ranks published posts,
projects, and links in the browser using BM25. Vercel regenerates that index
after the CMS webhook invalidates it.

CMS images are served through `/api/cms-image/…`, which checks the published
CMS asset, then returns a resized WebP. Unpublished or missing assets stay
unavailable.

## Commands

```sh
bun install
bun run dev                    # Local server at localhost:4321
bun run build                  # Production build
bun run preview                # Preview built static routes locally
```

## Browser terminal: `/tty/snake/`

Vanilla-JS Ghostty terminal running the supplied Rust Snake as WASIX. Its writable
`/workspace` volume is backed by IndexedDB; a scoped PWA service worker caches the
terminal and bundled program for offline use. `/tty/pong/` runs the mouse-controlled
Pong build in the same terminal.

```sh
bun install
bun run dev                    # Open /tty/snake/; offline caching is disabled in dev
bun run test:tty               # IndexedDB volume unit tests
bunx playwright install chromium
bun run test:tty:browser       # Production build + real-browser/offline tests
bun run build:snake            # Optional: rebuild the checked-in WASIX binary
```

See [terminal usage and persistence](docs/tty.md),
[hosting headers and offline deployment](docs/tty-hosting.md), and
[the Rust/WASIX build](programs/snake/WASIX.md). Production needs HTTPS and the
scoped COOP/COEP headers; deployment on an arbitrary static host without those
headers will not run WASIX.
