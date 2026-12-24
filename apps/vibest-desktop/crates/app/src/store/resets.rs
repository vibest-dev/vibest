//! The time at which a used limit resets. vibestd tells nothing then, so the store does.

use std::time::Duration;

use gpui_kit::Context;
use vibest_state::usage::next_reset;

use super::Store;
use crate::live::now;

/// A timer stands still while the computer sleeps, so the clock is looked at this often.
const MINUTE: Duration = Duration::from_secs(60);

impl Store {
    /// Waits for the next reset, and has the limits drawn again then.
    pub(super) fn follow_resets(&mut self, cx: &mut Context<Self>) {
        let next = next_reset(self.snapshot.usage.values().flatten(), now());
        if next == self.resets.as_ref().map(|(at, _)| *at) {
            return;
        }
        self.resets = next.map(|at| {
            let wait = cx.spawn(async move |this, cx| {
                while let Some(rest) = u64::try_from(at - now()).ok().filter(|rest| *rest > 0) {
                    let rest = Duration::from_millis(rest).min(MINUTE);
                    cx.background_executor().timer(rest).await;
                }
                let _ = this.update(cx, |store, cx| {
                    store.follow_resets(cx);
                    cx.notify();
                });
            });
            (at, wait)
        });
    }
}
