//! From OpenCode, packages/desktop/crates/opencode-kernel/src/slots.rs at 43d7c61db (MIT); changed: only what a
//! slot needs that is added once and read and changed by its handle.
//!
//! State by slot: a part of the app keeps its own state without adding a field to the app.
//!
//! Every value lives in a [`rune::Tracked`], so a region that reads a slot is drawn again when the slot changes.

use std::any::{Any, type_name};
use std::marker::PhantomData;
use std::sync::atomic::{AtomicUsize, Ordering};

use rune::Tracked;

const UNASSIGNED: usize = usize::MAX;
static NEXT_SLOT: AtomicUsize = AtomicUsize::new(0);

/// The place of a piece of state in the app. Keep it in a `static` and add it with [`crate::Builder::slot`], or with
/// [`crate::App::put`] when it has no default.
pub struct Slot<T: 'static> {
    index: AtomicUsize,
    // Invariant in `T` and `Sync` whatever `T` is.
    _marker: PhantomData<fn(T) -> T>,
}

impl<T: 'static> Slot<T> {
    pub const fn new() -> Self {
        Self {
            index: AtomicUsize::new(UNASSIGNED),
            _marker: PhantomData,
        }
    }

    fn index(&self) -> usize {
        let index = self.index.load(Ordering::Relaxed);
        if index != UNASSIGNED {
            return index;
        }
        let next = NEXT_SLOT.fetch_add(1, Ordering::Relaxed);
        self.index
            .compare_exchange(UNASSIGNED, next, Ordering::Relaxed, Ordering::Relaxed)
            .map_or_else(|other| other, |_| next)
    }
}

impl<T: 'static> Default for Slot<T> {
    fn default() -> Self {
        Self::new()
    }
}

#[cold]
#[inline(never)]
fn missing<T>() -> ! {
    panic!("the slot of {} was not added", type_name::<T>())
}

/// The state of the app, by slot.
#[derive(Default)]
pub(crate) struct StateSlots(Vec<Option<Box<dyn Any>>>);

impl StateSlots {
    pub fn insert<T: 'static>(&mut self, slot: &'static Slot<T>, value: T) {
        let index = slot.index();
        if index >= self.0.len() {
            self.0.resize_with(index + 1, || None);
        }
        self.0[index] = Some(Box::new(Tracked::new(value)));
    }

    pub fn get<T: 'static>(&self, slot: &'static Slot<T>) -> &T {
        self.tracked(slot)
    }

    pub fn tracked<T: 'static>(&self, slot: &'static Slot<T>) -> &Tracked<T> {
        let value = self.0.get(slot.index()).and_then(Option::as_ref);
        match value.and_then(|value| value.downcast_ref::<Tracked<T>>()) {
            Some(value) => value,
            None => missing::<T>(),
        }
    }

    pub fn get_mut<T: 'static>(&mut self, slot: &'static Slot<T>) -> &mut T {
        let value = self.0.get_mut(slot.index()).and_then(Option::as_mut);
        match value.and_then(|value| value.downcast_mut::<Tracked<T>>()) {
            Some(value) => value,
            None => missing::<T>(),
        }
    }
}
