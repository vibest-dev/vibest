//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/tab_menu.rs at 03220b032; changed: Rune's menus,
//! and the sessions that stop are a job that a tick takes the answer of.
//!
//! What a right-click on a tab or an agent's card offers, including stopping and archiving sessions.

use std::collections::HashMap;
use vibest_state::identity::{ProjectKey, RowId};

use rune::{Icon, Tx};
use rune_kit::{MenuEntry, MenuItem};
use vibest_api::types::{SessionArchiveAnswer, SessionArchiveInput};
use vibest_api::{Error, Target};
use vibest_client::store::{STORE, Store, session_of};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::groups::{ProjectMember, group_agents};
use vibest_state::model::{Session, running_agents};
use vibest_state::session_archive::{
    archive_note, archive_prompt, archive_refused_asks, archive_refused_prompt, has_own_worktree,
    works_in_folder_of_person,
};
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;
use vibest_ui::dialog::confirm;
use vibest_ui::icons;
use vibest_ui::messages::{self, Kind, Message};

use crate::{PANES, close, peek, tabs};

/// Sessions that are being stopped. The job ends with why some did not.
pub type Stopping = Job<Vec<String>>;

struct ArchiveTarget {
    environment_id: String,
    id: String,
    name: String,
    own_worktree: bool,
}

struct Archiving {
    target: ArchiveTarget,
    yes: bool,
    job: Job<Result<SessionArchiveAnswer, Error>>,
}

static ARCHIVING: Slot<HashMap<RowId, Archiving>> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&ARCHIVING);
}

fn rename(project: &ProjectKey, key: &RowId, in_project: bool) -> MenuEntry {
    // The menu of a project with one row is about both.
    let label = match (in_project, key.address()) {
        (true, None) => "Rename session…",
        (true, Some(_)) => "Rename terminal…",
        _ => "Rename…",
    };
    let (project, key) = (project.clone(), key.clone());
    item("rename", &icons::SQUARE_PEN, label, move |app, tx| {
        tabs::edit_row(app, &project, &key, tx)
    })
}

/// The entries of a project's sole row, for the menu of that project.
pub fn of_sole(app: &App, project: &ProjectKey, source: &Item, window: (f32, f32)) -> (Vec<MenuEntry>, Vec<MenuEntry>) {
    menu_entries(app, project, source, true, window)
}

/// The menu of a session, terminal or joined row: what can be done with it, and what takes it away, which stands last.
pub fn entries(app: &App, project: &ProjectKey, source: &Item, window: (f32, f32)) -> (Vec<MenuEntry>, Vec<MenuEntry>) {
    menu_entries(app, project, source, false, window)
}

fn menu_entries(
    app: &App,
    project: &ProjectKey,
    source: &Item,
    in_project: bool,
    window: (f32, f32),
) -> (Vec<MenuEntry>, Vec<MenuEntry>) {
    let store = &app[&STORE];
    let key = match source {
        Item::Row(key) => key,
        Item::Split { split_id } => {
            let id = *split_id;
            let mut entries = vec![];
            if store.item_projects(source).len() == 1
                && let Some(split) = store.item_split(source)
            {
                entries.push(rename(project, &split.anchor, in_project));
            }
            entries.push(item("separate", &icons::LAYERS, "Separate", move |app, _| {
                app[&STORE].separate(id)
            }));
            entries.push(pin_row(store, source));
            if let Some(target) = store.focused_row() {
                entries.extend(splits(store, source, target, window));
            }
            return (entries, vec![]);
        }
    };
    if !store.all_tabs(project).any(|tab| &tab.row == key) {
        return (vec![], vec![]);
    };
    let mut entries = vec![];
    if store.split_of(key).is_some() {
        let row = key.clone();
        entries.push(item("take-out", &icons::LAYERS, "Take out", move |app, _| {
            app[&STORE].detach(&row)
        }));
    } else {
        entries.push(rename(project, key, in_project));
        if let Some(target) = store.focused_row() {
            entries.extend(splits(store, source, target, window));
        }
    }
    let mut does = vec![];
    if store.split_of(key).is_none() {
        does.push(pin_row(store, source));
    } else if store.parent_of(key).is_some() {
        does.extend(pin_agent(store, key));
    }
    does.extend(send_back(store, key));
    let put_away = (project.clone(), key.clone());
    let mut ends = vec![item("put-away", &icons::ARCHIVE, "Put away", move |app, _| {
        app[&STORE].put_away(&put_away.0, &put_away.1);
    })];
    if let Some(session) = store.group_of(project).and_then(|group| session_of(group, key)) {
        does.extend(of_session(store, session));
        ends.push(archiving(session));
    }
    if key.address().is_some() {
        let key = key.clone();
        ends.push(item("close", &icons::X, "Close terminal", move |app, _| {
            let closing = app[&STORE].request_close(&key);
            close(app, closing);
        }));
    }
    if !does.is_empty() {
        entries.push(MenuEntry::Separator);
        entries.extend(does);
    }
    (entries, ends)
}

