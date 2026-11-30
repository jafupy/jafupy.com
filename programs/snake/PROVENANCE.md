# Source provenance

The game was supplied as `snake-rust(1).zip`, extracted from
`/Users/jafu/Downloads/snake-rust(1).zip` on 2026-10-28.

Archive SHA-256:

```text
891e75fbb6ea3be4ac237257dbbb894751789d81152ebc7f1f17d4cae0251eec
```

All 17 archive files were retained, including the original, unmodified
`README.md`, `BENCHMARKS.md`, benchmark measurements and native PTY test.
Extraction stripped only the `snake-rust/` prefix, rejected absolute/traversal
paths, backslashes, symlinks and special files, bounded uncompressed sizes,
and used exclusive file creation to avoid overwriting existing files.
`UPSTREAM.sha256` records the original file hashes. `Cargo.lock.upstream` is
an exact copy of the supplied lockfile before WASIX dependency resolution.

The supplied archive contains no standalone license file or named author in
its manifest. No new authorship or license is asserted for the supplied game;
retain its README and establish redistribution permission separately if needed.

Changes to original files:

- `Cargo.toml`: retain native Crossterm 0.29; select the vendored WASIX backend
  under a target-specific dependency alias.
- `Cargo.lock`: lock dependencies resolved through the WASIX overlay registry.
- `src/main.rs` and `src/bin/render-bench.rs`: add only the WASIX dependency alias.

The simulation, renderer, threaded input pump, controls, saves, tests and
benchmark implementation are otherwise byte-for-byte original.

## Vendored terminal dependency

`vendor/crossterm` originates from
<https://github.com/wasix-org/crossterm>, `wasix` branch, commit
`089cdec6923f522100a757bbb777d503887963bb` (Crossterm 0.27.0).
Its original README, changelog, source attribution and MIT `LICENSE` are retained.

Local adaptations:

- `Cargo.toml`: separate native-only Mio/signal dependencies from WASIX; use
  registry Mio for native code rather than the legacy git fork; remove obsolete
  package-local registry patches (Cargo ignores them in a dependency).
- `src/terminal/sys.rs`: select a WASIX-specific terminal backend.
- `src/terminal/sys/wasi.rs` (new): use WASIX `tty_get`/`tty_set` for dimensions
  and raw mode, restoring input flags without undoing a terminal resize.
- `src/event/source/unix.rs`: select the WASIX event source.
- `src/event/source/unix/wasi.rs` (new): poll stdin using WASI-backed `libc::poll`,
  reuse the original Crossterm ANSI/key parser, discover resize via `tty_get`,
  and retain fragmented escape sequences across nonblocking drains.

Native game builds continue using upstream Crossterm 0.29, not the vendored fork.
See `WASIX.md` for build instructions, runtime requirements and verified limits.
