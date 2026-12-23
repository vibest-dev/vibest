//! The window, laid out like the herdr-app vibest layout (apps/vibest-herdr-app-layout): a light sidebar on the left
//! and rounded panes on the chrome beside it. The page is Attention, Automation, or a project (its sessions' tabs, the
//! selected session's terminal and the Overview, Agents and Issues panel). The connection banner sits on top.

mod agents;
mod form;
mod hub;
mod issues;
mod live_terminal;
mod overview;
mod panel_tabs;
mod parts;
mod project;
mod sidebar;
mod topbar;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::InputState;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, DragMoveEvent, Entity, InteractiveElement, IntoElement, ParentElement,
    Pixels, Point, Render, Styled, Subscription, Window, div, point, px,
};
use tokio::sync::watch;
use vibest_api::types::AttentionResolveInput;
use vibest_api::{Client, Target};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, is_disconnected, shown_status};

use crate::glass;
use crate::live::{Problem, Snapshot};
use crate::model::{self, ProjectData, ask_key, open_asks, project_data};
use crate::style::{
    BODY, EDGE, LIGHTS_INSET, LIGHTS_LEFT, LIGHTS_TOP, PANEL_WEIGHT, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH, palette,
};
use crate::terminal::view::next_frame;

pub use live_terminal::Cores;
use live_terminal::LiveTerminal;
use parts::{Reveal, color, divider, empty_state, pane};

/// Starts vibest (`$SHELL -lic 'vibest server start'`) and wakes the connection loop.
pub type Start = Arc<dyn Fn() + Send + Sync>;

/// The project panel's tabs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tab {
    Overview,
    Agents,
    Issues,
}

impl Tab {
    fn label(self) -> &'static str {
        match self {
            Self::Overview => "Overview",
            Self::Agents => "Agents",
            Self::Issues => "Issues",
        }
    }
}

/// How a project page shares its room (layout-tree.ts panelMode).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PanelMode {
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
    fn is_full(self) -> bool {
        matches!(self, Self::Panel | Self::Chat)
    }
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
    client: Client,
    sidebar_open: bool,
    sidebar_width: f32,
    sidebar_lists: Reveal,
    copied_login: Option<String>,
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
    session_tabs: Reveal,
    screen: Screen,
    panel: PanelMode,
    /// The conversation's share of the room it has beside the panel.
    main_share: f32,
    panel_strip: Reveal,
    cores: Cores,
    /// The terminal of each session shown so far, by session key, until its tab goes. Hidden ones stay attached.
    terminals: HashMap<String, Entity<LiveTerminal>>,
    /// A session was just chosen: its terminal takes the keyboard.
    focus_terminal: bool,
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

/// What a drag on the sidebar's right edge carries.
struct SidebarEdge;

/// Where main.rs puts AppKit's traffic lights: the sidebar's header, or with the sidebar hidden the page's first bar,
/// leaves room for them.
pub const TRAFFIC_LIGHTS: Point<Pixels> = point(px(LIGHTS_LEFT), px(LIGHTS_TOP));

