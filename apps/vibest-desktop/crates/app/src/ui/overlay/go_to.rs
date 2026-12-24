//! Go to…: a project, a session or a terminal, found by its name; and what there can be more of. It opens on where the
//! person is, and lists the sessions that need them first.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::h_flex;
use gpui_kit::{Action, AnyElement, App, Entity, InteractiveElement, IntoElement, ParentElement, Styled, Window, div};
use vibest_state::focus::waits_for_you;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, shown_status, status_label_of};
use vibest_state::project_tabs::{TabEntry, session_tab_key};
use vibest_state::split_layout::terminal_of;

use super::Opens;
use super::list::{Row, choose};
use crate::icons::{Tile, program};
use crate::keys::{AddProject, NewSession, NewTerminal, OpenGoTo};
use crate::store::{Page, Store};
use crate::style::{CHROME_ICON, INLINE_GAP, META, palette, scaled};
use crate::terminals;
use crate::ui::parts::{color, harness_tile, icon, id, status_word, tile, tone};

pub const OPEN: Opens = Some(open);

const TILE: f32 = 18.;

/// The project or the machine a row is of, at its end.
fn place(name: &str, cx: &App) -> AnyElement {
    div()
        .flex_none()
        .text_size(scaled(META))
        .text_color(color(palette(cx).dim))
        .child(name.to_string())
        .into_any_element()
}

/// What needs the person comes first, then what works.
fn rank(status: AgentStatus) -> u8 {
    match status {
        status if waits_for_you(status) => 0,
        AgentStatus::Done => 1,
        AgentStatus::Working => 2,
        _ => 3,
    }
}

fn project_row(store: &Entity<Store>, group: &ProjectGroup, here: bool) -> Row {
    let mark = {
        let (store, group) = (store.clone(), group.clone());
        move |_: &mut Window, cx: &mut App| Some(tile(&group, store.read(cx), TILE).into_any_element())
    };
    let (machine, key) = (group.machine.clone(), group.key.clone());
    let words = machine.clone().unwrap_or_default();
    let end = move |_: &mut Window, cx: &mut App| Some(place(machine.as_deref()?, cx));
    let store = store.clone();
    let pick = move |_: &mut Window, cx: &mut App| {
        store.update(cx, |store, cx| store.open(Page::Project(key.clone()), cx));
    };
    Row::new(&group.label, mark, end, pick).words(words).here(here)
}

/// Lets Ctrl-D close the tab of a row.
fn closes(row: Row, store: &Entity<Store>, project: &str, tab: &TabEntry) -> Row {
    if !tab.closable() {
        return row;
    }
    let (store, project, tab) = (store.clone(), project.to_string(), tab.key());
    row.on_close(move |window, cx| terminals::close(&store, &project, std::slice::from_ref(&tab), window, cx))
}

fn open(store: Entity<Store>, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let here = shown.group().map(|group| group.key.as_str());
    let tab = shown.tab().map(TabEntry::key);
    let live = shown.terminals().map(|core| core.in_projects(shown.groups()));
    let live = live.unwrap_or_default();
    let (mut projects, mut sessions, mut terminals) = (vec![], vec![], vec![]);
    for group in shown.groups() {
        let is_here = here == Some(group.key.as_str());
        projects.push(project_row(&store, group, is_here && tab.is_none()));
        let tabs = shown.tabs(&group.key);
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
            let (project, key) = (group.full_name(), session.key());
            let words = format!("{project} {}", status_label_of(status).unwrap_or_default());
            let end = move |_: &mut Window, cx: &mut App| {
                let end = h_flex()
                    .id(id(format!("status-{key}")))
                    .flex_none()
                    .gap(scaled(INLINE_GAP));
                let end = end.children(status_word(status, cx)).child(place(&project, cx));
                Some(end.test_support().into_any_element())
            };
            let (at, on) = (session.environment_id().to_string(), session.id().to_string());
            let own = session_tab_key(&at, &on);
            let pick = {
                let store = store.clone();
                move |_: &mut Window, cx: &mut App| store.update(cx, |store, cx| store.open_session(&at, &on, cx))
            };
            let row = Row::new(&session.session.title, mark, end, pick).words(words);
            let row = row.here(is_here && tab.as_deref() == Some(own.as_str()));
            let row = match tabs.iter().find(|tab| tab.key() == own) {
                Some(tab) => closes(row, &store, &group.key, tab),
                None => row,
            };
            sessions.push((rank(status), row));
        }
        let layouts = tabs.iter().map(|tab| (tab, shown.splits().of(&tab.key())));
        let panes = layouts.flat_map(|(tab, layout)| {
            let panes = layout.panes().into_iter().map(|(pane, _)| pane.to_string());
            let focused = layout.focused().to_string();
            panes.map(move |pane| (tab, focused == pane, pane)).collect::<Vec<_>>()
        });
        for (in_tab, is_focused, pane) in panes {
            let Some(address) = terminal_of(&pane) else { continue };
            // The first pane of a tab has the tab's name.
            let of_pane = || Some(live.iter().find(|terminal| terminal.key() == pane)?.entry());
            let opens_tab = in_tab.key() == pane;
            let Some(entry) = opens_tab.then(|| in_tab.clone()).or_else(of_pane) else {
                continue;
            };
            let argv = shown.terminals().and_then(|terminals| terminals.argv(address));
            let (app, key) = (program(argv.unwrap_or_default()), entry.key());
            let mark = move |_: &mut Window, cx: &mut App| {
                let tile = Tile {
                    app,
                    size: TILE,
                    badge: None,
                    ring: color(palette(cx).popover),
                };
                Some(div().id(id(key.clone())).child(tile).into_any_element())
            };
            let project = group.full_name();
            let words = project.clone();
            let end = move |_: &mut Window, cx: &mut App| Some(place(&project, cx));
            let pick = {
                let (store, project, key) = (store.clone(), group.key.clone(), entry.key());
                move |_: &mut Window, cx: &mut App| {
                    store.update(cx, |store, cx| store.open_terminal(&project, &key, cx));
                }
            };
            let row = Row::new(entry.label(), mark, end, pick).words(words);
            let row = row.here(is_here && is_focused && tab.as_deref() == Some(in_tab.key().as_str()));
            terminals.push(match opens_tab {
                true => closes(row, &store, &group.key, &entry),
                false => row,
            });
        }
    }
    sessions.sort_by_key(|(rank, _)| *rank);
    let sessions = sessions.into_iter().map(|(_, row)| row).collect();
    let more = [
        more("New session…", "square-pen", NewSession, window, cx),
        more("New terminal", "terminal", NewTerminal, window, cx),
        more("Add project…", "plus", AddProject, window, cx),
    ];
    let sections = vec![
        ("Projects".into(), projects),
        ("Sessions".into(), sessions),
        ("Terminals".into(), terminals),
        ("New".into(), more.into_iter().flatten().collect()),
    ];
    let placeholder = "Go to a project, a session or a terminal; ⌃D closes its tab";
    choose(OpenGoTo, placeholder, sections, window, cx);
}

/// A row that runs a command, while the window can.
fn more(label: &str, glyph: &'static str, action: impl Action, window: &Window, cx: &App) -> Option<Row> {
    let mark = move |_: &mut Window, cx: &mut App| {
        let mark = icon(glyph, CHROME_ICON).text_color(color(palette(cx).muted));
        Some(mark.into_any_element())
    };
    let runs = window.is_action_available(&action, cx);
    let run = move |window: &mut Window, cx: &mut App| window.dispatch_action(action.boxed_clone(), cx);
    runs.then(|| Row::new(label, mark, |_, _| None, run))
}
