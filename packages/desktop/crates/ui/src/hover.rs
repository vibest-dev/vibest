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
    /// The card of another trigger that the pointer crosses, on its way to this one or elsewhere. It takes this one's
    /// place when the pointer rests there.
    next: Option<Box<Card>>,
}

impl Card {
    fn step(&mut self, event: TooltipEvent, tx: &mut Tx) {
        for effect in self.state.step(event) {
            if let TooltipEffect::WakeAt(due) = effect {
                tx.wake_at_key(WAKE, due);
            }
        }
    }

    /// Where the pointer is now.
    fn pointed(&self) -> &Card {
        self.next.as_deref().unwrap_or(self)
    }

    fn turn(&mut self) {
        if let Some(next) = self.next.take() {
            *self = *next;
        }
    }
}

pub fn open(app: &App) -> Option<&str> {
    app[&CARD]
        .as_ref()
        .filter(|card| card.state.is_open())
        .map(|card| card.key.as_str())
}

pub fn press(app: &mut App, tx: &mut Tx) {
    if let Some(card) = &mut app[&CARD] {
        card.turn();
        card.step(TooltipEvent::Press { now: tx.clock() }, tx);
    }
}

pub fn trigger(el: El, key: String, delay: f64, grace: f64) -> El {
    el.on_hover_change(move |app: &mut App, over, tx| {
        let now = tx.clock();
        let enter = TooltipEvent::TriggerEnter { now };
        // What is dragged passes over the rows to be dropped on one of them.
        if over && !tx.is_app_dragging() {
            let mut entered = Card {
                key: key.clone(),
                state: TooltipState::new(delay, grace),
                is_held: false,
                next: None,
            };
            match &mut app[&CARD] {
                Some(card) if card.key == key => {
                    card.next = None;
                    card.step(enter, tx);
                }
                Some(card) if card.state.is_open() => {
                    card.step(enter, tx);
                    entered.step(enter, tx);
                    card.next = Some(Box::new(entered));
                }
                card => {
                    entered.step(enter, tx);
                    *card = Some(entered);
                }
            }
        } else if let Some(card) = app[&CARD].as_mut().filter(|card| card.pointed().key == key) {
            card.next = None;
            card.step(TooltipEvent::TriggerLeave { now }, tx);
            if !card.state.is_open() {
                app[&CARD] = None;
            }
        }
    })
    .chain_on_press(press)
}

pub fn content(app: &mut App, over: bool, tx: &mut Tx) {
    let now = tx.clock();
    if let Some(card) = &mut app[&CARD] {
        let event = if over {
            TooltipEvent::ContentEnter { now }
        } else {
            TooltipEvent::ContentLeave { now }
        };
        card.step(event, tx);
    }
}

/// Keeps the card under the pointer until [`release`]. A menu opened from it takes the pointer, and hangs on a button in it.
pub fn hold(app: &mut App) {
    if let Some(card) = &mut app[&CARD] {
        card.is_held = card.state.is_open() && card.pointed().state.next_due().is_none();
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
    let Some(card) = app[&CARD].as_mut().filter(|card| !card.is_held) else {
        return false;
    };
    if card.pointed().state.next_due().is_none_or(|at| now + 1e-3 < at) {
        return false;
    }
    card.turn();
    card.step(TooltipEvent::Tick { now }, tx);
    if !card.state.is_open() {
        app[&CARD] = None;
    }
    true
}
