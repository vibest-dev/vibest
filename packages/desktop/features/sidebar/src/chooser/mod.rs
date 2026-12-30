//! The "Add project" folder chooser dialog across this computer and linked computers.

mod jobs;
mod keys;
mod stories;
mod view;

use std::collections::{HashMap, HashSet};
use std::time::Instant;

use rune::{Cx, El, TextEdit, Tx};
use rune_kit::MenuState;
use vibest_api::{DirectoryPage, Error};
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::folder_chooser::{
    Action, ActionTarget, ActionVerb, ChooserList, ChooserState, HostOption, InputKind, hosts as state_hosts,
    is_host_connected, normalize_path, parent_dir, project_parents, sort_hosts, tree_key,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Project;

use super::SIDEBAR;
use super::projects;

pub(crate) use jobs::Cloning;
pub use jobs::tick;
use jobs::{DirJob, SuggestJob, start_dirs, start_home, start_project_add, start_project_clone, start_suggestions};
pub(crate) use keys::on_key;
pub use stories::STORIES;

pub(crate) const DIALOG: &str = "add-project-dialog";
pub(crate) const FIELD: &str = "folder-chooser-input";
pub(crate) const LIST: &str = "folder-chooser-list";
pub(crate) const HOSTS: &str = "folder-chooser-hosts";
pub(crate) const HOST_MENU_KEY: &str = "folder-chooser-host-menu";
pub(crate) const GO: &str = "folder-chooser-go";
pub(crate) const CANCEL: &str = "folder-chooser-cancel";
pub(crate) const CLONE_URL: &str = "folder-chooser-clone-url";
pub(crate) const BACK: &str = "folder-chooser-back";

pub(crate) static CHOOSER: Slot<Option<Chooser>> = Slot::new();
pub(crate) static HOST_MENU: Slot<MenuState> = Slot::new();

pub(crate) fn row_el_key(row_key: &str) -> String {
    format!("chooser-row-{row_key}")
}

pub(crate) fn host_el_key(environment_id: &str) -> String {
    format!("chooser-host-{environment_id}")
}

/// Optional in-memory host/project snapshot used only by design stories (`--scene`).
pub(crate) struct StoryData {
    pub(crate) hosts: Vec<HostOption>,
    pub(crate) projects: HashMap<String, Vec<String>>,
}

pub(crate) struct Chooser {
    pub(crate) state: ChooserState,
    pub(crate) field: TextEdit,
    home_jobs: Vec<(String, Job<Result<DirectoryPage, Error>>)>,
    dir_jobs: Vec<DirJob>,
    suggest_jobs: Vec<SuggestJob>,
    pub(crate) adding: Option<(String, Job<Result<String, String>>)>,
    pub(crate) cloning: Option<Cloning>,
    pub(crate) clone_error: Option<String>,
    pub(crate) home_error: Option<String>,
    typeahead: String,
    typeahead_at: Option<Instant>,
    pub(crate) story: Option<StoryData>,
}

impl Chooser {
    fn new() -> Self {
        Self {
            state: ChooserState::default(),
            field: TextEdit::default(),
            home_jobs: vec![],
            dir_jobs: vec![],
            suggest_jobs: vec![],
            adding: None,
            cloning: None,
            clone_error: None,
            home_error: None,
            typeahead: String::new(),
            typeahead_at: None,
            story: None,
        }
    }
}

pub fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    view::draw(app, cx, over);
}

pub fn draw_menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    view::draw_menu(app, cx, over);
}

pub fn open(app: &mut App, tx: &mut Tx) {
    if app[&CHOOSER].is_some() {
        tx.focus(FIELD, false);
        return;
    }
    app[&HOST_MENU].close();
    let hosts = current_hosts(app, None);
    let preferred = app[&STORE]
        .project()
        .map(|data| data.member.place.environment_id.as_str())
        .filter(|id| is_host_connected(&app[&STORE].snapshot().state, id))
        .and_then(|id| hosts.iter().find(|h| h.environment_id == id && h.offline.is_none()));
    let start_host = preferred
        .or_else(|| hosts.iter().find(|h| h.is_local && h.offline.is_none()))
        .or_else(|| hosts.iter().find(|h| h.offline.is_none()))
        .cloned();

    let chooser = Chooser::new();
    app[&CHOOSER] = Some(chooser);
    if let Some(host) = start_host {
        begin_host(app, &host);
    }
    tx.focus_when_shown(FIELD, false);
}

pub fn close(app: &mut App) {
    app[&HOST_MENU].close();
    app[&CHOOSER] = None;
}

pub(crate) fn current_hosts(app: &App, story: Option<&StoryData>) -> Vec<HostOption> {
    if let Some(story) = story {
        let mut hosts = story.hosts.clone();
        sort_hosts(&mut hosts);
        return hosts;
    }
    let store = &app[&STORE];
    state_hosts(&store.snapshot().state, |id| store.machine_kind(id))
}

