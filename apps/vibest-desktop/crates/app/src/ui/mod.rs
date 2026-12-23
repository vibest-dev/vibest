//! The window, laid out like the herdr-app vibest layout (apps/vibest-herdr-app-layout): a light sidebar on the left
//! and rounded panes on the chrome beside it. The page is Attention, Automation, or a project (its sessions' tabs, the
//! selected session's terminal and the Overview, Agents and Issues panel). The connection banner sits on top.

mod form;
mod hub;
mod live_terminal;
mod parts;
mod project;
mod sidebar;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::InputState;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, Styled,
    Subscription, Window, div, px,
};
use tokio::sync::{oneshot, watch};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, is_disconnected, shown_status};

use crate::api::{Call, Calls};
use crate::live::{Problem, Snapshot};
use crate::model::{self, ProjectData, ask_key, open_asks, project_data};
use crate::style::{BODY, EDGE, palette};
use crate::terminal::view::next_frame;

pub use live_terminal::Cores;
use live_terminal::LiveTerminal;
pub use parts::drag_area;
use parts::{color, empty_state, pane};

/// Starts vibest (`$SHELL -lc 'vibest server start'`) and wakes the connection loop.
pub type Start = Arc<dyn Fn() + Send + Sync>;

/// The project panel's tabs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tab {
    Overview,
    Agents,
    Issues,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Page {
    /// The first project.
    Home,
    Attention,
    Automation,
    Project {
        key: String,
        tab: Tab,
    },
}

/// An attention item: (environment id, attention id).
pub type AskKey = (String, String);

/// A read of one session (its terminal screen, or its last reply), read again when the session changes.
#[derive(Default)]
struct Screen {
    /// The session's key and what it last showed (its activity and status), to read again when that changes.
    key: String,
    stamp: String,
    text: Option<String>,
}

/// What reading a session needs: its key and what it last showed, to read again when that changes, and where to ask.
struct Read {
    key: String,
    stamp: String,
    environment_id: String,
    session_id: String,
}

impl Read {
    fn of(session: &Session) -> Self {
        Self {
            key: session.key(),
            stamp: format!("{}:{:?}", session.active_at(), shown_status(session)),
            environment_id: session.environment_id().into(),
            session_id: session.id().into(),
        }
    }
}

pub struct Desktop {
    snapshot: Arc<Snapshot>,
    page: Page,
    /// Derived from the snapshot and the page once per change, not on every frame (hover and scrolling redraw too).
    groups: Vec<ProjectGroup>,
    /// Open attention across every project, without the items answered here.
    open: usize,
    /// Active automations across every environment.
    automations: usize,
    /// The open project's pages.
    project: Option<ProjectData>,
    starting: bool,
    start: Start,
    calls: Calls,
    sidebar_open: bool,
    // Attention.
    selected_ask: Option<AskKey>,
    hovered_ask: Option<AskKey>,
    busy: HashSet<AskKey>,
    /// Resolved or answered here, hidden until the next list read drops them.
    done: HashSet<AskKey>,
    forms: HashMap<AskKey, form::Form>,
    // A project.
    /// The selected session of each project group, by group key.
    sessions: HashMap<String, String>,
    screen: Screen,
    cores: Cores,
    /// The selected session's terminal, while herdr-core runs it here.
    terminal: Option<Entity<LiveTerminal>>,
    /// A session was just chosen: its terminal takes the keyboard.
    focus_terminal: bool,
    panel_open: bool,
    panel_full: bool,
    board: bool,
    closed_issues: bool,
    show_finished: bool,
    search: Option<(Entity<InputState>, Subscription)>,
    /// The last reply of the session the selected attention item asks from (`session.get`).
    reply: Screen,
    /// What vibestd said when it refused to resolve an item; the item stays open to try again.
    refusals: HashMap<AskKey, String>,
    /// Each project group's favicon on this machine, looked up once per group.
    favicons: HashMap<String, Option<PathBuf>>,
}

