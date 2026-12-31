//! From apps/vibest-desktop/crates/app/src/store/mod.rs; changed: plain data in a slot of the window. What came in between
//! two ticks is taken by `poll`, and what the views need to hear once by `take_events`.
//!
//! What the window shows, shared by all of its views: the snapshot of vibestd's state and what follows from it, the page
//! that is open, the tabs and the panel of each project, and the sizes of the window's parts.
//!
//! A view reads the store as it draws; it changes the store only through these methods. What belongs to one view alone,
//! such as a search or a fold, stays in that view.

mod agents;
mod asked;
mod chat;
mod chat_controls;
mod chat_live;
mod cores;
mod drafts;
pub mod drops;
mod errands;
mod go_on;
mod issues;
mod launch;
mod links;
mod machine_kinds;
mod mentions;
mod needs;
mod panel;
mod pins;
mod project;
mod project_colors;
mod projects;
mod reviews;
mod seen;
pub mod sidebar;
mod start_page;
mod tabs;
mod terminals;
mod update;
pub mod widths;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use vibest_state::identity::{Field, ProjectKey, RowId};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::{broadcast, mpsc, watch};
use vibest_api::Client;
use vibest_api::types::{AgentPageDataItem, EnvironmentInfo, HarnessModel};
use vibest_kernel::Slot;
use vibest_state::agents::{Doing, Statuses};
use vibest_state::chat::Views;
use vibest_state::comments::TurnTracker;
use vibest_state::composer::Letter;
use vibest_state::focus::OpenAsk;
use vibest_state::groups::{
    ProjectGroup, ProjectMember, active_project_member, by_creation, main_session, project_groups,
};
use vibest_state::model::{Session, is_connected};
use vibest_state::news::News;
use vibest_state::panel_state::Panels;
use vibest_state::panel_tabs::{FileMark, PanelFile};
use vibest_state::project_page::StartPlace;
use vibest_state::project_tabs::{Inventory, LiveSession, LiveSessions};
use vibest_state::splits::{Item, Splits};
use vibest_state::start::Chosen;
use vibest_state::terminal_tabs::{CoreTerminals, Numbers};
use vibest_state::watch::{List, pending_environments, reading, why_unread};

use crate::cores::{Cores, Fix, Refusal};
use crate::exec::Exec;
use crate::live::Snapshot;
use crate::saved::{self, Saved};
use crate::work::{Job, Work};

pub use drafts::DraftChange;
pub use launch::Beside;
use launch::Task;
pub use needs::Next;
pub use panel::{MAIN_SHARE, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH};
pub use project::{AskKey, ProjectData, StandaloneNavigated, StandaloneTarget, ask_key, open_asks, session_of};
pub use reviews::{
    attention_review_key, attention_web_review_key, doc_review_key, parse_attention_review_key, pull_review_key,
};
pub use seen::PaneId;
pub use terminals::{Closing, Renaming};
pub use update::VibestUpdate;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Page {
    /// The first project.
    Home,
    Attention,
    Automation,
    Settings,
    /// The project with this key.
    #[serde(rename = "start")]
    Project(ProjectKey),
    #[serde(untagged)]
    Item(Item),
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

/// What the store has to tell once. The window takes them after each tick.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    /// The person chose the project, the tab or the start page on screen: its terminal, or its box, takes the keyboard.
    TerminalChosen,
    /// A terminal or an agent was opened in the pane with this key: a form that offered to run something in it would
    /// cover it, and closes.
    TerminalOpened(RowId),
    /// herdr-core on this computer answers: what was said to help with it goes.
    CoreAnswers,
    /// Installing herdr-core placed it on this computer, though it is not running yet.
    CoreInstalled,
    /// Installing, starting or updating herdr-core on this computer finished.
    CoreFixed { fix: Fix, result: Result<String, String> },
    /// A link led to a file in the panel: a look into a terminal would cover it, and closes.
    LinkOpened,
    /// Something the person asked for did not work.
    Failed { title: String, refusal: Refusal },
}

/// Takes what a job found.
type Change = Box<dyn FnOnce(&mut Store) + Send>;

/// How many changes may wait for the window. What brings more waits.
const WAITING: usize = 256;

