use crate::game::{Cell, Direction, Outcome};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashSet, VecDeque},
    sync::atomic::{AtomicU64, Ordering},
};

pub const CHUNK: i64 = 16;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorldPoint {
    pub x: i64,
    pub y: i64,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MapKind {
    Infinite,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InfiniteSave {
    pub version: u8,
    pub mode: MapKind,
    pub seed: u64,
    pub snake: Vec<WorldPoint>,
    pub direction: Direction,
    pub eaten: Vec<WorldPoint>,
    pub score: u32,
}

pub struct InfiniteGame {
    pub render_id: u64,
    pub revision: u64,
    pub seed: u64,
    pub snake: VecDeque<WorldPoint>,
    pub direction: Direction,
    pub score: u32,
    occupied: HashSet<WorldPoint>,
    eaten: HashSet<WorldPoint>,
    turns: VecDeque<Direction>,
}

fn mix(mut x: u64) -> u64 {
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
    x ^ (x >> 31)
}

fn advance(p: WorldPoint, direction: Direction) -> Option<WorldPoint> {
    let (dx, dy) = match direction {
        Direction::Left => (-1, 0),
        Direction::Right => (1, 0),
        Direction::Up => (0, -1),
        Direction::Down => (0, 1),
    };
    Some(WorldPoint {
        x: p.x.checked_add(dx)?,
        y: p.y.checked_add(dy)?,
    })
}

impl InfiniteGame {
    pub fn new(rng: &mut impl Rng) -> Self {
        Self::seeded(rng.gen())
    }

    fn seeded(seed: u64) -> Self {
        let origin = WorldPoint { x: 0, y: 0 };
        let mut snake = VecDeque::with_capacity(64);
        snake.push_front(origin);
        let mut occupied = HashSet::with_capacity(64);
        occupied.insert(origin);
        Self {
            render_id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
            revision: 0,
            seed,
            snake,
            direction: Direction::Right,
            score: 0,
            occupied,
            eaten: HashSet::new(),
            turns: VecDeque::with_capacity(3),
        }
    }

    /// One independently positioned apple per 16x16 world chunk. No visited
    /// chunk cache: the seed regenerates the same terrain in either direction.
    pub fn apple_in_chunk(&self, x: i64, y: i64) -> WorldPoint {
        let hash =
            mix(self.seed ^ mix(x as u64) ^ mix((y as u64).wrapping_add(0x9e3779b97f4a7c15)));
        let mut p = WorldPoint {
            x: x * CHUNK + (hash % CHUNK as u64) as i64,
            y: y * CHUNK + ((hash >> 32) % CHUNK as u64) as i64,
        };
        if p == (WorldPoint { x: 0, y: 0 }) {
            p.x = 1;
        }
        p
    }

    fn generated_apple(&self, p: WorldPoint) -> bool {
        self.apple_in_chunk(p.x.div_euclid(CHUNK), p.y.div_euclid(CHUNK)) == p
    }

    pub fn cell(&self, p: WorldPoint) -> Cell {
        if self.snake.front() == Some(&p) {
            Cell::Head
        } else if self.occupied.contains(&p) {
            Cell::Body
        } else if self.generated_apple(p) && !self.eaten.contains(&p) {
            Cell::Food
        } else {
            Cell::Empty
        }
    }

    pub fn for_each_apple(
        &self,
        origin: WorldPoint,
        width: u16,
        height: u32,
        mut visit: impl FnMut(WorldPoint),
    ) {
        if width == 0 || height == 0 {
            return;
        }
        let right = origin.x.saturating_add(i64::from(width) - 1);
        let bottom = origin.y.saturating_add(i64::from(height) - 1);
        for y in origin.y.div_euclid(CHUNK)..=bottom.div_euclid(CHUNK) {
            for x in origin.x.div_euclid(CHUNK)..=right.div_euclid(CHUNK) {
                let p = self.apple_in_chunk(x, y);
                if p.x >= origin.x
                    && p.x <= right
                    && p.y >= origin.y
                    && p.y <= bottom
                    && !self.eaten.contains(&p)
                    && !self.occupied.contains(&p)
                {
                    visit(p);
                }
            }
        }
    }

    pub fn queue_turn(&mut self, direction: Direction) {
        let last = self.turns.back().copied().unwrap_or(self.direction);
        if self.turns.len() < 3
            && direction != last
            && !matches!(
                (last, direction),
                (Direction::Left, Direction::Right)
                    | (Direction::Right, Direction::Left)
                    | (Direction::Up, Direction::Down)
                    | (Direction::Down, Direction::Up)
            )
        {
            self.turns.push_back(direction);
        }
    }
    pub fn clear_turns(&mut self) {
        self.turns.clear();
    }

    pub fn step(&mut self) -> Outcome {
        if let Some(turn) = self.turns.pop_front() {
            self.direction = turn;
        }
        let Some(head) = advance(self.snake[0], self.direction) else {
            return Outcome::Dead;
        };
        let eating = self.generated_apple(head) && !self.eaten.contains(&head);
        if self.occupied.contains(&head) && (eating || self.snake.back() != Some(&head)) {
            return Outcome::Dead;
        }
        if !eating {
            let tail = self.snake.pop_back().unwrap();
            self.occupied.remove(&tail);
        }
        self.snake.push_front(head);
        self.occupied.insert(head);
        if eating {
            self.eaten.insert(head);
            self.score += 1;
        }
        self.revision = self.revision.wrapping_add(1);
        Outcome::Alive
    }

    pub fn snapshot(&self) -> InfiniteSave {
        let mut eaten: Vec<_> = self.eaten.iter().copied().collect();
        eaten.sort_unstable();
        InfiniteSave {
            version: 2,
            mode: MapKind::Infinite,
            seed: self.seed,
            snake: self.snake.iter().copied().collect(),
            direction: self.direction,
            eaten,
            score: self.score,
        }
    }

    pub fn from_save(save: InfiniteSave) -> Result<Self, String> {
        if save.version != 2 {
            return Err("Unsupported infinite save version".into());
        }
        if save.snake.is_empty()
            || save.snake.len() - 1 != save.score as usize
            || save.eaten.len() != save.score as usize
        {
            return Err("Infinite score, length, and eaten apples disagree".into());
        }
        // Leave ample space for camera offsets and adjacent tile arithmetic.
        let safe = |p: &WorldPoint| {
            p.x.unsigned_abs() <= (1u64 << 60) && p.y.unsigned_abs() <= (1u64 << 60)
        };
        if !save.snake.iter().chain(&save.eaten).all(safe) {
            return Err("Invalid world coordinate".into());
        }
        let mut game = Self::seeded(save.seed);
        game.eaten = save.eaten.into_iter().collect();
        if game.eaten.len() != save.score as usize
            || game.eaten.iter().any(|&p| !game.generated_apple(p))
        {
            return Err("Invalid eaten apple history".into());
        }
        game.occupied = save.snake.iter().copied().collect();
        if game.occupied.len() != save.snake.len()
            || save
                .snake
                .iter()
                .any(|&p| game.generated_apple(p) && !game.eaten.contains(&p))
        {
            return Err("Infinite snake overlaps itself or an uneaten apple".into());
        }
        if save
            .snake
            .windows(2)
            .any(|pair| pair[0].x.abs_diff(pair[1].x) + pair[0].y.abs_diff(pair[1].y) != 1)
        {
            return Err("Infinite snake segments are disconnected".into());
        }
        if save.snake.len() > 1 && advance(save.snake[1], save.direction) != Some(save.snake[0]) {
            return Err("Infinite direction does not match head and neck".into());
        }
        game.snake = save.snake.into();
        game.direction = save.direction;
        game.score = save.score;
        Ok(game)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terrain_is_stable_across_negative_chunks_and_seeds() {
        let g = InfiniteGame::seeded(17);
        let other = InfiniteGame::seeded(18);
        let mut different = false;
        for y in -10..10 {
            for x in -10..10 {
                let p = g.apple_in_chunk(x, y);
                assert_eq!((p.x.div_euclid(CHUNK), p.y.div_euclid(CHUNK)), (x, y));
                assert_eq!(p, InfiniteGame::seeded(17).apple_in_chunk(x, y));
                different |= p != other.apple_in_chunk(x, y);
            }
        }
        assert!(different);
    }

    #[test]
    fn can_travel_far_beyond_a_terminal_without_storing_empty_chunks() {
        let mut g = InfiniteGame::seeded(5);
        for _ in 0..10000 {
            assert_eq!(g.step(), Outcome::Alive);
        }
        assert_eq!(g.snake[0], WorldPoint { x: 10000, y: 0 });
        assert_eq!(g.occupied.len(), g.snake.len());
        assert_eq!(g.eaten.len(), g.score as usize);
        assert!(InfiniteGame::from_save(g.snapshot()).is_ok());
    }

    #[test]
    fn eating_grows_and_stays_eaten_after_save_and_load() {
        let mut g = InfiniteGame::seeded(7);
        let apple = g.apple_in_chunk(-3, 2);
        let (head, direction) = [
            (
                WorldPoint {
                    x: apple.x - 1,
                    y: apple.y,
                },
                Direction::Right,
            ),
            (
                WorldPoint {
                    x: apple.x + 1,
                    y: apple.y,
                },
                Direction::Left,
            ),
        ]
        .into_iter()
        .find(|(p, _)| !g.generated_apple(*p))
        .unwrap();
        g.snake = VecDeque::from([head]);
        g.occupied = HashSet::from([head]);
        g.direction = direction;
        assert_eq!(g.step(), Outcome::Alive);
        assert_eq!(g.score, 1);
        assert_eq!(g.snake.len(), 2);
        let loaded = InfiniteGame::from_save(g.snapshot()).unwrap();
        assert!(loaded.eaten.contains(&apple));
        assert_eq!(loaded.apple_in_chunk(50, -20), g.apple_in_chunk(50, -20));
        assert_eq!(
            serde_json::to_string(&loaded.snapshot()).unwrap(),
            serde_json::to_string(&g.snapshot()).unwrap()
        );
    }

    #[test]
    fn body_collision_still_kills_and_departing_tail_is_legal() {
        let mut g = InfiniteGame::seeded(7);
        let p = |x, y| WorldPoint { x, y };
        g.snake = VecDeque::from([p(2, 2), p(2, 3), p(1, 3), p(1, 2)]);
        g.occupied = g.snake.iter().copied().collect();
        g.direction = Direction::Up;
        assert!(!g.generated_apple(p(1, 2)));
        g.queue_turn(Direction::Left);
        assert_eq!(g.step(), Outcome::Alive);
        g.snake.extend([p(0, 2), p(0, 1), p(1, 1)]);
        g.occupied = g.snake.iter().copied().collect();
        g.direction = Direction::Down; // occupied (1,3), not the tail
        assert_eq!(g.step(), Outcome::Dead);
    }

    #[test]
    fn corrupt_world_saves_are_rejected() {
        let g = InfiniteGame::seeded(7);
        let mut save = g.snapshot();
        save.score = 1;
        assert!(InfiniteGame::from_save(save).is_err());
        let mut save = g.snapshot();
        save.snake[0].x = i64::MAX;
        assert!(InfiniteGame::from_save(save).is_err());
    }
}
