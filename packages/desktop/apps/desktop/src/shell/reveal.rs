//! The hidden sidebar over the page: it comes when the pointer rests at the window's left edge and goes when the pointer
//! has left it. Rune's timer of a tooltip counts both waits.

use rune::{El, Tx, WakeKey, el};
use rune_kit::headless::{TooltipEffect, TooltipEvent, TooltipState};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_ui::parts::is_on_sidebar;
use vibest_ui::style::PANE_GAP;

const WAKE: WakeKey = WakeKey::new(0x7669_6265_7369_6465);
/// How long the pointer rests at the edge before the sidebar comes, in seconds.
const REST: f64 = 0.15;
/// How long the sidebar stays after the pointer has left it.
const GRACE: f64 = 0.3;
const EDGE: &str = "sidebar-reveal";

pub struct Reveal {
    timer: TooltipState,
    /// The width that a drag gave the sidebar over the page. The page has none of it until the sidebar is shown beside it.
    width: Option<f32>,
    /// Its divider is held, which the pointer can be far from past the widest it gets.
    is_resized: bool,
    /// It was hidden with the pointer at the edge, which has to leave that once before the sidebar comes.
    waits: bool,
    /// How wide the window is, which says whether the sidebar has room beside the page.
    window: f32,
}

impl Default for Reveal {
    fn default() -> Self {
        Self {
            timer: TooltipState::new(REST, GRACE),
            width: None,
            is_resized: false,
            waits: false,
            window: f32::INFINITY,
        }
    }
}

pub static REVEAL: Slot<Reveal> = Slot::new();

pub fn is_out(app: &App) -> bool {
    app[&REVEAL].timer.is_open()
}

pub fn width(app: &App) -> f32 {
    app[&REVEAL].width.unwrap_or(app[&STORE].sidebar_width())
}

/// Has the sidebar know how wide the window is.
pub fn measured(window: El) -> El {
    window.on_layout(|app: &mut App, [_, _, width, _]| app[&REVEAL].window = width)
}

fn is_open(app: &App) -> bool {
    app[&STORE].sidebar_open(app[&REVEAL].window)
}

pub fn resize(app: &mut App, width: f32) {
    match is_open(app) {
        true => app[&STORE].set_sidebar_width(width),
        false => app[&REVEAL].width = Some(width),
    }
}

pub fn hold(app: &mut App, is_resized: bool) {
    app[&REVEAL].is_resized = is_resized;
}

/// Shows the sidebar beside the page, as wide as it was over it, or hides it.
pub fn toggle(app: &mut App, tx: &mut Tx) {
    let window = app[&REVEAL].window;
    let next = Reveal {
        waits: tx.is_hovered(EDGE),
        window,
        ..Reveal::default()
    };
    let over = std::mem::replace(&mut app[&REVEAL], next);
    let store = &mut app[&STORE];
    if let Some(width) = over.width {
        store.set_sidebar_width(width);
    }
    store.toggle_sidebar(window);
    tx.animated();
}

/// The strip at the window's edge where the pointer rests.
pub fn edge() -> El {
    heard(el().key(EDGE).absolute(0., 0.).w(PANE_GAP).h_full().paint_order(1))
}

/// Has the sidebar follow the pointer as it comes to this and leaves it.
pub fn heard(part: El) -> El {
    part.on_hover_change(|app: &mut App, _: bool, tx: &mut Tx| {
        let now = tx.clock();
        follow(app, now, tx);
    })
}

pub fn follow(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    if is_open(app) {
        return false;
    }
    if app[&REVEAL].waits && !tx.is_hovered(EDGE) {
        app[&REVEAL].waits = false;
    }
    let mut timer = app[&REVEAL].timer;
    let pointer = match is_wanted(app, tx) {
        true => TooltipEvent::TriggerEnter { now },
        false => TooltipEvent::TriggerLeave { now },
    };
    for event in [pointer, TooltipEvent::Tick { now }] {
        for effect in timer.step(event) {
            match effect {
                TooltipEffect::WakeAt(due) => tx.wake_at_key(WAKE, due),
                TooltipEffect::Opened | TooltipEffect::Closed => tx.animated(),
            }
        }
    }
    let is_new = timer != app[&REVEAL].timer;
    if is_new {
        app[&REVEAL].timer = timer;
    }
    is_new
}

fn is_wanted(app: &App, tx: &Tx) -> bool {
    let is_out = is_out(app);
    // The row that is dragged has the pointer, wherever that is.
    if let Some(drag) = tx.active_app_drag() {
        let reach = if is_out { PANE_GAP + width(app) } else { PANE_GAP };
        return drag.pointer().is_some_and(|[x, _]| x < reach);
    }
    let is_held = || {
        is_on_sidebar(tx)
            || app[&REVEAL].is_resized
            || vibest_feature_sidebar::is_held(app)
            || vibest_feature_panes::has_row_menu(app)
    };
    (tx.is_hovered(EDGE) && !app[&REVEAL].waits) || (is_out && is_held())
}
