//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/tab_menu.rs at 03220b032; changed: Rune's menus,
//! and the sessions that stop are a job that a tick takes the answer of.
//!
//! What a right-click on a tab, on the line over a pane or on an agent's card offers, and stopping a session.

use std::collections::HashMap;

use rune::{Icon, Tx};
use rune_kit::{Kit, MenuEntry, MenuItem};
use vibest_api::types::{SessionArchiveAnswer, SessionArchiveInput};
use vibest_api::{Error, Target};
use vibest_client::store::{Beside, STORE, Store, session_of};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::groups::{ProjectMember, group_agents};
use vibest_state::model::{Session, running_agents, session_key};
use vibest_state::project_tabs::{TabEntry, session_tab_key};
use vibest_state::session_archive::{
    archive_error_message, archive_note, archive_prompt, archive_refused_asks, waiting_messages_words,
};
use vibest_state::split_layout::Side;
use vibest_ui::dialog::confirm;
use vibest_ui::icons;
use vibest_ui::messages::{self, Kind, Message};

use crate::{PANES, close, new_menu, peek, split, tabs};

/// Sessions that are being stopped. The job ends with why some did not.
pub type Stopping = Job<Vec<String>>;

struct Archiving {
    environment_id: String,
    id: String,
    name: String,
    yes: bool,
    job: Job<Result<SessionArchiveAnswer, Error>>,
}

static ARCHIVING: Slot<HashMap<String, Archiving>> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&ARCHIVING);
}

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
    entries.push(MenuEntry::Separator);
    if session.is_live() {
        let handed = session.clone();
        let (stop_environment_id, stop_id) = (environment_id.clone(), id.clone());
        entries.push(item("handoff", &icons::ARROW_UP, "Hand off…", move |app, _| {
            crate::handoff(app, &handed)
        }));
        entries.push(item("stop", &icons::SQUARE, "Stop session", move |app, _| {
            stop(app, &stop_environment_id, &stop_id);
        }));
    }
    entries.push(item("archive", &icons::ARCHIVE, "Archive", move |app, _| {
        archive(app, &environment_id, &id);
    }));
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

/// Asks before archiving a session, describing what happens to its worktree and any helpers it started.
pub fn archive(app: &mut App, environment_id: &str, id: &str) {
    let store = &app[&STORE];
    let pane = session_tab_key(environment_id, id);
    let Some(session) = store.session_at(&pane).cloned() else {
        return;
    };
    let group = store.groups().iter().find(|group| session_of(group, &pane).is_some());
    let member = group.and_then(|group| {
        group.members.iter().find(|member| {
            member.place.environment_id == environment_id && member.project.id() == session.session.project_id.as_str()
        })
    });
    let project_directory = member.map(|member| member.project.project.directory.as_str());
    let has_repositories = member.is_none_or(ProjectMember::has_repositories);
    let helpers = group.map(|group| group_agents(group, &session)).unwrap_or_default();
    let helper_refs: Vec<&Session> = helpers.iter().collect();
    let prompt = archive_prompt(&session, project_directory, has_repositories, &helper_refs);
    let (environment_id, id, name) = (environment_id.to_string(), id.to_string(), name_of(&session));
    confirm(app, prompt.title, prompt.words, "Archive", move |app, tx| {
        archive_now(app, environment_id, id, name, false, tx);
    });
}

fn archive_now(app: &mut App, environment_id: String, id: String, name: String, yes: bool, tx: &mut Tx) {
    let key = format!("archive-{environment_id}:{id}");
    if app[&ARCHIVING].contains_key(&key) {
        return messages::failed(
            app,
            format!("Couldn't archive {name}"),
            "It is already being archived.",
            tx,
        );
    }
    messages::show(
        app,
        Message::new(Kind::Info, format!("Archiving {name}…")).key(&key).stays(),
        tx,
    );
    let store = &app[&STORE];
    let client = store.client().clone();
    let to = Target::environment(&environment_id);
    let archived_id = id.clone();
    let input = SessionArchiveInput {
        keep_worktree: None,
        yes: yes.then_some(true),
    };
    let job = store
        .work()
        .start(async move { client.session_archive(&to, &archived_id, &input).await });
    app[&ARCHIVING].insert(
        key,
        Archiving {
            environment_id,
            id,
            name,
            yes,
            job,
        },
    );
}

fn archived(
    app: &mut App,
    key: String,
    archiving: Archiving,
    result: Result<SessionArchiveAnswer, Error>,
    tx: &mut Tx,
) {
    match result {
        Ok(answer) => {
            let note = {
                let state = &app[&STORE].snapshot().state;
                archive_note(&archiving.id, &answer, |sid| {
                    let live = state.sessions.iter().find(|s| s.is(&archiving.environment_id, sid));
                    let earlier = state
                        .earlier
                        .get(&session_key(&archiving.environment_id, sid))
                        .map(AsRef::as_ref);
                    live.or(earlier)
                        .map(|s| s.session.title.as_str())
                        .filter(|title| !title.is_empty())
                        .map(String::from)
                })
            };
            let kind = if note.warning { Kind::Warning } else { Kind::Done };
            let message = Message::new(kind, format!("Archived {}", archiving.name)).key(key);
            let message = match note.detail {
                Some(detail) => message.text(detail),
                None => message,
            };
            messages::show(app, message, tx);
        }
        Err(Error::Api { tag, message, .. }) if archive_refused_asks(archiving.yes, &tag) => {
            messages::close(app, &key, tx);
            let title = confirm_title("Archive", &archiving.name);
            let words = waiting_messages_words(&archiving.id, &message);
            let Archiving {
                environment_id,
                id,
                name,
                ..
            } = archiving;
            confirm(app, title, words, "Drop and archive", move |app, tx| {
                archive_now(app, environment_id, id, name, true, tx);
            });
        }
        Err(error) => {
            let why = archive_error_message(&archiving.id, &error.message());
            let message = Message::new(Kind::Failed, format!("Couldn't archive {}", archiving.name))
                .text(why)
                .key(key);
            messages::show(app, message, tx);
        }
    }
}

/// Says why a session did not stop, and handles finished archive calls.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let mut changed = false;
    if let Some(at) = app[&PANES].stopping.iter().position(Job::is_ready) {
        let refusals = app[&PANES].stopping.remove(at).take();
        for why in refusals.into_iter().flatten() {
            messages::failed(app, "Couldn't stop the session", why, tx);
        }
        changed = true;
    }
    let ready = app[&ARCHIVING]
        .iter()
        .find_map(|(key, archiving)| archiving.job.is_ready().then(|| key.clone()));
    if let Some(key) = ready
        && let Some(mut archiving) = app[&ARCHIVING].remove(&key)
    {
        if let Some(result) = archiving.job.take() {
            archived(app, key, archiving, result, tx);
        }
        changed = true;
    }
    changed
}