/// The menu of an agent's card.
pub fn of_agent(app: &App, pane: &RowId, window: (f32, f32)) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let Some(session) = store.session_at(pane) else {
        return vec![];
    };
    let mut entries = match session.address {
        Some(_) => ways_to(store, session, window),
        None => vec![],
    };
    entries.extend(pin_agent(store, pane));
    entries.extend(send_back(store, pane));
    entries.extend(of_session(store, session));
    entries.extend([MenuEntry::Separator, archiving(session)]);
    entries
}

/// The ways to see a helper: over the window, in a tab, and beside the pane with the keyboard.
fn ways_to(store: &Store, session: &Session, window: (f32, f32)) -> Vec<MenuEntry> {
    let pane = session.key();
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
    if store.can_keep(&pane, Side::Right, window) {
        entries.push(keep("keep-right", &icons::SPLIT_RIGHT, Side::Right));
    }
    if store.can_keep(&pane, Side::Down, window) {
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

fn splits(store: &Store, source: &Item, target: &RowId, window: (f32, f32)) -> Vec<MenuEntry> {
    [
        ("open-right", &icons::SPLIT_RIGHT, "Open to the right", Side::Right),
        ("open-below", &icons::SPLIT_DOWN, "Open below", Side::Down),
    ]
    .into_iter()
    .filter_map(|(name, glyph, label, side)| {
        if !store.offers_side(source, target, side, window) {
            return None;
        }
        if matches!(source, Item::Row(row) if row == target) {
            let to = store.beside(side)?;
            return Some(item(name, glyph, label, move |app, _| {
                app[&STORE].new_terminal_beside(to.clone(), to.pane.environment_id());
            }));
        }
        let (source, target) = (source.clone(), target.clone());
        Some(item(name, glyph, label, move |app, _| {
            app[&STORE].put(source.clone(), &target, Some(side));
        }))
    })
    .collect()
}

fn pin(is_pinned: bool, choose: impl Fn(&mut App, &mut Tx) + 'static) -> MenuEntry {
    let (glyph, label) = match is_pinned {
        true => (&icons::PIN_OFF, "Unpin"),
        false => (&icons::PIN, "Pin"),
    };
    item("pin", glyph, label, choose)
}

fn pin_row(store: &Store, source: &Item) -> MenuEntry {
    let is_pinned = store.is_pinned(source);
    let source = source.clone();
    pin(is_pinned, move |app, tx| {
        tabs::pin(app, &source, !is_pinned, tx);
    })
}

fn pin_agent(store: &Store, pane: &RowId) -> Option<MenuEntry> {
    let is_pinned = store.pinned(pane)?;
    let pane = pane.clone();
    Some(pin(is_pinned, move |app, _| app[&STORE].pin(&pane, !is_pinned)))
}

/// For a helper that has a tab or a pane, the way back under the session that started it.
fn send_back(store: &Store, pane: &RowId) -> Option<MenuEntry> {
    let parent = store.parent_of(pane).filter(|_| store.has_place(pane));
    parent.map(|parent| {
        let pane = pane.clone();
        let label = format!("Send back to {}", name_of(parent));
        item("send-back", &icons::LAYERS, &label, move |app, _| {
            app[&STORE].send_back(&pane);
        })
    })
}

/// What a session has and a terminal has not: the changes a helper made, its id, and a way to hand it off or stop it.
fn of_session(store: &Store, session: &Session) -> Vec<MenuEntry> {
    let copied = session.id().to_string();
    let helper = Some(session).filter(|session| session.is_helper() && store.has_changes_of(session));
    let changes = helper.cloned().map(|helper| {
        item("changes", &icons::GIT_COMPARE, "Changes", move |app, _| {
            app[&STORE].show_changes_of(&helper);
        })
    });
    let copy = item("copy-id", &icons::FILES, "Copy session ID", move |_, tx| {
        tx.copy(copied.as_str());
    });
    let mut entries: Vec<_> = changes.into_iter().chain([copy]).collect();
    if session.is_live() && !session.away {
        let handed = session.clone();
        let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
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

fn archiving(session: &Session) -> MenuEntry {
    let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
    item("archive", &icons::ARCHIVE, "Archive", move |app, _| {
        archive(app, &environment_id, &id);
    })
}

fn item(name: &str, glyph: &'static Icon, label: &str, choose: impl Fn(&mut App, &mut Tx) + 'static) -> MenuEntry {
    let row = MenuItem::new(label).key(format!("tab-menu-{name}")).icon(glyph);
    MenuEntry::item(row.on_select_tx(choose))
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
    let pane = RowId::session(environment_id, id);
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
    let own_worktree = has_own_worktree(&session, project_directory, has_repositories);
    let helpers = group.map(|group| group_agents(group, &session)).unwrap_or_default();
    let helper_refs: Vec<&Session> = helpers.iter().collect();
    let of_person = group.is_some_and(|group| works_in_folder_of_person(&session, group.listed()));
    let prompt = archive_prompt(&session, own_worktree && !of_person, has_repositories, &helper_refs);
    let target = ArchiveTarget {
        environment_id: environment_id.to_string(),
        id: id.to_string(),
        name: name_of(&session),
        own_worktree,
    };
    confirm(app, prompt.title, prompt.words, "Archive", move |app, tx| {
        archive_now(app, target, false, tx);
    });
}

fn archive_now(app: &mut App, target: ArchiveTarget, yes: bool, tx: &mut Tx) {
    let key = RowId::session(&target.environment_id, &target.id);
    if app[&ARCHIVING].contains_key(&key) {
        return messages::failed(
            app,
            format!("Couldn't archive {}", target.name),
            "It is already being archived.",
            tx,
        );
    }
    messages::show(
        app,
        Message::new(Kind::Info, format!("Archiving {}…", target.name))
            .key(format!("archive-{key}"))
            .stays(),
        tx,
    );
    let store = &app[&STORE];
    let client = store.client().clone();
    let to = Target::environment(&target.environment_id);
    let archived_id = target.id.clone();
    let input = SessionArchiveInput {
        keep_worktree: None,
        yes: yes.then_some(true),
    };
    let job = store
        .work()
        .start(async move { client.session_archive(&to, &archived_id, &input).await });
    app[&ARCHIVING].insert(key, Archiving { target, yes, job });
}

fn archived(
    app: &mut App,
    key: String,
    archiving: Archiving,
    result: Result<SessionArchiveAnswer, Error>,
    tx: &mut Tx,
) {
    let Archiving { target, yes, .. } = archiving;
    match result {
        Ok(answer) => {
            let note = archive_note(&answer, target.own_worktree);
            let kind = if note.warning { Kind::Warning } else { Kind::Done };
            let message = Message::new(kind, format!("Archived {}", target.name)).key(key);
            let message = match note.detail {
                Some(detail) => message.text(detail),
                None => message,
            };
            messages::show(app, message, tx);
        }
        Err(Error::Api { tag, message, .. }) if archive_refused_asks(yes, &tag) => {
            messages::close(app, &key, tx);
            let prompt = archive_refused_prompt(&target.name, &message);
            confirm(app, prompt.title, prompt.words, "Drop and archive", move |app, tx| {
                archive_now(app, target, true, tx);
            });
        }
        Err(error) => {
            let message = Message::new(Kind::Failed, format!("Couldn't archive {}", target.name))
                .text(error.message())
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
            archived(app, format!("archive-{key}"), archiving, result, tx);
        }
        changed = true;
    }
    changed
}
