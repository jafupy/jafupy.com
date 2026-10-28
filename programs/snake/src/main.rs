#[cfg(target_os = "wasi")]
extern crate crossterm_wasix as crossterm;

mod game;
mod infinite;
mod input;
mod render;
mod session;
mod storage;

use crossterm::{
    cursor::{Hide, Show},
    event::{Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers},
    execute,
    style::ResetColor,
    terminal::{self, EnterAlternateScreen, LeaveAlternateScreen},
};
use game::{Direction, Game, Outcome, MAX_HEIGHT, MAX_WIDTH, MIN_SIZE};
use infinite::InfiniteGame;
use rand::Rng;
use render::Renderer;
use session::Run;
use std::{
    io::{self, IsTerminal, Write},
    path::PathBuf,
    time::{Duration, Instant},
};

const TICK: Duration = Duration::from_millis(75);
const BLINK: Duration = Duration::from_millis(500);

struct PauseBlink {
    paused: bool,
    visible: bool,
    next: Instant,
}

impl PauseBlink {
    fn new(now: Instant) -> Self {
        Self {
            paused: false,
            visible: true,
            next: now + BLINK,
        }
    }

    fn update(&mut self, paused: bool, now: Instant) -> bool {
        if self.paused != paused {
            self.paused = paused;
            self.visible = true;
            self.next = now + BLINK;
            return true;
        }
        if paused && now >= self.next {
            self.visible = !self.visible;
            self.next = now + BLINK;
            return true;
        }
        false
    }

    fn wait(&self, now: Instant) -> Duration {
        if self.paused {
            self.next
                .saturating_duration_since(now)
                .min(Duration::from_millis(250))
        } else {
            Duration::from_millis(250)
        }
    }
}
fn board_dimensions(cols: u16, rows: u16) -> (u16, u16) {
    (
        cols.clamp(MIN_SIZE, MAX_WIDTH),
        rows.saturating_mul(2).clamp(MIN_SIZE, MAX_HEIGHT),
    )
}

// Drop restores the user's terminal on normal exit, errors, and unwinding.
struct TerminalSession;
impl TerminalSession {
    fn enter() -> io::Result<Self> {
        terminal::enable_raw_mode()?;
        let guard = Self;
        execute!(
            io::stdout(),
            EnterAlternateScreen,
            Hide,
            crossterm::terminal::DisableLineWrap
        )?;
        Ok(guard)
    }
}
impl Drop for TerminalSession {
    fn drop(&mut self) {
        restore_terminal();
    }
}
fn restore_terminal() {
    let _ = terminal::disable_raw_mode();
    let _ = execute!(
        io::stdout(),
        ResetColor,
        Show,
        crossterm::terminal::EnableLineWrap,
        LeaveAlternateScreen
    );
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    Menu,
    Playing,
    Dead,
    Won,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Turn(Direction),
    Start,
    Infinite,
    Pause,
    Save,
    Load,
    Back,
    Home,
    Quit,
}

fn action(key: KeyEvent) -> Option<Action> {
    if key.kind == KeyEventKind::Release {
        return None;
    }
    let code = match key.code {
        KeyCode::Char(c) => KeyCode::Char(c.to_ascii_lowercase()),
        other => other,
    };
    // Resolve shortcuts before movement so Ctrl+S cannot enqueue Down.
    if key.modifiers.contains(KeyModifiers::CONTROL) {
        return match code {
            KeyCode::Char('c') => Some(Action::Quit),
            KeyCode::Char('s') if key.kind == KeyEventKind::Press => Some(Action::Save),
            _ => None,
        };
    }
    if key.modifiers.intersects(
        KeyModifiers::ALT | KeyModifiers::SUPER | KeyModifiers::HYPER | KeyModifiers::META,
    ) {
        return None;
    }
    let result = match code {
        KeyCode::Left | KeyCode::Char('a') => Action::Turn(Direction::Left),
        KeyCode::Right | KeyCode::Char('d') => Action::Turn(Direction::Right),
        KeyCode::Up | KeyCode::Char('w') => Action::Turn(Direction::Up),
        KeyCode::Down | KeyCode::Char('s') => Action::Turn(Direction::Down),
        KeyCode::Enter | KeyCode::Char('r') => Action::Start,
        KeyCode::Char(' ') | KeyCode::Char('p') => Action::Pause,
        KeyCode::Char('i') => Action::Infinite,
        KeyCode::Char('f') => Action::Save,
        KeyCode::Char('l') => Action::Load,
        KeyCode::Esc => Action::Back,
        KeyCode::Char('h') => Action::Home,
        KeyCode::Char('q') => Action::Quit,
        _ => return None,
    };
    if key.kind == KeyEventKind::Repeat && !matches!(result, Action::Turn(_)) {
        return None;
    }
    Some(result)
}