/// The sidebar's top row: the traffic lights sit in it (main.rs places them).
pub const TITLE_BAR: f32 = 40.;

impl Desktop {
    pub fn new(snapshot: Arc<Snapshot>, start: Start, calls: Calls, cores: Cores, cx: &mut Context<Self>) -> Self {
        let mut desktop = Self {
            snapshot,
            page: Page::Home,
            groups: vec![],
            open: 0,
            automations: 0,
            project: None,
            starting: false,
            start,
            calls,
            sidebar_open: true,
            selected_ask: None,
            hovered_ask: None,
            busy: HashSet::new(),
            done: HashSet::new(),
            forms: HashMap::new(),
            sessions: HashMap::new(),
            screen: Screen::default(),
            cores,
            terminal: None,
            focus_terminal: false,
            panel_open: true,
            panel_full: false,
            board: true,
            closed_issues: false,
            show_finished: false,
            search: None,
            reply: Screen::default(),
            refusals: HashMap::new(),
            favicons: HashMap::new(),
        };
        desktop.derive();
        desktop.follow_screen(cx);
        desktop
    }

    fn derive(&mut self) {
        self.groups = model::groups(&self.snapshot);
        for group in &self.groups {
            if !self.favicons.contains_key(&group.key) {
                self.favicons.insert(group.key.clone(), parts::favicon_of(group));
            }
        }
        let asks = open_asks(&self.snapshot, &self.groups);
        self.done
            .retain(|key| asks.iter().any(|a| ask_key(a.ask.environment_id, a.ask.info) == *key));
        self.open = asks.len() - self.done.len();
        self.automations = self
            .snapshot
            .automations
            .values()
            .flatten()
            .filter(|a| serde_json::to_value(a.status).is_ok_and(|s| s == "active"))
            .count();
        self.project = self.current().map(|(group, _)| project_data(&self.snapshot, group));
    }

