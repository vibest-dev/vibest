//! From features/panes/src/split.rs, whose terminals this was; changed: Rune's drag of a payload, for anything that is split.
//!
//! What is split by dragging, the same for the terminals of a tab, the projects of the window and the places of its right
//! side. Something [`movable`] is dropped on something that [`takes`] it: on a side of it, whose half is shaded until then,
//! or in its middle. The rules and the tree are `vibest_state::split_layout`'s.

use std::any::Any;
use std::rc::Rc;

use rune::{Cursor, Drag, El, PayloadHover, PayloadHoverPhase, Phase, PointerEvent, Tx, col, el, row, text};
use vibest_kernel::{App, Slot};
use vibest_state::split_layout::{Area, Axis, Divider, Side};

use crate::style::{
    BADGE_HEIGHT, BADGE_PADDING, BADGE_ROUNDED, BADGE_TYPOGRAPHY, PANE_FRAME, PANE_HANDLE, PANE_ROUNDED, RADIUS_MD,
};
use crate::theme::Palette;

/// A press that moves less than this is a click.
const STILL: f32 = 4.0;
/// How strong the shade is over what takes a drop.
const SHADE: f32 = 0.1;
/// Where the words on the shade begin: above its middle, where the name beside the pointer would cover them.
const WORDS_TOP: f32 = 24.0;

/// Where what is dragged now goes when it is dropped.
#[derive(Clone, PartialEq)]
pub enum Over {
    /// It stays where it is, and nothing is said.
    Nothing,
    Refused(f32, f32),
    TakeOut(f32, f32),
    /// Above or below the line of the sidebar with this key.
    Insert(String, bool),
    /// Side by side with what the line with this key stands for, and where the pointer is.
    Join(String, f32, f32),
    /// This part of the window.
    Landing([f32; 4], String),
    Offered {
        /// The key of what takes it.
        on: String,
        side: Option<Side>,
        /// What the drop does.
        words: String,
        size: (f32, f32),
    },
}

pub(crate) static OVER: Slot<Option<Over>> = Slot::new();

/// Only a pane header moves a single member out of a joined item.
pub enum Moved {
    Project(vibest_state::identity::ProjectKey),
    Item(vibest_state::splits::Item),
    Pane(vibest_state::identity::RowId),
}

/// Lets the person drag this to another place, with these words beside the pointer. A click stays a click, and Escape ends
/// the drag without a change.
pub fn movable<T: Any + Send + Sync>(source: El, moved: T, words: &str) -> El {
    source
        .drag_threshold(STILL)
        .drag_preview_label(words)
        .drag_payload(moved)
}

pub struct Offer {
    pub side: Option<Side>,
    pub words: String,
}

/// Gives an element this key and lets `T` be dropped on a side of it, or with None in its middle. `offers` says in a word
/// or two what the drop would do. Where it does nothing that is None, and then nothing is shaded and `drop` is not called.
pub fn takes<T: Any + Send + Sync>(
    app: &App,
    target: El,
    key: &str,
    p: &Palette,
    offers: impl Fn(&App, &T, PointerEvent) -> Option<Offer> + 'static,
    drop: impl Fn(&mut App, &T, Option<Side>, &mut Tx) + 'static,
) -> El {
    let offers = Rc::new(offers);
    let (offered, on) = (offers.clone(), key.to_string());
    let shade = match &app[&OVER] {
        Some(Over::Offered { on, side, words, size }) if on == key => Some(shade(*side, words, *size, p)),
        _ => None,
    };
    target
        .key(key)
        .children(shade)
        .on_payload_hover(move |app: &mut App, hover: &PayloadHover, tx: &mut Tx| {
            let over = hover.point().zip(hover.downcast_ref::<T>()).and_then(|(at, moved)| {
                let Offer { side, words } = offered(app, moved, at)?;
                Some(Over::Offered {
                    on: on.clone(),
                    side,
                    words,
                    size: (at.w, at.h),
                })
            });
            feedback(app, hover, over.or_else(|| refused(hover)), tx);
        })
        .on_payload_drop_as(move |app: &mut App, moved: &T, at: PointerEvent, tx: &mut Tx| {
            if let Some(Offer { side, .. }) = offers(app, moved, at) {
                drop(app, moved, side, tx);
            }
        })
}

/// Lets a row, a project or a pane be dropped here. `over` says what is seen meanwhile, and `drop` does it.
pub fn lands(
    target: El,
    over: impl Fn(&App, &Moved, PointerEvent) -> Over + 'static,
    drop: impl Fn(&mut App, &Moved, PointerEvent, &mut Tx) + 'static,
) -> El {
    target
        .on_payload_hover(move |app: &mut App, hover: &PayloadHover, tx: &mut Tx| {
            let moved = hover.point().zip(hover.downcast_ref::<Moved>());
            let over = moved.map(|(at, moved)| over(app, moved, at));
            feedback(app, hover, over, tx);
        })
        .on_payload_drop_as(drop)
}

/// Shows on the line of the sidebar with this key what a drop does there.
pub fn mark(app: &App, line: El, key: &str, p: &Palette) -> El {
    let mark = match &app[&OVER] {
        Some(Over::Insert(on, after)) if on == key => el()
            .pin(Some(0.), (!after).then_some(0.), Some(0.), after.then_some(0.))
            .h(2.)
            .fill(p.primary),
        Some(Over::Join(on, ..)) if on == key => el()
            .pin(Some(0.), Some(0.), Some(0.), Some(0.))
            .radius(RADIUS_MD)
            .fill(p.foreground.alpha(SHADE))
            .border(1., p.primary),
        _ => return line,
    };
    line.child(mark.inert())
}

