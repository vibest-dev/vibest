//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/split.rs at 03220b032; changed: Rune's
//! elements, and the terminals themselves are the app's to open, draw and close (`crate::Terminals`).
//!
//! The terminals of the tab on screen, side by side when it is split: which of them has the keyboard, the dividers that
//! are dragged to give them other sizes, and the drag that moves one to another place in the tab.

use rune::{Cursor, Cx, Drag, El, Phase, Tx, col, el};
use rune_kit::KitCx as _;
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::split_layout::{Area, Axis, Divider, Side, SplitLayout};
use vibest_ui::parts;
use vibest_ui::style::{EDGE, GAP, RADIUS_SMALL, ROW_HEIGHT};
use vibest_ui::theme::Palette;

use crate::pane_head::{self, Head};
use crate::{PANES, close, contents, focus, peek};

const ROOM: &str = "panes";
/// A press that moves less than this is a click.
const STILL: f32 = 4.0;

/// A pane that is dragged, and where it goes when it is dropped now: to a side of another one, or in its place.
pub struct Dragged {
    pane: String,
    to: Option<(String, Option<Side>)>,
}

/// How the tab on screen is arranged, when it has more than one pane.
pub fn layout(app: &App) -> Option<SplitLayout> {
    app[&STORE].shown_layout().filter(SplitLayout::is_split)
}

/// Rearranges the tab on screen, and gives the keyboard to the pane that has it then.
pub fn arrange(app: &mut App, tx: &mut Tx, change: impl FnOnce(&mut SplitLayout)) {
    app[&STORE].arrange_panes(change);
    app[&STORE].set_in_panel(false);
    focus(app, tx);
}

/// Goes to the pane on that side, or with `swap` takes its place.
pub fn go(app: &mut App, side: Side, swap: bool, tx: &mut Tx) {
    let Some(layout) = layout(app) else { return };
    let pane = layout.focused();
    if let Some(other) = layout.neighbour(pane, side) {
        arrange(app, tx, |shown| match swap {
            true => shown.swap(pane, other),
            false => shown.focus(other),
        });
    }
}

/// Moves the divider nearest the pane with the keyboard to that side.
pub fn resize(app: &mut App, side: Side, by: f32) {
    let Some(layout) = layout(app) else { return };
    let (width, height) = app[&PANES].room;
    let along = match side {
        Side::Left | Side::Right => width,
        Side::Up | Side::Down => height,
    };
    app[&STORE].arrange_panes(|shown| shown.resize(layout.focused(), side, by / along.max(1.0)));
}

/// Lets one pane fill the tab on screen, or shows them all again.
pub fn zoom(app: &mut App, pane: &str, tx: &mut Tx) {
    arrange(app, tx, |shown| shown.toggle_zoom(pane));
}

/// Asks for the name of a pane of the tab on screen, the one with the keyboard when none is given.
pub fn rename(app: &mut App, pane: Option<&str>) {
    let renaming = app[&STORE].renaming_pane(pane);
    crate::rename(app, renaming);
}

