//! Moving a tab or its whole panel, and the terminal under the row.
use crate::{contents, focus, peek, projects};
use rune::{Cx, El, Tx, el};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::places::Moved as Part;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_ui::split::takes;
use vibest_ui::style::SPACING_1_5;
use vibest_ui::theme::Palette;

pub struct Moved {
    pub project: ProjectKey,
    pub part: Part<TabEntry>,
}
/// The terminal itself adds another four points around the text.
pub const TERMINAL_INSET: f32 = SPACING_1_5;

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

pub fn target(app: &App, frame: El, project: &ProjectKey, id: &str, p: &Palette) -> El {
    let (project, over, onto) = (project.clone(), id.to_string(), id.to_string());
    let owner = project.clone();
    takes(
        app,
        frame,
        &format!("terminal-panel-{project}-{id}"),
        p,
        move |app, moved: &Moved, side| {
            if project != moved.project {
                return (side.is_some() && matches!(moved.part, Part::Tab(_))).then_some("Open project beside");
            }
            let layout = app[&STORE].terminal_layout(&project)?;
            if let (Part::Tab(tab), None) = (&moved.part, side) {
                return (layout.places[&over].current() != Some(tab)).then_some("Show here");
            }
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
            if owner != moved.project
                && let Part::Tab(tab) = &moved.part
            {
                app[&STORE].put_project(&moved.project, &owner, side);
                app[&STORE].select_tab(&moved.project, &tab.key());
            } else {
                app[&STORE].drop_terminal(&moved.project, &moved.part, &onto, side);
            }
            focus(app, tx);
        },
    )
}
