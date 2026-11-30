# Snake

Native Rust terminal Snake. Half-block graphics, a borderless full-terminal board,
buffered turns, pause, save/load, classic play, and an infinite scrolling world.

## Run

Install a recent stable Rust toolchain, then from this directory:

```sh
cargo run --release --locked
```

The executable is `target/release/snake` (`snake.exe` on Windows). It runs in
an interactive terminal with Unicode half-block and ANSI palette support.
It uses Crossterm for native keyboard/terminal access, Rand for food, and
Serde/serde_json for saves. No browser, JavaScript, WebAssembly, or xterm.js.

## Controls

| Key | Action |
| --- | --- |
| Enter / Space | Play from menu; retry after death or victory |
| I | Start infinite mode from the menu or result screen |
| WASD / arrows | Turn; up to three buffered turns |
| Space / P | Pause / resume |
| F / Ctrl+S | Save while playing |
| L | Load; restored games start paused |
| Esc | Return to menu; quit from menu |
| H | Home after death or victory |
| Q / Ctrl+C | Quit |

New games fit the current terminal, up to 4096 by 4096 game cells. Each text
row contains two vertical game cells. Movement advances every 75 ms.
While paused, the head blinks every 500 ms and the snake stays still. Resuming
immediately restores the head. The score-only HUD remains visible throughout.
The playfield uses every terminal column and row, including the bottom-right
cell. There are no borders, padding, or reserved HUD rows. The minimal `Score: N`
HUD overlays the bottom row; snake and food cells cover the text and reveal it
again as they move away. Snake uses terminal green, food uses terminal red,
and the score uses the terminal's default foreground. Empty cells keep the
terminal background. There are no fixed RGB or 256-colour overrides.

Terminal events are captured on a dedicated input thread, independently of
movement, rendering, and save I/O. It waits for OS readiness, so keys wake it
immediately; a 20 ms idle timeout only allows clean shutdown. A bounded FIFO
preserves event order with backpressure. The main thread drains captured input
before movement ticks, keeps all game state, and writes the terminal. Rendering
does not run for a turn until the next movement tick.

The actual board resizes with the terminal, including when loading a save.
Shape, length, score, and direction are preserved. If the body falls outside
the new edges, it is translated toward the centre. Food moves with it where
possible, or respawns on a free cell. If the body's shape cannot fit, the run
ends with an explanation. A resize that fills the board wins the run.
There is no minimum-terminal-size gate or automatic pause on resize.

## Saves

Infinite mode pins the head to the centre terminal cell while the body and
apples scroll around it. Its signed world coordinates continue beyond the
screen in all directions. There are no map walls; self-collision still ends
the run. Returning to a chunk regenerates the same apple position, and eaten
apples stay gone. Apples are independently positioned once per 16 by 16 world
chunk using the saved seed. Terrain does not allocate a cache of visited chunks;
only the snake and eaten-apple history grow. The view uses reusable cell buffers
and writes changed terminal cells. Resizing changes the camera view only.
Pause blinking, terminal palette colours, and the score-only overlay apply in
both modes. Retry keeps the current mode; Enter from the menu selects classic.

There is one manual save slot shared by both modes. Save before returning to the menu or quitting
if you want to keep your run. Saving replaces the previous slot with a
validated, versioned JSON snapshot via a temporary file and rename.

Default locations:

- macOS: `~/Library/Application Support/snake/save.json`
- Linux: `$XDG_DATA_HOME/snake/save.json`, or `~/.local/share/snake/save.json`
- Windows: `%LOCALAPPDATA%\snake\save.json`
- Fallback when a home/data directory cannot be found: `./snake-save.json`

Set `SNAKE_SAVE` to use another path, for example:

```sh
SNAKE_SAVE=./my-save.json cargo run --release --locked
```

Saves include board dimensions and are checked for version, size, bounds,
connected non-overlapping segments, head direction, food, and score. Invalid
loads leave the current game intact. The browser implementation's localStorage
saves are a different format and are not imported.
Classic saves retain their version-1 format. Infinite saves use version 2 and
include the mode, world seed, body coordinates, and eaten-apple history.

## Checks

```sh
cargo test --locked
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
```

Tests cover packed-word boundaries, free-cell pool invariants, incremental
rendering against complete rebuilds, tail movement, body/wall collisions, queued turns, nearly full and
full boards, invalid saves, disk replacement, input modifiers, menu navigation,
and resize behavior. A Unix PTY integration check is included:

```sh
cargo build --release --locked
python3 tests/smoke_pty.py
```

Normal exit, errors, and Rust panics restore terminal mode, line wrapping, and cursor visibility.
The release build and PTY check were exercised on Linux. macOS and Windows
use Crossterm's native backends but were not exercised in this workspace.

## Source

- `src/game.rs`: two-bit board, ordered snake, free-cell pool, snapshot validation
- `src/infinite.rs`: sparse infinite world, procedural apples, world save validation
- `src/session.rs`: mode selection and classic/infinite snapshot dispatch
- `src/render.rs`: incremental half-block cells, score overlay, batched output
- `src/storage.rs`: save paths, bounded reads, atomic file replacement
- `src/input.rs`: dedicated event reader, bounded FIFO, clean shutdown
- `src/main.rs`: native event loop, controls, menu, terminal lifecycle

See `BENCHMARKS.md` for measured CPU/allocation/output changes and commands to
reproduce the comparison. Packed cells and the snake deque are preallocated.
Ordinary movement changes only three tile fields; the renderer reuses buffers
and emits changed terminal cells. Food selection uses a uniform O(1) free-cell
pool. Resizes, loads, and missed render revisions rebuild the screen safely.