/// Where the app keeps it: `app[&STORE]`. apps/desktop puts it there at the start.
pub static STORE: Slot<Store> = Slot::new();

pub struct Store {
    snapshots: watch::Receiver<Arc<Snapshot>>,
    snapshot: Arc<Snapshot>,
    work: Work,
    /// What jobs found since the last tick.
    changes: mpsc::Receiver<Change>,
    /// Where they leave it.
    change: mpsc::Sender<Change>,
    events: Vec<Event>,
    client: Client,
    cores: Cores,
    core_fix: cores::CoreFix,
    exec: Exec,
    page: Page,
    groups: Vec<ProjectGroup>,
    /// Where to return from a hub.
    last_work: Option<Page>,
    splits: Splits,
    /// Roots currently presenting one of their helpers.
    presenting: Vec<(RowId, RowId)>,
    /// What the panel of the shown project says.
    project: Option<ProjectData>,
    /// The last conversation shown in each project, for Agents beside a plain terminal.
    last_agent: BTreeMap<ProjectKey, RowId>,
    /// How many stand on the page Attention, by project.
    attention: BTreeMap<ProjectKey, usize>,
    /// The agents among them.
    waiting_agents: HashSet<RowId>,
    automations: usize,
    /// Answered here, hidden until vibestd's list no longer has them.
    answered: HashSet<AskKey>,
    /// Looked up once for each project.
    favicons: HashMap<ProjectKey, Option<PathBuf>>,
    inventory: Inventory,
    heard: Arc<terminals::Heard>,
    /// What herdr-core says about its terminals; None until it did.
    terminals: Option<CoreTerminals>,
    /// The colours and sizes a new terminal's program is told as it starts, as its view last gave them.
    display: Value,
    /// What tells terminals apart whose program has no name.
    numbers: Numbers,
    doing: Doing,
    /// What brings a tab back that was put away.
    statuses: Statuses,
    /// The start pages of the projects on screen.
    starts: Vec<launch::Start>,
    /// What the agents that the person starts run with, as they chose it last.
    chosen: Chosen,
    /// The issue, the pull request or the branch that the field of a start page was begun for, by project.
    begun: HashMap<ProjectKey, Task>,
    /// The roles that agents can have, by machine.
    roles: HashMap<String, Vec<AgentPageDataItem>>,
    /// The machines and the harnesses whose choices the start pages on screen have asked for.
    choices_read: BTreeSet<(String, Option<String>)>,
    /// The files beside the agent of a pane, by its key: of the one where a message named a file last.
    files_beside: (Option<Field>, Vec<String>),
    /// A terminal or an agent that the person asked for is still to come.
    opening: bool,
    /// The person closed what was still to come. Until they ask for the next one.
    given_up: bool,
    /// The sessions that were started for a place beside a pane, until vibestd lists them, by the key of a pane.
    seats: Vec<(RowId, Beside)>,
    panels: Panels,
    /// The machine and the folder that the person worked in last, by project.
    worked_in: HashMap<ProjectKey, (Option<String>, Option<String>)>,
    /// The lines to show of a file that was just opened.
    lines: Option<(PanelFile, FileMark)>,
    /// The branch picked on the Changes page of each project, by `Place.project`.
    picks: HashMap<String, String>,
    /// The folder of a session whose changes were asked for, by project.
    changes_of: HashMap<ProjectKey, (StartPlace, String)>,
    panel_mode: PanelMode,
    /// The person's last click was in the panel.
    in_panel: bool,
    /// The conversation's share of the room that it and the panel have beside the open sidebar.
    main_share: f32,
    sidebar: sidebar::Sidebar,
    colors: BTreeMap<ProjectKey, String>,
    /// Whether the person can see the window.
    visible: bool,
    /// Whether this computer has the vibest command; looked up when the person starts vibest.
    pub(crate) is_installed: bool,
    update: VibestUpdate,
    /// What the programs of the terminals of a played fixture wrote, by address.
    pub(crate) recorded: Option<HashMap<String, String>>,
    /// The panes that show their session as it is now, each with its key.
    pictures: HashMap<PaneId, RowId>,
    /// Marked seen here, hidden from Ready to review until vibestd clears `needs` or a new turn ends.
    marked_seen: HashMap<RowId, (i64, Option<i64>)>,
    /// The answers to agents that were sent, by field and request: true for those that got through.
    replies: HashMap<(Field, String), bool>,
    /// What the views keep in state.json, by name.
    kept: Saved,
    drafts: drafts::Drafts,
    reviews: reviews::Reviews,
    page_turns: TurnTracker,
    recovery: saved::Recovery,
    /// The conversations that were shown, the last one at the end.
    chats: Vec<(RowId, chat::Reading)>,
    /// The models that the harness of a conversation or of a start page has.
    models: HashMap<chat_controls::ModelsOf, Vec<HarnessModel>>,
    /// The messages that came back and are not in their fields yet, each with its pane.
    returned: Vec<(Field, Letter)>,
    /// What the agents ask, by the key of a pane.
    asked: HashMap<RowId, asked::Asked>,
    /// What changes of the conversations.
    news: broadcast::Sender<News>,
    /// Takes the machines whose projects are to be read once more.
    pub(crate) asks: mpsc::Sender<String>,
    /// The sessions that show their conversation in place of their terminal.
    views: Views,
    /// What agents were asked for on a page of the panel, and how much of that is over.
    errands: Vec<errands::Under>,
    errands_over: usize,
    /// The agents whose going on after a usage limit is being changed, by session key, and to what.
    going_on: HashMap<RowId, bool>,
}

