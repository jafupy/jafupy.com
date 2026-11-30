use crate::game::{Cell as Tile, Game, Point};
use crate::infinite::{InfiniteGame, WorldPoint};
use std::{
    fmt::Write as _,
    io::{self, Write},
};

const RESET: &str = "\x1b[0m";

pub fn centered(text: &str, cols: u16) -> String {
    let limit = usize::from(cols);
    let text: String = text
        .chars()
        .filter(|c| !c.is_control())
        .take(limit)
        .collect();
    format!(
        "{}{}",
        " ".repeat(limit.saturating_sub(text.chars().count()) / 2),
        text
    )
}
pub fn text_screen(cols: u16, rows: u16, text: &[String]) -> Vec<String> {
    let mut lines = vec![String::new(); usize::from(rows)];
    let start = lines.len().saturating_sub(text.len()) / 2;
    for (line, text) in lines.iter_mut().skip(start).zip(text) {
        *line = centered(text, cols);
    }
    lines
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Style {
    fg: u8,
    bg: u8,
    dim: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Cell {
    glyph: char,
    style: Style,
}
impl Default for Cell {
    fn default() -> Self {
        Self {
            glyph: ' ',
            style: Style::default(),
        }
    }
}
fn pair(top: Tile, bottom: Tile) -> Cell {
    let color = |p| match p {
        Tile::Empty => 0,
        Tile::Body | Tile::Head => 1,
        Tile::Food => 2,
    };
    let a = color(top);
    let b = color(bottom);
    let (glyph, fg, bg) = match (a, b) {
        (0, 0) => (' ', 0, 0),
        (0, b) => ('▄', b, 0),
        (a, 0) => ('▀', a, 0),
        (a, b) if a == b => ('█', a, 0),
        (a, b) => ('▀', a, b),
    };
    Cell {
        glyph,
        style: Style { fg, bg, dim: false },
    }
}
#[derive(Default)]
pub struct Renderer {
    cols: usize,
    rows: usize,
    width: usize,
    height: usize,
    front: Vec<Cell>,
    back: Vec<Cell>,
    dirty: Vec<usize>,
    marked: Vec<bool>,
    output: String,
    clear: bool,
    invalid: bool,
    game_id: Option<u64>,
    revision: u64,
    head: Option<Point>,
    head_visible: bool,
    hud: Vec<char>,
    hud_score: Option<u32>,
    infinite_id: Option<u64>,
    world_revision: u64,
    world_cells: Vec<usize>,
}
impl Renderer {
    pub fn invalidate(&mut self) {
        self.invalid = true;
    }
    fn prepare(&mut self, cols: u16, rows: u16) {
        if self.cols == usize::from(cols)
            && self.rows == usize::from(rows)
            && !self.invalid
            && !self.front.is_empty()
        {
            return;
        }
        self.cols = usize::from(cols);
        self.rows = usize::from(rows);
        let area = self.cols * self.rows;
        self.front.resize(area, Cell::default());
        self.front.fill(Cell::default());
        self.back.resize(area, Cell::default());
        self.back.fill(Cell::default());
        self.marked.resize(area, false);
        self.marked.fill(false);
        self.dirty.clear();
        self.game_id = None;
        self.infinite_id = None;
        self.clear = true;
        self.invalid = false;
    }
    fn put(&mut self, x: usize, y: usize, cell: Cell) {
        if x >= self.cols || y >= self.rows {
            return;
        }
        let i = y * self.cols + x;
        if self.back[i] != cell {
            self.back[i] = cell;
            if !self.marked[i] {
                self.marked[i] = true;
                self.dirty.push(i);
            }
        }
    }
    fn touch(&mut self, game: &Game, p: Point) {
        let y = p.y / 2 * 2;
        let paint = |row: u16| {
            if row >= game.height {
                return Tile::Empty;
            }
            match game.cell(Point { x: p.x, y: row }) {
                Tile::Head if !self.head_visible => Tile::Empty,
                other => other,
            }
        };
        let mut cell = pair(paint(y), paint(y + 1));
        if cell.glyph == ' ' && usize::from(y / 2) + 1 == self.rows {
            cell.glyph = self.hud.get(usize::from(p.x)).copied().unwrap_or(' ');
        }
        self.put(usize::from(p.x), usize::from(y / 2), cell);
    }
    #[allow(clippy::too_many_arguments)]
    pub fn draw_game(
        &mut self,
        out: &mut impl Write,
        game: &Game,
        cols: u16,
        rows: u16,
        _paused: bool,
        head_visible: bool,
        _notice: &str,
    ) -> io::Result<()> {
        self.prepare(cols, rows);
        self.infinite_id = None;
        let rebuild = self.game_id != Some(game.render_id)
            || self.width != usize::from(game.width)
            || self.height != usize::from(game.height)
            || (game.revision != self.revision && game.revision != self.revision.wrapping_add(1));
        let hud_changed = rebuild || self.hud_score != Some(game.score);
        if hud_changed {
            self.hud.resize(self.cols, ' ');
            self.hud.fill(' ');
            let text = format!("Score: {}", game.score);
            for (cell, glyph) in self.hud.iter_mut().zip(text.chars()) {
                *cell = glyph;
            }
            self.hud_score = Some(game.score);
        }
        let old_head = self.head;
        self.head = Some(game.snake[0]);
        self.head_visible = head_visible;
        if rebuild {
            for i in 0..self.back.len() {
                self.put(i % self.cols, i / self.cols, Cell::default());
            }
            self.width = usize::from(game.width);
            self.height = usize::from(game.height);
            for &p in &game.snake {
                self.touch(game, p);
            }
            if let Some(p) = game.food {
                self.touch(game, p);
            }
            self.game_id = Some(game.render_id);
        } else if game.revision != self.revision {
            let change = game.last_step.expect("changed revision has a step delta");
            if let Some(p) = change.vacated {
                self.touch(game, p);
            }
            self.touch(game, change.entered);
            if change.food_before != change.food_after {
                if let Some(p) = change.food_before {
                    self.touch(game, p);
                }
                if let Some(p) = change.food_after {
                    self.touch(game, p);
                }
            }
        }
        if let Some(p) = old_head.filter(|_| !rebuild) {
            self.touch(game, p);
        }
        self.touch(game, game.snake[0]);
        if hud_changed && self.rows > 0 {
            let y = (self.rows - 1) * 2;
            if y < usize::from(game.height) {
                for x in 0..self.cols.min(usize::from(game.width)) {
                    self.touch(
                        game,
                        Point {
                            x: x as u16,
                            y: y as u16,
                        },
                    );
                }
            }
        }
        self.revision = game.revision;
        self.present(out)
    }
    pub fn draw_text(
        &mut self,
        out: &mut impl Write,
        lines: Vec<String>,
        cols: u16,
        rows: u16,
    ) -> io::Result<()> {
        self.prepare(cols, rows);
        self.game_id = None;
        self.infinite_id = None;
        for i in 0..self.back.len() {
            self.put(i % self.cols, i / self.cols, Cell::default());
        }
        for (y, line) in lines.iter().take(self.rows).enumerate() {
            for (x, glyph) in line.chars().take(self.cols).enumerate() {
                self.put(
                    x,
                    y,
                    Cell {
                        glyph,
                        style: Style::default(),
                    },
                );
            }
        }
        self.present(out)
    }

    fn world_touch(&mut self, game: &InfiniteGame, p: WorldPoint, origin: WorldPoint, track: bool) {
        let x = i128::from(p.x) - i128::from(origin.x);
        let y = i128::from(p.y) - i128::from(origin.y);
        if x < 0 || y < 0 || x >= self.cols as i128 || y >= (self.rows * 2) as i128 {
            return;
        }
        let (x, row) = (x as usize, y as usize / 2);
        let paint = |half: usize| {
            let cell = game.cell(WorldPoint {
                x: origin.x + x as i64,
                y: origin.y + (row * 2 + half) as i64,
            });
            if cell == Tile::Head && !self.head_visible {
                Tile::Empty
            } else {
                cell
            }
        };
        let mut cell = pair(paint(0), paint(1));
        if cell.glyph == ' ' && row + 1 == self.rows {
            cell.glyph = self.hud.get(x).copied().unwrap_or(' ');
        }
        self.put(x, row, cell);
        if track {
            self.world_cells.push(row * self.cols + x);
        }
    }

    pub fn draw_infinite(
        &mut self,
        out: &mut impl Write,
        game: &InfiniteGame,
        cols: u16,
        rows: u16,
        head_visible: bool,
    ) -> io::Result<()> {
        self.prepare(cols, rows);
        self.game_id = None;
        let rebuild = self.infinite_id != Some(game.render_id);
        let moved = rebuild || self.world_revision != game.revision;
        let blinked = self.head_visible != head_visible;
        self.head_visible = head_visible;
        let hud_changed = rebuild || self.hud_score != Some(game.score);
        if hud_changed {
            self.hud.resize(self.cols, ' ');
            self.hud.fill(' ');
            let text = format!("Score: {}", game.score);
            for (cell, glyph) in self.hud.iter_mut().zip(text.chars()) {
                *cell = glyph;
            }
            self.hud_score = Some(game.score);
        }
        let head = game.snake[0];
        // Camera offsets use world half-cells, keeping the head in the same
        // upper half of the centre terminal cell even for vertical movement.
        let origin = WorldPoint {
            x: head.x.saturating_sub((self.cols / 2) as i64),
            y: head.y.saturating_sub((self.rows / 2 * 2) as i64),
        };
        if rebuild {
            self.world_cells.clear();
            for i in 0..self.back.len() {
                self.put(i % self.cols, i / self.cols, Cell::default());
            }
        } else if moved {
            while let Some(i) = self.world_cells.pop() {
                let x = i % self.cols;
                let y = i / self.cols;
                let glyph = if y + 1 == self.rows {
                    self.hud.get(x).copied().unwrap_or(' ')
                } else {
                    ' '
                };
                self.put(
                    x,
                    y,
                    Cell {
                        glyph,
                        style: Style::default(),
                    },
                );
            }
        }
        if hud_changed && self.rows > 0 {
            for x in 0..self.cols {
                self.put(
                    x,
                    self.rows - 1,
                    Cell {
                        glyph: self.hud[x],
                        style: Style::default(),
                    },
                );
            }
        }
        if moved {
            game.for_each_apple(origin, cols, u32::from(rows) * 2, |p| {
                self.world_touch(game, p, origin, true)
            });
            for &p in &game.snake {
                self.world_touch(game, p, origin, true);
            }
        } else if blinked {
            self.world_touch(game, head, origin, false);
        }
        self.infinite_id = Some(game.render_id);
        self.world_revision = game.revision;
        self.present(out)
    }

    fn present(&mut self, out: &mut impl Write) -> io::Result<()> {
        self.output.clear();
        if self.clear {
            self.output.push_str("\x1b[H\x1b[2J");
            self.clear = false;
        }
        self.dirty.sort_unstable();
        let mut cursor = None;
        let mut style = None;
        for i in self.dirty.drain(..) {
            self.marked[i] = false;
            let cell = self.back[i];
            if self.front[i] == cell {
                continue;
            }
            let x = i % self.cols;
            let y = i / self.cols;
            if cursor != Some((x, y)) {
                write!(&mut self.output, "\x1b[{};{}H", y + 1, x + 1).unwrap();
            }
            if style != Some(cell.style) {
                self.output.push_str(RESET);
                if cell.style.dim {
                    self.output.push_str("\x1b[2m");
                }
                self.output.push_str(match cell.style.fg {
                    1 => "\x1b[32m",
                    2 => "\x1b[31m",
                    3 => "\x1b[90m",
                    _ => "\x1b[39m",
                });
                if cell.style.bg != 0 {
                    self.output.push_str(match cell.style.bg {
                        1 => "\x1b[42m",
                        2 => "\x1b[41m",
                        _ => unreachable!(),
                    });
                }
                style = Some(cell.style);
            }
            self.output.push(cell.glyph);
            cursor = Some((x + 1, y));
            self.front[i] = cell;
        }
        if !self.output.is_empty() {
            self.output.push_str(RESET);
            out.write_all(self.output.as_bytes())?;
            out.flush()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::{Direction, Outcome};
    use rand::{rngs::StdRng, SeedableRng};

    #[test]
    fn infinite_head_stays_centred_while_apples_scroll_and_pause_blinks() {
        let mut g = InfiniteGame::new(&mut StdRng::seed_from_u64(9));
        let mut r = Renderer::default();
        let (cols, rows) = (40, 20);
        let centre = (rows / 2 * cols + cols / 2) as usize;
        for _ in 0..100 {
            assert_eq!(g.step(), Outcome::Alive);
            r.draw_infinite(&mut io::sink(), &g, cols, rows, true)
                .unwrap();
            assert_eq!(r.back[centre].style.fg, 1);
            let mut fresh = Renderer::default();
            fresh
                .draw_infinite(&mut io::sink(), &g, cols, rows, true)
                .unwrap();
            assert_eq!(r.back, fresh.back);
        }
        let snake = g.snake.clone();
        let tracked = r.world_cells.len();
        r.draw_infinite(&mut io::sink(), &g, cols, rows, false)
            .unwrap();
        assert_eq!(r.back[centre].style.fg, 0);
        r.draw_infinite(&mut io::sink(), &g, cols, rows, true)
            .unwrap();
        assert_eq!(r.back[centre].style.fg, 1);
        assert_eq!(g.snake, snake);
        assert_eq!(r.world_cells.len(), tracked);
        r.draw_infinite(&mut io::sink(), &g, 13, 7, true).unwrap();
        assert_eq!(r.back[3 * 13 + 6].style.fg, 1);
    }

    #[test]
    fn infinite_apples_scroll_by_one_cell_when_the_world_moves() {
        let mut g = InfiniteGame::new(&mut StdRng::seed_from_u64(9));
        let apple = g.apple_in_chunk(0, -1);
        let mut r = Renderer::default();
        r.draw_infinite(&mut io::sink(), &g, 40, 20, true).unwrap();
        let y = ((apple.y + 20) / 2) as usize;
        let x = (apple.x + 20) as usize;
        assert_eq!(r.back[y * 40 + x].style.fg, 2);
        assert_eq!(g.step(), Outcome::Alive);
        r.draw_infinite(&mut io::sink(), &g, 40, 20, true).unwrap();
        assert_eq!(r.back[y * 40 + x - 1].style.fg, 2);
    }

    #[test]
    fn snake_and_food_overwrite_hud_and_reveal_it_after_moving() {
        let mut rng = StdRng::seed_from_u64(7);
        let mut g = Game::from_save(crate::game::Save {
            version: 1,
            width: 8,
            height: 8,
            snake: vec![Point { x: 0, y: 6 }],
            direction: Direction::Right,
            food: Some(Point { x: 7, y: 7 }),
            score: 0,
        })
        .unwrap();
        let mut r = Renderer::default();
        r.draw_game(&mut io::sink(), &g, 8, 4, false, true, "")
            .unwrap();
        assert_eq!(r.hud.iter().collect::<String>(), "Score: 0");
        r.draw_game(&mut io::sink(), &g, 8, 4, true, true, "Saved")
            .unwrap();
        assert_eq!(r.hud.iter().collect::<String>(), "Score: 0");
        assert_eq!(r.back[24].style.fg, 1); // snake covers the S in Score
        assert_eq!(r.back[31].style.fg, 2); // food occupies the bottom-right cell
        assert_eq!(r.back[31].glyph, '▄');
        assert!(r.back[..24].iter().all(|c| *c == Cell::default())); // no border/title
        let before = serde_json::to_string(&g.snapshot()).unwrap();
        r.draw_game(&mut io::sink(), &g, 8, 4, true, false, "")
            .unwrap();
        assert_eq!(r.back[24].glyph, 'S'); // hidden head reveals HUD
        assert_eq!(r.hud.iter().collect::<String>(), "Score: 0");
        r.draw_game(&mut io::sink(), &g, 8, 4, true, true, "")
            .unwrap();
        assert_eq!(r.back[24].style.fg, 1);
        assert_eq!(serde_json::to_string(&g.snapshot()).unwrap(), before);
        assert_eq!(g.step(&mut rng), Outcome::Alive);
        r.draw_game(&mut io::sink(), &g, 8, 4, false, true, "")
            .unwrap();
        assert_eq!(r.back[24].glyph, 'S');
        assert_eq!(r.back[24].style.fg, 0);
        assert_eq!(r.back[25].style.fg, 1);
    }
    #[test]
    fn graphics_use_only_theme_palette_and_default_background() {
        let mut g = Game::new(8, 8, &mut StdRng::seed_from_u64(1));
        g.set_food(Point { x: 4, y: 5 });
        let mut r = Renderer::default();
        let mut out = Vec::new();
        r.draw_game(&mut out, &g, 16, 12, false, true, "").unwrap();
        let frame = String::from_utf8(out).unwrap();
        assert!(frame.contains("\x1b[32m\x1b[41m▀"));
        assert!(!frame.contains("\x1b[38;") && !frame.contains("\x1b[48;"));
        assert!(!frame.contains("\x1b[40m"));
    }
    #[test]
    fn unchanged_frames_emit_no_bytes() {
        let g = Game::new(40, 30, &mut StdRng::seed_from_u64(1));
        let mut r = Renderer::default();
        let mut out = Vec::new();
        r.draw_game(&mut out, &g, 44, 20, false, true, "").unwrap();
        out.clear();
        r.draw_game(&mut out, &g, 44, 20, false, true, "").unwrap();
        assert!(out.is_empty());
    }
    #[test]
    fn incremental_cells_match_a_fresh_render() {
        let mut rng = StdRng::seed_from_u64(3);
        let mut g = Game::new(20, 20, &mut rng);
        g.set_food(Point { x: 12, y: 10 });
        let mut r = Renderer::default();
        for i in 0..300 {
            let p = g.snake[0];
            let d = if p.y == 10 && p.x < 15 {
                Direction::Right
            } else if p.x == 15 && p.y < 15 {
                Direction::Down
            } else if p.y == 15 && p.x > 10 {
                Direction::Left
            } else {
                Direction::Up
            };
            g.queue_turn(d);
            assert_eq!(g.step(&mut rng), Outcome::Alive);
            if i == 45 {
                continue;
            } // dropped frames must trigger a rebuild
            if i == 100 {
                g = Game::from_save(g.snapshot()).unwrap();
            }
            if i == 140 {
                r.draw_text(&mut io::sink(), vec!["MENU".into()], 30, 20)
                    .unwrap();
            }
            let cols = if i % 30 < 15 { 30 } else { 34 };
            let visible = i % 7 != 0;
            r.draw_game(&mut io::sink(), &g, cols, 20, !visible, visible, "")
                .unwrap();
            let mut reference = Renderer::default();
            reference
                .draw_game(&mut io::sink(), &g, cols, 20, !visible, visible, "")
                .unwrap();
            assert_eq!(r.back, reference.back, "frame {i}");
            assert_eq!(r.front, r.back);
        }
    }
}
