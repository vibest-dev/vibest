//! A terminal without its drawing: the connection to herdr-core, the emulator, and the frames for the window.
#![allow(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "sockets, files and threads of terminals are here, so that the features have none"
)]

pub mod bidi;
mod connection;
pub mod cores;
pub mod drag_paths;
mod files;
pub mod hc;
pub mod keyboard;
pub mod keys;
pub mod links;
pub mod padding;
pub mod place;
pub mod pointer;
mod publish;
pub mod session;
pub mod sprite;
mod title;
pub mod vt;
mod worker;

/// Only for measuring: notes when a key is here.
pub fn note(step: &str) {
    use std::io::Write as _;
    static NOTES: std::sync::OnceLock<std::sync::Mutex<std::fs::File>> = std::sync::OnceLock::new();
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |since| since.as_secs_f64());
    let notes = NOTES.get_or_init(|| std::fs::File::create("/tmp/speed/way.txt").expect("way.txt").into());
    writeln!(notes.lock().expect("way.txt"), "{step} {at:.5}").ok();
}