impl Store {
    /// Follows the snapshots of the connection loop and the terminals of herdr-core.
    pub fn new(
        mut snapshots: watch::Receiver<Arc<Snapshot>>,
        client: Client,
        cores: Cores,
        exec: Exec,
        work: Work,
    ) -> Self {
        let snapshot = snapshots.borrow_and_update().clone();
        let (change, changes) = mpsc::channel(WAITING);
        let mut store = Self {
            snapshots,
            snapshot,
            work,
            changes,
            change,
            events: vec![],
            client,
            cores,
            core_fix: cores::CoreFix::default(),
            exec,
            page: Page::Home,
            groups: vec![],
            last_work: None,
            splits: Splits::default(),
            presenting: vec![],
            project: None,
            last_agent: BTreeMap::new(),
            attention: BTreeMap::new(),
            waiting_agents: HashSet::new(),
            automations: 0,
            answered: HashSet::new(),
            favicons: HashMap::new(),
            inventory: Inventory::default(),
            heard: Arc::default(),
            terminals: None,
            display: Value::Null,
            numbers: Numbers::default(),
            doing: Doing::default(),
            statuses: Statuses::default(),
            starts: vec![],
            chosen: Chosen::default(),
            begun: HashMap::new(),
            roles: HashMap::new(),
            choices_read: BTreeSet::new(),
            files_beside: (None, vec![]),
            opening: false,
            given_up: false,
            seats: vec![],
            panels: Panels::new(),
            worked_in: HashMap::new(),
            lines: None,
            picks: HashMap::new(),
            changes_of: HashMap::new(),
            panel_mode: PanelMode::Split,
            in_panel: false,
            main_share: MAIN_SHARE,
            sidebar: sidebar::Sidebar::default(),
            colors: BTreeMap::new(),
            visible: true,
            is_installed: true,
            update: VibestUpdate::default(),
            recorded: None,
            pictures: HashMap::new(),
            marked_seen: HashMap::new(),
            kept: Saved::new(),
            drafts: drafts::Drafts::default(),
            reviews: reviews::Reviews::default(),
            page_turns: TurnTracker::default(),
            recovery: saved::Recovery::default(),
            replies: HashMap::new(),
            chats: vec![],
            models: HashMap::new(),
            returned: vec![],
            asked: HashMap::new(),
            news: broadcast::Sender::new(1),
            asks: mpsc::channel(1).0,
            views: Views::default(),
            errands: vec![],
            errands_over: 0,
            going_on: HashMap::new(),
        };
        store.derive();
        store.follow_snapshots();
        store.follow_terminals();
        store
    }

    fn follow_snapshots(&self) {
        let mut snapshots = self.snapshots.clone();
        self.work.follow(|wake| {
            Box::pin(async move {
                while snapshots.changed().await.is_ok() {
                    wake();
                }
            })
        });
    }

    pub fn follow_asks(&mut self, asks: mpsc::Sender<String>) {
        self.asks = asks;
    }

