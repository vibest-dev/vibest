//! Moving a pane or a whole item in the middle.
use crate::{PANES, contents, focus, peek};
use rune::{Cx, El, Tx, el};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_state::splits::Item;
use vibest_ui::split::{Moved, Offer, takes};
use vibest_ui::style::SPACING_1_5;
use vibest_ui::theme::Palette;

/// The terminal itself adds another four points around the text.
pub const TERMINAL_INSET: f32 = SPACING_1_5;

/// How the project in use is arranged, when it has more than one pane.
pub fn layout(app: &App) -> Option<SplitLayout<RowId>> {
    app[&STORE].shown_layout().filter(SplitLayout::is_split)
}

/// Rearranges the project in use, and gives the keyboard to the pane that has it then.
pub fn arrange(app: &mut App, tx: &mut Tx, change: impl FnOnce(&mut SplitLayout<RowId>)) {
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

/// Lets one pane fill the project in use, or shows them all again.
pub fn zoom(app: &mut App, pane: &RowId, tx: &mut Tx) {
    arrange(app, tx, |shown| shown.toggle_zoom(pane));
}

pub fn terminal(app: &App, cx: &mut Cx<App>, pane: &RowId, size: (f32, f32)) -> El {
    let body = (peek::pane(app).as_ref() != Some(pane)).then(|| contents(app, cx, pane, size));
    let selected = pane.clone();
    el().key(format!("pane-{pane}")).children(body).on_focus_within_change(
        move |app: &mut App, within: bool, _: &mut Tx| {
            if within && app[&STORE].shown_key().as_ref() != Some(&selected) {
                app[&STORE].focus_terminal(&selected);
            }
        },
    )
}

fn source(app: &App, moved: &Moved) -> Option<Item> {
    Some(match moved {
        Moved::Project(project) => Item::Row(app[&STORE].free_row(project)?),
        Moved::Pane(row) => Item::Row(row.clone()),
        Moved::Item(item) => item.clone(),
    })
}

pub fn target(app: &App, frame: El, name: &str, leaf: Option<&RowId>, window: (f32, f32), p: &Palette) -> El {
    let over = leaf.cloned();
    let onto = over.clone();
    takes(
        app,
        frame,
        name,
        p,
        move |app, moved: &Moved, at| {
            let store = &app[&STORE];
            let incoming = source(app, moved)?;
            let Some(target) = over.as_ref() else {
                return Some(Offer {
                    side: None,
                    words: "Open here".into(),
                    landing: None,
                });
            };
            if incoming == store.item_of(target) || matches!(moved,Moved::Pane(row) if row==target) {
                return None;
            }
            let side = Side::middle((at.x, at.y), (at.w, at.h), store.active_split().is_some());
            let bounds = store.landing(&incoming, target, side, window, 100.)?;
            let words = match (moved, side) {
                (Moved::Pane(_), Some(_)) => "Move here",
                (Moved::Pane(_), None) => "Change places",
                (Moved::Project(_), Some(_)) => "Open beside",
                (Moved::Project(_), None) => "Open instead",
                (Moved::Item(_), Some(_)) => "Open here",
                (Moved::Item(_), None) => "Show here",
            };
            let words = match (moved, &incoming) {
                (Moved::Project(_), Item::Row(row)) => format!("{words}: {}", store.terminal_at(row)?.1),
                _ => words.to_string(),
            };
            Some(Offer {
                side,
                words,
                landing: Some(bounds),
            })
        },
        move |app, moved, side, tx| {
            let Some(item) = source(app, moved) else { return };
            // A terminal that stays mounted must not reclaim focus before the incoming one is drawn.
            tx.blur();
            if let Some(row) = &onto {
                app[&STORE].put(item, row, side);
            } else {
                app[&STORE].show_item(item);
            }
            focus(app, tx);
        },
    )
}
