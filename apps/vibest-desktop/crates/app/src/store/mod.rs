//! What the window shows, shared by all of its views: the snapshot of vibestd's state and what follows from it, the page
//! that is open, the tabs and the panel of each project, and the sizes of the window's parts.
//!
//! A view reads the store in `render` and observes it; it changes the store only through these methods. What belongs to
//! one view alone, such as a search or a fold, stays in that view.

mod agents;
mod launch;
mod machine_kinds;
mod project;

use std::collections::{HashMap, HashSet};
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

use gpui_kit::{App, Context, Entity, EventEmitter, Window};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::watch;
use vibest_api::Client;
use vibest_state::changes::{Target, target_of};
use vibest_state::focus::OpenAsk;
use vibest_state::groups::{
    ProjectGroup, ProjectMember, active_project_member, group_agents, main_session, project_groups,
};
use vibest_state::model::{AgentStatus, Session, is_connected, shown_status};
use vibest_state::panel_state::{PanelItem, PanelState, Panels, project_panel};
use vibest_state::panel_tabs::{PanelFile, PanelTab};
use vibest_state::project_tabs::{LiveSession, LiveSessions, LiveTerminal, PROJECT_TABS_MAX, ProjectTabs, TabEntry};
use vibest_state::split_layout::{Side, SplitLayout, Splits, environment_of, terminal_of};
use vibest_state::terminal_tabs::CoreTerminals;
use vibest_state::watch::pending_environments;
use vibest_state::worktrees::{Place, ProjectPlace, place_in};

use crate::exec::Exec;
use crate::live::Snapshot;
use crate::saved::{self, Saved};
use crate::style::{PANEL_WEIGHT, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH};
use crate::ui::live_terminal::Cores;

pub use agents::pane_of;
pub use launch::Beside;
pub use project::{AskKey, ProjectData, ask_key, open_asks, session_of};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Page {
    /// The first project.
    Home,
    Attention,
    Automation,
    Settings,
    /// The project with this key.
    Project(String),
}

/// How a project page shares its room (layout-tree.ts panelMode).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PanelMode {
    /// The conversation beside the panel.
    Split,
    /// The panel in full screen.
    Panel,
    /// The conversation in full screen, under the panel's tabs.
    Chat,
    /// The conversation alone.
    Hidden,
}

impl PanelMode {
    pub fn is_full(self) -> bool {
        matches!(self, Self::Panel | Self::Chat)
    }
}

/// The person chose the project, the tab or the start page on screen: its terminal, or its box, takes the keyboard.
pub struct TerminalChosen;

pub struct Store {
    snapshot: Arc<Snapshot>,
    client: Client,
    cores: Cores,
    exec: Exec,
    page: Page,
    groups: Vec<ProjectGroup>,
    /// The projects that were opened, the last one first.
    recent: Vec<String>,
    /// What the panel of the shown project says.
    project: Option<ProjectData>,
    attention: usize,
    automations: usize,
    /// Answered here, hidden until vibestd's list no longer has them.
    answered: HashSet<AskKey>,
    /// Looked up once for each project.
    favicons: HashMap<String, Option<PathBuf>>,
    tabs: ProjectTabs,
    /// The tabs with more than one terminal.
    splits: Splits,
    /// What herdr-core says about its terminals; None until it did.
    terminals: Option<CoreTerminals>,
    /// What the programs of the terminals call them, by the key of a pane.
    titles: HashMap<String, String>,
    /// The sessions that wait for the person, by the key of a pane.
    waiting: HashSet<String>,
    start: Option<launch::Start>,
    /// The sessions that were started for a place beside a pane, until vibestd lists them, by the key of a pane.
    seats: Vec<(String, Beside)>,
    panels: Panels,
    /// The lines to show of a file that was just opened.
    lines: Option<(PanelFile, RangeInclusive<usize>)>,
    /// The branch picked on the Changes page of each project, by `Place.project`.
    picks: HashMap<String, String>,
    panel_mode: PanelMode,
    /// The conversation's share of the room it has beside the panel.
    main_share: f32,
    sidebar_open: bool,
    sidebar_width: f32,
    /// Whether the person can see the window.
    visible: bool,
    /// What the views keep in state.json, by name.
    kept: Saved,
    /// The issue that Issues shows next, when something led to it.
    issue: Option<String>,
}

