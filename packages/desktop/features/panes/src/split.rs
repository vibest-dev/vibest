//! Moving a pane or a whole item in the middle.
use crate::{PANES, around, contents, focus, peek};
use rune::{Cx, El, PointerEvent, Tx, el};
use vibest_client::store::STORE;
use vibest_client::store::drops::{Landing, Spot};
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_state::splits::Item;
use vibest_ui::split::{Moved, Over, lands};
use vibest_ui::style::SPACING_1_5;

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
    let is_here = peek::pane(app).as_ref() != Some(pane);
    let around = is_here.then(|| around(app, pane, (TERMINAL_INSET, 0.0))).flatten();
    let body = is_here.then(|| contents(app, cx, pane, size));
    let selected = pane.clone();
    let shown = el().key(format!("pane-{pane}")).children(around).children(body);
    shown.on_focus_within_change(move |app: &mut App, within: bool, _: &mut Tx| {
        if within && app[&STORE].shown_key().as_ref() != Some(&selected) {
            app[&STORE].focus_terminal(&selected);
        }
    })
}

fn words(app: &App, moved: &Moved, landing: &Landing) -> String {
    let Landing::Pane { item, side, .. } = landing else {
        return "Open here".into();
    };
    let words = match (moved, side) {
        (Moved::Pane(_), Some(_)) => "Move here",
        (Moved::Pane(_), None) => "Change places",
        (Moved::Project(_), Some(_)) => "Open beside",
        (Moved::Project(_), None) => "Open instead",
        (Moved::Item(_), Some(_)) => "Open here",
        (Moved::Item(_), None) => "Show here",
    };
    let brought = match (moved, item) {
        (Moved::Project(_), Item::Row(row)) => app[&STORE].terminal_at(row),
        _ => None,
    };
    match brought {
        Some((_, name)) => format!("{words}: {name}"),
        None => words.into(),
    }
}

/// Lets this pane take what is dragged. It shows this row or the start page over it.
pub fn target(frame: El, row: Option<&RowId>, window: (f32, f32)) -> El {
    let row = row.cloned();
    let landing = move |app: &App, moved: &Moved, at: PointerEvent| {
        let spot = Spot::Pane {
            row: row.as_ref(),
            at: (at.x, at.y),
            size: (at.w, at.h),
        };
        app[&STORE].landing_of(moved, &spot, window)
    };
    let dropped = landing.clone();
    lands(
        frame,
        move |app, moved, at| {
            let landing = landing(app, moved, at);
            let area = match &landing {
                Landing::Refused => return Over::Refused(at.window_x, at.window_y),
                Landing::Pane { area, .. } | Landing::Shown { area, .. } => *area,
                _ => return Over::Nothing,
            };
            Over::Landing(area, words(app, moved, &landing))
        },
        move |app, moved, at, tx| {
            let landing = dropped(app, moved, at);
            if matches!(landing, Landing::Pane { .. } | Landing::Shown { .. }) {
                // A terminal that stays mounted must not reclaim focus before the incoming one is drawn.
                tx.blur();
                app[&STORE].land(landing);
                focus(app, tx);
            }
        },
    )
}
