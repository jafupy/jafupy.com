//! Deterministic render workload, including simulation and a counting sink.
//! Run: cargo run --release --bin render-bench --locked
#[cfg(target_os = "wasi")]
extern crate crossterm_wasix as crossterm;

#[allow(dead_code)]
#[path = "../game.rs"]
mod game;
#[allow(dead_code)]
#[path = "../infinite.rs"]
mod infinite;
#[allow(dead_code)]
#[cfg(not(feature = "baseline-render"))]
#[path = "../render.rs"]
mod render;
#[allow(dead_code)]
#[cfg(feature = "baseline-render")]
#[path = "../../benchmarks/render_baseline.rs"]
mod render;
use game::{Direction, Game, Outcome, Point, Save};
use rand::{rngs::StdRng, SeedableRng};
use std::{
    alloc::{GlobalAlloc, Layout, System},
    hint::black_box,
    io::{self, Write},
    sync::atomic::{AtomicU64, Ordering},
    time::Instant,
};

struct Allocator;
static ALLOCS: AtomicU64 = AtomicU64::new(0);
unsafe impl GlobalAlloc for Allocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCS.fetch_add(1, Ordering::Relaxed);
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout)
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        ALLOCS.fetch_add(1, Ordering::Relaxed);
        System.realloc(ptr, layout, size)
    }
}
#[global_allocator]
static ALLOCATOR: Allocator = Allocator;

#[derive(Default)]
struct Sink {
    bytes: usize,
    writes: usize,
}
impl Write for Sink {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.bytes += bytes.len();
        self.writes += 1;
        black_box(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn direction(a: Point, b: Point) -> Direction {
    if b.x > a.x {
        Direction::Right
    } else if b.x < a.x {
        Direction::Left
    } else if b.y > a.y {
        Direction::Down
    } else {
        Direction::Up
    }
}

fn draw(renderer: &mut render::Renderer, sink: &mut Sink, game: &Game) {
    #[cfg(feature = "baseline-render")]
    renderer
        .draw(sink, render::board(game, 124, 55, false, true, ""))
        .unwrap();
    #[cfg(not(feature = "baseline-render"))]
    renderer
        .draw_game(sink, game, 124, 55, false, true, "")
        .unwrap();
}

fn run(length: usize) {
    let (w, h) = (120u16, 100u16);
    let mut cycle = Vec::new();
    for x in 0..w {
        cycle.push(Point { x, y: 0 });
    }
    for y in 1..h {
        if y % 2 == 1 {
            for x in (1..w).rev() {
                cycle.push(Point { x, y });
            }
        } else {
            for x in 1..w {
                cycle.push(Point { x, y });
            }
        }
    }
    for y in (1..h).rev() {
        cycle.push(Point { x: 0, y });
    }
    let mut head = length - 1;
    let snake = (0..length).map(|i| cycle[head - i]).collect();
    let mut g = Game::from_save(Save {
        version: 1,
        width: w,
        height: h,
        snake,
        direction: direction(cycle[head - 1], cycle[head]),
        food: Some(cycle[(head + 3000) % cycle.len()]),
        score: length as u32 - 1,
    })
    .unwrap();
    let mut rng = StdRng::seed_from_u64(17);
    let mut renderer = render::Renderer::default();
    let mut sink = Sink::default();
    const FRAMES: usize = 2000;
    for _ in 0..100 {
        let next = (head + 1) % cycle.len();
        g.queue_turn(direction(cycle[head], cycle[next]));
        assert_eq!(g.step(&mut rng), Outcome::Alive);
        head = next;
        draw(&mut renderer, &mut sink, &g);
    }
    ALLOCS.store(0, Ordering::Relaxed);
    sink = Sink::default();
    let start = Instant::now();
    for _ in 0..FRAMES {
        let next = (head + 1) % cycle.len();
        g.queue_turn(direction(cycle[head], cycle[next]));
        assert_eq!(g.step(&mut rng), Outcome::Alive);
        head = next;
        draw(&mut renderer, &mut sink, &g);
    }
    let elapsed = start.elapsed();
    println!(
        "length={length} ns/frame={} allocations/frame={:.2} bytes/frame={:.2} writes/frame={:.2}",
        elapsed.as_nanos() / FRAMES as u128,
        ALLOCS.load(Ordering::Relaxed) as f64 / FRAMES as f64,
        sink.bytes as f64 / FRAMES as f64,
        sink.writes as f64 / FRAMES as f64
    );
}
fn main() {
    for _ in 0..5 {
        run(64);
        run(6000);
    }
}
