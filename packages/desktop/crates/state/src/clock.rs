//! Scoped frame clock for views: age formatters read the frame's single timestamp and note the
//! earliest time any shown age changes its text. Outside [`scope`], everything is a no-op.

use std::cell::Cell;

#[derive(Clone, Copy)]
struct Frame {
    now_ms: i64,
    next_change: Option<i64>,
}

thread_local! {
    static ACTIVE: Cell<Option<Frame>> = const { Cell::new(None) };
}

/// Runs `build` with `now_ms` as the active frame clock and returns its result alongside the
/// earliest next-change Unix timestamp (ms) noted during `build`.
pub fn scope<R>(now_ms: i64, build: impl FnOnce() -> R) -> (R, Option<i64>) {
    struct Guard(Option<Frame>);
    impl Drop for Guard {
        fn drop(&mut self) {
            ACTIVE.set(self.0);
        }
    }
    let prev = ACTIVE.replace(Some(Frame {
        now_ms,
        next_change: None,
    }));
    let guard = Guard(prev);
    let result = build();
    let next = ACTIVE.get().and_then(|frame| frame.next_change);
    drop(guard);
    note_change(next);
    (result, next)
}

/// The active frame's committed wall-clock timestamp while inside [`scope`]; `None` outside it.
pub fn frame_now() -> Option<i64> {
    ACTIVE.get().map(|frame| frame.now_ms)
}

/// Records the Unix timestamp (ms) when a shown age changes its text. No-op outside [`scope`].
pub fn note_change(at_ms: Option<i64>) {
    let Some(at_ms) = at_ms else {
        return;
    };
    if let Some(mut frame) = ACTIVE.get() {
        frame.next_change = Some(frame.next_change.map_or(at_ms, |cur| cur.min(at_ms)));
        ACTIVE.set(Some(frame));
    }
}
