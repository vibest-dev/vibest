//! A single hover card follows the pointer. Rune owns its delays and dismissal on press.

use rune::{El, Tx, WakeKey};
use rune_kit::headless::{TooltipEffect, TooltipEvent, TooltipState};
use vibest_kernel::{App, Slot};

const WAKE: WakeKey = WakeKey::new(0x7669_6265_6361_7264);
pub(crate) static CARD: Slot<Option<Card>> = Slot::new();

pub(crate) struct Card {
    key: String,
    state: TooltipState,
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
        if over {
            if current(app) != Some(&key) {
                app[&CARD] = Some(Card {
                    key: key.clone(),
                    state: TooltipState::new(delay, grace),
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

pub(crate) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let due = app[&CARD].as_ref().and_then(|card| card.state.next_due());
    if due.is_none_or(|at| now + 1e-3 < at) {
        return false;
    }
    step(app, TooltipEvent::Tick { now }, tx);
    if open(app).is_none() {
        app[&CARD] = None;
    }
    true
}
