//! The sounds of alerts, played by macOS.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;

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

pub fn play(sound: &str) {
    let file = file(sound);
    std::thread::spawn(move || Command::new("/usr/bin/afplay").arg(file).status());
}