struct App {
    mode: Mode,
    game: Option<Run>,
    last_infinite: bool,
    paused: bool,
    quit: bool,
    notice: String,
    path: PathBuf,
}

impl App {
    fn new(path: PathBuf) -> Self {
        Self {
            mode: Mode::Menu,
            game: None,
            last_infinite: false,
            paused: false,
            quit: false,
            notice: String::new(),
            path,
        }
    }

    fn start(&mut self, cols: u16, rows: u16, rng: &mut impl Rng) {
        let (width, height) = board_dimensions(cols, rows);
        self.game = Some(Run::Classic(Game::new(width, height, rng)));
        self.last_infinite = false;
        self.mode = Mode::Playing;
        self.paused = false;
        self.notice.clear();
    }

    fn start_infinite(&mut self, rng: &mut impl Rng) {
        self.game = Some(Run::Infinite(InfiniteGame::new(rng)));
        self.last_infinite = true;
        self.mode = Mode::Playing;
        self.paused = false;
        self.notice.clear();
    }

    fn load(&mut self, cols: u16, rows: u16, rng: &mut impl Rng) {
        match storage::load(&self.path) {
            Ok(mut game) => {
                let (width, height) = board_dimensions(cols, rows);
                if !game.resize(width, height, rng) {
                    self.notice = "Saved snake cannot fit the resized board".into();
                    return;
                }
                self.last_infinite = game.is_infinite();
                self.mode = if game.won() { Mode::Won } else { Mode::Playing };
                self.game = Some(game);
                self.paused = true; // let the player inspect a restored board before moving
                self.notice = "Loaded. Space to resume".into();
            }
            Err(e) => self.notice = format!("Load failed: {e}"),
        }
    }

    // Returns true if the movement deadline must restart.
    fn handle(&mut self, input: Action, cols: u16, rows: u16, rng: &mut impl Rng) -> bool {
        if input == Action::Quit {
            self.quit = true;
            return false;
        }
        if input == Action::Back {
            if self.mode == Mode::Menu {
                self.quit = true;
            } else {
                self.mode = Mode::Menu;
                self.game = None;
                self.notice.clear();
            }
            return true;
        }
        if input == Action::Load {
            self.load(cols, rows, rng);
            return true;
        }
        if self.mode != Mode::Playing {
            match input {
                Action::Start | Action::Pause => {
                    if self.mode != Mode::Menu && self.last_infinite {
                        self.start_infinite(rng);
                    } else {
                        self.start(cols, rows, rng);
                    }
                }
                Action::Infinite => self.start_infinite(rng),
                Action::Home => {
                    self.mode = Mode::Menu;
                    self.game = None;
                    self.notice.clear();
                }
                _ => {}
            }
            return true;
        }
        match input {
            Action::Turn(direction) if !self.paused => {
                if let Some(game) = &mut self.game {
                    game.queue_turn(direction);
                }
            }
            Action::Pause => {
                self.paused = !self.paused;
                self.game.as_mut().unwrap().clear_turns();
                self.notice.clear();
                return true;
            }
            Action::Save => {
                self.notice = match storage::save(&self.path, self.game.as_ref().unwrap()) {
                    Ok(()) => "Saved".into(),
                    Err(e) => format!("Save failed: {e}"),
                };
            }
            _ => {}
        }
        false
    }

    fn active(&self) -> bool {
        self.mode == Mode::Playing && !self.paused && self.game.is_some()
    }

    fn resize(&mut self, cols: u16, rows: u16, rng: &mut impl Rng) {
        if self.mode != Mode::Playing {
            return;
        }
        let (width, height) = board_dimensions(cols, rows);
        let game = self.game.as_mut().unwrap();
        if !game.resize(width, height, rng) {
            self.mode = Mode::Dead;
            self.notice = "Snake cannot fit the resized board".into();
        } else if game.won() {
            self.mode = Mode::Won;
        }
    }

