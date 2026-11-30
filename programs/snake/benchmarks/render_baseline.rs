use crate::game::Game;
use crossterm::{
    cursor::MoveTo,
    queue,
    style::Print,
    terminal::{Clear, ClearType},
};
use std::io::{self, Write};

const RESET: &str = "\x1b[0m";

pub fn fits(game: &Game, cols: u16, rows: u16) -> bool {
    cols >= game.width + 4 && rows >= game.height.div_ceil(2) + 5
}

pub fn centered(text: &str, cols: u16) -> String {
    let limit = usize::from(cols.saturating_sub(1)); // never trigger terminal autowrap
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

fn border_cell(distance_squared: i32, glyph: char) -> (&'static str, char) {
    // Theme-defined foreground / bright-black, with ANSI dim for falloff.
    // Distant walls disappear, as in the original renderer.
    match distance_squared {
        0..=9 => ("\x1b[22;39m", glyph),
        10..=36 => ("\x1b[2;39m", glyph),
        37..=81 => ("\x1b[22;90m", glyph),
        82..=225 => ("\x1b[2;90m", glyph),
        _ => ("\x1b[22;39m", ' '),
    }
}

// Project each nearby segment onto at most 31 samples per edge. Work is
// bounded per segment; we never scan the entire snake for every border cell.
fn project(edge: &mut [i32], along: i32, perpendicular: i32) {
    if perpendicular.abs() > 15 {
        return;
    }
    let start = (along - 15).max(0) as usize;
    let end = (along + 15).min(edge.len() as i32 - 1);
    if end < start as i32 {
        return;
    }
    for (i, value) in edge
        .iter_mut()
        .enumerate()
        .take(end as usize + 1)
        .skip(start)
    {
        *value = (*value).min((i as i32 - along).pow(2) + perpendicular.pow(2));
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Paint {
    Empty,
    Snake,
    Food,
}

fn fg(p: Paint) -> &'static str {
    match p {
        Paint::Empty => "\x1b[39m",
        Paint::Snake => "\x1b[32m",
        Paint::Food => "\x1b[31m",
    }
}

fn bg(p: Paint) -> &'static str {
    match p {
        Paint::Empty => "\x1b[49m",
        Paint::Snake => "\x1b[42m",
        Paint::Food => "\x1b[41m",
    }
}

fn border_line(distances: &[i32], glyph: char) -> String {
    let mut line = String::new();
    let mut last = None;
    for &distance in distances {
        let (style, glyph) = border_cell(distance, glyph);
        if last != Some(style) {
            line.push_str(style);
            last = Some(style);
        }
        line.push(glyph);
    }
    line.push_str(RESET);
    line
}

pub fn board(
    game: &Game,
    cols: u16,
    rows: u16,
    paused: bool,
    head_visible: bool,
    notice: &str,
) -> Vec<String> {
    let w = usize::from(game.width);
    let h = usize::from(game.height);
    let x_pad = " ".repeat(usize::from((cols - game.width - 2) / 2));
    let mut grid = vec![Paint::Empty; w * h];
    let mut top = vec![i32::MAX; w];
    let mut bottom = top.clone();
    let mut left = vec![i32::MAX; h];
    let mut right = left.clone();
    for (i, p) in game.snake.iter().enumerate() {
        let index = usize::from(p.y) * w + usize::from(p.x);
        grid[index] = if i == 0 {
            if head_visible {
                Paint::Snake
            } else {
                Paint::Empty
            }
        } else {
            Paint::Snake
        };
        project(&mut top, i32::from(p.x), i32::from(p.y) + 1);
        project(&mut bottom, i32::from(p.x), h as i32 - i32::from(p.y));
        project(&mut left, i32::from(p.y), i32::from(p.x) + 1);
        project(&mut right, i32::from(p.y), w as i32 - i32::from(p.x));
    }
    if let Some(p) = game.food {
        grid[usize::from(p.y) * w + usize::from(p.x)] = Paint::Food;
    }
    let mut lines = vec![String::new(); usize::from(rows)];
    lines[0] = centered("SNAKE", cols);
    lines[1] = format!("{x_pad} {} ", border_line(&top, '▄'));
    for y in (0..h).step_by(2) {
        let (style, glyph) = border_cell(left[y].min(*left.get(y + 1).unwrap_or(&i32::MAX)), '█');
        let mut line = format!("{x_pad}{style}{glyph}{RESET}");
        let mut last_pair = None;
        for x in 0..w {
            let a = grid[y * w + x];
            let b = if y + 1 < h {
                grid[(y + 1) * w + x]
            } else {
                Paint::Empty
            };
            if last_pair != Some((a, b)) {
                // Background reset is required when transitioning away from mixed cells.
                line.push_str(RESET);
                match (a, b) {
                    (Paint::Empty, Paint::Empty) => {}
                    (Paint::Empty, _) => line.push_str(fg(b)),
                    (_, Paint::Empty) => line.push_str(fg(a)),
                    _ if a == b => line.push_str(fg(a)),
                    _ => {
                        line.push_str(fg(a));
                        line.push_str(bg(b));
                    }
                }
                last_pair = Some((a, b));
            }
            line.push(match (a, b) {
                (Paint::Empty, Paint::Empty) => ' ',
                (Paint::Empty, _) => '▄',
                (_, Paint::Empty) => '▀',
                _ if a == b => '█',
                _ => '▀',
            });
        }
        let (style, glyph) = border_cell(right[y].min(*right.get(y + 1).unwrap_or(&i32::MAX)), '█');
        line.push_str(&format!("{RESET}{style}{glyph}{RESET}"));
        lines[y / 2 + 2] = line;
    }
    let end = h.div_ceil(2) + 2;
    lines[end] = format!("{x_pad} {} ", border_line(&bottom, '▀'));
    lines[end + 1] = centered(
        &format!(
            "Score: {}{}  {}",
            game.score,
            if paused { "  PAUSED" } else { "" },
            notice
        ),
        cols,
    );
    lines[end + 2] = centered(
        "WASD/Arrows  Space: Pause  F: Save  L: Load  Esc: Menu  Q: Quit",
        cols,
    );
    lines
}

#[derive(Default)]
pub struct Renderer {
    previous: Vec<String>,
}

impl Renderer {
    pub fn invalidate(&mut self) {
        self.previous.clear();
    }

    pub fn draw(&mut self, out: &mut impl Write, lines: Vec<String>) -> io::Result<()> {
        if self.previous.is_empty() {
            queue!(out, MoveTo(0, 0), Clear(ClearType::All))?;
        }
        for (y, line) in lines.iter().enumerate() {
            if self.previous.get(y) != Some(line) {
                queue!(
                    out,
                    MoveTo(0, y as u16),
                    Print(RESET),
                    Print(line),
                    Clear(ClearType::UntilNewLine)
                )?;
            }
        }
        out.flush()?;
        self.previous = lines;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{rngs::StdRng, SeedableRng};

    #[test]
    fn graphics_use_only_theme_palette_and_default_background() {
        let mut g = Game::new(8, 8, &mut StdRng::seed_from_u64(1));
        g.food = Some(crate::game::Point { x: 4, y: 5 });
        let frame = board(&g, 16, 12, false, true, "").join("\n");
        // Snake above food exercises mixed foreground/background half cells.
        assert!(frame.contains("\x1b[32m\x1b[41m▀"));
        // Food alone must use the terminal's red foreground as well.
        g.food = Some(crate::game::Point { x: 0, y: 0 });
        let food_frame = board(&g, 16, 12, false, true, "").join("\n");
        assert!(food_frame.contains("\x1b[31m"));
        for frame in [&frame, &food_frame] {
            assert!(!frame.contains("\x1b[38;"), "fixed foreground colour");
            assert!(!frame.contains("\x1b[48;"), "fixed background colour");
            assert!(!frame.contains("\x1b[40m"), "forced black background");
        }
    }

    #[test]
    fn resize_never_changes_game_geometry() {
        let g = Game::new(40, 30, &mut StdRng::seed_from_u64(1));
        assert!(fits(&g, 44, 20));
        assert!(!fits(&g, 43, 20));
        assert!(!fits(&g, 44, 19));
        assert_eq!((g.width, g.height), (40, 30));
        let lines = board(&g, 44, 20, false, true, "");
        assert_eq!(lines.len(), 20);
    }

    #[test]
    fn unchanged_frames_emit_no_bytes() {
        let mut renderer = Renderer::default();
        let mut out = Vec::new();
        renderer.draw(&mut out, vec!["abc".into()]).unwrap();
        out.clear();
        renderer.draw(&mut out, vec!["abc".into()]).unwrap();
        assert!(out.is_empty());
    }
}
