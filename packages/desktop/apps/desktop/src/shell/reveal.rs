//! The hidden sidebar over the page: it comes when the pointer rests at the window's left edge and goes when the pointer
//! has left it. Rune's timer of a tooltip counts both waits.

use std::cell::Cell;
use std::rc::Rc;

use rune::{El, PointerButton, PointerEvent, Tx, WakeKey, WindowPointerEvent, WindowPointerKind};
use rune_kit::headless::{TooltipEffect, TooltipEvent, TooltipState};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_ui::parts::is_on_sidebar;
use vibest_ui::split::Moved;
use vibest_ui::still;
use vibest_ui::style::PANE_GAP;

const WAKE: WakeKey = WakeKey::new(0x7669_6265_7369_6465);
/// How long the pointer rests at the edge before the sidebar comes, in seconds.
const REST: f64 = 0.15;
/// How long the sidebar stays after the pointer has left it.
const GRACE: f64 = 0.3;
/// How wide the strip at the window's left edge is where the pointer or a dragged row brings the sidebar out.
const EDGE_REACH: f32 = 20.;

struct Strip {
    /// Where the left-edge strip starts below the traffic lights.
    top: Cell<f32>,
    /// The window's zoom, which scales `WindowPointerEvent::pos`.
    zoom: Cell<f32>,
    /// A wheel turned inside the strip since `follow` last ran.
    wheeled: Cell<bool>,
}

impl Default for Strip {
    fn default() -> Self {
        Self {
            top: Cell::new(0.),
            zoom: Cell::new(1.),
            wheeled: Cell::new(false),
        }
    }
}

pub struct Reveal {
    timer: TooltipState,
    /// The width that a drag gave the sidebar over the page. The page has none of it until the sidebar is shown beside it.
    width: Option<f32>,
    /// Its divider is held, which the pointer can be far from past the widest it gets.
    is_resized: bool,
    /// The pointer is inside the left-edge strip and below the traffic lights.
    at_edge: bool,
    /// A mouse button went down or is held; keeps the sidebar from opening until the pointer moves freely again.
    is_pressed: bool,
    /// It was hidden with the pointer at the edge, or a wheel turned there; it has to leave once before the sidebar comes.
    waits: bool,
    strip: Rc<Strip>,
}

impl Default for Reveal {
    fn default() -> Self {
        Self {
            timer: TooltipState::new(REST, GRACE),
            width: None,
            is_resized: false,
            at_edge: false,
            is_pressed: false,
            waits: false,
            strip: Rc::default(),
        }
    }
}

pub static REVEAL: Slot<Reveal> = Slot::new();

fn in_strip(x: f32, y: f32, top: f32) -> bool {
    x < EDGE_REACH && y >= top
}

pub fn is_out(app: &App) -> bool {
    app[&REVEAL].timer.is_open()
}

pub fn width(app: &App) -> f32 {
    app[&REVEAL].width.unwrap_or(app[&STORE].sidebar_width())
}

pub fn resize(app: &mut App, width: f32) {
    match app[&STORE].sidebar_open() {
        true => app[&STORE].set_sidebar_width(width),
        false => app[&REVEAL].width = Some(width),
    }
}

pub fn hold(app: &mut App, is_resized: bool) {
    app[&REVEAL].is_resized = is_resized;
}

/// Shows the sidebar beside the page, as wide as it was over it, or hides it.
pub fn toggle(app: &mut App, tx: &mut Tx) {
    let at_edge = app[&REVEAL].at_edge;
    let strip = Rc::clone(&app[&REVEAL].strip);
    strip.wheeled.set(false);
    let next = Reveal {
        at_edge,
        waits: at_edge,
        strip,
        ..Reveal::default()
    };
    let over = std::mem::replace(&mut app[&REVEAL], next);
    let store = &mut app[&STORE];
    if let Some(width) = over.width {
        store.set_sidebar_width(width);
    }
    store.toggle_sidebar();
    tx.animated();
}

