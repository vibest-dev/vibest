//! From apps/vibest-desktop/crates/app/src/sound.rs; changed: the settings are given.
//!
//! The sounds of alerts, played by macOS.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;

use crate::settings::Settings;

const SOUNDS: &str = "/System/Library/Sounds";

/// The sounds macOS has, by name.
pub static NAMES: LazyLock<Vec<String>> = LazyLock::new(|| {
    let mut names: Vec<String> = std::fs::read_dir(SOUNDS)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|file| Some(file.path().file_stem()?.to_str()?.to_string()))
        .collect();
    names.sort();
    names
});

/// A sound of macOS by its name, or the file at a path.
fn file(sound: &str) -> PathBuf {
    match Path::new(sound).is_absolute() {
        true => sound.into(),
        false => Path::new(SOUNDS).join(format!("{sound}.aiff")),
    }
}

/// Which of the person's sounds.
pub type Which = fn(&Settings) -> &str;

/// Plays one of the person's sounds, and the usual one in place of a file that is gone or cannot be played.
pub fn play(which: Which, settings: &Settings) {
    let usual = Settings::default();
    let files = [which(settings), which(&usual)].map(file);
    std::thread::spawn(move || {
        let play = |file: &PathBuf| Command::new("/usr/bin/afplay").arg(file).status();
        files.iter().any(|file| play(file).is_ok_and(|status| status.success()))
    });
}
