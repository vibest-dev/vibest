//! Tells that something in a folder on this computer changed.

use std::path::Path;

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher as _};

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
