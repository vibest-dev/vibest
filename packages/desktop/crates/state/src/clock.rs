//! Scoped frame clock for views: age formatters read the frame's single timestamp and lower its
//! shared next-change deadline in place. Outside [`scope`], everything is a no-op.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

struct Active {
    now_ms: i64,
    next_change: Option<Rc<Cell<Option<i64>>>>,
}

thread_local! {
    static ACTIVE: RefCell<Option<Active>> = const { RefCell::new(None) };
}

fn enter<R>(now_ms: i64, next_change: Option<Rc<Cell<Option<i64>>>>, build: impl FnOnce() -> R) -> R {
    struct Guard(Option<Active>);
    impl Drop for Guard {
        fn drop(&mut self) {
            ACTIVE.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    let prev = ACTIVE.with(|slot| slot.borrow_mut().replace(Active { now_ms, next_change }));
    let _guard = Guard(prev);
    build()
}

/// Runs `build` with `now_ms` as the active frame clock, lowering `next_change` whenever a
/// formatter or time-based check notes an earlier transition.
pub fn scope<R>(now_ms: i64, next_change: &Rc<Cell<Option<i64>>>, build: impl FnOnce() -> R) -> R {
    enter(now_ms, Some(Rc::clone(next_change)), build)
}

/// Runs `build` with the active frame's timestamp without recording any wake deadline.
pub fn quiet<R>(build: impl FnOnce() -> R) -> R {
    match frame_now() {
        Some(now_ms) => enter(now_ms, None, build),
        None => build(),
    }
}

/// The active frame's committed wall-clock timestamp while inside [`scope`]; `None` outside it.
pub fn frame_now() -> Option<i64> {
    ACTIVE.with(|slot| slot.borrow().as_ref().map(|active| active.now_ms))
}

/// Lowers the active frame's next-change Unix timestamp (ms). No-op outside [`scope`] or inside [`quiet`].
pub fn note_change(at_ms: Option<i64>) {
    let Some(at_ms) = at_ms else {
        return;
    };
    ACTIVE.with(|slot| {
        if let Some(sink) = slot.borrow().as_ref().and_then(|active| active.next_change.as_ref()) {
            let next = match sink.get() {
                Some(current) => current.min(at_ms),
                None => at_ms,
            };
            sink.set(Some(next));
        }
    });
}

/// Lowers the active frame's next-change Unix timestamp (ms) rounded up to the next shared
/// multiple of `step_ms`. No-op outside [`scope`] or inside [`quiet`].
pub fn note_change_step(at_ms: Option<i64>, step_ms: i64) {
    note_change(at_ms.and_then(|at| round_up(at, step_ms)));
}

fn round_up(at_ms: i64, step_ms: i64) -> Option<i64> {
    if step_ms <= 1 {
        return Some(at_ms);
    }
    let rem = at_ms.rem_euclid(step_ms);
    if rem == 0 {
        Some(at_ms)
    } else {
        at_ms.checked_add(step_ms - rem)
    }
}

#[cfg(test)]
pub(crate) fn measure<R>(now_ms: i64, build: impl FnOnce() -> R) -> (R, Option<i64>) {
    let next = Rc::new(Cell::new(None));
    let result = scope(now_ms, &next, build);
    (result, next.get())
}
