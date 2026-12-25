//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/tab_menu.rs at 03220b032; changed: Rune's menus,
//! and the sessions that stop are a job that a tick takes the answer of.
//!
//! What a right-click on a tab, on the line over a pane or on an agent's card offers, and stopping a session.

use rune::{Icon, Tx};
use rune_kit::{Kit, MenuEntry, MenuItem};
use vibest_api::Target;
use vibest_client::store::{Beside, STORE, Store, session_of};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::model::{Session, running_agents};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::Side;
use vibest_ui::dialog::confirm;
use vibest_ui::{icons, messages};

use crate::{PANES, close, new_menu, peek, split, tabs};

/// Sessions that are being stopped. The job ends with why some did not.
pub type Stopping = Job<Vec<String>>;

/// The menu of a session's or a terminal's tab.
pub fn entries(app: &App, project: &str, key: &str, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let row = store.tabs(project);
    let Some(tab) = row.iter().find(|tab| tab.key() == key) else {
        return vec![];
    };
    let pane = store.splits().of(key).focused().to_string();
    let of = (project.to_string(), key.to_string());
    let (renamed, put_away) = (of.clone(), of);
    let mut entries = vec![item("rename", &icons::SQUARE_PEN, "Rename tab…", move |app, _| {
        tabs::rename(app, &renamed.0, &renamed.1);
    })];
    entries.extend(splits(app, project, key, &pane, k));
    entries.extend(joins(store, key));
    entries.push(MenuEntry::Separator);
    entries.push(item("put-away", &icons::ARCHIVE, "Put away", move |app, _| {
        app[&STORE].put_away(&put_away.0, &put_away.1);
    }));
    entries.extend(of_pane(store, key));
    entries.extend(of_session(store, project, key));
    let others = row.iter().filter(|other| other.closable()).map(TabEntry::key);
    let others: Vec<String> = others.filter(|other| other != key).collect();
    let own = tab
        .closable()
        .then(|| closes("close", "Close tab", project, vec![key.into()]));
    let others = (!others.is_empty()).then(|| closes("close-others", "Close other tabs", project, others));
    if own.is_some() || others.is_some() {
        entries.push(MenuEntry::Separator);
    }
    entries.extend(own.into_iter().chain(others));
    entries
}

/// The menu of a pane of the split tab on screen.
pub fn of_split(app: &App, project: &str, pane: &str, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let Some((tab, layout)) = store.tab().zip(store.shown_layout()) else {
        return vec![];
    };
    let (renamed, zoomed, closed) = (pane.to_string(), pane.to_string(), pane.to_string());
    let mut entries = vec![item(
        "rename-pane",
        &icons::SQUARE_PEN,
        "Rename pane…",
        move |app, _| {
            split::rename(app, Some(&renamed));
        },
    )];
    entries.extend(splits(app, project, &tab.key(), pane, k));
    let (glyph, label) = match layout.zoomed() {
        Some(_) => (&icons::UNZOOM, "Show all panes"),
        None => (&icons::ZOOM, "Zoom pane"),
    };
    entries.push(item("zoom", glyph, label, move |app, tx| split::zoom(app, &zoomed, tx)));
    entries.push(MenuEntry::Separator);
    entries.extend(of_pane(store, pane));
    entries.extend(of_session(store, project, pane));
    if tab.closes(pane) {
        entries.push(MenuEntry::Separator);
        entries.push(item("close-pane", &icons::X, "Close pane", move |app, _| {
            split::close_pane(app, Some(&closed));
        }));
    }
    entries
}

/// The menu of an agent's card.
pub fn of_agent(app: &App, project: &str, pane: &str) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let Some(session) = store.session_at(pane) else {
        return vec![];
    };
    let mut entries = match session.address {
        Some(_) => ways_to(store, session),
        None => vec![],
    };
    entries.extend(of_pane(store, pane));
    entries.extend(of_session(store, project, pane));
    entries
}

