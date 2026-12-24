//! Tells that something in a folder on this computer changed.

use std::path::Path;
use std::time::Duration;

use gpui_kit::BackgroundExecutor;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher as _};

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

/// Waits until a folder should be read again. `took` is how long the last read of it was.
pub async fn due(watch: Option<&Watch>, took: Duration, executor: &BackgroundExecutor) {
    executor.timer(rest_after(took)).await;
    let changed = async {
        match watch {
            Some(watch) => watch.changed().await,
            None => std::future::pending().await,
        }
    };
    tokio::select! {
        () = changed => {}
        () = executor.timer(EVERY - SETTLE) => {}
    }
}

pub struct Watch {
    _watcher: RecommendedWatcher,
    changes: async_channel::Receiver<()>,
}

impl Watch {
    /// Watches the folder and everything in it; None when it cannot.
    pub fn new(folder: &Path) -> Option<Watch> {
        // One waiting change stands for all that come before it is read.
        let (sender, changes) = async_channel::bounded(1);
        let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
            if event.is_ok_and(|event| !matches!(event.kind, EventKind::Access(_))) {
                let _ = sender.try_send(());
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
        if self.changes.recv().await.is_err() {
            std::future::pending().await
        }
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
