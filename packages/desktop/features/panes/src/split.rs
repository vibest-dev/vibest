//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/split.rs at 03220b032; changed: Rune's
//! elements, and the terminals themselves are the app's to open, draw and close (`crate::Terminals`).
//!
//! The terminals of the tab on screen, side by side when it is split: which of them has the keyboard, the dividers that
//! are dragged to give them other sizes, and what a drag of a tab or of the line over one does there.

use rune::{Cx, El, Tx, col, el};
use rune_kit::KitCx as _;
use vibest_client::settings::files::FILES;
use vibest_client::store::{Beside, STORE};
use vibest_kernel::App;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_ui::parts;
use vibest_ui::split::{divider, movable, place, takes};
use vibest_ui::style::{EDGE, GAP, ROW_HEIGHT};
use vibest_ui::theme::Palette;

use crate::pane_head::{self, Head};
use crate::{PANES, close, contents, focus, peek};

const ROOM: &str = "panes";

/// A tab that is dragged to another place, or one of its panes.
pub struct Moved {
    pub project: String,
    pub tab: String,
    pub pane: Option<String>,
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
    app[&STORE].arrange_panes(|shown| shown.resize(layout.focused(), side, by, along.max(1.0)));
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
            };
            let (chosen, renamed) = (pane.to_string(), pane.to_string());
            let line = pane_head::view(app, &head, &k)
                .press_on_down()
                .on_press(move |app: &mut App, tx: &mut Tx| arrange(app, tx, |layout| layout.focus(&chosen)))
                .on_double_press(move |app: &mut App| rename(app, Some(&renamed)))
                // Its buttons are in it, and the panes have their own ways for the keyboard.
                .role("group");
            let moved = Moved {
                project: group.key.clone(),
                tab: tab.key(),
                pane: Some(pane.into()),
            };
            match divided {
                true => movable(line, moved, app[&STORE].pane_title(&layout, pane)),
                false => line,
            }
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
            .absolute(x, y)
            .size(wide, tall)
            .hover_group()
            .on_focus_within_change(move |app: &mut App, is_within: bool, _: &mut Tx| {
                if is_within && self::layout(app).is_some_and(|layout| layout.focused() != chosen) {
                    app[&STORE].arrange_panes(|layout| layout.focus(&chosen));
                }
            });
        let whole = whole.children(head).child(contents);
        let (project, key, over) = (group.key.clone(), tab.key(), pane.to_string());
        let onto = (project.clone(), key.clone(), over.clone());
        parts.push(takes(
            app,
            whole,
            &format!("pane-{pane}"),
            &p,
            move |_, moved: &Moved, side| offered(moved, (&project, &key, &over), side),
            move |app, moved: &Moved, side, tx| put(app, moved, &onto, side, tx),
        ));
    }
    let dividers = divided.then(|| layout.dividers()).into_iter().flatten();
    parts.extend(dividers.map(|each| {
        divider("pane-edge", each, (width, height), |app, moved, to, along| {
            app[&STORE].arrange_panes(|layout| layout.place_divider(&moved.path, moved.after, to, along));
        })
    }));
    page(room.children(parts))
}

/// What a drop on this side of a pane does, or in its middle. A tab goes only to a side, and beside another tab.
fn offered(moved: &Moved, (project, tab, pane): (&str, &str, &str), side: Option<Side>) -> Option<&'static str> {
    let is_here = moved.tab == tab;
    match (&moved.pane, side) {
        _ if moved.project != project => None,
        (None, Some(_)) => (!is_here).then_some("Open here"),
        (None, None) => None,
        (Some(from), _) if !is_here || from == pane => None,
        (Some(_), Some(_)) => Some("Move here"),
        (Some(_), None) => Some("Change places"),
    }
}

/// Puts a tab or a pane on this side of another pane, or a pane in its place.
fn put(app: &mut App, moved: &Moved, (project, tab, onto): &(String, String, String), side: Option<Side>, tx: &mut Tx) {
    match (&moved.pane, side) {
        (Some(pane), Some(side)) => arrange(app, tx, |layout| layout.move_beside(pane, onto, side)),
        (Some(pane), None) => arrange(app, tx, |layout| layout.swap(pane, onto)),
        (None, Some(side)) => {
            let to = Beside {
                project: project.clone(),
                tab: tab.clone(),
                pane: onto.clone(),
                side,
            };
            app[&STORE].join_tab(&moved.tab, &to);
        }
        (None, None) => {}
    }
}