/// The ways to see a helper: over the window, in a tab, and beside the pane with the keyboard.
fn ways_to(store: &Store, session: &Session) -> Vec<MenuEntry> {
    let pane = peek::pane_of(session);
    let looked = session.clone();
    let look = item("look", &icons::SEARCH, "Look into it", move |app, _| {
        peek::look(app, &looked);
    });
    let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
    let label = open_label(store.has_place(&pane));
    let open = item("open", &icons::TERMINAL, label, move |app, _| {
        app[&STORE].open_session(&environment_id, &id);
    });
    let keep = |name: &str, glyph, side: Side| {
        let pane = pane.clone();
        item(name, glyph, keep_label(side), move |app, _| {
            app[&STORE].keep_beside(&pane, side);
        })
    };
    let mut entries = vec![look, open];
    if store.can_keep(&pane) {
        entries.push(keep("keep-right", &icons::SPLIT_RIGHT, Side::Right));
        entries.push(keep("keep-down", &icons::SPLIT_DOWN, Side::Down));
    }
    entries
}

/// What shows a helper in the tabs. It is placed when it has a tab or a pane there.
pub fn open_label(is_placed: bool) -> &'static str {
    match is_placed {
        true => "Go to it",
        false => "Open as tab",
    }
}

pub fn keep_label(side: Side) -> &'static str {
    match side {
        Side::Down => "Keep below this pane",
        _ => "Keep beside this pane",
    }
}

pub fn close_start() -> MenuEntry {
    item("close", &icons::X, "Close tab", |app, _| app[&STORE].close_start())
}

/// What opens beside a pane of a tab.
fn splits(app: &App, project: &str, tab: &str, pane: &str, k: &Kit) -> [MenuEntry; 2] {
    let sides = [
        ("tab-menu-split-right", &icons::SPLIT_RIGHT, "Split right", Side::Right),
        ("tab-menu-split-down", &icons::SPLIT_DOWN, "Split down", Side::Down),
    ];
    sides.map(|(name, glyph, label, side)| {
        let to = Beside {
            project: project.into(),
            tab: tab.into(),
            pane: pane.into(),
            side,
        };
        let row = MenuItem::new(label).key(name).icon(glyph);
        MenuEntry::item(row.submenu_entries(new_menu::entries(app, project, Some(&to), k)))
    })
}

/// The ways of a tab that is not on screen to a side of the pane with the keyboard.
fn joins(store: &Store, key: &str) -> Vec<MenuEntry> {
    let sides = [
        ("open-right", &icons::SPLIT_RIGHT, "Open to the right", Side::Right),
        ("open-below", &icons::SPLIT_DOWN, "Open below", Side::Down),
    ];
    let ways = sides.into_iter().filter_map(|(name, glyph, label, side)| {
        let to = store.beside(side).filter(|to| to.tab != key)?;
        let joined = key.to_string();
        Some(item(name, glyph, label, move |app, _| {
            app[&STORE].join_tab(&joined, &to)
        }))
    });
    ways.collect()
}

/// The pin, and for a helper that has a tab or a pane the way back under the session that started it.
fn of_pane(store: &Store, pane: &str) -> Vec<MenuEntry> {
    let pin = store.pinned(pane).map(|is_pinned| {
        let pane = pane.to_string();
        let (glyph, label) = match is_pinned {
            true => (&icons::PIN_OFF, "Unpin"),
            false => (&icons::PIN, "Pin"),
        };
        item("pin", glyph, label, move |app, _| app[&STORE].pin(&pane, !is_pinned))
    });
    let parent = store.parent_of(pane).filter(|_| store.has_place(pane));
    let back = parent.map(|parent| {
        let pane = pane.to_string();
        let label = format!("Send back to {}", name_of(parent));
        item("send-back", &icons::LAYERS, &label, move |app, _| {
            app[&STORE].send_back(&pane);
        })
    });
    pin.into_iter().chain(back).collect()
}

