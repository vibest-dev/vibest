//! A single hover card follows the pointer. Rune owns its delays and dismissal on press.

use rune::{El, Tx, WakeKey};
use rune_kit::headless::{TooltipEffect, TooltipEvent, TooltipState};
use vibest_kernel::{App, Slot};

const WAKE: WakeKey = WakeKey::new(0x7669_6265_6361_7264);
pub(crate) static CARD: Slot<Option<Card>> = Slot::new();

pub(crate) struct Card {
    key: String,
    state: TooltipState,
    /// A menu opened from it is open.
    is_held: bool,
}

pub fn current(app: &App) -> Option<&str> {
    app[&CARD].as_ref().map(|card| card.key.as_str())
}

pub fn open(app: &App) -> Option<&str> {
    app[&CARD]
        .as_ref()
        .filter(|card| card.state.is_open())
        .map(|card| card.key.as_str())
}

fn step(app: &mut App, event: TooltipEvent, tx: &mut Tx) {
    let Some(card) = &mut app[&CARD] else { return };
    for effect in card.state.step(event) {
        if let TooltipEffect::WakeAt(due) = effect {
            tx.wake_at_key(WAKE, due);
        }
    }
}

pub fn press(app: &mut App, tx: &mut Tx) {
    step(app, TooltipEvent::Press { now: tx.clock() }, tx);
}

pub fn trigger(el: El, key: String, delay: f64, grace: f64) -> El {
    el.on_hover_change(move |app: &mut App, over, tx| {
        let now = tx.clock();
        // What is dragged passes over the rows to be dropped on one of them.
        if over && !tx.is_app_dragging() {
            if current(app) != Some(&key) {
                app[&CARD] = Some(Card {
                    key: key.clone(),
                    state: TooltipState::new(delay, grace),
                    is_held: false,
                });
            }
            step(app, TooltipEvent::TriggerEnter { now }, tx);
        } else if current(app) == Some(&key) {
            step(app, TooltipEvent::TriggerLeave { now }, tx);
            if open(app).is_none() {
                app[&CARD] = None;
            }
        }
    })
    .chain_on_press(press)
}

pub fn content(app: &mut App, over: bool, tx: &mut Tx) {
    let now = tx.clock();
    step(
        app,
        if over {
            TooltipEvent::ContentEnter { now }
        } else {
            TooltipEvent::ContentLeave { now }
        },
        tx,
    );
}

/// Keeps the card under the pointer until [`release`]. A menu opened from it takes the pointer, and hangs on a button in it.
pub fn hold(app: &mut App) {
    if let Some(card) = &mut app[&CARD] {
        card.is_held = card.state.is_open() && card.state.next_due().is_none();
    }
}

/// Lets go of a card that was kept: without the pointer it closes.
pub fn release(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    match &mut app[&CARD] {
        Some(card) if card.is_held => card.is_held = false,
        _ => return false,
    }
    poll(app, now, tx)
}

pub(crate) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let card = app[&CARD].as_ref().filter(|card| !card.is_held);
    let due = card.and_then(|card| card.state.next_due());
    if due.is_none_or(|at| now + 1e-3 < at) {
        return false;
    }
    step(app, TooltipEvent::Tick { now }, tx);
    if open(app).is_none() {
        app[&CARD] = None;
    }
    true
}
