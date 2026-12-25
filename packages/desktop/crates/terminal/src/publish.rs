//! From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
//! (packages/desktop/crates/terminal/src/publish.rs), MIT.
//! Changed by vibest: a program that holds its frame is the emulator's business, which shows the last finished one
//! meanwhile; output is not held back here, as the UI draws it on a clock.
//!
//! The hand-off of a terminal's snapshots from its worker to the UI ([`Handoff`]).
//!
//! The worker extracts a snapshot only when the UI has read the last one, so it extracts at most
//! once per frame the UI draws, and a terminal nobody draws (a hidden tab, a window that isn't
//! painting) costs one extraction after its last frame and nothing more: its output is still fed
//! to the emulator, but no rows are built and the UI is never woken for it. Reading a snapshot
//! the worker fell behind on wakes the worker; when the reader hadn't looked for a while (a tab
//! coming back), it waits for the fresh one so the first frame shows the screen as it is.

use std::sync::atomic::{AtomicU8, Ordering};
use std::time::Instant;

/// The snapshot slot between worker and UI.
#[derive(Default)]
pub(crate) struct Handoff(AtomicU8);

/// The UI read the last snapshot: the next change publishes at once.
const READ: u8 = 0;
/// A snapshot waits for the UI.
const UNREAD: u8 = 1;
/// A snapshot waits for the UI, and the screen changed after it: reading it must wake the worker.
const WANTED: u8 = 2;

impl Handoff {
    /// The worker has a change to show. True when the slot is free: extract and publish. Otherwise the UI hasn't read
    /// the last snapshot, and the worker is behind until it does.
    pub(crate) fn claim(&self) -> bool {
        let taken = self.0.fetch_update(Ordering::AcqRel, Ordering::Acquire, |state| {
            Some(if state == READ { UNREAD } else { WANTED })
        });
        taken == Ok(READ)
    }

    /// The UI read the snapshot; true when the worker is waiting for that.
    pub(crate) fn read(&self) -> bool {
        self.0.swap(READ, Ordering::AcqRel) == WANTED
    }
}

/// Nanoseconds since the first call in this process, never 0.
pub(crate) fn monotonic_ns(at: Instant) -> u64 {
    static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    let epoch = *EPOCH.get_or_init(Instant::now);
    (at.saturating_duration_since(epoch).as_nanos() as u64).max(1)
}

#[cfg(test)]
mod tests {
    use super::Handoff;

    #[test]
    fn a_worker_publishes_again_once_the_last_screen_is_read() {
        let handoff = Handoff::default();
        assert!(handoff.claim());
        assert!(!handoff.read(), "nothing changed since");
        assert!(handoff.claim());
        assert!(!handoff.claim());
        assert!(handoff.read(), "the worker has a newer one");
        assert!(handoff.claim());
    }
}