/// What a session has and a terminal has not: the changes a helper made, its id, and an end that vibest knows of.
fn of_session(store: &Store, project: &str, pane: &str) -> Vec<MenuEntry> {
    let group = store.group_of(project);
    let Some(session) = group.and_then(|group| session_of(group, pane)) else {
        return vec![];
    };
    let copied = session.id().to_string();
    let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
    let helper = Some(session).filter(|session| session.parent.is_some() && store.has_changes_of(session));
    let changes = helper.cloned().map(|helper| {
        item("changes", &icons::GIT_COMPARE, "Changes", move |app, _| {
            app[&STORE].show_changes_of(&helper);
        })
    });
    let copy = item("copy-id", &icons::FILES, "Copy session ID", move |_, tx| {
        tx.copy(copied.as_str());
    });
    let mut entries: Vec<_> = changes.into_iter().chain([copy]).collect();
    if session.is_live() {
        let handed = session.clone();
        entries.push(MenuEntry::Separator);
        entries.push(item("handoff", &icons::ARROW_UP, "Hand off…", move |app, _| {
            crate::handoff(app, &handed)
        }));
        entries.push(item("stop", &icons::SQUARE, "Stop session", move |app, _| {
            stop(app, &environment_id, &id);
        }));
    }
    entries
}

fn item(name: &str, glyph: &'static Icon, label: &str, choose: impl Fn(&mut App, &mut Tx) + 'static) -> MenuEntry {
    let row = MenuItem::new(label).key(format!("tab-menu-{name}")).icon(glyph);
    MenuEntry::item(row.on_select_tx(choose))
}

fn closes(name: &str, label: &str, project: &str, tabs: Vec<String>) -> MenuEntry {
    let project = project.to_string();
    item(name, &icons::X, label, move |app, _| {
        let closing = app[&STORE].close_tabs(&project, &tabs);
        close(app, closing);
    })
}

/// Stops a session, and with it the agents it started that still run: then it asks first and names them.
pub fn stop(app: &mut App, environment_id: &str, id: &str) {
    let sessions = &app[&STORE].snapshot().state.sessions;
    let Some(session) = sessions.iter().find(|session| session.is(environment_id, id)) else {
        return;
    };
    let agents = running_agents(sessions, session);
    let ids = agents
        .iter()
        .chain([&session])
        .map(|each| each.id().to_string())
        .collect();
    let to = Target::environment(environment_id);
    if agents.is_empty() {
        return end(app, to, ids);
    }
    let title = Some(session.session.title.as_str()).filter(|title| !title.is_empty());
    let title = confirm_title("Stop", title.unwrap_or("this session"));
    let names: Vec<String> = agents.iter().map(|agent| name_of(agent)).collect();
    let they = match names.len() {
        1 => "1 agent it started stops".to_string(),
        many => format!("{many} agents it started stop"),
    };
    let words = format!("{they} too: {}. A message resumes any of them.", name_list(&names));
    confirm(app, title, words, "Stop", move |app, _| end(app, to, ids));
}

pub(crate) fn name_of(session: &Session) -> String {
    match session.session.title.as_str() {
        "" => session.id().into(),
        title => title.into(),
    }
}

/// Stops sessions one after the other. One that does not stop keeps none of the others.
fn end(app: &mut App, to: Target, sessions: Vec<String>) {
    let store = &app[&STORE];
    let client = store.client().clone();
    let job = store.work().start(async move {
        let mut refusals = vec![];
        for session in sessions {
            if let Err(error) = client.session_stop(&to, &session).await {
                refusals.push(error.message());
            }
        }
        refusals
    });
    app[&PANES].stopping.push(job);
}

/// Says why a session did not stop.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let Some(at) = app[&PANES].stopping.iter().position(Job::is_ready) else {
        return false;
    };
    let refusals = app[&PANES].stopping.remove(at).take();
    for why in refusals.into_iter().flatten() {
        messages::failed(app, "Couldn't stop the session", why, tx);
    }
    true
}
