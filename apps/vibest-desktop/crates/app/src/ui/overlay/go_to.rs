//! Go to…: a project, a session or a terminal, found by its name.

use gpui_kit::component::IndexPath;
use gpui_kit::component::command::{CommandGroup, CommandItem};
use gpui_kit::{
    AnyElement, App, Entity, InteractiveElement, IntoElement, ParentElement, SharedString, Styled, Window, div,
};
use vibest_state::model::{shown_status, status_label_of};
use vibest_state::project_tabs::TabEntry;

use super::Opens;
use super::palette::{choose, row};
use crate::icons::{Tile, program};
use crate::store::{Page, Store};
use crate::style::{META, palette, scaled};
use crate::ui::parts::{color, harness_tile, id, tile, tone};

pub const OPEN: Opens = Some(open);

const TILE: f32 = 18.;

enum Place {
    Project(String),
    Session { environment_id: String, session_id: String },
    Terminal { project: String, tab: String },
}

/// A row that says at its end which project it is of, or on which machine a project is, and is found by that too.
fn row_in(
    place: &str,
    name: &str,
    before: impl Fn(&mut Window, &mut App) -> Option<AnyElement> + 'static,
) -> CommandItem {
    let place = SharedString::from(place.to_string());
    let end = place.clone();
    row(name, before, move |_, cx| {
        let place = div()
            .flex_none()
            .text_size(scaled(META))
            .text_color(color(palette(cx).dim))
            .child(end.clone());
        Some(place.into_any_element())
    })
    .keywords([place])
}

fn open(store: Entity<Store>, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let (mut projects, mut sessions, mut terminals) = (vec![], vec![], vec![]);
    for group in shown.groups() {
        let (name, favicon) = (group.name.clone(), shown.favicon(group).map(ToOwned::to_owned));
        let mark = move |_: &mut Window, _: &mut App| Some(tile(&name, favicon.as_deref(), TILE).into_any_element());
        let project = match &group.machine {
            Some(machine) => row_in(machine, &group.label, mark),
            None => row(&group.label, mark, |_, _| None),
        };
        projects.push((Place::Project(group.key.clone()), project));
        for session in &group.sessions {
            let (harness, status) = (session.session.harness.clone(), shown_status(session));
            let key = session.key();
            let mark = move |_: &mut Window, cx: &mut App| {
                let badge = status_label_of(status).map(|_| tone(status, cx));
                let ring = color(palette(cx).popover);
                // Typing puts other sessions in a row, and the tile must not take them for this one.
                let tile = div()
                    .id(id(key.clone()))
                    .child(harness_tile(&harness, TILE, badge, ring));
                Some(tile.into_any_element())
            };
            let place = Place::Session {
                environment_id: session.environment_id().into(),
                session_id: session.id().into(),
            };
            sessions.push((place, row_in(&group.full_name(), &session.session.title, mark)));
        }
        for tab in shown.tabs(&group.key) {
            if let TabEntry::Terminal { terminal_id, .. } = tab {
                let argv = shown.terminals().and_then(|terminals| terminals.argv(terminal_id));
                let (app, key) = (program(argv.unwrap_or_default()), tab.key());
                let mark = move |_: &mut Window, cx: &mut App| {
                    let tile = Tile {
                        app,
                        size: TILE,
                        badge: None,
                        ring: color(palette(cx).popover),
                    };
                    Some(div().id(id(key.clone())).child(tile).into_any_element())
                };
                let place = Place::Terminal {
                    project: group.key.clone(),
                    tab: tab.key(),
                };
                terminals.push((place, row_in(&group.full_name(), tab.label(), mark)));
            }
        }
    }
    let mut places = vec![];
    let groups = [("Projects", projects), ("Sessions", sessions), ("Terminals", terminals)];
    let groups = groups.map(|(label, rows)| {
        let (listed, rows): (Vec<Place>, Vec<CommandItem>) = rows.into_iter().unzip();
        places.push(listed);
        CommandGroup::new().label(label).items(rows)
    });
    let go = move |at: IndexPath, _: &mut Window, cx: &mut App| {
        store.update(cx, |store, cx| match &places[at.section][at.row] {
            Place::Project(key) => store.open(Page::Project(key.clone()), cx),
            Place::Session {
                environment_id,
                session_id,
            } => store.open_session(environment_id, session_id, cx),
            Place::Terminal { project, tab } => store.open_terminal(project, tab, cx),
        });
    };
    choose(
        "Go to a project, a session or a terminal",
        groups.into(),
        go,
        window,
        cx,
    );
}
