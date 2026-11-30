use crate::session::{Run, SavedGame};
use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_SAVE_BYTES: u64 = 1024 * 1024;

pub fn save_path() -> PathBuf {
    if let Some(path) = env::var_os("SNAKE_SAVE") {
        return path.into();
    }
    #[cfg(target_os = "windows")]
    if let Some(path) = env::var_os("LOCALAPPDATA") {
        return PathBuf::from(path).join("snake/save.json");
    }
    #[cfg(target_os = "macos")]
    if let Some(path) = env::var_os("HOME") {
        return PathBuf::from(path).join("Library/Application Support/snake/save.json");
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(path) = env::var_os("XDG_DATA_HOME").filter(|p| Path::new(p).is_absolute()) {
            return PathBuf::from(path).join("snake/save.json");
        }
        if let Some(path) = env::var_os("HOME") {
            return PathBuf::from(path).join(".local/share/snake/save.json");
        }
    }
    PathBuf::from("snake-save.json")
}

pub fn save(path: &Path, game: &Run) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temp = parent.join(format!(
        ".snake-{}-{:016x}.tmp",
        std::process::id(),
        rand::random::<u64>()
    ));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        serde_json::to_writer(&mut file, &game.snapshot())?;
        file.write_all(b"\n")?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)?;
        Ok::<_, Box<dyn std::error::Error>>(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e| e.to_string())
}

pub fn load(path: &Path) -> Result<Run, String> {
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(|e| e.to_string())?
        .take(MAX_SAVE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_SAVE_BYTES {
        return Err("Save file is too large".into());
    }
    let save: SavedGame = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Run::from_save(save)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{rngs::StdRng, SeedableRng};

    #[test]
    fn infinite_disk_save_restores_mode_seed_and_world_state() {
        let dir = env::temp_dir().join(format!("snake-world-{:016x}", rand::random::<u64>()));
        let path = dir.join("save.json");
        let mut rng = StdRng::seed_from_u64(4);
        let mut game = Run::Infinite(crate::infinite::InfiniteGame::new(&mut rng));
        for _ in 0..1000 {
            game.step(&mut rng);
        }
        save(&path, &game).unwrap();
        let loaded = load(&path).unwrap();
        assert!(loaded.is_infinite());
        assert_eq!(
            serde_json::to_string(&loaded.snapshot()).unwrap(),
            serde_json::to_string(&game.snapshot()).unwrap()
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn disk_round_trip_and_replacement() {
        let dir = env::temp_dir().join(format!("snake-test-{:016x}", rand::random::<u64>()));
        let path = dir.join("nested/save.json");
        let mut rng = StdRng::seed_from_u64(4);
        let mut g = Run::Classic(crate::game::Game::new(20, 16, &mut rng));
        save(&path, &g).unwrap();
        g.step(&mut rng);
        save(&path, &g).unwrap();
        assert_eq!(
            load(&path).unwrap().as_classic().snake,
            g.as_classic().snake
        );
        fs::write(&path, "{}").unwrap();
        assert!(load(&path).is_err());
        fs::write(&path, vec![b' '; MAX_SAVE_BYTES as usize + 1]).unwrap();
        assert!(matches!(load(&path), Err(message) if message == "Save file is too large"));
        fs::remove_dir_all(dir).unwrap();
    }
}
