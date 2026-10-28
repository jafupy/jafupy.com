use crate::{
    game::{Direction, Game, Outcome, Save},
    infinite::{InfiniteGame, InfiniteSave},
};
use rand::Rng;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(untagged)]
pub enum SavedGame {
    Classic(Save),
    Infinite(InfiniteSave),
}

pub enum Run {
    Classic(Game),
    Infinite(InfiniteGame),
}
impl Run {
    pub fn score(&self) -> u32 {
        match self {
            Self::Classic(g) => g.score,
            Self::Infinite(g) => g.score,
        }
    }
    pub fn is_infinite(&self) -> bool {
        matches!(self, Self::Infinite(_))
    }
    pub fn won(&self) -> bool {
        matches!(self, Self::Classic(g) if g.food.is_none())
    }
    pub fn queue_turn(&mut self, d: Direction) {
        match self {
            Self::Classic(g) => g.queue_turn(d),
            Self::Infinite(g) => g.queue_turn(d),
        }
    }
    pub fn clear_turns(&mut self) {
        match self {
            Self::Classic(g) => g.clear_turns(),
            Self::Infinite(g) => g.clear_turns(),
        }
    }
    pub fn step(&mut self, rng: &mut impl Rng) -> Outcome {
        match self {
            Self::Classic(g) => g.step(rng),
            Self::Infinite(g) => g.step(),
        }
    }
    pub fn resize(&mut self, width: u16, height: u16, rng: &mut impl Rng) -> bool {
        match self {
            Self::Classic(g) => g.resize(width, height, rng),
            Self::Infinite(_) => true,
        }
    }
    pub fn snapshot(&self) -> SavedGame {
        match self {
            Self::Classic(g) => SavedGame::Classic(g.snapshot()),
            Self::Infinite(g) => SavedGame::Infinite(g.snapshot()),
        }
    }
    pub fn from_save(save: SavedGame) -> Result<Self, String> {
        match save {
            SavedGame::Classic(save) => Game::from_save(save).map(Self::Classic),
            SavedGame::Infinite(save) => InfiniteGame::from_save(save).map(Self::Infinite),
        }
    }
    #[cfg(test)]
    pub fn as_classic(&self) -> &Game {
        match self {
            Self::Classic(g) => g,
            _ => panic!("expected classic game"),
        }
    }
}