    fn frame(&self, cols: u16, rows: u16) -> Vec<String> {
        let text = match self.mode {
            Mode::Menu => vec![
                "SNAKE".into(),
                "".into(),
                "WASD / Arrows to move".into(),
                "Space / P to pause   F / Ctrl+S to save".into(),
                "".into(),
                "Enter / Space: Classic   I: Infinite   L: Load".into(),
                "Q / Esc: Quit".into(),
                "".into(),
                self.notice.clone(),
            ],
            Mode::Dead | Mode::Won => vec![
                if self.mode == Mode::Won {
                    "YOU WIN!".into()
                } else {
                    "GAME OVER".into()
                },
                format!("Score: {}", self.game.as_ref().map_or(0, Run::score)),
                "".into(),
                "Enter / Space / R: Play again".into(),
                "H / Esc: Menu   L: Load   Q: Quit".into(),
                "".into(),
                self.notice.clone(),
            ],
            Mode::Playing => vec![
                "PAUSED".into(),
                format!("Score: {}", self.game.as_ref().unwrap().score()),
                "".into(),
                "Space / P: Resume   F: Save   L: Load".into(),
                "Esc: Menu   Q: Quit".into(),
                "".into(),
                self.notice.clone(),
            ],
        };
        render::text_screen(cols, rows, &text)
    }
}

fn run() -> io::Result<()> {
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        return Err(io::Error::other("Run snake in an interactive terminal"));
    }
    let _session = TerminalSession::enter()?;
    let mut stdout = io::stdout();
    let (mut cols, mut rows) = terminal::size()?;
    let input = input::InputPump::start()?;
    let mut app = App::new(storage::save_path());
    let mut rng = rand::thread_rng();
    let mut renderer = Renderer::default();
    let mut next_tick = Instant::now() + TICK;
    let mut blink = PauseBlink::new(Instant::now());
    let mut dirty = true;
    while !app.quit {
        dirty |= blink.update(app.mode == Mode::Playing && app.paused, Instant::now());
        if dirty {
            if app.mode == Mode::Playing {
                match app.game.as_ref().unwrap() {
                    Run::Classic(game) => renderer.draw_game(
                        &mut stdout,
                        game,
                        cols,
                        rows,
                        app.paused,
                        blink.visible,
                        &app.notice,
                    )?,
                    Run::Infinite(game) => {
                        renderer.draw_infinite(&mut stdout, game, cols, rows, blink.visible)?
                    }
                }
            } else {
                renderer.draw_text(&mut stdout, app.frame(cols, rows), cols, rows)?;
            }
            dirty = false;
        }
        let active = app.active();
        let now = Instant::now();
        if !active {
            next_tick = now + TICK;
        }
        let wait = if active {
            next_tick.saturating_duration_since(now)
        } else {
            blink.wait(now)
        };
        let mut pending = input.recv_timeout(wait)?;
        // Drain already-captured input before advancing the simulation. Bound
        // each batch so sustained key repeat cannot starve movement/rendering.
        for i in 0..256 {
            let Some(event) = pending.take() else {
                break;
            };
            match event {
                Event::Key(key) => {
                    if let Some(input) = action(key) {
                        if app.handle(input, cols, rows, &mut rng) {
                            next_tick = Instant::now() + TICK;
                        }
                        dirty |= !matches!(input, Action::Turn(_));
                    }
                }
                Event::Resize(c, r) => {
                    cols = c;
                    rows = r;
                    app.resize(cols, rows, &mut rng);
                    next_tick = Instant::now() + TICK;
                    renderer.invalidate();
                    dirty = true;
                }
                _ => {}
            }
            if app.quit {
                break;
            }
            if i + 1 < 256 {
                pending = input.try_recv()?;
            }
        }
        let now = Instant::now();
        dirty |= blink.update(app.mode == Mode::Playing && app.paused, now);
        if app.active() && now >= next_tick {
            match app.game.as_mut().unwrap().step(&mut rng) {
                Outcome::Dead => app.mode = Mode::Dead,
                Outcome::Won => app.mode = Mode::Won,
                Outcome::Alive => {}
            }
            next_tick += TICK;
            // Never replay an unbounded backlog after a suspended process.
            if next_tick <= now {
                next_tick = now + TICK;
            }
            dirty = true;
        }
    }
    stdout.flush()
}