/// Closes a pane of the tab on screen, the one with the keyboard when none is given.
pub fn close_pane(app: &mut App, pane: Option<&str>) {
    if pane.is_none() && crate::is_awaited(app) {
        return app[&STORE].close_awaited();
    }
    let closing = app[&STORE].close_pane(pane);
    close(app, closing);
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let room = el().key(ROOM).w_full().grow(1.0).shrink().min_h(0.0);
    // Half of the gap between two panes stands at every side of each.
    let page = |room: El| col().padding(EDGE - GAP / 2.0).child(room);
    let store = &app[&STORE];
    let Some((group, tab)) = store.group().zip(store.tab()) else {
        return page(room);
    };
    let Some([width, height]) = cx.layout_size(ROOM) else {
        return page(room);
    };
    let room = room.on_layout(|app: &mut App, [_, _, width, height]| {
        if app[&PANES].room != (width, height) {
            app[&PANES].room = (width, height);
        }
    });
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let layout = store.splits().of(&tab.key());
    let is_split = layout.is_split();
    let divided = is_split && layout.zoomed().is_none();
    let room = if divided { room.fill(p.canvas) } else { room };
    let dragged = app[&PANES].dragged.as_ref();
    let looked_into = peek::pane(app);
    let fade = app[&FILES].settings().pane_fade as f32;
    let mut parts = vec![];
    for (pane, area) in layout.shown() {
        let (x, y, wide, tall) = place(area, (width, height));
        let head = is_split.then(|| {
            let head = Head {
                group,
                tab,
                layout: &layout,
                pane,
                is_held: dragged.is_some_and(|dragged| dragged.pane == pane),
            };
            let moved = pane.to_string();
            let line = pane_head::view(app, &head, &k);
            line.on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
                let at = ((x + drag.x) / width, (y + drag.y) / height);
                drag_pane(app, &moved, at, drag, tx);
            })
        });
        let size = (wide, if is_split { tall - ROW_HEIGHT } else { tall });
        // The pointer goes through it.
        let faded = (fade > 0.0 && layout.focused() != pane).then(|| {
            let cover = el().absolute(0.0, 0.0).size(size.0, size.1);
            let cover = cover.fill(p.background.alpha(fade)).a11y_hidden();
            cover.key(format!("pane-faded-{pane}"))
        });
        // It stands in the look over the window while there is one into it.
        let is_here = looked_into.as_deref() != Some(pane);
        let contents = is_here.then(|| contents(app, cx, pane, size));
        let contents = el().size(size.0, size.1).children(contents).children(faded);
        let chosen = pane.to_string();
        let whole = if divided { parts::pane(&p) } else { col() };
        let whole = whole
            .key(format!("pane-{pane}"))
            .absolute(x, y)
            .size(wide, tall)
            .hover_group()
            .on_focus_within_change(move |app: &mut App, is_within: bool, _: &mut Tx| {
                if is_within && self::layout(app).is_some_and(|layout| layout.focused() != chosen) {
                    app[&STORE].arrange_panes(|layout| layout.focus(&chosen));
                }
            });
        parts.push(whole.children(head).child(contents));
    }
    let dividers = divided.then(|| layout.dividers()).into_iter().flatten();
    parts.extend(dividers.map(|each| divider(each, (width, height))));
    let to = dragged.and_then(|dragged| {
        let (to, side) = dragged.to.as_ref()?;
        let (_, area) = layout.panes().into_iter().find(|(pane, _)| pane == to)?;
        Some(side.map_or(area, |side| area.half(side)))
    });
    parts.extend(to.map(|area| {
        let (x, y, wide, tall) = place(area, (width, height));
        let there = el().key("pane-drop").absolute(x, y).size(wide, tall);
        there.radius(RADIUS_SMALL).fill(p.accent.alpha(0.18)).a11y_hidden()
    }));
    page(room.children(parts))
}

/// The place of a pane in the room, without its half of the gaps.
fn place(area: Area, (width, height): (f32, f32)) -> (f32, f32, f32, f32) {
    (
        area.x * width + GAP / 2.0,
        area.y * height + GAP / 2.0,
        area.width * width - GAP,
        area.height * height - GAP,
    )
}

/// The gap between two parts of a split, which only the pointer shows.
fn divider(divider: Divider, (width, height): (f32, f32)) -> El {
    let Divider {
        path,
        after,
        axis,
        split,
        at: share,
    } = divider;
    let name: String = path.iter().chain([&after]).map(|at| format!("-{at}")).collect();
    let (along, start) = match axis {
        Axis::Row => (width, (split.x + share * split.width) * width),
        Axis::Column => (height, (split.y + share * split.height) * height),
    };
    let edge = match axis {
        Axis::Row => el()
            .absolute(start - GAP / 2.0, split.y * height)
            .size(GAP, split.height * height)
            .cursor(Cursor::ResizeColumn),
        Axis::Column => el()
            .absolute(split.x * width, start - GAP / 2.0)
            .size(split.width * width, GAP)
            .cursor(Cursor::ResizeRow),
    };
    edge.key(format!("pane-edge{name}"))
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
            let to = (drag.data + moved) / along;
            app[&STORE].arrange_panes(|layout| layout.place_divider(&path, after, to, to));
        })
}

/// A press on the line over a pane gives the pane the keyboard, two of them ask for its name, and a drag moves it. `at`
/// is where the pointer is, as shares of the tab.
fn drag_pane(app: &mut App, pane: &str, at: (f32, f32), drag: &Drag, tx: &mut Tx) {
    match drag.phase {
        Phase::Down => arrange(app, tx, |layout| layout.focus(pane)),
        Phase::Move => {
            let is_still = app[&PANES].dragged.is_none() && drag.dx.hypot(drag.dy) < STILL;
            let Some(layout) = layout(app).filter(|layout| !is_still && layout.zoomed().is_none()) else {
                return;
            };
            let to = layout.target(pane, at.0, at.1);
            let to = to.map(|(to, side)| (to.to_string(), side));
            app[&PANES].dragged = Some(Dragged { pane: pane.into(), to });
        }
        Phase::Up => {
            let dragged = app[&PANES].dragged.take();
            if drag.cancelled() {
                return;
            }
            let Some(dragged) = dragged else {
                if drag.clicks == 2 {
                    rename(app, Some(pane));
                }
                return;
            };
            if let Some((to, side)) = dragged.to {
                arrange(app, tx, |layout| match side {
                    Some(side) => layout.move_beside(pane, &to, side),
                    None => layout.swap(pane, &to),
                });
            }
        }
    }
}