/// Hears wheel turns anywhere in the window so scrolling over the first column stops the sidebar from opening.
pub fn hear_wheel(window: rune::App<App>, app: &App) -> rune::App<App> {
    let strip = Rc::clone(&app[&REVEAL].strip);
    window.on_window_pointer(move |event: &WindowPointerEvent| {
        if event.kind() == WindowPointerKind::Scroll {
            let [x, y] = event.pos();
            let zoom = strip.zoom.get();
            if in_strip(x / zoom, y / zoom, strip.top.get()) {
                strip.wheeled.set(true);
            }
        }
    })
}

/// Watches the pointer over the window without taking clicks, wheels or hover from what lies inside.
pub fn watch(app: &App, shell: El, top: f32, zoom: f32) -> El {
    let strip = &app[&REVEAL].strip;
    strip.top.set(top);
    strip.zoom.set(zoom);
    let inside = move |event: PointerEvent| in_strip(event.window_x, event.window_y, top);
    shell
        .on_pointer_move_local(move |app: &mut App, event: PointerEvent, tx: &mut Tx| {
            still::moved(app, tx);
            update_pointer(app, inside(event), event.pressing, tx);
        })
        .on_any_press(
            move |app: &mut App, _: PointerButton, event: PointerEvent, tx: &mut Tx| {
                update_pointer(app, inside(event), true, tx);
            },
        )
        .on_hover_change(|app: &mut App, inside: bool, tx: &mut Tx| {
            if !inside {
                let is_pressed = app[&REVEAL].is_pressed;
                update_pointer(app, false, is_pressed, tx);
            } else if is_out(app) {
                let now = tx.clock();
                follow(app, now, tx);
                if is_out(app) {
                    tx.live_only();
                }
            } else {
                tx.live_only();
            }
        })
}

/// Has the sidebar follow the pointer as it comes to this and leaves it.
pub fn heard(part: El) -> El {
    part.on_hover_change(|app: &mut App, _: bool, tx: &mut Tx| {
        let now = tx.clock();
        follow(app, now, tx);
    })
}

fn update_pointer(app: &mut App, at_edge: bool, is_pressed: bool, tx: &mut Tx) {
    let reveal = &app[&REVEAL];
    let was_open = reveal.timer.is_open();
    if reveal.at_edge == at_edge
        && reveal.is_pressed == is_pressed
        && !reveal.strip.wheeled.get()
        && !tx.is_app_dragging()
    {
        tx.live_only();
        return;
    }
    if reveal.at_edge != at_edge || reveal.is_pressed != is_pressed {
        let reveal = &mut app[&REVEAL];
        reveal.at_edge = at_edge;
        reveal.is_pressed = is_pressed;
    }
    let now = tx.clock();
    follow(app, now, tx);
    if app[&REVEAL].timer.is_open() == was_open {
        tx.live_only();
    }
}

pub fn follow(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    if app[&STORE].sidebar_open() {
        app[&REVEAL].strip.wheeled.set(false);
        return false;
    }
    if app[&REVEAL].strip.wheeled.replace(false) && !is_out(app) && app[&REVEAL].at_edge && !app[&REVEAL].waits {
        app[&REVEAL].waits = true;
    }
    if app[&REVEAL].waits && !app[&REVEAL].at_edge {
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
    // The row, pane or project that is dragged has the pointer, wherever that is.
    if let Some(drag) = tx.active_app_drag() {
        if !drag.payload().is::<Moved>() {
            return false;
        }
        let top = app[&REVEAL].strip.top.get();
        return drag.pointer().is_some_and(|[x, y]| match is_out {
            true => x < PANE_GAP + width(app),
            false => in_strip(x, y, top),
        });
    }
    let reveal = &app[&REVEAL];
    if is_out {
        return reveal.at_edge
            || is_on_sidebar(tx)
            || reveal.is_resized
            || vibest_feature_sidebar::is_held(app)
            || vibest_feature_panes::has_row_menu(app);
    }
    reveal.at_edge && !reveal.waits && !reveal.is_pressed
}
