//! Moving a tab or its whole panel, and the terminal under the row.
use crate::{contents, focus, peek, projects};
use rune::{Cx, El, Tx, el};
use rune_kit::KitCx as _;
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::places::Moved as Part;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_ui::split::takes;
use vibest_ui::style::EDGE;
use vibest_ui::theme::Palette;

pub struct Moved {
    pub project: String,
    pub part: Part<TabEntry>,
}
/// How the project in use is arranged, when it has more than one pane.
pub fn layout(app: &App) -> Option<SplitLayout> {
    app[&STORE].shown_layout().cloned().filter(SplitLayout::is_split)
}

/// Rearranges the project in use, and gives the keyboard to the pane that has it then.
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
    let Some((width, height)) = projects::room(app) else {
        return;
    };
    let along = match side {
        Side::Left | Side::Right => width,
        Side::Up | Side::Down => height,
    };
    app[&STORE].arrange_panes(|shown| shown.resize(layout.focused(), side, by, along.max(1.0)));
}

/// Lets one pane fill the project in use, or shows them all again.
pub fn zoom(app: &mut App, pane: &str, tx: &mut Tx) {
    arrange(app, tx, |shown| shown.toggle_zoom(pane));
}

pub fn terminal(app: &App, cx: &mut Cx<App>, pane: &str, size: (f32, f32), active: bool) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let fade = app[&FILES].settings().pane_fade as f32;
    let faded = (fade > 0. && !active).then(|| {
        el().absolute(EDGE, EDGE)
            .size(size.0, size.1)
            .fill(p.background.alpha(fade))
            .a11y_hidden()
            .key(format!("pane-faded-{pane}"))
    });
    let body = (peek::pane(app).as_deref() != Some(pane)).then(|| contents(app, cx, pane, size));
    let selected = pane.to_string();
    el().key(format!("of-tab-{pane}"))
        .children(body)
        .children(faded)
        .on_focus_within_change(move |app: &mut App, within: bool, _: &mut Tx| {
            if within && app[&STORE].shown_key().as_deref() != Some(&selected) {
                app[&STORE].focus_terminal(&selected);
            }
        })
}

pub fn target(app: &App, frame: El, project: &str, id: &str, pane: &str, p: &Palette) -> El {
    let own = project.to_owned();
    let (project, over, onto) = (project.to_string(), id.to_string(), id.to_string());
    takes(
        app,
        frame.accepts_payload(move |_: &App, payload| {
            payload
                .downcast_ref::<Moved>()
                .is_some_and(|moved| moved.project == own)
        }),
        &format!("pane-{pane}"),
        p,
        move |app, moved: &Moved, side| {
            let layout = app[&STORE].terminal_layout(&project)?;
            if !layout.accepts(&moved.part, &over, side) {
                return None;
            }
            Some(match (&moved.part, side) {
                (Part::Place(_), None) => "Change places",
                (Part::Place(_), _) => "Move here",
                (Part::Tab(_), _) => "Open here",
            })
        },
        move |app, moved, side, tx| {
            app[&STORE].drop_terminal(&moved.project, &moved.part, &onto, side);
            focus(app, tx);
        },
    )
}
