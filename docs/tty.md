# `/tty/snake/`

A browser-local terminal PWA. It uses vanilla JavaScript, Ghostty's WASM VT core
via `ghostty-web` 0.4.0, and `@wasmer/sdk` 0.19.1. The first bundled application is
the original Rust Snake, compiled to WASIX—not a JavaScript recreation.

## Run and install

```sh
bun install
bun run dev
```

Open `/tty/snake/`: Snake launches automatically in an edge-to-edge Ghostty terminal.
There are no page controls or surrounding chrome. The terminal uses a locally
bundled subset of JetBrainsMono Nerd Font Mono Regular from Nerd Fonts v3.4.0,
loaded before Ghostty measures its cells and included in the offline cache. The
subset keeps the ASCII, box-drawing, and half-block glyphs Snake and Pong use.
Its SIL Open Font License is shipped alongside it in `public/tty/fonts/OFL.txt`.
On a coarse pointer or narrow screen, Snake shows tap targets for start, move,
pause, and menu.

No registry downloads, shell server, network proxy, or guest network access are
required. The WASIX process runs in browser workers; leaving the page ends it.
`/tty/` redirects to `/tty/snake/` for existing bookmarks and installations.

- Enter / Space: classic game; I: infinite mode
- Arrows / WASD: turn; Space / P: pause
- F / Ctrl+S: save; L: load (starts paused)
- Esc: menu; Q / Ctrl+C: quit
- After quitting: Enter restarts Snake

For the production PWA, use `bun run build && bun run preview`. Offline caching is
intentionally disabled during development. The first visit downloads the offline
assets and becomes service-worker-controlled on its next navigation. Offline
readiness is recorded as `document.documentElement.dataset.offline === 'ready'`,
without a visible status bar. The manifest scopes installation to `/tty/`;
use the browser's native installation menu.
Updates wait for existing controlled terminal windows to close.

Browser APIs require HTTPS or localhost. The runtime also requires
`crossOriginIsolated`, shared WebAssembly memory, workers, IndexedDB, and Web Locks.
The app shows an actionable error rather than falling back to remote execution.
Only Chromium has been exercised by the included end-to-end tests; Safari/Firefox
compatibility and real-device installation require separate verification.

## Filesystem and durability

The published SDK's host-visible filesystem is `/workspace`; it does not expose a
public arbitrary mount API. This implementation uses that path instead of the
initially proposed `/data`. `/workspace` is persistent, while other runtime files
remain ephemeral. Snake receives:

```text
SNAKE_SAVE=/workspace/snake-save.json
HOME=/workspace
TERM=xterm-256color
```

`src/tty/volume.js` hydrates the workspace before starting the guest. During
execution it captures the workspace every 500 ms and commits a stable snapshot in
one IndexedDB transaction. Files, binary contents, empty directories, renames,
and deletions are preserved. Snake's `.snake-*.tmp` save staging files are
excluded. Two matching captures are required; a changing or incomplete tree is
retried, never committed as a partial snapshot. This is not a transactional
snapshot primitive for arbitrary concurrently mutating multi-file databases.

The database is `tty-vfs`, object store `volumes`, key `workspace`. A Web Lock
allows one active writer per origin. Stop the session before opening its volume
in another terminal window. There is no automatic schema reset or data deletion
on app updates; invalid or newer schemas are reported as errors.

**Write-back is not synchronous filesystem durability.** Guest `sync_all()`
completes against the runtime's working filesystem, not IndexedDB. Only a
completed IndexedDB transaction is persistent. The UI reports sync failures;
normal exit awaits a final flush. If that flush fails, the terminal reports the
error and Enter retries; the sandbox and workspace lock stay alive until
persistence succeeds. Closing/crashing
the browser can lose changes since the last successful commit. Page-exit hooks
are best-effort, not a durability guarantee. Snake does not autosave game state;
press F to write a save before leaving.

The first keyboard interaction requests `navigator.storage.persist()`. The browser
may deny it. Browser eviction, private sessions, or clearing site data can remove
both offline assets and saved files. Storage belongs to the origin, including
its port; development and production do not share files. There is no cloud sync.

## Terminal dimensions

SDK 0.19.1 does not reliably propagate `resizeTerminal()` into guest TTY state.
The app therefore fits the terminal at launch and freezes those dimensions for
the process lifetime. Smaller windows scroll instead of silently giving Ghostty
and Snake different grids. Stop and relaunch to adopt new dimensions. The same
WASIX binary supports live resizing under the Wasmer CLI; an opt-in SDK repro is
retained in `programs/snake/tests/smoke_sdk.mjs --check-resize`.

## Source map

- `src/layouts/term.astro`: terminal-only document, local font, manifest
- `src/pages/tty/snake.astro`: fullscreen terminal and client entry point
- `src/tty/client.js`: Ghostty presentation and session UI
- `src/tty/execution.js`: WASIX process, output/input, locking, lifecycle
- `src/tty/volume.js`: IndexedDB-backed workspace
- `src/tty/pwa.js`: background registration, offline state, storage request
- `src/tty/assets.mjs`: local SDK assets, isolation headers, precache generation
- `src/tty/sw.js`: offline worker source, published as `/tty/sw.js`
- `src/tty/tty.css`: fullscreen terminal styling
- `programs/snake/`: supplied Rust game and WASIX terminal adaptations

## Dependency notices

The build ships the Ghostty, Wasmer SDK, and WISP license notices with the local
vendor assets. Wasmer SDK 0.19.1 uses a modified MIT license requiring prominent
Wasmer UI attribution for commercial products above its stated monthly-user or
revenue thresholds; consult the shipped `wasmer/LICENSE` before commercial reuse.
The supplied game's provenance and dependency changes are recorded in
`programs/snake/PROVENANCE.md`.

See [hosting](tty-hosting.md) before deploying. Generated vendor files and caches
are not committed; `public/tty/snake.wasm` is a checked-in executable so normal
site builds do not require a Rust compiler.
