Historical measurement: these results precede the borderless, full-terminal
layout update. The current renderer removes the edge histograms and overlays
only a score. Re-run the commands below to measure the current code.

# Rendering measurements

Linux x86-64, Rust release + LTO, 120 by 100 game cells. Five runs per case,
2,000 measured movement/render frames after 100 warm-up frames. Medians below.
Both renderers use the same packed-board game engine, deterministic route,
allocator counter, and counting output sink. No food is eaten during timed runs.
These measure CPU work and generated output, not terminal/GPU latency or macOS
performance. Allocation counting adds overhead to both runs.

| Snake length | Before CPU/frame | After CPU/frame | Before allocations/frame | After allocations/frame | Before bytes/frame | After bytes/frame |
| --- | --- | --- | --- | --- | --- | --- |
| 64 | 33.91 us | 0.67 us | 493.52 | 0.00 | 686.90 | 95.15 |
| 6,000 | 94.88 us | 0.42 us | 518.67 | 0.00 | 832.28 | 44.21 |

The new renderer submits one write per changed frame in this workload. The old
renderer submits roughly 18–20 writes. Unchanged frames submit no output.

Reproduce from the project directory:

```sh
cargo run --release --locked --bin render-bench --features baseline-render
cargo run --release --locked --bin render-bench
```

The original renderer is retained only as `benchmarks/render_baseline.rs` for
comparison. The normal game always uses the incremental renderer. New games,
loads, resizes, UI/status changes, growth, and output-buffer growth can allocate;
zero allocations applies to the measured steady movement workload.

Board storage packs 32 cells into a u64: 00 empty, 01 body, 10 food, 11 head.
Walls are implicit bounds. At 120 by 100, tile storage is 3,000 bytes. The ordered
snake, free-cell pool, inverse positions, terminal buffers, and edge histograms
are additional storage; the packed tile array is not the entire game's memory.

Ordinary movement updates the old head, new head, and departing tail. A preallocated
snake deque tracks order. A dense pool and inverse index permit uniform O(1)
food selection. Edge-distance histograms update only for entering/departing
segments. Dirty terminal cells are coalesced into cursor/color runs in one
reused output buffer. A revision gap or changed game triggers a full rebuild.
