use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_RENDER_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Cell {
    Empty = 0,
    Body = 1,
    Food = 2,
    Head = 3,
}

struct Board {
    words: Vec<u64>,
}
impl Board {
    fn new(area: usize) -> Self {
        Self {
            words: vec![0; area.div_ceil(32)],
        }
    }
    fn get(&self, i: usize) -> Cell {
        match (self.words[i / 32] >> ((i % 32) * 2)) & 3 {
            0 => Cell::Empty,
            1 => Cell::Body,
            2 => Cell::Food,
            _ => Cell::Head,
        }
    }
    fn set(&mut self, i: usize, value: Cell) {
        let shift = (i % 32) * 2;
        self.words[i / 32] = (self.words[i / 32] & !(3 << shift)) | ((value as u64) << shift);
    }
}

#[derive(Clone, Copy)]
pub struct StepChange {
    pub entered: Point,
    pub vacated: Option<Point>,
    pub food_before: Option<Point>,
    pub food_after: Option<Point>,
}

pub const MAX_WIDTH: u16 = 4096;
pub const MAX_HEIGHT: u16 = 4096;
pub const MIN_SIZE: u16 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Point {
    pub x: u16,
    pub y: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Direction {
    Left,
    Right,
    Up,
    Down,
}

impl Direction {
    fn opposite(self, other: Self) -> bool {
        matches!(
            (self, other),
            (Self::Left, Self::Right)
                | (Self::Right, Self::Left)
                | (Self::Up, Self::Down)
                | (Self::Down, Self::Up)
        )
    }

    fn advance(self, p: Point, width: u16, height: u16) -> Option<Point> {
        let (dx, dy) = match self {
            Self::Left => (-1, 0),
            Self::Right => (1, 0),
            Self::Up => (0, -1),
            Self::Down => (0, 1),
        };
        let x = i32::from(p.x) + dx;
        let y = i32::from(p.y) + dy;
        (x >= 0 && y >= 0 && x < i32::from(width) && y < i32::from(height)).then_some(Point {
            x: x as u16,
            y: y as u16,
        })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Save {
    pub version: u8,
    pub width: u16,
    pub height: u16,
    pub snake: Vec<Point>,
    pub direction: Direction,
    pub food: Option<Point>,
    pub score: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Alive,
    Dead,
    Won,
}

pub struct Game {
    pub render_id: u64,
    pub revision: u64,
    pub last_step: Option<StepChange>,
    pub width: u16,
    pub height: u16,
    pub snake: VecDeque<Point>,
    pub direction: Direction,
    pub food: Option<Point>,
    pub score: u32,
    turns: VecDeque<Direction>,
    board: Board,
    free: Vec<u32>,
    free_position: Vec<u32>,
}

impl Game {
    /// Preserve the body's shape; center it if the old coordinates no longer fit.
    /// An impossible resize leaves the existing state untouched.
    pub fn resize(&mut self, width: u16, height: u16, rng: &mut impl Rng) -> bool {
        assert!((MIN_SIZE..=MAX_WIDTH).contains(&width));
        assert!((MIN_SIZE..=MAX_HEIGHT).contains(&height));
        if (width, height) == (self.width, self.height) {
            return true;
        }
        let min_x = self.snake.iter().map(|p| p.x).min().unwrap();
        let max_x = self.snake.iter().map(|p| p.x).max().unwrap();
        let min_y = self.snake.iter().map(|p| p.y).min().unwrap();
        let max_y = self.snake.iter().map(|p| p.y).max().unwrap();
        if max_x - min_x + 1 > width || max_y - min_y + 1 > height {
            return false;
        }
        let dx = if max_x >= width {
            i32::from((width - (max_x - min_x + 1)) / 2) - i32::from(min_x)
        } else {
            0
        };
        let dy = if max_y >= height {
            i32::from((height - (max_y - min_y + 1)) / 2) - i32::from(min_y)
        } else {
            0
        };
        let translate = |p: Point| Point {
            x: (i32::from(p.x) + dx) as u16,
            y: (i32::from(p.y) + dy) as u16,
        };
        let area = usize::from(width) * usize::from(height);
        let mut next = Self {
            render_id: NEXT_RENDER_ID.fetch_add(1, Ordering::Relaxed),
            revision: 0,
            last_step: None,
            width,
            height,
            snake: VecDeque::with_capacity(area),
            direction: self.direction,
            food: None,
            score: self.score,
            turns: VecDeque::with_capacity(3),
            board: Board::new(area),
            free: (0..area as u32).collect(),
            free_position: (0..area as u32).collect(),
        };
        for &p in &self.snake {
            let p = translate(p);
            next.snake.push_back(p);
            next.set_cell(p, Cell::Body);
        }
        next.set_cell(next.snake[0], Cell::Head);
        if let Some(p) = self.food {
            let x = i32::from(p.x) + dx;
            let y = i32::from(p.y) + dy;
            if x >= 0 && y >= 0 && x < i32::from(width) && y < i32::from(height) {
                let food = Point {
                    x: x as u16,
                    y: y as u16,
                };
                if next.cell(food) == Cell::Empty {
                    next.food = Some(food);
                    next.set_cell(food, Cell::Food);
                }
            }
        }
        if next.food.is_none() {
            next.spawn_food(rng);
        }
        *self = next;
        true
    }

    pub fn new(width: u16, height: u16, rng: &mut impl Rng) -> Self {
        assert!((MIN_SIZE..=MAX_WIDTH).contains(&width));
        assert!((MIN_SIZE..=MAX_HEIGHT).contains(&height));
        let head = Point {
            x: width / 2,
            y: height / 2,
        };
        let mut game = Self {
            render_id: NEXT_RENDER_ID.fetch_add(1, Ordering::Relaxed),
            revision: 0,
            last_step: None,
            width,
            height,
            snake: VecDeque::with_capacity(usize::from(width) * usize::from(height)),
            direction: Direction::Right,
            food: None,
            score: 0,
            turns: VecDeque::with_capacity(3),
            board: Board::new(usize::from(width) * usize::from(height)),
            free: (0..(u32::from(width) * u32::from(height))).collect(),
            free_position: (0..(u32::from(width) * u32::from(height))).collect(),
        };
        game.snake.push_front(head);
        game.set_cell(head, Cell::Head);
        game.spawn_food(rng);
        game
    }

    fn index(&self, p: Point) -> usize {
        usize::from(p.y) * usize::from(self.width) + usize::from(p.x)
    }

    pub fn cell(&self, p: Point) -> Cell {
        self.board.get(self.index(p))
    }

    fn set_cell(&mut self, p: Point, value: Cell) {
        let i = self.index(p);
        let was_empty = self.board.get(i) == Cell::Empty;
        if was_empty && value != Cell::Empty {
            let position = self.free_position[i] as usize;
            self.free.swap_remove(position);
            if position < self.free.len() {
                self.free_position[self.free[position] as usize] = position as u32;
            }
            self.free_position[i] = u32::MAX;
        } else if !was_empty && value == Cell::Empty {
            self.free_position[i] = self.free.len() as u32;
            self.free.push(i as u32);
        }
        self.board.set(i, value);
    }

    #[cfg(test)]
    pub fn set_food(&mut self, food: Point) {
        if let Some(p) = self.food {
            if self.cell(p) == Cell::Food {
                self.set_cell(p, Cell::Empty);
            }
        }
        self.food = Some(food);
        self.set_cell(food, Cell::Food);
    }

    pub fn queue_turn(&mut self, next: Direction) {
        let last = self.turns.back().copied().unwrap_or(self.direction);
        if self.turns.len() < 3 && next != last && !next.opposite(last) {
            self.turns.push_back(next);
        }
    }

    pub fn clear_turns(&mut self) {
        self.turns.clear();
    }

    fn spawn_food(&mut self, rng: &mut impl Rng) {
        if let Some(p) = self.food {
            if self.cell(p) == Cell::Food {
                self.set_cell(p, Cell::Empty);
            }
        }
        if self.free.is_empty() {
            self.food = None;
            return;
        }
        // Dense free-cell pool with inverse positions: uniform O(1) selection.
        let index = self.free[rng.gen_range(0..self.free.len())] as usize;
        let food = Point {
            x: (index % usize::from(self.width)) as u16,
            y: (index / usize::from(self.width)) as u16,
        };
        self.food = Some(food);
        self.set_cell(food, Cell::Food);
    }

    pub fn step(&mut self, rng: &mut impl Rng) -> Outcome {
        if self.food.is_none() {
            return Outcome::Won;
        }
        if let Some(turn) = self.turns.pop_front() {
            self.direction = turn;
        }
        let Some(head) = self
            .direction
            .advance(self.snake[0], self.width, self.height)
        else {
            return Outcome::Dead;
        };
        let eating = self.food == Some(head);
        let food_before = self.food;
        let tail = *self.snake.back().unwrap();
        if matches!(self.cell(head), Cell::Body | Cell::Head) && (eating || head != tail) {
            return Outcome::Dead;
        }
        self.set_cell(self.snake[0], Cell::Body);
        if !eating {
            self.snake.pop_back();
            self.set_cell(tail, Cell::Empty);
        }
        self.snake.push_front(head);
        self.set_cell(head, Cell::Head);
        if eating {
            self.score += 1;
            self.spawn_food(rng);
        }
        self.revision = self.revision.wrapping_add(1);
        self.last_step = Some(StepChange {
            entered: head,
            vacated: (!eating).then_some(tail),
            food_before,
            food_after: self.food,
        });
        if self.food.is_none() {
            Outcome::Won
        } else {
            Outcome::Alive
        }
    }

    pub fn snapshot(&self) -> Save {
        Save {
            version: 1,
            width: self.width,
            height: self.height,
            snake: self.snake.iter().copied().collect(),
            direction: self.direction,
            food: self.food,
            score: self.score,
        }
    }

    pub fn from_save(save: Save) -> Result<Self, String> {
        if save.version != 1 {
            return Err("Unsupported save version".into());
        }
        if !(MIN_SIZE..=MAX_WIDTH).contains(&save.width)
            || !(MIN_SIZE..=MAX_HEIGHT).contains(&save.height)
        {
            return Err("Invalid board dimensions".into());
        }
        let area = usize::from(save.width) * usize::from(save.height);
        if save.snake.is_empty() || save.snake.len() > area {
            return Err("Invalid snake length".into());
        }
        if save.score as usize != save.snake.len() - 1 {
            return Err("Score does not match snake length".into());
        }
        let inside = |p: Point| p.x < save.width && p.y < save.height;
        let index = |p: Point| usize::from(p.y) * usize::from(save.width) + usize::from(p.x);
        let mut occupied = vec![false; area];
        for &p in &save.snake {
            if !inside(p) || occupied[index(p)] {
                return Err("Snake is outside the board or overlaps itself".into());
            }
            occupied[index(p)] = true;
        }
        for pair in save.snake.windows(2) {
            if pair[0].x.abs_diff(pair[1].x) + pair[0].y.abs_diff(pair[1].y) != 1 {
                return Err("Snake segments are disconnected".into());
            }
        }
        if save.snake.len() > 1 {
            // Moving opposite the neck-to-head direction would reverse into the body.
            if save
                .direction
                .advance(save.snake[1], save.width, save.height)
                != Some(save.snake[0])
            {
                return Err("Direction does not match the head and neck".into());
            }
        }
        match save.food {
            Some(p) if inside(p) && !occupied[index(p)] => {}
            None if save.snake.len() == area => {}
            _ => return Err("Food is missing, outside the board, or inside the snake".into()),
        }
        let mut game = Self {
            render_id: NEXT_RENDER_ID.fetch_add(1, Ordering::Relaxed),
            revision: 0,
            last_step: None,
            width: save.width,
            height: save.height,
            snake: VecDeque::with_capacity(area),
            direction: save.direction,
            food: save.food,
            score: save.score,
            turns: VecDeque::with_capacity(3),
            board: Board::new(area),
            free: (0..area as u32).collect(),
            free_position: (0..area as u32).collect(),
        };
        for p in save.snake {
            game.snake.push_back(p);
            game.set_cell(p, Cell::Body);
        }
        game.set_cell(game.snake[0], Cell::Head);
        if let Some(p) = game.food {
            game.set_cell(p, Cell::Food);
        }
        Ok(game)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{rngs::StdRng, SeedableRng};

    #[test]
    fn resize_preserves_shape_score_and_direction_and_relocates_food() {
        let mut g = Game::from_save(loop_save()).unwrap();
        let old: Vec<_> = g.snake.iter().copied().collect();
        assert!(g.resize(4, 4, &mut rng()));
        assert_eq!((g.width, g.height, g.score), (4, 4, 3));
        assert_eq!(g.direction, Direction::Up);
        assert_eq!(g.snake.iter().copied().collect::<Vec<_>>(), old);
        let food = g.food.unwrap();
        assert!(food.x < 4 && food.y < 4);
        assert_eq!(g.cell(food), Cell::Food);
        assert!(Game::from_save(g.snapshot()).is_ok());
        assert!(g.resize(20, 20, &mut rng()));
        assert_eq!(g.snake.iter().copied().collect::<Vec<_>>(), old);
    }

    #[test]
    fn resize_centers_a_translated_body_and_can_continue_moving() {
        let mut g = Game::new(80, 40, &mut rng());
        assert!(g.resize(8, 8, &mut rng()));
        assert_eq!(g.snake[0], p(3, 3));
        assert_eq!(g.step(&mut rng()), Outcome::Alive);
        assert!(Game::from_save(g.snapshot()).is_ok());
    }

    #[test]
    fn impossible_resize_leaves_the_save_intact() {
        let mut g = Game::from_save(loop_save()).unwrap();
        let before = serde_json::to_string(&g.snapshot()).unwrap();
        assert!(!g.resize(1, 4, &mut rng()));
        assert_eq!(serde_json::to_string(&g.snapshot()).unwrap(), before);
    }

    #[test]
    fn larger_terminal_boards_keep_indices_beyond_u16_range() {
        let mut g = Game::new(300, 300, &mut rng());
        let food = p(299, 299);
        g.set_food(food);
        assert_eq!(g.cell(food), Cell::Food);
        assert!(g.resize(320, 320, &mut rng()));
        assert_eq!(g.cell(food), Cell::Food);
        assert_eq!(g.free.len() + g.snake.len() + 1, 320 * 320);
        assert!(Game::from_save(g.snapshot()).is_ok());
    }

    #[test]
    fn packed_cells_do_not_corrupt_neighbouring_bit_fields() {
        let mut board = Board::new(12000);
        let values = [Cell::Empty, Cell::Body, Cell::Food, Cell::Head];
        for i in 0..12000 {
            board.set(i, values[i % 4]);
        }
        for i in 0..12000 {
            assert_eq!(board.get(i), values[i % 4]);
        }
        for i in [0, 31, 32, 63, 64, 11999] {
            board.set(i, Cell::Head);
        }
        for i in 0..12000 {
            let expected = if [0, 31, 32, 63, 64, 11999].contains(&i) {
                Cell::Head
            } else {
                values[i % 4]
            };
            assert_eq!(board.get(i), expected);
        }
        assert_eq!(board.words.len() * 8, 3000);
    }

    #[test]
    fn free_pool_and_packed_occupancy_agree_after_movement_and_growth() {
        let mut rng = rng();
        let mut g = Game::new(20, 20, &mut rng);
        g.set_food(p(12, 10));
        for _ in 0..300 {
            let head = g.snake[0];
            let d = if head.y == 10 && head.x < 15 {
                Direction::Right
            } else if head.x == 15 && head.y < 15 {
                Direction::Down
            } else if head.y == 15 && head.x > 10 {
                Direction::Left
            } else {
                Direction::Up
            };
            g.queue_turn(d);
            assert_eq!(g.step(&mut rng), Outcome::Alive);
            let mut free_count = 0;
            let mut head_count = 0;
            for i in 0..400 {
                if g.board.get(i) == Cell::Empty {
                    free_count += 1;
                    assert_eq!(g.free[g.free_position[i] as usize] as usize, i);
                } else {
                    assert_eq!(g.free_position[i], u32::MAX);
                }
                if g.board.get(i) == Cell::Head {
                    head_count += 1;
                }
            }
            assert_eq!(free_count, g.free.len());
            assert_eq!(head_count, 1);
            assert_eq!(
                g.free.len() + g.snake.len() + usize::from(g.food.is_some()),
                400
            );
        }
    }

    fn rng() -> StdRng {
        StdRng::seed_from_u64(42)
    }
    fn p(x: u16, y: u16) -> Point {
        Point { x, y }
    }
    fn loop_save() -> Save {
        Save {
            version: 1,
            width: 8,
            height: 8,
            snake: vec![p(2, 2), p(2, 3), p(1, 3), p(1, 2)],
            direction: Direction::Up,
            food: Some(p(7, 7)),
            score: 3,
        }
    }

    #[test]
    fn tail_can_vacate_destination() {
        let mut g = Game::from_save(loop_save()).unwrap();
        g.queue_turn(Direction::Left);
        assert_eq!(g.step(&mut rng()), Outcome::Alive);
        assert_eq!(g.snake[0], p(1, 2));
        assert_eq!(g.snake.len(), 4);
        assert_eq!(g.free.len(), 64 - 4 - 1);
    }

    #[test]
    fn body_collision_is_fatal() {
        let mut save = loop_save();
        save.snake
            .extend([p(0, 2), p(0, 1), p(1, 1), p(2, 1), p(3, 1)]);
        save.score = 8;
        let mut g = Game::from_save(save).unwrap();
        assert_eq!(g.step(&mut rng()), Outcome::Dead);
    }

    #[test]
    fn queued_turns_follow_each_other_and_reject_reversals() {
        let mut g = Game::new(8, 8, &mut rng());
        g.set_food(p(0, 0));
        g.queue_turn(Direction::Left); // reverse: ignored
        g.queue_turn(Direction::Up);
        g.queue_turn(Direction::Down); // reverse of queued turn: ignored
        g.queue_turn(Direction::Left);
        g.step(&mut rng());
        assert_eq!(g.direction, Direction::Up);
        g.step(&mut rng());
        assert_eq!(g.direction, Direction::Left);
    }

    #[test]
    fn wall_collision_is_fatal() {
        let mut g = Game::new(8, 8, &mut rng());
        g.set_food(p(0, 0));
        for _ in 0..3 {
            assert_eq!(g.step(&mut rng()), Outcome::Alive);
        }
        assert_eq!(g.step(&mut rng()), Outcome::Dead);
    }

    fn almost_full() -> Game {
        let mut path = Vec::new();
        for y in 0..8 {
            if y % 2 == 0 {
                for x in 0..8 {
                    path.push(p(x, y));
                }
            } else {
                for x in (0..8).rev() {
                    path.push(p(x, y));
                }
            }
        }
        Game::from_save(Save {
            version: 1,
            width: 8,
            height: 8,
            snake: path[1..].to_vec(),
            direction: Direction::Left,
            food: Some(p(0, 0)),
            score: 62,
        })
        .unwrap()
    }

    #[test]
    fn food_uses_the_only_free_cell() {
        let mut g = almost_full();
        for _ in 0..100 {
            g.spawn_food(&mut rng());
            assert_eq!(g.food, Some(p(0, 0)));
        }
    }

    #[test]
    fn filling_the_board_wins() {
        let mut g = almost_full();
        assert_eq!(g.step(&mut rng()), Outcome::Won);
        assert_eq!(g.snake.len(), 64);
        assert_eq!(g.score, 63);
        assert_eq!(g.food, None);
        assert!(Game::from_save(g.snapshot()).is_ok());
    }

    #[test]
    fn invalid_saves_are_rejected() {
        let valid = loop_save();
        let mut bad = valid.clone();
        bad.width = u16::MAX;
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid.clone();
        bad.snake.clear();
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid.clone();
        bad.snake[1] = bad.snake[0];
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid.clone();
        bad.food = Some(bad.snake[0]);
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid.clone();
        bad.snake[3] = p(7, 0);
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid.clone();
        bad.direction = Direction::Down;
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid.clone();
        bad.score = 999;
        assert!(Game::from_save(bad).is_err());
        let mut bad = valid;
        bad.food = None;
        assert!(Game::from_save(bad).is_err());
        assert!(serde_json::from_str::<Save>("{}").is_err());
    }

    #[test]
    fn save_round_trip_preserves_board_and_body() {
        let mut g = Game::new(40, 30, &mut rng());
        g.queue_turn(Direction::Up);
        g.step(&mut rng());
        let json = serde_json::to_string(&g.snapshot()).unwrap();
        let loaded = Game::from_save(serde_json::from_str(&json).unwrap()).unwrap();
        assert_eq!((loaded.width, loaded.height), (40, 30));
        assert_eq!(loaded.snake, g.snake);
        assert_eq!(loaded.direction, g.direction);
        assert_eq!(loaded.food, g.food);
    }
}