impl EventEmitter<TerminalChosen> for Store {}

impl Store {
    pub fn new(snapshot: Arc<Snapshot>, client: Client, cores: Cores, exec: Exec) -> Self {
        let mut store = Self {
            snapshot,
            client,
            cores,
            exec,
            page: Page::Home,
            groups: vec![],
            recent: vec![],
            project: None,
            attention: 0,
            automations: 0,
            answered: HashSet::new(),
            favicons: HashMap::new(),
            tabs: ProjectTabs::default(),
            splits: Splits::default(),
            terminals: None,
            titles: HashMap::new(),
            waiting: HashSet::new(),
            start: None,
            seats: vec![],
            panels: Panels::new(),
            lines: None,
            picks: HashMap::new(),
            panel_mode: PanelMode::Split,
            main_share: 1. / (1. + PANEL_WEIGHT),
            sidebar_open: true,
            sidebar_width: SIDEBAR_WIDTH,
            visible: true,
            kept: Saved::new(),
            issue: None,
        };
        store.derive();
        store
    }

    /// Follows the snapshots the connection loop publishes.
    pub fn watch(
        mut snapshots: watch::Receiver<Arc<Snapshot>>,
        client: Client,
        cores: Cores,
        exec: Exec,
        cx: &mut Context<Self>,
    ) -> Self {
        let first = snapshots.borrow_and_update().clone();
        cx.spawn(async move |this, cx| {
            while snapshots.changed().await.is_ok() {
                let snapshot = snapshots.borrow_and_update().clone();
                if this.update(cx, |store, cx| store.set(snapshot, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();
        Self::new(first, client, cores, exec)
    }

    /// Shows the window as it was when `saved` was written.
    pub fn restore(&mut self, mut saved: Saved) {
        fn read<T: DeserializeOwned>(saved: &mut Saved, name: &str, into: &mut T) {
            if let Some(value) = saved::take(saved, name) {
                *into = value;
            }
        }
        read(&mut saved, "page", &mut self.page);
        read(&mut saved, "panels", &mut self.panels);
        read(&mut saved, "panelMode", &mut self.panel_mode);
        read(&mut saved, "mainShare", &mut self.main_share);
        read(&mut saved, "sidebarOpen", &mut self.sidebar_open);
        read(&mut saved, "sidebarWidth", &mut self.sidebar_width);
        read(&mut saved, "splits", &mut self.splits);
        if let Some(tabs) = saved.remove("tabs") {
            self.tabs = ProjectTabs::parse(&tabs.to_string());
        }
        self.kept = saved;
        self.start = None;
        self.derive();
    }

    /// What `restore` needs to show the window as it is now.
    pub fn saved(&self) -> Saved {
        let mut saved = self.kept.clone();
        let own = json!({
            "page": self.page,
            "tabs": self.tabs,
            "splits": self.splits,
            "panels": self.panels,
            "panelMode": self.panel_mode,
            "mainShare": self.main_share,
            "sidebarOpen": self.sidebar_open,
            "sidebarWidth": self.sidebar_width,
        });
        if let Value::Object(own) = own {
            saved.extend(own);
        }
        saved
    }

    /// What a view kept under this name, also before the last restart.
    pub fn kept<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        T::deserialize(self.kept.get(name)?).ok()
    }

    /// Keeps a value of a view over a restart, under a name of its own.
    pub fn keep(&mut self, name: &str, value: impl Serialize, cx: &mut Context<Self>) {
        let value = json!(value);
        if self.kept.get(name) != Some(&value) {
            self.kept.insert(name.into(), value);
            cx.notify();
        }
    }

    /// An event listener that changes the store.
    pub fn on<E, F>(store: &Entity<Self>, change: F) -> impl Fn(&E, &mut Window, &mut App) + 'static + use<E, F>
    where
        E: 'static,
        F: Fn(&mut Self, &mut Context<Self>) + 'static,
    {
        let store = store.clone();
        move |_: &E, _: &mut Window, cx: &mut App| store.update(cx, |store, cx| change(store, cx))
    }

    pub fn set(&mut self, snapshot: Arc<Snapshot>, cx: &mut Context<Self>) {
        self.snapshot = snapshot;
        self.derive();
        self.follow(cx);
        self.take_seats(cx);
        cx.notify();
    }

    /// Works out what follows from the snapshot, once for each and not on every frame.
    fn derive(&mut self) {
        self.groups = project_groups(&self.snapshot.state);
        for group in &self.groups {
            if !self.favicons.contains_key(&group.key) {
                self.favicons.insert(group.key.clone(), project::favicon_of(group));
            }
        }
        let asks = open_asks(&self.snapshot, &self.groups);
        self.answered
            .retain(|key| asks.iter().any(|a| ask_key(a.ask.environment_id, a.ask.info) == *key));
        self.attention = asks.len() - self.answered.len();
        self.automations = self
            .snapshot
            .automations
            .values()
            .flatten()
            .filter(|a| serde_json::to_value(a.status).is_ok_and(|s| s == "active"))
            .count();
        let mut live = self.live_sessions();
        let titled = |terminal: &LiveTerminal| (terminal.key(), terminal.title.clone());
        self.titles = live.terminals.iter().flatten().map(titled).collect();
        self.splits.settle(&mut self.tabs, &mut live);
        self.tabs.prune(&live);
        self.bring_back_waiting();
        self.offer_start();
        self.derive_project();
    }

    /// A tab that was put away comes back once a session in it, or an agent under one, begins to wait for the person.
    fn bring_back_waiting(&mut self) {
        let sessions = self.groups.iter().flat_map(|group| &group.sessions);
        let waiting = sessions.filter(|session| shown_status(session) == AgentStatus::Blocked);
        let before = std::mem::replace(&mut self.waiting, waiting.map(pane_of).collect());
        let begins = |session: &Session| {
            let pane = pane_of(session);
            self.waiting.contains(&pane) && !before.contains(&pane)
        };
        let mut back = vec![];
        for group in &self.groups {
            for tab in self.away(&group.key).iter().map(TabEntry::key) {
                let layout = self.splits.of(&tab);
                let mut sessions = layout.recent().filter_map(|pane| session_of(group, pane));
                if sessions.any(|session| begins(session) || group_agents(group, session).iter().any(begins)) {
                    back.push((group.key.clone(), tab));
                }
            }
        }
        for (project, tab) in back {
            self.tabs.bring_back(&project, &tab);
        }
    }

    fn derive_project(&mut self) {
        self.project = self
            .group()
            .zip(self.member())
            .map(|(group, member)| project::project_data(&self.snapshot, group, member, self.session()));
    }

    /// The session the panel follows: the conversation on screen, else the main one. None on the start page, which
    /// follows the machine chosen there.
    fn followed(&self) -> Option<&Session> {
        let group = self.group().filter(|_| self.start().is_none())?;
        self.session().or_else(|| main_session(&group.tops))
    }

    /// The project on screen on the machine its panel is about.
    fn member(&self) -> Option<&ProjectMember> {
        let group = self.group()?;
        let chosen = self
            .start()
            .and_then(|start| group.members.iter().find(|member| launch::place_of(member) == *start));
        chosen.or_else(|| active_project_member(group, self.followed()))
    }

    /// What the tabs follow. Every listed session runs.
    fn live_sessions(&self) -> LiveSessions {
        let state = &self.snapshot.state;
        let mut sessions = vec![];
        for group in &self.groups {
            let is_top = |s: &Session| group.tops.iter().any(|top| top.key() == s.key());
            let others = group.sessions.iter().filter(|s| !is_top(s));
            // The main ones come in the order the project keeps them in.
            for session in group.tops.iter().chain(others) {
                sessions.push(LiveSession {
                    environment_id: session.environment_id().into(),
                    session_id: session.id().into(),
                    project_key: group.key.clone(),
                    title: session.session.title.clone(),
                    is_top: is_top(session),
                    running: true,
                    parent_id: session.parent.clone(),
                });
            }
        }
        LiveSessions {
            sessions,
            terminals: self.terminals.as_ref().map(|core| core.in_projects(&self.groups)),
            pending_environments: pending_environments(state)
                .map(|pending| pending.into_iter().map(String::from).collect()),
            down_environments: state
                .environments
                .iter()
                .filter(|e| !is_connected(e))
                .map(|e| e.environment_id.to_string())
                .collect(),
        }
    }

    pub fn snapshot(&self) -> &Arc<Snapshot> {
        &self.snapshot
    }

    pub fn client(&self) -> &Client {
        &self.client
    }

    pub fn cores(&self) -> &Cores {
        &self.cores
    }

    pub fn exec(&self) -> &Exec {
        &self.exec
    }

    pub fn page(&self) -> &Page {
        &self.page
    }

    /// The projects in sidebar order, each merged across its machines.
    pub fn groups(&self) -> &[ProjectGroup] {
        &self.groups
    }

    pub fn group_of(&self, project: &str) -> Option<&ProjectGroup> {
        self.groups.iter().find(|group| group.key == project)
    }

    /// The projects that were opened, by key, the last one first.
    pub fn recent(&self) -> &[String] {
        &self.recent
    }

    /// The project on screen.
    pub fn group(&self) -> Option<&ProjectGroup> {
        match &self.page {
            Page::Home => self.groups.first(),
            Page::Project(key) => self.group_of(key),
            Page::Attention | Page::Automation | Page::Settings => None,
        }
    }

    /// What the panel says about the project on screen.
    pub fn project(&self) -> Option<&ProjectData> {
        self.project.as_ref()
    }

    pub fn favicon(&self, group: &ProjectGroup) -> Option<&Path> {
        self.favicons.get(&group.key)?.as_deref()
    }

    /// Open attention in every project, without what was answered here.
    pub fn open_asks(&self) -> Vec<OpenAsk<'_, '_>> {
        let mut asks = open_asks(&self.snapshot, &self.groups);
        asks.retain(|a| !self.answered.contains(&ask_key(a.ask.environment_id, a.ask.info)));
        asks
    }

    pub fn attention_count(&self) -> usize {
        self.attention
    }

    /// The active automations of every machine.
    pub fn automation_count(&self) -> usize {
        self.automations
    }

    pub fn tabs(&self, project: &str) -> &[TabEntry] {
        self.tabs
            .by_project
            .get(project)
            .map_or(&[], |list| list.entries.as_slice())
    }

    /// The tabs of a project that the person put away.
    pub fn away(&self, project: &str) -> &[TabEntry] {
        self.tabs
            .by_project
            .get(project)
            .map_or(&[], |list| list.away.as_slice())
    }

    /// The tab on screen; None while the start page is, and in a project without tabs.
    pub fn tab(&self) -> Option<&TabEntry> {
        let group = self.group().filter(|_| self.start().is_none())?;
        self.tabs.last_active(&group.key)
    }

    pub fn terminals(&self) -> Option<&CoreTerminals> {
        self.terminals.as_ref()
    }

    pub fn splits(&self) -> &Splits {
        &self.splits
    }

    /// How the panes on screen are arranged. None while no tab is, as on a page over the whole window.
    pub fn shown_layout(&self) -> Option<SplitLayout> {
        let tab = self.tab().filter(|_| self.panel_mode != PanelMode::Panel)?;
        Some(self.splits.of(&tab.key()))
    }

    /// What a pane is called: by the person, else by its session or its program.
    pub fn pane_title<'a>(&'a self, layout: &'a SplitLayout, pane: &str) -> &'a str {
        let session = || self.groups.iter().find_map(|group| session_of(group, pane));
        layout
            .name(pane)
            .or_else(|| Some(session()?.session.title.as_str()))
            .or_else(|| self.titles.get(pane).map(String::as_str))
            .unwrap_or_default()
    }

    /// The place on this side of the pane with the keyboard.
    pub fn beside(&self, side: Side) -> Option<Beside> {
        let (project, tab) = (self.group()?.key.clone(), self.tab()?.key());
        let pane = self.splits.of(&tab).focused().to_string();
        Some(Beside {
            project,
            tab,
            pane,
            side,
        })
    }

    /// The conversation on screen: of the pane with the keyboard, else of the one in its tab that had it last.
    pub fn session(&self) -> Option<&Session> {
        let group = self.group()?;
        let layout = self.splits.of(&self.tab()?.key());
        layout.recent().find_map(|pane| session_of(group, pane))
    }

    /// The folders the project on screen works in: those of its conversation, else of its start page.
    pub fn project_place(&self) -> Option<ProjectPlace<'_>> {
        let place = launch::place_of(self.member()?);
        place_in(self.group()?, self.followed(), None, Some(&place))
    }

    /// The folder whose files and changes the panel shows: the one a terminal without a session is in while it has the
    /// keyboard, else the one of the project on screen.
    pub fn work_place(&self) -> Option<Place> {
        self.terminal_place().or_else(|| Some(self.project_place()?.place))
    }

    /// What the Changes page is about: that folder, or the branch that was picked for its project.
    pub fn changes_target(&self) -> Option<Target> {
        Some(target_of(self.work_place()?, &self.picks))
    }

    fn terminal_place(&self) -> Option<Place> {
        let group = self.group()?;
        let layout = self.splits.of(&self.tab()?.key());
        let pane = layout.recent().next()?;
        let folder = self.terminals.as_ref()?.folder(terminal_of(pane)?)?;
        let there = |member: &&ProjectMember| environment_of(pane) == Some(member.place.environment_id.as_str());
        let page = launch::place_of(group.members.iter().find(there)?);
        let place = place_in(group, None, None, Some(&page))?.place;
        Some(Place {
            key: json!([place.project, folder]).to_string(),
            wanted: folder.into(),
            ..place
        })
    }

    /// The panel of the project on screen.
    pub fn panel(&self) -> &PanelState {
        static UNTOUCHED: LazyLock<PanelState> = LazyLock::new(PanelState::default);
        self.group()
            .and_then(|group| self.panels.get(&group.key))
            .unwrap_or(&UNTOUCHED)
    }

    pub fn panel_mode(&self) -> PanelMode {
        self.panel_mode
    }

    /// Whether the person can see the window: not while it is hidden, minimized or covered.
    pub fn visible(&self) -> bool {
        self.visible
    }

    pub fn set_visible(&mut self, visible: bool, cx: &mut Context<Self>) {
        if self.visible != visible {
            self.visible = visible;
            cx.notify();
        }
    }

    /// Whether this page of the panel is on screen: a page reads files, git or a machine only then.
    pub fn shows(&self, tab: PanelTab) -> bool {
        self.visible
            && self.group().is_some()
            && matches!(self.panel_mode, PanelMode::Split | PanelMode::Panel)
            && self.panel().active == PanelItem::Tab(tab)
    }

    pub fn main_share(&self) -> f32 {
        self.main_share
    }

    pub fn sidebar_open(&self) -> bool {
        self.sidebar_open
    }

    pub fn sidebar_width(&self) -> f32 {
        self.sidebar_width
    }

    /// Shows a page. What a project shows then has the keyboard.
    pub fn open(&mut self, page: Page, cx: &mut Context<Self>) {
        if let Page::Project(key) = &page {
            self.recent.retain(|other| other != key);
            self.recent.insert(0, key.clone());
        }
        self.page = page;
        self.start = None;
        self.offer_start();
        self.derive_project();
        cx.notify();
        if self.group().is_some() {
            cx.emit(TerminalChosen);
        }
    }

    /// Shows a session and gives it the keyboard, in its tab, which opens when there is none, or in its pane of another.
    pub fn open_session(&mut self, environment_id: &str, session_id: &str, cx: &mut Context<Self>) {
        let found = self.groups.iter().find_map(|group| {
            let session = group.sessions.iter().find(|s| s.is(environment_id, session_id))?;
            Some((group, session))
        });
        let Some((group, session)) = found else { return };
        let entry = TabEntry::Session {
            environment_id: environment_id.into(),
            session_id: session_id.into(),
            title: session.session.title.clone(),
            name: None,
            top_level: group.tops.iter().any(|top| top.is(environment_id, session_id)),
            running: true,
        };
        let (project, key) = (group.key.clone(), entry.key());
        match self.splits.reveal(&key).filter(|tab| *tab != key).map(String::from) {
            Some(tab) => self.select_tab(&project, &tab, cx),
            None => self.activate(project, entry, cx),
        }
    }

    /// Shows the terminal that opened a tab and gives it the keyboard, whichever pane of the tab had it last.
    pub fn open_terminal(&mut self, project: &str, key: &str, cx: &mut Context<Self>) {
        self.splits.reveal(key);
        self.select_tab(project, key, cx);
    }

    /// Takes what herdr-core says now. `change` tells whether the window shows something of it.
    pub fn change_terminals(&mut self, change: impl FnOnce(&mut CoreTerminals) -> bool, cx: &mut Context<Self>) {
        if change(self.terminals.get_or_insert_default()) {
            self.derive();
            cx.notify();
        }
    }

    /// Moves the panes of the tab on screen, gives them other sizes, or gives one the keyboard. They stay the same ones,
    /// so only another conversation makes the panel's data new, and not each move of the pointer.
    pub fn arrange_panes(&mut self, change: impl FnOnce(&mut SplitLayout), cx: &mut Context<Self>) {
        if let Some(tab) = self.tab().map(TabEntry::key) {
            let before = self.session().map(Session::key);
            self.splits.change(&tab, change);
            if self.session().map(Session::key) != before {
                self.derive_project();
            }
            cx.notify();
        }
    }

    /// Gives a tab another pane, or takes one from it.
    pub fn change_splits(&mut self, change: impl FnOnce(&mut Splits), cx: &mut Context<Self>) {
        change(&mut self.splits);
        self.derive();
        cx.notify();
    }

    /// Shows the tab that is about to get another pane.
    pub fn show_place(&mut self, to: &Beside, cx: &mut Context<Self>) {
        if self.tab().is_none_or(|tab| tab.key() != to.tab) {
            self.select_tab(&to.project, &to.tab, cx);
        }
    }

    /// Puts a session or a terminal beside a pane, where it has the keyboard, instead of in a tab of its own.
    pub fn seat(&mut self, pane: &str, to: &Beside, cx: &mut Context<Self>) {
        self.change_splits(
            |splits| splits.change(&to.tab, |layout| layout.split(&to.pane, to.side, pane)),
            cx,
        );
        if self.tab().is_some_and(|tab| tab.key() == to.tab) {
            cx.emit(TerminalChosen);
        }
    }

    fn activate(&mut self, project: String, entry: TabEntry, cx: &mut Context<Self>) {
        self.tabs.activate(&project, entry, PROJECT_TABS_MAX);
        self.show_conversation();
        self.open(Page::Project(project), cx);
    }

    /// Makes room for the conversation beside a panel in full screen.
    fn show_conversation(&mut self) {
        if self.panel_mode == PanelMode::Panel {
            self.panel_mode = PanelMode::Split;
        }
    }

    /// Shows an open tab, by its key.
    pub fn select_tab(&mut self, project: &str, key: &str, cx: &mut Context<Self>) {
        let list = self.tabs.by_project.get(project);
        if let Some(entry) = list.and_then(|list| list.entry(key)).cloned() {
            self.activate(project.into(), entry, cx);
        }
    }

    /// Moves a tab to this place in the row, from 0.
    pub fn place_tab(&mut self, project: &str, key: &str, to: usize, cx: &mut Context<Self>) {
        self.tabs.place(project, key, to);
        cx.notify();
    }

    /// Moves the tab on screen by `by` places in the row, and on at its other end.
    pub fn move_tab(&mut self, by: isize, cx: &mut Context<Self>) {
        let Some((project, key)) = self.group().zip(self.tab()).map(|(g, tab)| (g.key.clone(), tab.key())) else {
            return;
        };
        let tabs = self.tabs(&project);
        if let Some(at) = tabs.iter().position(|tab| tab.key() == key) {
            let to = (at as isize + by).rem_euclid(tabs.len() as isize) as usize;
            self.place_tab(&project, &key, to, cx);
        }
    }

    /// Takes a tab out of the row until the person chooses it again, or something in it waits for them. What is in it
    /// runs on.
    pub fn put_away(&mut self, project: &str, key: &str, cx: &mut Context<Self>) {
        let shown = self.tab().is_some_and(|tab| tab.key() == key);
        self.tabs.put_away(project, key);
        self.offer_start();
        self.derive_project();
        if shown {
            cx.emit(TerminalChosen);
        }
        cx.notify();
    }

    /// Shows the tab that is `by` places further in the row, and goes on at its other end.
    pub fn step_tab(&mut self, by: isize, cx: &mut Context<Self>) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        let keys: Vec<String> = self.tabs(&project).iter().map(TabEntry::key).collect();
        let shown = self.tab().map(TabEntry::key);
        let next = match keys.iter().position(|key| Some(key) == shown.as_ref()) {
            Some(at) => (at as isize + by).rem_euclid(keys.len() as isize) as usize,
            None => 0,
        };
        if let Some(key) = keys.get(next) {
            self.select_tab(&project, key, cx);
        }
    }

    /// Closes the tab of a session, which runs on. The tab of a running main session stays.
    pub fn close_tab(&mut self, project: &str, key: &str, cx: &mut Context<Self>) {
        if self.tabs.close(project, key).is_some() {
            cx.emit(TerminalChosen);
        }
        self.offer_start();
        self.derive_project();
        cx.notify();
    }

    /// Gives a tab the person's name for it; None takes it back.
    pub fn rename_tab(&mut self, project: &str, key: &str, name: Option<String>, cx: &mut Context<Self>) {
        self.tabs.rename(project, key, name);
        cx.notify();
    }

    /// Shows a page or a file in the panel of the project on screen. A file that is not kept gives way to the next one.
    pub fn open_item(&mut self, item: PanelItem, keep: bool, cx: &mut Context<Self>) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        self.update_panel(&project, |panel| panel.open_item(item, keep), cx);
        self.panel_mode = match self.panel_mode {
            PanelMode::Chat => PanelMode::Panel,
            PanelMode::Hidden => PanelMode::Split,
            mode => mode,
        };
        self.page = Page::Project(project);
        cx.notify();
    }

    /// Opens a file at these lines.
    pub fn open_file(&mut self, file: PanelFile, lines: Option<RangeInclusive<usize>>, cx: &mut Context<Self>) {
        self.lines = lines.map(|lines| (file.clone(), lines));
        self.open_item(PanelItem::File(file), false, cx);
    }

    /// The lines this file was opened at, told once.
    pub fn take_lines(&mut self, file: &PanelFile) -> Option<RangeInclusive<usize>> {
        let lines = self.lines.take_if(|(asked, _)| asked.same(file))?;
        Some(lines.1)
    }

    pub fn show_tab(&mut self, tab: PanelTab, cx: &mut Context<Self>) {
        self.open_item(PanelItem::Tab(tab), true, cx);
    }

    /// Shows the changes of the folder the panel works in, also when a branch was picked before.
    pub fn show_changes(&mut self, cx: &mut Context<Self>) {
        if let Some(place) = self.work_place() {
            self.picks.remove(&place.project);
        }
        self.show_tab(PanelTab::Changes, cx);
        cx.notify();
    }

    pub fn pick_branch(&mut self, project: String, key: String, cx: &mut Context<Self>) {
        self.picks.insert(project, key);
        cx.notify();
    }

    /// Shows this issue in Issues.
    pub fn show_issue(&mut self, issue_id: &str, cx: &mut Context<Self>) {
        self.issue = Some(issue_id.into());
        self.show_tab(PanelTab::Issues, cx);
    }

    /// The issue to show, told once.
    pub fn take_issue(&mut self) -> Option<String> {
        self.issue.take()
    }

    /// Changes the panel of a project; the views hear of it only when something is different.
    pub fn update_panel(&mut self, project: &str, change: impl FnOnce(&mut PanelState), cx: &mut Context<Self>) {
        let before = project_panel(&self.panels, project);
        let mut panel = before.clone();
        change(&mut panel);
        if panel != before {
            self.panels.insert(project.into(), panel);
            cx.notify();
        }
    }

    pub fn set_panel_mode(&mut self, mode: PanelMode, cx: &mut Context<Self>) {
        self.panel_mode = mode;
        cx.notify();
    }

    pub fn set_main_share(&mut self, share: f32, cx: &mut Context<Self>) {
        self.main_share = share;
        cx.notify();
    }

    pub fn toggle_sidebar(&mut self, cx: &mut Context<Self>) {
        self.sidebar_open = !self.sidebar_open;
        cx.notify();
    }

    pub fn set_sidebar_width(&mut self, width: f32, cx: &mut Context<Self>) {
        self.sidebar_width = width.round().clamp(SIDEBAR_MIN, SIDEBAR_MAX);
        cx.notify();
    }

    /// Hides an attention item that was answered here.
    pub fn answered(&mut self, ask: AskKey, cx: &mut Context<Self>) {
        self.answered.insert(ask);
        self.derive();
        cx.notify();
    }
}