fn main() {
    let old_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        restore_terminal();
        old_hook(info);
    }));
    if let Err(error) = run() {
        eprintln!("snake: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{rngs::StdRng, SeedableRng};

    #[test]
    fn infinite_mode_survives_resize_and_retry_keeps_the_mode() {
        let mut app = App::new(PathBuf::from("unused.json"));
        let mut rng = StdRng::seed_from_u64(42);
        app.handle(Action::Infinite, 80, 24, &mut rng);
        assert!(app.game.as_ref().unwrap().is_infinite());
        app.game.as_mut().unwrap().step(&mut rng);
        let before = serde_json::to_string(&app.game.as_ref().unwrap().snapshot()).unwrap();
        app.resize(2, 1, &mut rng);
        assert_eq!(
            serde_json::to_string(&app.game.as_ref().unwrap().snapshot()).unwrap(),
            before
        );
        assert!(app.active());
        app.mode = Mode::Dead;
        app.handle(Action::Start, 80, 24, &mut rng);
        assert!(app.game.as_ref().unwrap().is_infinite());
        app.handle(Action::Back, 80, 24, &mut rng);
        app.handle(Action::Start, 80, 24, &mut rng);
        assert!(!app.game.as_ref().unwrap().is_infinite());
    }

    #[test]
    fn pause_blinks_on_its_own_clock_and_resume_restores_the_head() {
        let now = Instant::now();
        let mut blink = PauseBlink::new(now);
        assert!(!blink.update(false, now + BLINK * 20));
        assert!(blink.visible);
        assert!(blink.update(true, now));
        assert!(!blink.update(true, now + BLINK - Duration::from_millis(1)));
        assert!(blink.visible);
        assert!(blink.update(true, now + BLINK));
        assert!(!blink.visible);
        assert!(blink.update(true, now + BLINK * 2));
        assert!(blink.visible);
        assert!(blink.update(true, now + BLINK * 3));
        assert!(!blink.visible);
        assert!(blink.update(false, now + BLINK * 3));
        assert!(blink.visible);
        assert!(!blink.update(false, now + BLINK * 30));
    }

    #[test]
    fn ctrl_s_saves_without_moving() {
        assert_eq!(
            action(KeyEvent::new(KeyCode::Char('s'), KeyModifiers::CONTROL)),
            Some(Action::Save)
        );
        assert_eq!(
            action(KeyEvent::new(KeyCode::Char('s'), KeyModifiers::NONE)),
            Some(Action::Turn(Direction::Down))
        );
        assert_eq!(
            action(KeyEvent::new(KeyCode::Char('W'), KeyModifiers::SHIFT)),
            Some(Action::Turn(Direction::Up))
        );
    }

    #[test]
    fn escape_returns_to_working_menu() {
        let mut app = App::new(PathBuf::from("unused.json"));
        let mut rng = StdRng::seed_from_u64(42);
        app.start(80, 24, &mut rng);
        app.handle(Action::Back, 80, 24, &mut rng);
        assert_eq!(app.mode, Mode::Menu);
        app.handle(Action::Start, 80, 24, &mut rng);
        assert_eq!(app.mode, Mode::Playing);
        assert!(app.active());
    }

    #[test]
    fn terminal_resize_changes_board_and_keeps_playing() {
        let mut app = App::new(PathBuf::from("unused.json"));
        let mut rng = StdRng::seed_from_u64(42);
        app.start(80, 24, &mut rng);
        app.resize(20, 10, &mut rng);
        let game = app.game.as_ref().unwrap().as_classic();
        assert_eq!((game.width, game.height), (20, 20));
        assert!(app.active());
        assert!(Game::from_save(game.snapshot()).is_ok());
        app.resize(80, 24, &mut rng);
        assert_eq!(
            (
                app.game.as_ref().unwrap().as_classic().width,
                app.game.as_ref().unwrap().as_classic().height
            ),
            (80, 48)
        );
        assert!(app.active());
    }

    #[test]
    fn tiny_terminals_can_start_without_a_size_gate() {
        let mut rng = StdRng::seed_from_u64(42);
        for (cols, rows) in [(5, 3), (2, 1), (0, 0)] {
            let mut app = App::new(PathBuf::from("unused.json"));
            app.start(cols, rows, &mut rng);
            assert_eq!(app.mode, Mode::Playing);
            let mut renderer = Renderer::default();
            renderer
                .draw_game(
                    &mut io::sink(),
                    app.game.as_ref().unwrap().as_classic(),
                    cols,
                    rows,
                    false,
                    true,
                    "",
                )
                .unwrap();
        }
    }

    #[test]
    fn repeats_do_not_toggle_pause_or_save() {
        let mut key = KeyEvent::new(KeyCode::Char(' '), KeyModifiers::NONE);
        key.kind = KeyEventKind::Repeat;
        assert_eq!(action(key), None);
        key.code = KeyCode::Char('w');
        assert_eq!(action(key), Some(Action::Turn(Direction::Up)));
        key.kind = KeyEventKind::Release;
        assert_eq!(action(key), None);
    }
}
