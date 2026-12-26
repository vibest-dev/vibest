//! From apps/vibest-desktop/crates/app/src/watch_files.rs; changed: its timers and its signal are tokio's.
//!
//! Tells that something in a folder on this computer changed.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher as _};
use tokio::sync::Notify;

/// A folder is read this often while it is shown: a commit changes what git says without a change in the folder, and
/// another machine tells nothing.
const EVERY: Duration = Duration::from_secs(10);
/// Many changes at once are read once.
const SETTLE: Duration = Duration::from_secs(2);
/// A read that takes longer than this is slow: the folder is left alone five times as long as it took.
const SLOW: Duration = Duration::from_millis(500);
const MAX_REST: Duration = Duration::from_secs(60);

fn rest_after(took: Duration) -> Duration {
    match took > SLOW {
        true => (took * 5).clamp(SETTLE, MAX_REST),
        false => SETTLE,
    }
}

/// True for disk changes and for unwatched folders, where edits may leave the listing unchanged.
pub async fn due(watch: Option<&Watch>, took: Duration) -> bool {
    tokio::time::sleep(rest_after(took)).await;
    let changed = async {
        match watch {
            Some(watch) => watch.changed().await,
            None => std::future::pending().await,
        }
    };
    tokio::select! {
        () = changed => true,
        () = tokio::time::sleep(EVERY - SETTLE) => watch.is_none(),
    }
}

pub struct Watch {
    _watcher: RecommendedWatcher,
    changes: Arc<Notify>,
}

impl Watch {
    /// Watches the folder and everything in it; None when it cannot.
    pub fn new(folder: &Path) -> Option<Watch> {
        // One waiting change stands for all that come before it is read.
        let changes = Arc::new(Notify::new());
        let changed = changes.clone();
        let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
            if event.is_ok_and(|event| !matches!(event.kind, EventKind::Access(_))) {
                changed.notify_one();
            }
        })
        .ok()?;
        watcher.watch(folder, RecursiveMode::Recursive).ok()?;
        Some(Watch {
            _watcher: watcher,
            changes,
        })
    }

    /// Waits for a change after the last one it told.
    pub async fn changed(&self) {
        self.changes.notified().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_slow_folder_is_read_less_often() {
        for (took, rest) in [(100, 2_000), (600, 3_000), (4_000, 20_000), (30_000, 60_000)] {
            assert_eq!(rest_after(Duration::from_millis(took)), Duration::from_millis(rest));
        }
    }
}