    /// Shows each snapshot the connection loop publishes.
    pub fn watch(
        mut receiver: watch::Receiver<Arc<Snapshot>>,
        start: Start,
        calls: Calls,
        cores: Cores,
        cx: &mut Context<Self>,
    ) -> Self {
        let first = receiver.borrow_and_update().clone();
        cx.spawn(async move |this, cx| {
            while receiver.changed().await.is_ok() {
                let snapshot = receiver.borrow_and_update().clone();
                if this.update(cx, |desktop, cx| desktop.set(snapshot, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();
        Self::new(first, start, calls, cores, cx)
    }

    pub fn set(&mut self, snapshot: Arc<Snapshot>, cx: &mut Context<Self>) {
        self.starting = false;
        self.snapshot = snapshot;
        self.derive();
        self.follow_screen(cx);
        cx.notify();
    }

    pub fn page(&self) -> &Page {
        &self.page
    }

    pub fn open(&mut self, page: Page, cx: &mut Context<Self>) {
        self.page = page;
        self.show_finished = false;
        self.derive();
        self.follow_screen(cx);
        cx.notify();
    }

    fn toggle_sidebar(&mut self, cx: &mut Context<Self>) {
        self.sidebar_open = !self.sidebar_open;
        cx.notify();
    }

    fn start_vibest(&mut self, cx: &mut Context<Self>) {
        self.starting = true;
        (self.start)();
        cx.notify();
    }

    fn current(&self) -> Option<(&ProjectGroup, Tab)> {
        match &self.page {
            Page::Home => self.groups.first().map(|g| (g, Tab::Overview)),
            Page::Project { key, tab } => self.groups.iter().find(|g| &g.key == key).map(|g| (g, *tab)),
            Page::Attention | Page::Automation => None,
        }
    }

    fn favicon(&self, group: &ProjectGroup) -> Option<&Path> {
        self.favicons.get(&group.key)?.as_deref()
    }

    /// The open project: its group, its tab and what its pages show.
    fn project(&self) -> Option<(&ProjectGroup, Tab, &ProjectData)> {
        let (group, tab) = self.current()?;
        Some((group, tab, self.project.as_ref()?))
    }

    /// The selected session of a project: the one chosen last (a tab, or the session an attention item opened, which
    /// may be a subagent), else its first tab.
    fn selected_session<'g>(&self, group: &'g ProjectGroup) -> Option<&'g Session> {
        let chosen = self.sessions.get(&group.key);
        group
            .sessions
            .iter()
            .find(|s| chosen == Some(&s.key()))
            .or_else(|| group.tops.first())
    }

    fn select_session(&mut self, group_key: String, session_key: String, cx: &mut Context<Self>) {
        self.sessions.insert(group_key, session_key);
        self.focus_terminal = true;
        self.follow_screen(cx);
        cx.notify();
    }

    fn shown_session(&self) -> Option<&Session> {
        self.current().and_then(|(group, _)| self.selected_session(group))
    }

    /// Attaches the shown session's terminal and lets go of the one shown before.
    fn follow_terminal(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let session = self.shown_session();
        let place = session.and_then(|s| self.cores.place(&s.session)).and_then(Result::ok);
        if place.as_ref() != self.terminal.as_ref().map(|t| t.read(cx).place()) {
            let directory = session.filter(|s| s.local).map(|s| PathBuf::from(&s.session.directory));
            let cores = self.cores.clone();
            self.terminal = place.map(|place| cx.new(|cx| LiveTerminal::new(place, directory, cores, window, cx)));
        }
        let chosen = std::mem::take(&mut self.focus_terminal);
        if let Some(terminal) = &self.terminal {
            terminal.update(cx, |terminal, cx| match (self.panel_full, chosen) {
                (true, _) => terminal.hide(cx),
                (false, true) => terminal.focus(window, cx),
                (false, false) => {}
            });
        }
    }

    /// Whether the shown session's own terminal is on screen, so that its text need not be read.
    fn shows_live(&self, session: &Session, cx: &Context<Self>) -> bool {
        self.terminal.as_ref().is_some_and(|terminal| {
            let terminal = terminal.read(cx);
            terminal.is_live() && self.cores.place(&session.session) == Some(Ok(terminal.place().clone()))
        })
    }

    /// Reads the shown session's screen when it changed since the last read, on a disconnected machine once it is
    /// back.
    fn follow_screen(&mut self, cx: &mut Context<Self>) {
        let Some(session) = self
            .shown_session()
            .filter(|s| !is_disconnected(&self.snapshot.state, s.environment_id()))
            .filter(|s| !self.shows_live(s, cx))
        else {
            return;
        };
        let read = Read::of(session);
        self.read_session(
            |desktop| &mut desktop.screen,
            read,
            |environment_id, session_id, reply| Call::Screen {
                environment_id,
                session_id,
                reply,
            },
            cx,
        );
    }

    /// Reads the last reply of the session an attention item asks from, when it changed since the last read.
    fn follow_reply(&mut self, read: Read, cx: &mut Context<Self>) {
        self.read_session(
            |desktop| &mut desktop.reply,
            read,
            |environment_id, session_id, reply| Call::LastReply {
                environment_id,
                session_id,
                reply,
            },
            cx,
        );
    }

    /// Reads a session into `slot` when it changed since the slot's last read; an answer lands only when nothing
    /// newer was asked meanwhile.
    fn read_session(
        &mut self,
        slot: fn(&mut Self) -> &mut Screen,
        read: Read,
        call: fn(String, String, oneshot::Sender<Option<String>>) -> Call,
        cx: &mut Context<Self>,
    ) {
        let Read {
            key,
            stamp,
            environment_id,
            session_id,
        } = read;
        let screen = slot(self);
        if screen.key == key && screen.stamp == stamp {
            return;
        }
        if screen.key != key {
            screen.text = None;
        }
        (screen.key, screen.stamp) = (key.clone(), stamp.clone());
        let (reply, answer) = oneshot::channel();
        if self.calls.send(call(environment_id, session_id, reply)).is_err() {
            return;
        }
        cx.spawn(async move |this, cx| {
            let text = answer.await.ok().flatten();
            let _ = this.update(cx, |desktop, cx| {
                let screen = slot(desktop);
                if screen.key == key && screen.stamp == stamp {
                    screen.text = text;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// Resolves an attention item, with an answer for its session when the form gave one.
    fn resolve(&mut self, key: AskKey, project_id: String, message: Option<String>, cx: &mut Context<Self>) {
        if !self.busy.insert(key.clone()) {
            return;
        }
        self.refusals.remove(&key);
        let (reply, answer) = tokio::sync::oneshot::channel();
        let call = Call::Resolve {
            environment_id: key.0.clone(),
            project_id,
            attention_id: key.1.clone(),
            message,
            reply,
        };
        let _ = self.calls.send(call);
        cx.notify();
        cx.spawn(async move |this, cx| {
            let done = answer
                .await
                .unwrap_or_else(|_| Err("vibest stopped before it answered.".into()));
            let _ = this.update(cx, |desktop, cx| {
                desktop.busy.remove(&key);
                match done {
                    Ok(()) => {
                        desktop.done.insert(key.clone());
                        desktop.forms.remove(&key);
                        desktop.derive();
                    }
                    Err(refusal) => {
                        desktop.refusals.insert(key.clone(), refusal);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn banner(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let element = match self.snapshot.problem.as_ref()? {
            Problem::NotRunning => h_flex()
                .gap_3()
                .child(
                    Alert::warning("not-running", "Start it to see your projects and agents.")
                        .title("vibest is not running")
                        .flex_1(),
                )
                .child(
                    Button::new("start-vibest")
                        .primary()
                        .label("Start vibest")
                        .loading(self.starting)
                        .on_click(cx.listener(|this, _, _, cx| this.start_vibest(cx))),
                )
                .into_any_element(),
            Problem::Refused { message, action } => {
                let text = match action {
                    Some(action) => format!("{message} Run: {action}"),
                    None => message.clone(),
                };
                div()
                    .id("refused")
                    .child(Alert::error("refused-alert", text).title("vibest refused the connection"))
                    .test_support()
                    .into_any_element()
            }
        };
        Some(div().pb(px(EDGE)).child(element).into_any_element())
    }

    fn body(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        match self.page.clone() {
            Page::Attention => return hub::attention(self, window, cx),
            Page::Automation => return hub::automation(self, cx),
            _ => {}
        }
        if self.project().is_some() {
            return project::page(self, window, cx);
        }
        let empty = if !self.snapshot.state.note.is_empty() {
            div().into_any_element()
        } else if self.groups.is_empty() {
            empty_state(
                IconName::Folder,
                "No projects",
                Some("Add a project from a terminal: vibest project add <folder>"),
            )
        } else {
            empty_state(
                IconName::Inbox,
                "Not found",
                Some("This page doesn't exist, or its project is not listed."),
            )
        };
        pane(cx)
            .flex_1()
            .child(parts::bar(cx).child(drag_area().flex_1()))
            .child(div().flex_1().flex().items_center().justify_center().child(empty))
            .into_any_element()
    }
}

impl Render for Desktop {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        next_frame();
        self.follow_terminal(window, cx);
        let p = palette(cx);
        let body = self.body(window, cx);
        let banner = self.banner(cx);
        let sidebar = sidebar::sidebar(self, cx);
        h_flex()
            .size_full()
            .bg(color(p.chrome))
            .text_size(px(BODY))
            .text_color(color(p.foreground))
            .child(sidebar)
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .py(px(EDGE))
                    .pr(px(EDGE))
                    .when(!self.sidebar_open, |content| content.pl(px(EDGE)))
                    .children(banner)
                    .child(h_flex().flex_1().min_h_0().gap(px(EDGE)).child(body)),
            )
    }
}