    /// Whether something came since the last `poll`, or there is something to tell.
    pub fn has_news(&self) -> bool {
        let has_come = self.snapshots.has_changed().unwrap_or(false) || self.heard.is_new() || !self.changes.is_empty();
        has_come || !self.events.is_empty()
    }

    /// Takes what came since the last time.
    pub fn poll(&mut self) {
        if self.snapshots.has_changed().unwrap_or(false) {
            let snapshot = self.snapshots.borrow_and_update().clone();
            self.set(snapshot);
        }
        if self.heard.is_new() {
            self.take_terminals();
        }
        while let Ok(change) = self.changes.try_recv() {
            change(self);
        }
    }

    /// What there is to tell since the last time.
    pub fn take_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.events)
    }

    /// Does work off the window's thread, and then changes the store by what it found. The answer is for the caller, who
    /// may let it go: the work goes on.
    pub(crate) fn after<T: Send + 'static, A: Send + 'static>(
        &self,
        work: impl Future<Output = T> + Send + 'static,
        then: impl FnOnce(&mut Self, T) -> A + Send + 'static,
    ) -> Job<A> {
        let change = self.change.clone();
        let (answer, job) = Job::answered();
        self.work.follow(|wake| {
            Box::pin(async move {
                let found = work.await;
                let then: Change = Box::new(move |store| drop(answer.send(then(store, found))));
                if change.send(then).await.is_ok() {
                    wake();
                }
            })
        });
        job
    }

    pub(crate) fn fail(&mut self, title: impl Into<String>, refusal: impl Into<Refusal>) {
        if std::mem::take(&mut self.opening) {
            // What had the keyboard before gets it back.
            self.events.push(Event::TerminalChosen);
        }
        self.events.push(Event::Failed {
            title: title.into(),
            refusal: refusal.into(),
        });
    }

    /// Shows the window as it was when `saved` was written.
    pub fn restore(&mut self, mut saved: Saved) {
        fn read<T: DeserializeOwned>(saved: &mut Saved, name: &str, into: &mut T) {
            if let Some(value) = saved::take(saved, name) {
                *into = value;
            }
        }
        self.recovery = saved::Recovery::take(&mut saved);
        read(&mut saved, "page", &mut self.page);
        self.last_work = saved::take(&mut saved, "lastWork");
        read(&mut saved, "splits", &mut self.splits);
        read(&mut saved, "presenting", &mut self.presenting);
        self.panels = saved::by_project(&mut saved, "panels");
        self.colors = saved::by_project(&mut saved, "projectColors");
        read(&mut saved, "panelMode", &mut self.panel_mode);
        read(&mut saved, "mainShare", &mut self.main_share);
        // Where the edge stood at first in earlier versions, which wrote it down also when nobody had dragged it.
        if (self.main_share - 1. / 2.4).abs() < 1e-6 {
            self.main_share = MAIN_SHARE;
        }
        read(&mut saved, "sidebar", &mut self.sidebar);
        self.set_sidebar_width(self.sidebar.width);
        read(&mut saved, "terminalNumbers", &mut self.numbers);
        read(&mut saved, "chats", &mut self.views);
        read(&mut saved, "start", &mut self.chosen);
        read(&mut saved, "inventory", &mut self.inventory);
        self.drafts.restore(&mut saved);
        self.reviews.restore(&mut saved);
        saved.retain(|name, _| {
            !matches!(
                name.as_str(),
                "sidebarOpen" | "sidebarWidth" | "projectOrder" | "openProjectGroups" | "tabs" | "arrangements"
            ) && !name.starts_with("groupOrder-")
        });
        self.kept = saved;
        self.starts.clear();
        self.derive();
    }

    /// What `restore` needs to show the window as it is now.
    pub fn saved(&self) -> Saved {
        let mut saved = self.kept.clone();
        let own = json!({
            "page": self.page,
            "splits":self.splits,
            "presenting":self.presenting,
            "inventory": self.inventory,
            "terminalNumbers": self.numbers,
            "chats": self.views,
            "start": self.chosen,
            "panels": saved::records(&self.panels),
            "projectColors": saved::records(&self.colors),
            "panelMode": self.panel_mode,
            "mainShare": self.main_share,
            "sidebar": self.sidebar,
        });
        if let Some(page) = &self.last_work {
            saved.insert("lastWork".into(), json!(page));
        }
        self.drafts.save(&mut saved);
        self.reviews.save(&mut saved);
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
    pub fn keep(&mut self, name: &str, value: impl Serialize) {
        let value = json!(value);
        if self.kept.get(name) != Some(&value) {
            self.kept.insert(name.into(), value);
        }
    }

    fn set(&mut self, snapshot: Arc<Snapshot>) {
        self.snapshot = snapshot;
        self.derive();
        self.follow();
        self.take_seats();
        self.follow_chats();
        self.follow_errands();
        self.follow_going_on();
    }

    /// Works out what follows from the snapshot, once for each and not on every frame.
    fn derive(&mut self) {
        self.groups = project_groups(&self.snapshot.state);
        self.doing = Doing::of(&self.snapshot.state, &self.groups);
        self.follow_remotes();
        self.sort_groups();
        for group in &self.groups {
            self.sidebar.ensure(&group.key);
            self.recovery
                .recover(group, &mut self.panels, &mut self.colors, &mut self.returned);
            if !self.favicons.contains_key(&group.key) {
                self.favicons.insert(group.key.clone(), project::favicon_of(group));
            }
        }
        let asks = open_asks(&self.snapshot, &self.groups);
        self.answered
            .retain(|key| asks.iter().any(|a| ask_key(a.ask.environment_id, a.ask.info) == *key));
        self.prune_seen();
        self.follow_waiting();
        self.automations = self
            .snapshot
            .automations
            .values()
            .flatten()
            .filter(|a| serde_json::to_value(a.status).is_ok_and(|s| s == "active"))
            .count();
        let mut numbers = std::mem::take(&mut self.numbers);
        numbers.retain(|pane| self.has_place(pane));
        let live = self.live_sessions(&mut numbers);
        self.numbers = numbers;
        self.drop_archived();
        let changes = self.inventory.prune(&live);
        self.track(changes);
        self.last_agent
            .retain(|key, _| self.inventory.by_project.contains_key(key));
        let terminals = self.terminals.as_ref();
        self.statuses.follow(&mut self.inventory, &self.groups, terminals);
        if matches!(self.page, Page::Home | Page::Project(_))
            && let Some(row) = self.focused_row().cloned()
        {
            self.page = Page::Item(self.item_of(&row));
            self.remember_focus();
        }
        self.refresh_project();
    }

    fn refresh_project(&mut self) {
        self.forget_folds();
        self.offer_start();
        self.derive_project();
    }

    fn derive_project(&mut self) {
        if let Some((group, session)) = self.group().zip(self.session()) {
            let (key, pane) = (group.key.clone(), session.key());
            self.last_agent.insert(key, pane);
        }
        self.project = self.group().zip(self.member()).map(|(group, member)| {
            let last = self.tab().and_then(|_| self.last_agent.get(&group.key));
            project::project_data(&self.snapshot, group, member, self.session(), last)
        });
        self.follow_work_place();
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

    /// What the tabs follow.
    fn live_sessions(&self, numbers: &mut Numbers) -> LiveSessions {
        let state = &self.snapshot.state;
        let above = |s| std::iter::successors(state.starter(s), |by| state.starter(by));
        let with_agents: HashSet<RowId> = state.sessions.iter().flat_map(above).map(Session::key).collect();
        let history = List::Earlier;
        let may_answer = |on: &&str| why_unread(state, on, List::Sessions).is_none();
        let unread: HashSet<&str> = reading(state, &history).filter(may_answer).collect();
        let mut sessions = vec![];
        for group in &self.groups {
            let mut listed: Vec<&Session> = group.listed().collect();
            listed.sort_by(|a, b| by_creation(a, b));
            for session in listed {
                let (parent_environment_id, parent_id) = session.started_by().unzip();
                // Its starter can still come with the history. Until then it stays as it was.
                let is_unsure =
                    state.starter(session).is_none() && parent_environment_id.is_some_and(|on| unread.contains(on));
                let had_row = || {
                    let known = self.inventory.find(&session.key());
                    known.is_some_and(|(_, entry)| entry.top_level)
                };
                sessions.push(LiveSession {
                    environment_id: session.environment_id().into(),
                    session_id: session.id().into(),
                    project_key: group.key.clone(),
                    title: session.session.title.clone(),
                    is_top: match is_unsure {
                        true => had_row(),
                        false => group.is_main(session),
                    },
                    running: session.is_live(),
                    has_agents: with_agents.contains(&session.key()),
                    parent_id: parent_id.map(String::from),
                    parent_environment_id: parent_environment_id.map(String::from),
                });
            }
        }
        LiveSessions {
            sessions,
            terminals: self
                .terminals
                .as_ref()
                .map(|core| core.in_projects(&self.groups, numbers)),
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

    /// Where a view starts work of its own.
    pub fn work(&self) -> &Work {
        &self.work
    }

    /// Hears what changes from now on.
    pub(crate) fn hear_news(&self) -> broadcast::Receiver<News> {
        self.news.subscribe()
    }

    pub fn page(&self) -> &Page {
        &self.page
    }

    /// The projects in sidebar order, each merged across its machines.
    pub fn groups(&self) -> &[ProjectGroup] {
        &self.groups
    }

    pub fn group_of(&self, project: &ProjectKey) -> Option<&ProjectGroup> {
        self.groups.iter().find(|group| &group.key == project)
    }

    /// The project on screen.
    pub fn group(&self) -> Option<&ProjectGroup> {
        match &self.page {
            Page::Home => self.groups.first(),
            Page::Project(key) => self.group_of(key),
            Page::Item(item) => self.group_of(self.inventory.find(self.splits.focused(item)?)?.0),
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

    /// The active automations of every machine.
    pub fn automation_count(&self) -> usize {
        self.automations
    }

    /// Whether this computer has vibest: true until it was looked for and not found.
    pub fn is_installed(&self) -> bool {
        self.is_installed
    }

    /// Whether the person can see the window: not while it is hidden, minimized or covered.
    pub fn visible(&self) -> bool {
        self.visible
    }

    pub fn set_visible(&mut self, visible: bool) {
        if self.visible != visible {
            self.visible = visible;
            self.follow_chats();
        }
    }

    /// Shows a page. What a project shows then has the keyboard.
    pub fn open(&mut self, page: Page) {
        if let Page::Project(project) = &page {
            let row = self.home_row(project).cloned();
            self.close_page_in_use(project, row.as_ref());
            if let Some(row) = row {
                self.focus_row(&row);
                return;
            }
        }
        self.show(page);
    }

    fn show(&mut self, page: Page) {
        if matches!(page, Page::Attention | Page::Settings | Page::Automation) {
            if self.group().is_some() {
                self.last_work = Some(self.page.clone());
            }
        } else {
            self.last_work = None;
        }
        self.page = page;
        self.remember_focus();
        self.leave_starts();
        self.opening = false;
        self.in_panel = false;
        self.refresh_project();
        if self.group().is_some() {
            self.events.push(Event::TerminalChosen);
        }
    }

    /// Goes from Attention, Automation or Settings back to the project that was opened last, and answers whether one of
    /// them was open.
    pub fn leave_page(&mut self) -> bool {
        if matches!(self.page, Page::Home | Page::Project(_) | Page::Item(_)) {
            return false;
        }
        // It can be archived by now.
        let page = self.last_work.take().unwrap_or(Page::Home);
        self.open(page);
        true
    }

    /// Hides an attention item that was answered here.
    pub fn answered(&mut self, ask: AskKey) {
        self.answered.insert(ask);
        self.derive();
    }

    /// Asks vibestd to reconnect every peer that is not connected (including one whose runtime mirror here is down).
    /// Failures stay silent; the window shows whatever state vibestd reports.
    pub fn reconnect_disconnected(&self) {
        for environment in &self.snapshot.state.environments {
            if !needs_reconnect(environment) {
                continue;
            }
            let (client, id) = (self.client.clone(), environment.environment_id.to_string());
            self.work.follow(|wake| {
                Box::pin(async move {
                    client.environment_connect(&id).await.ok();
                    wake();
                })
            });
        }
    }
}

fn needs_reconnect(environment: &EnvironmentInfo) -> bool {
    !is_connected(environment)
        || environment
            .here
            .iter()
            .flatten()
            .any(|shown| shown.as_.is_some() && !shown.visible)
}
