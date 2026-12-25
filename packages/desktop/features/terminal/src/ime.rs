// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/retained.rs), MIT.
// Changed by vibest: only where the caret of the input method is.
//! The input method's caret stands beside the screen, which is drawn again without it. It follows the cursor once that
//! rests.

use rune::machine::Effects;
use rune::{Tx, WakeKey};

/// How many seconds the cursor rests before the caret follows it.
const IME_SETTLE_SECS: f64 = 0.15;

const IME_SYNC_WAKE_KEY: WakeKey = WakeKey::new(0x5445_524D_494D_4530);

/// Where the caret is, in cells.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) enum ImeSyncState {
    /// It is not drawn, or not where it belongs.
    #[default]
    Unsynced,
    Synced {
        pos: (u16, u16),
    },
    /// The cursor went to `target`; the caret follows at `settle_at` if the cursor stays there.
    Pending {
        rendered: (u16, u16),
        target: (u16, u16),
        settle_at: f64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum ImeSyncEvent {
    /// The caret was drawn here.
    Rendered {
        pos: (u16, u16),
    },
    /// The terminal does not have the keyboard, or has no cursor.
    Hidden,
    /// A new screen has the cursor here.
    Observed {
        pos: (u16, u16),
        now: f64,
    },
    Tick {
        now: f64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum ImeSyncEffect {
    WakeAt(f64),
    CancelWake,
    /// Draw the caret again.
    SyncFullRebuild,
}

impl ImeSyncState {
    pub fn step(&mut self, event: ImeSyncEvent) -> Effects<ImeSyncEffect> {
        match (*self, event) {
            (prev, ImeSyncEvent::Rendered { pos }) => {
                *self = Self::Synced { pos };
                if matches!(prev, Self::Pending { .. }) {
                    Effects::one(ImeSyncEffect::CancelWake)
                } else {
                    Effects::none()
                }
            }
            (prev, ImeSyncEvent::Hidden) => {
                *self = Self::Unsynced;
                if matches!(prev, Self::Pending { .. }) {
                    Effects::one(ImeSyncEffect::CancelWake)
                } else {
                    Effects::none()
                }
            }
            (Self::Synced { pos: rendered }, ImeSyncEvent::Observed { pos, .. }) if pos == rendered => Effects::none(),
            (Self::Synced { pos: rendered }, ImeSyncEvent::Observed { pos, now }) => {
                let settle_at = now + IME_SETTLE_SECS;
                *self = Self::Pending {
                    rendered,
                    target: pos,
                    settle_at,
                };
                Effects::one(ImeSyncEffect::WakeAt(settle_at))
            }
            (Self::Pending { rendered, .. }, ImeSyncEvent::Observed { pos, .. }) if pos == rendered => {
                *self = Self::Synced { pos: rendered };
                Effects::one(ImeSyncEffect::CancelWake)
            }
            (
                Self::Pending {
                    rendered,
                    target,
                    settle_at,
                },
                ImeSyncEvent::Observed { pos, now },
            ) => {
                if pos != target {
                    let next_settle = now + IME_SETTLE_SECS;
                    *self = Self::Pending {
                        rendered,
                        target: pos,
                        settle_at: next_settle,
                    };
                    Effects::one(ImeSyncEffect::WakeAt(next_settle))
                } else if now >= settle_at {
                    *self = Self::Unsynced;
                    Effects::two(ImeSyncEffect::CancelWake, ImeSyncEffect::SyncFullRebuild)
                } else {
                    Effects::none()
                }
            }
            (Self::Unsynced, ImeSyncEvent::Observed { .. }) => Effects::one(ImeSyncEffect::SyncFullRebuild),
            (Self::Pending { settle_at, .. }, ImeSyncEvent::Tick { now }) if now >= settle_at => {
                *self = Self::Unsynced;
                Effects::two(ImeSyncEffect::CancelWake, ImeSyncEffect::SyncFullRebuild)
            }
            (_, ImeSyncEvent::Tick { .. }) => Effects::none(),
        }
    }
}

/// Does what the machine asks for, and answers whether the caret is to be drawn again.
pub(crate) fn apply_ime_effects(effects: Effects<ImeSyncEffect>, tx: &mut Tx) -> bool {
    let mut rebuild = false;
    for effect in effects {
        match effect {
            ImeSyncEffect::WakeAt(due) => tx.wake_at_key(IME_SYNC_WAKE_KEY, due),
            ImeSyncEffect::CancelWake => tx.cancel_wake(IME_SYNC_WAKE_KEY),
            ImeSyncEffect::SyncFullRebuild => rebuild = true,
        }
    }
    rebuild
}
