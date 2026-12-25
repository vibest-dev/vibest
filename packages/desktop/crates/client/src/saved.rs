//! From apps/vibest-desktop/crates/app/src/saved.rs; changed: the window gives its place as numbers, and a tick stands for the timer.
//!
//! state.json: the window as it was when the app was closed. It holds one value for each name, so that a value nobody can
//! read any more takes nothing else with it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::store::Store;
use crate::work::Job;

/// The values of state.json by name.
pub type Saved = Map<String, Value>;

const WINDOW: &str = "window";
/// The window of the first start.
pub const FIRST: (f32, f32) = (1200., 760.);
/// How long a change waits for more of them.
const SETTLE: Duration = Duration::from_millis(400);

/// The client's own files: `desktop` in the vibest home.
pub(crate) fn folder() -> Option<PathBuf> {
    Some(vibest_api::home()?.join("desktop"))
}

/// Nothing when there is no file yet.
pub(crate) fn read(file: &Path) -> Saved {
    let text = std::fs::read(file).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

fn write(file: &Path, saved: &Saved) -> std::io::Result<()> {
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    // Renamed into place, so that the file is never half written.
    let new = file.with_extension("json.new");
    std::fs::write(&new, serde_json::to_vec_pretty(saved)?)?;
    std::fs::rename(new, file)
}

/// Takes the value of this name out; None when it is not there, or is not what the name stands for.
pub(crate) fn take<T: DeserializeOwned>(saved: &mut Saved, name: &str) -> Option<T> {
    serde_json::from_value(saved.remove(name)?).ok()
}

/// Where the window was. In full screen, where it goes when it leaves that.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub full_screen: bool,
    /// The display it was on, by its UUID.
    pub display: Option<String>,
}

/// Takes out where the window was; None at the first start.
pub(crate) fn take_place(saved: &mut Saved) -> Option<Place> {
    take(saved, WINDOW)
}

/// Writes the view and the window's place to the file, a moment after a change and when the app quits.
pub struct Keeper {
    file: PathBuf,
    written: Saved,
    waiting: Option<Job<()>>,
}

impl Keeper {
    pub(crate) fn new(file: PathBuf) -> Self {
        Self {
            file,
            written: Saved::new(),
            waiting: None,
        }
    }

    /// For each tick, told whether the store or the window's place changed in it.
    pub fn tick(&mut self, changed: bool, store: &Store, place: &Place) {
        if changed && self.waiting.is_none() {
            self.waiting = Some(store.work().start(async { tokio::time::sleep(SETTLE).await }));
        }
        if self.waiting.as_mut().is_some_and(|wait| wait.take().is_some()) {
            self.write(store, place);
        }
    }

    /// Writes it now, as the app quits.
    pub fn write(&mut self, store: &Store, place: &Place) {
        self.waiting = None;
        let mut saved = store.saved();
        saved.insert(WINDOW.into(), json!(place));
        // The next change tries again when it fails.
        if saved != self.written && write(&self.file, &saved).is_ok() {
            self.written = saved;
        }
    }
}
