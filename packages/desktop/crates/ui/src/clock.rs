//! The frame's single wall clock and the earliest time when any shown age changes its text.
//!
//! [`draw`] and [`in_frame`] run view code inside [`vibest_state::clock::scope`] over one shared
//! minimum, so every call to `vibest_client::live::now()` reads the frame's committed timestamp
//! and every age formatter lowers the next wake time right where it writes.

use std::cell::Cell;
use std::rc::Rc;
use std::time::{SystemTime, UNIX_EPOCH};

use rune::{El, Tx, WakeKey, el};
use vibest_kernel::{App, Slot};

/// Replaceable wall-clock wake for the next shown age change.
pub const WAKE: WakeKey = WakeKey::new(0x7669_6265_6167_6573);

pub struct Clock {
    /// Committed Unix timestamp in milliseconds for the current frame; `None` before the first tick.
    now_ms: Option<i64>,
    /// Shared minimum Unix timestamp (ms) when any shown age or timed decision changes next.
    next_change: Rc<Cell<Option<i64>>>,
    /// The deadline currently armed on [`WAKE`].
    armed: Cell<Option<i64>>,
    /// Bumped whenever [`WAKE`] is disarmed so the next mount re-arms even for the same timestamp.
    epoch: Cell<u64>,
    /// Last visibility passed to [`draw`].
    visible: Cell<bool>,
}

impl Default for Clock {
    fn default() -> Self {
        Self {
            now_ms: None,
            next_change: Rc::new(Cell::new(None)),
            armed: Cell::new(None),
            epoch: Cell::new(0),
            visible: Cell::new(true),
        }
    }
}

pub static CLOCK: Slot<Clock> = Slot::new();

/// Whether the frame clock has not been initialized by a tick yet.
pub fn is_unset(app: &App) -> bool {
    app[&CLOCK].now_ms.is_none()
}

/// The frame's wall-clock timestamp in Unix milliseconds.
pub fn now(app: &App) -> i64 {
    app[&CLOCK].now_ms.unwrap_or_else(wall_now_ms)
}

/// Updates the frame's committed wall-clock timestamp when it changed.
pub fn set_now(app: &mut App, now_ms: i64) {
    if app[&CLOCK].now_ms != Some(now_ms) {
        app[&CLOCK].now_ms = Some(now_ms);
    }
}

/// Whether a shown age's text is due to change at `now_ms`.
pub fn is_due(app: &App, now_ms: i64) -> bool {
    app[&CLOCK].next_change.get().is_some_and(|due| now_ms >= due)
}

/// Cancels any armed age wake and bumps the mount generation so showing again re-arms.
pub fn disarm(app: &App, tx: &mut Tx) -> bool {
    let clock = &app[&CLOCK];
    if clock.armed.take().is_some() {
        tx.cancel_wake(WAKE);
        clock.epoch.set(clock.epoch.get().wrapping_add(1));
        return true;
    }
    false
}

/// Arms or cancels [`WAKE`] to match the earliest shown age change when visible, or disarms when hidden.
pub fn sync_wake(app: &App, is_visible: bool, tx: &mut Tx) -> bool {
    if !is_visible {
        return disarm(app, tx);
    }
    let clock = &app[&CLOCK];
    let due = clock.next_change.get();
    if clock.armed.get() == due {
        return false;
    }
    match due {
        Some(at) => tx.wake_at_unix_key(WAKE, at),
        None => tx.cancel_wake(WAKE),
    }
    clock.armed.set(due);
    false
}

/// Runs `build` for a deferred row (such as `virtual_rows`) inside the frame's clock scope.
/// When the row lowers the frame's next-change minimum, attaches a hidden anchor whose mount and
/// unmount hooks keep [`WAKE`] in sync in the same frame.
pub fn in_frame(app: &App, build: impl FnOnce() -> El) -> El {
    let clock = &app[&CLOCK];
    let before = clock.next_change.get();
    let row = vibest_state::clock::scope(now(app), &clock.next_change, build);
    let after = clock.next_change.get();
    if after != before
        && let Some(at) = after
    {
        return row.child(wake_anchor(format!("clock-row:{}:{at}", clock.epoch.get()), true));
    }
    row
}

/// Runs `build` for one frame starting from an empty minimum and attaches a hidden anchor whose
/// mount hook arms or cancels [`WAKE`] in the same frame.
pub fn draw(app: &App, is_visible: bool, build: impl FnOnce() -> El) -> El {
    let clock = &app[&CLOCK];
    clock.visible.set(is_visible);
    clock.next_change.set(None);
    let root = vibest_state::clock::scope(now(app), &clock.next_change, build);
    let due = clock.next_change.get().filter(|_| is_visible);
    let epoch = clock.epoch.get();
    let key = match due {
        Some(at) => format!("clock-wake:{epoch}:{at}"),
        None => format!("clock-wake:{epoch}:none"),
    };
    root.child(wake_anchor(key, false))
}

fn sync_mounted(app: &mut App, tx: &mut Tx) {
    let is_visible = app[&CLOCK].visible.get();
    let now_ms = tx.unix_ms();
    if is_visible && app[&CLOCK].now_ms != Some(now_ms) && app[&CLOCK].next_change.get().is_some_and(|at| at <= now_ms)
    {
        set_now(app, now_ms);
        return;
    }
    if !sync_wake(app, is_visible, tx) {
        tx.live_only();
    }
}

fn wake_anchor(key: String, with_unmount: bool) -> El {
    let anchor = el()
        .key(key)
        .absolute(0.0, 0.0)
        .size(0.0, 0.0)
        .inert()
        .a11y_hidden()
        .on_mount(sync_mounted);
    if with_unmount {
        anchor.on_unmount(|app: &mut App, tx: &mut Tx| {
            if !sync_wake(app, app[&CLOCK].visible.get(), tx) {
                tx.live_only();
            }
        })
    } else {
        anchor
    }
}

fn wall_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}
