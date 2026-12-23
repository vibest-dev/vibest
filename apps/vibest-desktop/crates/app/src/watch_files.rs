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

/// Waits until a folder that was just read should be read again.
pub async fn due(watch: Option<&Watch>, executor: &BackgroundExecutor) {
    executor.timer(SETTLE).await;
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
