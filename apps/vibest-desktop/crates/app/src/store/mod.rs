//! What the window shows, shared by all of its views: the snapshot of vibestd's state and what follows from it, the page
//! that is open, the tabs and the panel of each project, and the sizes of the window's parts.
//!
//! A view reads the store in `render` and observes it; it changes the store only through these methods. What belongs to
//! one view alone, such as a search or a fold, stays in that view.

mod launch;
mod machine_kinds;
mod project;
mod resets;
mod seen;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

use gpui_kit::{App, AppContext as _, Context, Entity, EntityId, EventEmitter, Task, Window};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::watch;
use vibest_api::Client;
use vibest_state::focus::OpenAsk;
use vibest_state::groups::{ProjectGroup, ProjectMember, active_project_member, main_session, project_groups};
use vibest_state::model::{Session, is_connected};
use vibest_state::panel_state::{PanelItem, PanelState, Panels, project_panel};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::project_tabs::{LiveSession, LiveSessions, PROJECT_TABS_MAX, ProjectTabs, TabEntry, session_tab_key};
use vibest_state::split_layout::{SplitLayout, Splits};
use vibest_state::terminal_tabs::CoreTerminals;
use vibest_state::watch::pending_environments;
use vibest_state::worktrees::{ProjectPlace, place_in};

use crate::conversation::{Conversation, Readable};
use crate::exec::Exec;
use crate::live::Snapshot;
use crate::saved::{self, Saved};
use crate::style::{PANEL_WEIGHT, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH};
use crate::ui::live_terminal::Cores;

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

/// The person chose the project, the tab or the start page on screen: its terminal, its conversation's field, or its
/// box, takes the keyboard.
pub struct TerminalChosen;

/// The name of the panes kept in state.json whose session shows its terminal and not its conversation.
const IN_TERMINAL: &str = "inTerminal";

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
    start: Option<launch::Start>,
    panels: Panels,
    panel_mode: PanelMode,
    /// The conversation's share of the room it has beside the panel.
    main_share: f32,
    sidebar_open: bool,
    sidebar_width: f32,
    /// Whether the person can see the window.
    visible: bool,
    /// The panes that show their session as it is now, each with its key.
    pictures: HashMap<EntityId, String>,
    /// The panes over all others, the last one in front.
    covers: Vec<EntityId>,
    /// When the next used limit resets, and the wait for it.
    resets: Option<(i64, Task<()>)>,
    /// What the views keep in state.json, by name.
    kept: Saved,
    /// The conversations that were shown, by the key of their session's tab.
    conversations: HashMap<String, Entity<Conversation>>,
    /// The sessions whose conversation vibestd could read, by the key of their tab.
    readable: HashSet<String>,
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
            start: None,
            panels: Panels::new(),
            panel_mode: PanelMode::Split,
            main_share: 1. / (1. + PANEL_WEIGHT),
            sidebar_open: true,
            sidebar_width: SIDEBAR_WIDTH,
            visible: true,
            pictures: HashMap::new(),
            covers: vec![],
            resets: None,
            kept: Saved::new(),
            conversations: HashMap::new(),
            readable: HashSet::new(),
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
        let sessions = &snapshot.state.sessions;
        let listed = |key: &String| {
            sessions
                .iter()
                .any(|s| session_tab_key(s.environment_id(), s.id()) == *key)
        };
        self.conversations.retain(|key, _| listed(key));
        for conversation in self.conversations.values() {
            conversation.update(cx, |conversation, cx| conversation.hear(&snapshot, cx));
        }
        self.snapshot = snapshot;
        self.derive();
        self.follow(cx);
        self.follow_resets(cx);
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
        self.splits.settle(&mut self.tabs, &mut live);
        self.tabs.prune(&live);
        self.offer_start();
        self.derive_project();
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

    /// The conversation on screen.
    pub fn session(&self) -> Option<&Session> {
        self.session_in(self.group()?, self.tab()?)
    }

    /// The conversation of a tab: of the pane with the keyboard, else of the one that had it last.
    pub fn session_in<'g>(&self, group: &'g ProjectGroup, tab: &TabEntry) -> Option<&'g Session> {
        let layout = self.splits.of(&tab.key());
        layout.recent().find_map(|pane| session_of(group, pane))
    }

    pub fn conversation(&self, pane: &str) -> Option<&Entity<Conversation>> {
        self.conversations.get(pane)
    }

    /// The conversation of a session's pane, which starts to read it the first time.
    pub fn open_conversation(&mut self, pane: &str, cx: &mut Context<Self>) -> Option<Entity<Conversation>> {
        if let Some(conversation) = self.conversations.get(pane) {
            return Some(conversation.clone());
        }
        let mut sessions = self.snapshot.state.sessions.iter();
        let session = sessions.find(|s| session_tab_key(s.environment_id(), s.id()) == pane)?;
        let (environment_id, session_id) = (session.environment_id().to_string(), session.id().to_string());
        let (client, snapshot) = (self.client.clone(), self.snapshot.clone());
        let conversation = cx.new(|cx| Conversation::new(client, &environment_id, &session_id, &snapshot, cx));
        let key = pane.to_string();
        cx.subscribe(&conversation, move |store, _, Readable(readable), cx| {
            if *readable {
                store.readable.insert(key.clone());
            } else {
                store.readable.remove(&key);
            }
            cx.notify();
        })
        .detach();
        self.conversations.insert(pane.into(), conversation.clone());
        Some(conversation)
    }

    /// Whether a session's pane shows its conversation: once vibestd could read it, until the person chose its terminal.
    pub fn shows_chat(&self, pane: &str) -> bool {
        let in_terminal = || self.kept::<Vec<String>>(IN_TERMINAL).unwrap_or_default();
        self.readable.contains(pane) && !in_terminal().iter().any(|key| key == pane)
    }

    /// The pane of the tab on screen that can show a conversation: the one with the keyboard, or the one that had it
    /// last.
    pub fn chat_pane(&self) -> Option<String> {
        let layout = self.splits.of(&self.tab()?.key());
        let mut panes = layout.recent();
        panes.find(|pane| self.readable.contains(*pane)).map(str::to_string)
    }

    /// Changes that pane between its conversation and its terminal.
    pub fn show_chat(&mut self, chat: bool, cx: &mut Context<Self>) {
        let Some(pane) = self.chat_pane() else { return };
        let mut in_terminal: Vec<String> = self.kept(IN_TERMINAL).unwrap_or_default();
        in_terminal.retain(|key| *key != pane);
        if !chat {
            in_terminal.push(pane);
        }
        self.keep(IN_TERMINAL, in_terminal, cx);
        cx.emit(TerminalChosen);
    }

    pub fn toggle_chat(&mut self, cx: &mut Context<Self>) {
        let shown = self.chat_pane().is_some_and(|pane| self.shows_chat(&pane));
        self.show_chat(!shown, cx);
    }

    /// The folders the project on screen works in: those of its conversation, else of its start page.
    pub fn project_place(&self) -> Option<ProjectPlace<'_>> {
        let place = launch::place_of(self.member()?);
        place_in(self.group()?, self.followed(), None, Some(&place))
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
        if let Some(entry) = self.tabs(project).iter().find(|entry| entry.key() == key).cloned() {
            self.activate(project.into(), entry, cx);
        }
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

    /// Gives a terminal's tab the person's name for it; None takes it back.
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

    pub fn show_tab(&mut self, tab: PanelTab, cx: &mut Context<Self>) {
        self.open_item(PanelItem::Tab(tab), true, cx);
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
