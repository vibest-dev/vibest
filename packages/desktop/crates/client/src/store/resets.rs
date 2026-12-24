//! From apps/vibest-desktop/crates/app/src/store/resets.rs; changed: the wait is a job.
//!
//! The time at which a used limit resets. vibestd tells nothing then, so the store does.

use std::time::Duration;

use vibest_state::usage::next_reset;

use super::Store;
use crate::live::now;

/// A timer stands still while the computer sleeps, so the clock is looked at this often.
const MINUTE: Duration = Duration::from_secs(60);

impl Store {
    /// Waits for the next reset, and has the limits drawn again then.
    pub(super) fn follow_resets(&mut self) {
        let next = next_reset(self.snapshot.usage.values().flatten(), now());
        if next == self.resets.as_ref().map(|(at, _)| *at) {
            return;
        }
        self.resets = next.map(|at| {
            let change = self.change.clone();
            let wait = self.work.start(async move {
                while let Some(rest) = u64::try_from(at - now()).ok().filter(|rest| *rest > 0) {
                    tokio::time::sleep(Duration::from_millis(rest).min(MINUTE)).await;
                }
                change.send(Box::new(Self::follow_resets)).await.ok();
            });
            (at, wait)
        });
    }
}