impl Desktop {
    pub fn new(snapshot: Arc<Snapshot>, start: Start, client: Client, cores: Cores, cx: &mut Context<Self>) -> Self {
        let mut desktop = Self {
            snapshot,
            page: Page::Home,
            groups: vec![],
            open: 0,
            automations: 0,
            project: None,
            starting: false,
            start,
            client,
            sidebar_open: true,
            sidebar_width: SIDEBAR_WIDTH,
            sidebar_lists: Reveal::default(),
            copied_login: None,
            selected_ask: None,
            hovered_ask: None,
            busy: HashSet::new(),
            done: HashSet::new(),
            forms: HashMap::new(),
            sessions: HashMap::new(),
            session_tabs: Reveal::default(),
            screen: Screen::default(),
            panel: PanelMode::Split,
            main_share: 1. / (1. + PANEL_WEIGHT),
            panel_strip: Reveal::default(),
            cores,
            terminals: HashMap::new(),
            focus_terminal: false,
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
        client: Client,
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
        Self::new(first, start, client, cores, cx)
    }

    pub fn set(&mut self, snapshot: Arc<Snapshot>, cx: &mut Context<Self>) {
        self.starting = false;
        self.snapshot = snapshot;
        self.derive();
        self.close_terminals(cx);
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

    fn set_panel(&mut self, panel: PanelMode, cx: &mut Context<Self>) {
        self.panel = panel;
        cx.notify();
    }

    /// Shows a tab of the open project's panel, in place of the conversation when that is in full screen.
    fn show_tab(&mut self, tab: Tab, cx: &mut Context<Self>) {
        let Some(key) = self.current().map(|(group, _)| group.key.clone()) else {
            return;
        };
        if self.panel == PanelMode::Chat {
            self.panel = PanelMode::Panel;
        }
        self.open(Page::Project { key, tab }, cx);
    }

    /// Whether this tab of the panel is the one shown.
    fn shows_tab(&self, tab: Tab) -> bool {
        self.panel != PanelMode::Chat && self.current().is_some_and(|(_, shown)| shown == tab)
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
        self.close_terminals(cx);
        self.follow_screen(cx);
        cx.notify();
    }

    fn shown_session(&self) -> Option<&Session> {
        self.current().and_then(|(group, _)| self.selected_session(group))
    }

    /// Every session with a tab: each project's own, and the subagent it has selected.
    fn tabs(&self) -> impl Iterator<Item = &Session> {
        self.groups
            .iter()
            .flat_map(move |group| group.tops.iter().chain(self.selected_session(group)))
    }

    /// Lets go of the terminals whose tab is gone, and of those whose session is in another terminal now.
    fn close_terminals(&mut self, cx: &Context<Self>) {
        let mut open = std::mem::take(&mut self.terminals);
        self.terminals = self
            .tabs()
            .filter_map(|session| {
                let place = self.cores.place(&session.session)?.ok()?;
                open.remove_entry(&session.key())
                    .filter(|(_, terminal)| *terminal.read(cx).place() == place)
            })
            .collect();
    }

    /// Tells each terminal whether it is on screen, and makes the shown session's the first time it is.
    fn follow_terminal(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let chosen = std::mem::take(&mut self.focus_terminal);
        let shown = self.shown_session().filter(|_| !self.panel_full);
        let key = shown.map(Session::key);
        for (hidden, terminal) in &self.terminals {
            if Some(hidden) != key.as_ref() {
                terminal.update(cx, |terminal, cx| terminal.hide(cx));
            }
        }
        let (Some(session), Some(key)) = (shown, key) else {
            return;
        };
        let attached = self.terminals.get(&key).cloned();
        let terminal = match attached {
            Some(terminal) => terminal,
            None => {
                let Some(Ok(place)) = self.cores.place(&session.session) else {
                    return;
                };
                let directory = session.local.then(|| PathBuf::from(&session.session.directory));
                let cores = self.cores.clone();
                let terminal = cx.new(|cx| LiveTerminal::new(place, directory, cores, cx));
                self.terminals.insert(key, terminal.clone());
                terminal
            }
        };
        terminal.update(cx, |terminal, cx| {
            terminal.show(window, cx);
            if chosen {
                terminal.focus(window, cx);
            }
        });
    }

    fn terminal_of(&self, session: &Session) -> Option<&Entity<LiveTerminal>> {
        self.terminals.get(&session.key())
    }

    /// Whether the session's own terminal shows, so that its text need not be read.
    fn shows_live(&self, session: &Session, cx: &App) -> bool {
        self.terminal_of(session)
            .is_some_and(|terminal| terminal.read(cx).is_live())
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
            async |client, to, session_id| Some(client.session_read(&to, &session_id).await.ok()?.text),
            cx,
        );
    }

    /// Reads the last reply of the session an attention item asks from, when it changed since the last read.
    fn follow_reply(&mut self, read: Read, cx: &mut Context<Self>) {
        self.read_session(
            |desktop| &mut desktop.reply,
            read,
            async |client, to, session_id| client.session_get(&to, &session_id).await.ok()?.reply?.text,
            cx,
        );
    }

    /// Reads a session into `slot` when it changed since the slot's last read; an answer lands only when nothing
    /// newer was asked meanwhile.
    fn read_session(
        &mut self,
        slot: fn(&mut Self) -> &mut Screen,
        read: Read,
        text: impl AsyncFnOnce(Client, Target, String) -> Option<String> + 'static,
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
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let text = text(client, Target::environment(&environment_id), session_id).await;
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
        let client = self.client.clone();
        let to = Target::project(&key.0, &project_id);
        let input = AttentionResolveInput {
            attention_id: Some(key.1.clone()),
            all: None,
            message,
        };
        cx.notify();
        cx.spawn(async move |this, cx| {
            let done = client.attention_resolve(&to, &input).await;
            let _ = this.update(cx, |desktop, cx| {
                desktop.busy.remove(&key);
                match done {
                    Ok(_) => {
                        desktop.done.insert(key.clone());
                        desktop.forms.remove(&key);
                        desktop.derive();
                    }
                    Err(error) => {
                        desktop.refusals.insert(key.clone(), error.message());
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
        // With the sidebar hidden the traffic lights stand over the banner.
        let banner = div()
            .pb(px(EDGE))
            .when(!self.sidebar_open, |banner| banner.pl(px(LIGHTS_INSET)))
            .child(element);
        Some(banner.into_any_element())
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
                "No projects",
                "Add a project from a terminal: vibest project add <folder>",
                cx,
            )
        } else {
            empty_state(
                "Not found",
                "This page doesn't exist, or its project is not listed.",
                cx,
            )
        };
        pane(cx)
            .flex_1()
            .child(sidebar::first_bar(self, cx))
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
        let sidebar = self.sidebar_open.then(|| sidebar::sidebar(self, cx));
        let window = h_flex()
            .relative()
            .size_full()
            .px(px(EDGE))
            .bg(glass::chrome(cx))
            .text_size(px(BODY))
            .text_color(color(p.foreground))
            .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<SidebarEdge>, _, cx| {
                let width = f32::from(drag.event.position.x - drag.bounds.left()) - EDGE;
                this.sidebar_width = width.round().clamp(SIDEBAR_MIN, SIDEBAR_MAX);
                cx.notify();
            }))
            .when_some(sidebar, |el, sidebar| {
                el.child(sidebar).child(divider("sidebar-edge", SidebarEdge, p))
            })
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .py(px(EDGE))
                    .children(banner)
                    .child(h_flex().id("page").flex_1().min_h_0().child(body).test_support()),
            );
        #[cfg(feature = "driver")]
        let window = window.child(traffic_lights());
        window
    }
}

/// The driver draws the window's own scene, which has no AppKit buttons, so its pictures get discs where AppKit draws
/// them: 12 px wide in the middle of a 14 px button.
#[cfg(feature = "driver")]
fn traffic_lights() -> impl IntoElement {
    h_flex()
        .absolute()
        .left(TRAFFIC_LIGHTS.x + px(1.))
        .top(TRAFFIC_LIGHTS.y + px(1.))
        .gap(px(8.))
        .children(
            ["#ff5f57", "#febc2e", "#28c840"].map(|c| div().size(px(12.)).rounded_full().bg(crate::style::hex(c))),
        )
}