pub(crate) struct HostProjects {
    pub(crate) dirs: HashSet<String>,
    pub(crate) parents: Vec<String>,
    pub(crate) last_dir: Option<String>,
}

pub(crate) fn host_projects(app: &App, host_id: &str, story: Option<&StoryData>) -> HostProjects {
    if let Some(story) = story {
        let list = story.projects.get(host_id).cloned().unwrap_or_default();
        let norm: Vec<String> = list.iter().map(|d| normalize_path(d)).collect();
        return HostProjects {
            last_dir: norm.first().cloned(),
            parents: project_parents(&norm),
            dirs: norm.into_iter().collect(),
        };
    }
    let store = &app[&STORE];
    let mut on_host: Vec<&Project> = store
        .snapshot()
        .state
        .projects
        .iter()
        .filter(|p| p.environment_id == host_id)
        .collect();
    on_host.sort_by_key(|a| std::cmp::Reverse(a.changed_at));
    let mut ordered: Vec<String> = on_host.iter().map(|p| normalize_path(&p.project.directory)).collect();
    let current = store
        .project()
        .filter(|data| data.member.place.environment_id == host_id)
        .map(|data| normalize_path(&data.member.project.project.directory));
    if let Some(cur) = &current
        && let Some(at) = ordered.iter().position(|d| d == cur)
        && at > 0
    {
        let moved = ordered.remove(at);
        ordered.insert(0, moved);
    }
    HostProjects {
        last_dir: current.or_else(|| ordered.first().cloned()),
        parents: project_parents(&ordered),
        dirs: ordered.into_iter().collect(),
    }
}

pub(crate) fn project_group_at<'a>(app: &'a App, host_id: &str, dir: &str) -> Option<&'a ProjectGroup> {
    let norm = normalize_path(dir);
    app[&STORE].groups().iter().find(|group| {
        group
            .members
            .iter()
            .any(|m| m.place.environment_id == host_id && normalize_path(&m.project.project.directory) == norm)
    })
}

fn opens_at_key(chooser: &Chooser, last_dir: Option<&str>) -> Option<String> {
    let home = chooser.state.home()?;
    let target = last_dir.map(parent_dir).unwrap_or_else(|| home.into());
    Some(tree_key(&target, Some(home)))
}

fn current_list(app: &App) -> Option<(String, HostProjects, ChooserList)> {
    let chooser = app[&CHOOSER].as_ref()?;
    let host_id = chooser.state.host_id.clone();
    let hp = host_projects(app, &host_id, chooser.story.as_ref());
    let listed = chooser.state.list(&chooser.field.text, &hp.dirs, &hp.parents);
    Some((host_id, hp, listed))
}

fn begin_host(app: &mut App, host: &HostOption) {
    let hp = host_projects(
        app,
        &host.environment_id,
        app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()),
    );
    let (plan, text) = {
        let Some(chooser) = app[&CHOOSER].as_mut() else { return };
        chooser.clone_error = None;
        chooser.home_error = None;
        let text = chooser.field.text.clone();
        let plan = chooser.state.begin_host(host, hp.last_dir.as_deref(), &text);
        (plan, text)
    };
    if plan.suggestions {
        start_suggestions(app, &host.environment_id);
    }
    if plan.home {
        start_home(app, &host.environment_id);
    }
    if !plan.dirs.is_empty() {
        start_dirs(app, &host.environment_id, plan.dirs);
    }
    let fetch = {
        let Some(chooser) = app[&CHOOSER].as_mut() else { return };
        if chooser.state.kind(&text) == InputKind::Dir {
            chooser.field.replace_text("");
            vec![]
        } else {
            chooser.state.on_text_changed(&text, &hp.dirs, &hp.parents)
        }
    };
    if !fetch.is_empty() {
        start_dirs(app, &host.environment_id, fetch);
    }
}

pub(crate) fn select_host(app: &mut App, host: HostOption, _tx: &mut Tx) {
    if host.offline.is_some() {
        return;
    }
    let already = app[&CHOOSER]
        .as_ref()
        .is_some_and(|c| c.state.host_id == host.environment_id || c.cloning.is_some());
    if already {
        return;
    }
    begin_host(app, &host);
}

fn finish_added(app: &mut App, host_id: String, project_id: String) {
    app[&SIDEBAR].added = Some((host_id, project_id));
    app[&HOST_MENU].close();
    app[&CHOOSER] = None;
    projects::open_added(app);
}

