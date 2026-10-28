# Rust Snake: WASIX build and runtime contract

This is the supplied Rust terminal game, not a JavaScript port. The original
`README.md` remains unchanged; see `PROVENANCE.md` for source and dependency
attribution. Classic/infinite modes, half-block ANSI rendering, colours,
75 ms movement, buffered turns, pause blinking and JSON save/load are preserved.

## Build

From the site repository root:

```sh
python3 scripts/build-snake.py --test
```

Prerequisites: Python 3, Rust/rustup and `cargo-wasix` 0.1.34. A first WASIX
build may download its Rust toolchain, crates and wasm-opt. `--test` runs the
37 native unit tests; it does not install JavaScript dependencies or modify
site configuration. Every build/test subprocess has a 300-second limit.

The script builds with `--release --locked --bin snake`, sets a project-local
`CARGO_TARGET_DIR`, checks the wasm header, and publishes the compiled module to
`public/tty/snake.wasm` only after successful build/tests. It prints byte size
and SHA-256. It can run from any working directory.

The checked-in `.cargo/config.toml` resolves through the WASIX overlay registry.
The archive's original lockfile pins incompatible crates.io Mio/Rustix versions;
the working `Cargo.lock` is resolved against the overlay. Do not regenerate it
against crates.io or silently remove `--locked` in deployment builds.

### Toolchain reproducibility

Verified compiler inputs:

- `cargo-wasix 0.1.34`
- WASIX toolchain release `v2026-09-18.1+rust-1.97`, reporting
  `rustc 1.97.1-dev`, LLVM 22.1.6
- target `wasm32-wasmer-wasi` (32-bit; **not** build64 or ordinary WASI)
- cargo-wasix's wasm-opt `version_130`
- committed lockfile and vendored Crossterm sources

The macOS ARM64 compiler archive used was:
<https://github.com/wasix-org/rust/releases/download/v2026-09-18.1%2Brust-1.97/rust-toolchain-aarch64-apple-darwin.tar.gz>.
Other hosts need the corresponding archive from that same release. To avoid
cargo-wasix selecting a newer compiler on a fresh machine, extract that release
and link its `rust` directory with `rustup toolchain link snake-wasix PATH`;
then build with:

```sh
python3 scripts/build-snake.py --toolchain snake-wasix --test
```

A default build uses cargo-wasix's managed `wasix` toolchain; on a new installation
that toolchain is automatically downloaded and is not inherently version-pinned.

## Runtime integration (owned by the main agent)

Serve `/tty/snake.wasm` as WebAssembly. This module exports `_start`, imports
`wasi_snapshot_preview1` and `wasix_32v1`, and needs WASIX threads, shared memory,
clocks, randomness, file operations, input polling and `tty_get`/`tty_set`.
A generic WASI-only runner such as Wasmtime cannot supply the WASIX imports.
No network capability is needed.

For **@wasmer/sdk 0.19.1**:

1. Load the bytes with `wasmer.packages.load(bytes)` and install that package in
   a sandbox. Run its entrypoint using `sandbox.command(pkg).spawn(...)`.
2. Spawn with `terminal: { columns, rows }`, using actual character dimensions.
   Both must be nonzero. Plain piped/nonterminal execution is intentionally
   rejected by the original game.
3. Forward Ghostty input bytes to `process.stdin.write(...)`; concurrently drain
   stdout and stderr. Feed stdout bytes directly to Ghostty without stripping
   escapes or appending line endings. Use streaming UTF-8 decoding if converting
   to text, since half-block characters can cross output-chunk boundaries.
4. Set `SNAKE_SAVE=/workspace/snake-save.json`. SDK host filesystem operations
   are restricted to `/workspace`. Saves survive within that sandbox, not across
   new sandboxes/page reloads unless the embedding app persists their contents.
5. Use `process.resizeTerminal(columns, rows)` when the view changes, subject to
   the SDK resize finding below. Do not send a made-up key protocol for resize.
6. Browser WASIX threads/shared memory require secure-context cross-origin
   isolation (COOP/COEP and compatible worker/wasm asset delivery). The unchanged
   game captures input on a separate Rust thread. Site headers, Ghostty and
   worker bundling remain the main agent's responsibility and were not changed.

On normal exit the game restores raw input flags, cursor, wrapping and alternate
screen. A forced host worker termination cannot run Rust cleanup; the embedder
should reset its terminal UI when forcibly disposing a process. WASIX uses
panic-abort, so native unwind guarantees do not extend to arbitrary wasm traps.

### SDK resize finding

On Node 26.10.0 with the published **SDK 0.19.1**, a process launched at 80x24
continued reporting that guest TTY size after `resizeTerminal(40, 12)`. A save
still contained an 80x48 game board rather than 40x24, even after a one-second
wait. Polling on the main Rust thread instead of the input thread reproduced
the same issue; that ineffective change was discarded. This is not a compile
blocker: gameplay, input, saves and infinite mode work with initial dimensions.
The identical wasm passes live resize under the Wasmer 7.5.0 CLI.

The browser backend has not been exercised here. The main runtime owner should
verify resize in-browser rather than assume the Node behavior is universal.
The opt-in SDK check below preserves a precise failing repro; it must pass before
claiming live resize works with that runtime. A fixed initial-size terminal is
usable without it.

## Validation

From `programs/snake`:

```sh
cargo test --locked --bin snake
wasmer validate target/wasm32-wasmer-wasi/release/snake.wasm
python3 tests/smoke_wasix.py --wasmer wasmer
```

The PTY smoke test uses Python's stdlib and Wasmer 7.5.0, with bounded startup
and shutdown. It verifies ANSI menu/game output, movement/arrows, pause,
Ctrl+S, classic/infinite save/load, live terminal resizing and clean exit.
A Wasmer binary was downloaded into ignored `target/bin/wasmer` for local
validation; substitute that path for `wasmer` if using this workspace's copy.

Optional SDK smoke (no root package changes; Node 20+ and npm required):

```sh
npm install --prefix target/sdk --ignore-scripts --no-package-lock @wasmer/sdk@0.19.1
node tests/smoke_sdk.mjs
node tests/smoke_sdk.mjs --check-resize
```

The default SDK smoke passed with Node 26.10.0: actual Rust ANSI output,
fragmented arrow input, movement, pause, classic save/load, infinite mode and
clean exit, with networking disabled. `--check-resize` is the known failing
repro described above, not part of the passing default test.

The upstream native `tests/smoke_pty.py` remains unmodified. In this macOS editor
PTY environment it reads the editor's controlling-terminal dimensions (100x6)
instead of the test PTY's 80x24 and fails its dimension assertion. It is not
counted as passing. All 37 native unit tests and the WASIX-specific PTY smoke
pass. Browser/Ghostty integration is not claimed as tested.

The older Crossterm fork emits existing cfg/dead-code warnings on the new Rust
compiler; the WASIX toolchain also warns about its atomics target feature.
These warnings did not prevent compilation or runtime validation.