/// A drag that no child takes still gets an answer, including over gaps and the sidebar.
pub fn fallback(
    app: &App,
    window: El,
    width: f32,
    p: &Palette,
    take_out: impl Fn(&mut App, &vibest_state::identity::RowId) + 'static,
) -> El {
    let hint = match &app[&OVER] {
        Some(Over::Landing(bounds, words)) => Some(highlight(*bounds, words, p).inert()),
        Some(over @ (Over::Refused(x, y) | Over::TakeOut(x, y) | Over::Join(_, x, y))) => {
            let left = (x - 56.).clamp(0., (width - 120.).max(0.));
            let top = if *y < 40. { y + 36. } else { y - 40. };
            let (words, key) = match over {
                Over::TakeOut(..) => ("Take out", "take-out"),
                Over::Join(..) => ("Side by side", "side-by-side"),
                _ => ("Can't drop here", "cannot-drop"),
            };
            Some(badge(words, p).key(key).absolute(left, top))
        }
        _ => None,
    };
    window
        .children(hint)
        .on_payload_hover(|app: &mut App, hover, tx| {
            let offered = hover
                .point()
                .filter(|_| matches!(hover.downcast_ref::<Moved>(), Some(Moved::Pane(_))))
                .map(|at| Over::TakeOut(at.window_x, at.window_y));
            feedback(app, hover, offered.or_else(|| refused(hover)), tx);
        })
        .on_payload_drop(move |app: &mut App, payload, _, _| {
            if let Some(Moved::Pane(row)) = payload.downcast_ref::<Moved>() {
                take_out(app, row);
            }
        })
}

fn refused(hover: &PayloadHover) -> Option<Over> {
    hover.point().map(|at| Over::Refused(at.window_x, at.window_y))
}

fn feedback(app: &mut App, hover: &PayloadHover, over: Option<Over>, tx: &mut Tx) {
    if app[&OVER] != over {
        let refused = matches!(over, Some(Over::Refused(..)));
        if refused != matches!(app[&OVER], Some(Over::Refused(..))) {
            tx.set_cursor(refused.then_some(Cursor::NotAllowed));
        }
        app[&OVER] = over;
    } else if hover.phase() == PayloadHoverPhase::Over {
        // Never for a leave or an enter: both come in one event, and the other may have changed what is seen.
        tx.live_only();
    }
}

fn badge(words: &str, p: &Palette) -> El {
    row()
        .h(BADGE_HEIGHT)
        .px(BADGE_PADDING)
        .center_y()
        .radius(BADGE_ROUNDED)
        .fill(p.primary)
        .child(text(words).font(BADGE_TYPOGRAPHY).color(p.primary_foreground))
}

/// Covers what a drop gets of the element it is over: the half on that side, or all of it.
pub(crate) fn shade(side: Option<Side>, words: &str, (width, height): (f32, f32), p: &Palette) -> El {
    let area = side.map_or(Area::TAB, |side| Area::TAB.half(side));
    let (x, y, wide, tall) = place(area, (width, height));
    highlight([x, y, wide, tall], words, p)
}

fn highlight([x, y, wide, tall]: [f32; 4], words: &str, p: &Palette) -> El {
    let label = badge(words, p);
    col()
        .key("drop")
        .label(words)
        .absolute(x, y)
        .size(wide, tall)
        .items_center()
        .pt(WORDS_TOP)
        .radius(PANE_ROUNDED)
        .fill(p.foreground.alpha(SHADE))
        .border(1.0, p.muted_foreground)
        .child(label)
}

/// Split the room plus one gap, then take the trailing gap off each part.
pub fn place(area: Area, (width, height): (f32, f32)) -> (f32, f32, f32, f32) {
    let (width, height) = (width + PANE_FRAME, height + PANE_FRAME);
    (
        area.x * width,
        area.y * height,
        area.width * width - PANE_FRAME,
        area.height * height - PANE_FRAME,
    )
}

/// The gap between two parts of a split in a room of this size, which only the pointer shows. A drag of it calls `placed`
/// with the last two arguments of [`SplitLayout::place_divider`](vibest_state::split_layout::SplitLayout::place_divider).
/// `name` is the start of its key.
pub fn divider(
    name: &str,
    divider: Divider,
    (width, height): (f32, f32),
    placed: impl Fn(&mut App, &Divider, f32, f32) + 'static,
) -> El {
    let Divider { axis, split, at, .. } = divider;
    let way: String = divider
        .path
        .iter()
        .chain([&divider.after])
        .map(|at| format!("-{at}"))
        .collect();
    let (x, y, w, h) = place(split, (width, height));
    let (width, height) = (width + PANE_FRAME, height + PANE_FRAME);
    let (along, start) = match axis {
        Axis::Row => (width, (split.x + at * split.width) * width),
        Axis::Column => (height, (split.y + at * split.height) * height),
    };
    let from = start - (PANE_FRAME + PANE_HANDLE) / 2.;
    let edge = match axis {
        Axis::Row => el().absolute(from, y).size(PANE_HANDLE, h).cursor(Cursor::ResizeColumn),
        Axis::Column => el().absolute(x, from).size(w, PANE_HANDLE).cursor(Cursor::ResizeRow),
    };
    edge.key(format!("{name}{way}"))
        .on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
            if matches!(drag.phase, Phase::Down) {
                drag.data = start;
                return;
            }
            let moved = match axis {
                _ if drag.cancelled() => 0.0,
                Axis::Row => drag.dx,
                Axis::Column => drag.dy,
            };
            placed(app, &divider, (drag.data + moved) / along, along);
        })
}
