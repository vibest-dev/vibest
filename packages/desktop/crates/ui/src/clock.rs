//! The frame's single wall clock and the earliest time when any shown age changes its text.
//!
//! Views read [`now`] instead of calling the system clock directly so debug `Tx::live_only` checks
//! never see a different timestamp, and record each shown age's next change so the window rests
//! between changes and while hidden.

use std::cell::Cell;
use std::time::{SystemTime, UNIX_EPOCH};

use rune::{El, Tx, WakeKey, el};
use vibest_kernel::{App, Slot};
use vibest_state::automations::ago_with_next;
use vibest_state::model::{relative_time_next, relative_time_with_next};

/// Replaceable wall-clock wake for the next shown age change.
pub const WAKE: WakeKey = WakeKey::new(0x7669_6265_6167_6573);

#[derive(Default)]
pub struct Clock {
    /// Committed Unix timestamp in milliseconds for the current frame; `None` before the first tick.
    now_ms: Option<i64>,
    /// Earliest Unix timestamp in milliseconds when any age shown in the current frame changes text.
    next_change: Cell<Option<i64>>,
    /// The deadline currently armed on [`WAKE`].
    armed: Cell<Option<i64>>,
    /// Bumped whenever [`WAKE`] is disarmed so the next mount re-arms even for the same timestamp.
    epoch: Cell<u64>,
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

/// Clears the collected next-change deadline before building a frame's view.
pub fn begin_draw(app: &App) {
    app[&CLOCK].next_change.set(None);
}

/// Records the Unix timestamp in milliseconds when a shown age will next change its text.
pub fn note_change(app: &App, at_ms: Option<i64>) {
    let Some(at_ms) = at_ms else {
        return;
    };
    let clock = &app[&CLOCK];
    let next = match clock.next_change.get() {
        Some(current) => current.min(at_ms),
        None => at_ms,
    };
    clock.next_change.set(Some(next));
}

/// Formats `at` as a short relative age (`now`, `5m`, `2h`, `3d`) against the frame clock and
/// records when its text changes next.
pub fn relative_time(app: &App, at: Option<i64>) -> String {
    let (text, next) = relative_time_with_next(at, now(app));
    note_change(app, next);
    text
}

/// Records when `relative_time(app, at)` will next change its text without allocating the string.
pub fn note_relative_time(app: &App, at: Option<i64>) {
    note_change(app, relative_time_next(at, now(app)));
}

/// Formats `at` as `now` or `5m ago` against the frame clock and records when its text changes next.
pub fn ago(app: &App, at: i64) -> String {
    let (text, next) = ago_with_next(at, now(app));
    note_change(app, next);
    text
}

/// Whether a shown age's text is due to change at `now_ms`.
pub fn is_due(app: &App, now_ms: i64) -> bool {
    app[&CLOCK].next_change.get().is_some_and(|due| now_ms >= due)
}

/// Cancels any armed age wake and bumps the mount generation so showing again re-arms.
pub fn disarm(app: &App, tx: &mut Tx) {
    let clock = &app[&CLOCK];
    if clock.armed.take().is_some() {
        tx.cancel_wake(WAKE);
        clock.epoch.set(clock.epoch.get().wrapping_add(1));
    }
}

/// Arms or cancels [`WAKE`] to match the earliest shown age change when visible, or disarms when hidden.
pub fn sync_wake(app: &App, is_visible: bool, tx: &mut Tx) {
    if !is_visible {
        disarm(app, tx);
        return;
    }
    let clock = &app[&CLOCK];
    let due = clock.next_change.get();
    if clock.armed.get() == due {
        return;
    }
    match due {
        Some(at) => tx.wake_at_unix_key(WAKE, at),
        None => tx.cancel_wake(WAKE),
    }
    clock.armed.set(due);
}

/// Runs `build` for one frame and attaches a hidden zero-size anchor whose mount hook arms or
/// cancels [`WAKE`] in the same frame.
pub fn draw(app: &App, is_visible: bool, build: impl FnOnce() -> El) -> El {
    begin_draw(app);
    let root = build();
    let clock = &app[&CLOCK];
    let due = is_visible.then(|| clock.next_change.get()).flatten();
    let epoch = clock.epoch.get();
    let key = match due {
        Some(at) => format!("clock-wake:{epoch}:{at}"),
        None => format!("clock-wake:{epoch}:none"),
    };
    let anchor = el()
        .key(key)
        .absolute(0.0, 0.0)
        .size(0.0, 0.0)
        .inert()
        .a11y_hidden()
        .on_mount(move |app: &mut App, tx: &mut Tx| {
            let now_ms = tx.unix_ms();
            if is_visible
                && app[&CLOCK].now_ms != Some(now_ms)
                && app[&CLOCK].next_change.get().is_some_and(|at| at <= now_ms)
            {
                set_now(app, now_ms);
                return;
            }
            sync_wake(app, is_visible, tx);
            tx.live_only();
        });
    root.child(anchor)
}

fn wall_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}