pub(crate) fn on_field_change(app: &mut App, tx: &mut Tx) {
    let Some((host_id, text)) = app[&CHOOSER]
        .as_ref()
        .map(|c| (c.state.host_id.clone(), c.field.text.clone()))
    else {
        return;
    };
    let hp = host_projects(app, &host_id, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()));
    let (fetch, scroll) = {
        let Some(chooser) = app[&CHOOSER].as_mut() else { return };
        chooser.clone_error = None;
        let fetch = chooser.state.on_text_changed(&text, &hp.dirs, &hp.parents);
        let scroll = (chooser.state.kind(&text) == InputKind::Dir)
            .then(|| chooser.state.mark.clone())
            .flatten();
        (fetch, scroll)
    };
    if !fetch.is_empty() {
        start_dirs(app, &host_id, fetch);
    }
    if let Some(key) = scroll {
        tx.scroll_into_view_in(LIST, row_el_key(&key));
    }
}

pub(crate) fn enter_url_mode(app: &mut App, tx: &mut Tx) {
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.state.force_url = true;
        chooser.field.replace_text("");
        chooser.clone_error = None;
    }
    on_field_change(app, tx);
    tx.focus(FIELD, false);
}

pub(crate) fn leave_url_mode(app: &mut App, tx: &mut Tx) {
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.state.force_url = false;
        chooser.field.replace_text("");
        chooser.clone_error = None;
    }
    on_field_change(app, tx);
    tx.focus(FIELD, false);
}

pub(crate) fn press_row(app: &mut App, key: &str, twice: bool, tx: &mut Tx) {
    let is_busy = app[&CHOOSER]
        .as_ref()
        .is_none_or(|c| c.cloning.is_some() || c.adding.is_some());
    if is_busy {
        return;
    }
    let Some((host_id, hp, listed)) = current_list(app) else {
        return;
    };
    let kind = listed.kind;
    let Some(row) = listed.row(key).cloned() else { return };

    if twice {
        if row.is_leaf_action() {
            let action = {
                let Some(chooser) = app[&CHOOSER].as_mut() else { return };
                chooser.state.mark = Some(row.key.clone());
                chooser.state.say = None;
                chooser.clone_error = None;
                chooser.state.action_for_row(&chooser.field.text, kind, &row)
            };
            if let Some(action) = action {
                submit_action(app, host_id, &action);
            }
            return;
        }
        if kind == InputKind::Find {
            reveal_match(app, &row.path, tx);
        }
        return;
    }

    let fetch = {
        let Some(chooser) = app[&CHOOSER].as_mut() else { return };
        if kind == InputKind::Dir {
            chooser.field.replace_text("");
        }
        chooser.state.say = None;
        chooser.clone_error = None;
        chooser.state.mark = Some(row.key.clone());
        if !row.is_leaf_action() && kind != InputKind::Find {
            chooser.state.toggle_tree_row(&row.key, &hp.dirs)
        } else {
            vec![]
        }
    };
    if !fetch.is_empty() {
        start_dirs(app, &host_id, fetch);
    }
    tx.focus(LIST, false);
}

fn reveal_match(app: &mut App, path: &str, tx: &mut Tx) {
    let Some(host_id) = app[&CHOOSER].as_ref().map(|c| c.state.host_id.clone()) else {
        return;
    };
    let (key, fetch) = {
        let Some(chooser) = app[&CHOOSER].as_mut() else { return };
        chooser.field.replace_text("");
        chooser.clone_error = None;
        chooser.state.reveal_folder(path)
    };
    if !fetch.is_empty() {
        start_dirs(app, &host_id, fetch);
    }
    tx.scroll_into_view_in(LIST, row_el_key(&key));
    tx.focus(LIST, true);
}

pub(crate) fn submit(app: &mut App, _tx: &mut Tx) {
    let Some((host_id, _, listed)) = current_list(app) else {
        return;
    };
    let Some(action) = listed.action else { return };
    submit_action(app, host_id, &action);
}

fn submit_action(app: &mut App, host_id: String, action: &Action) {
    let Some(target) = action.target.clone() else {
        return;
    };
    let Some((url, is_busy)) = app[&CHOOSER].as_ref().map(|c| {
        (
            c.field.text.trim().to_owned(),
            c.adding.is_some() || c.cloning.is_some(),
        )
    }) else {
        return;
    };
    if is_busy {
        return;
    }

    match (action.verb, target) {
        (ActionVerb::Open, ActionTarget::Dir(target_dir)) => {
            if let Some(group) = project_group_at(app, &host_id, &target_dir) {
                let key = group.key.clone();
                app[&CHOOSER] = None;
                app[&STORE].open_project_on(&key, &host_id);
                return;
            }
            start_project_add(app, host_id, target_dir);
        }
        (ActionVerb::Add, ActionTarget::Dir(target_dir)) => start_project_add(app, host_id, target_dir),
        (ActionVerb::Clone, ActionTarget::Dir(target_dir)) => start_project_clone(app, host_id, url, Some(target_dir)),
        (ActionVerb::Clone, ActionTarget::DefaultClone) => start_project_clone(app, host_id, url, None),
        _ => {}
    }
}
