//! The window: a flat Projects sidebar and the page beside it (Project Overview, Agents, Issues, or Attention), with the
//! connection banner on top. Behaviour follows apps/vibest-web/src/views (shell.tsx, project.tsx, common.tsx).

mod project;
mod sidebar;

use std::sync::Arc;

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::empty::{Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyMediaVariant, EmptyTitle};
use gpui_kit::component::{ActiveTheme, Icon, Sizable, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, FontWeight, Hsla, InteractiveElement, IntoElement, MouseButton, ParentElement, Render,
    SharedString, StatefulInteractiveElement, Styled, Window, WindowControlArea, div, px,
};
use tokio::sync::watch;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, status_label, status_tone};

use crate::live::{Problem, Snapshot};
use crate::model::{self, ProjectData, open_asks, project_data};
use crate::style::{color, tokens};

/// Starts vibest (`$SHELL -lc 'vibest server start'`) and wakes the connection loop.
pub type Start = Arc<dyn Fn() + Send + Sync>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tab {
    Overview,
    Agents,
    Issues,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Page {
    /// The first project's Overview.
    Home,
    Attention,
    Project {
        key: String,
        tab: Tab,
    },
}

pub struct Desktop {
    snapshot: Arc<Snapshot>,
    page: Page,
    /// Derived from the snapshot and the page once per change, not on every frame (hover and scrolling redraw too).
    groups: Vec<ProjectGroup>,
    /// Open attention across every project.
    open: usize,
    /// The open project's pages.
    project: Option<ProjectData>,
    starting: bool,
    start: Start,
    show_finished: bool,
    show_closed: bool,
    sidebar_open: bool,
}

/// The window's title-bar row: the traffic lights sit in the sidebar and the card's header is level with them.
pub const TITLE_BAR: f32 = 52.;
/// The card's gap to the window edge.
pub const MARGIN: f32 = 6.;
const HEADER: f32 = TITLE_BAR - 2. * MARGIN;

impl Desktop {
    pub fn new(snapshot: Arc<Snapshot>, start: Start) -> Self {
        let mut desktop = Self {
            snapshot,
            page: Page::Home,
            groups: vec![],
            open: 0,
            project: None,
            starting: false,
            start,
            show_finished: false,
            show_closed: false,
            sidebar_open: true,
        };
        desktop.derive();
        desktop
    }

    fn derive(&mut self) {
        self.groups = model::groups(&self.snapshot);
        self.open = open_asks(&self.snapshot, &self.groups).len();
        self.project = self.current().map(|(group, _)| project_data(&self.snapshot, group));
    }

    /// Shows each snapshot the connection loop publishes.
    pub fn watch(mut receiver: watch::Receiver<Arc<Snapshot>>, start: Start, cx: &mut Context<Self>) -> Self {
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
        Self::new(first, start)
    }

    pub fn set(&mut self, snapshot: Arc<Snapshot>, cx: &mut Context<Self>) {
        self.starting = false;
        self.snapshot = snapshot;
        self.derive();
        cx.notify();
    }

    pub fn page(&self) -> &Page {
        &self.page
    }

    pub fn open(&mut self, page: Page, cx: &mut Context<Self>) {
        self.page = page;
        self.show_finished = false;
        self.show_closed = false;
        self.derive();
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
        Some(div().px_4().pb_2().child(element).into_any_element())
    }

    fn current(&self) -> Option<(&ProjectGroup, Tab)> {
        match &self.page {
            Page::Home => self.groups.first().map(|g| (g, Tab::Overview)),
            Page::Project { key, tab } => self.groups.iter().find(|g| &g.key == key).map(|g| (g, *tab)),
            Page::Attention => None,
        }
    }

    /// The open project: its group, its tab and what its pages show.
    fn project(&self) -> Option<(&ProjectGroup, Tab, &ProjectData)> {
        let (group, tab) = self.current()?;
        Some((group, tab, self.project.as_ref()?))
    }

    /// The card's header, level with the traffic lights: what is open on the left; the connection note, the project's
    /// tabs and its folder on the right.
    fn header(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let note = self.snapshot.state.note.clone();
        let muted = cx.theme().muted_foreground;
        let current = self.project();
        let title = |mark: AnyElement, name: SharedString, crumb: Option<String>| {
            h_flex()
                .gap_2p5()
                .min_w_0()
                .child(mark)
                .child(
                    div()
                        .text_size(px(15.))
                        .font_weight(FontWeight::MEDIUM)
                        .truncate()
                        .child(name),
                )
                .when_some(crumb, |row, crumb| {
                    row.child(div().text_color(muted).child("/"))
                        .child(div().text_color(muted).truncate().child(crumb))
                })
        };
        let left = match (&self.page, current) {
            (Page::Attention, _) => Some(title(
                sidebar::glyph(IconName::Inbox, cx).into_any_element(),
                "Attention".into(),
                Some(format!("{} open", self.open)),
            )),
            (_, Some((group, ..))) => Some(title(
                sidebar::avatar(&group.label).into_any_element(),
                group.label.clone().into(),
                model::elsewhere(group),
            )),
            _ => None,
        };
        let folder = current.and_then(|(group, ..)| {
            group
                .members
                .iter()
                .find(|m| m.place.label.is_none())
                .map(|m| std::path::PathBuf::from(&m.project.project.directory))
        });
        h_flex()
            .h(px(HEADER))
            .flex_shrink_0()
            .pl_3()
            .pr_2()
            .gap_3()
            .children(left)
            .child(drag_area().flex_1())
            .when(!note.is_empty(), |bar| bar.child(div().text_color(muted).child(note)))
            .when_some(current, |bar, (group, tab, data)| {
                bar.child(project::tabs(group, tab, data, cx))
            })
            .when_some(folder, |bar, folder| {
                bar.child(
                    Button::new("open-folder")
                        .ghost()
                        .small()
                        .icon(IconName::FolderOpen)
                        .tooltip("Open the project folder")
                        .on_click(move |_, _, cx| cx.open_with_system(&folder)),
                )
            })
    }

    fn body(&self, cx: &mut Context<Self>) -> AnyElement {
        if self.page == Page::Attention {
            return project::attention(&self.snapshot, &self.groups, cx);
        }
        match self.project() {
            Some((group, tab, data)) => project::page(self, group, tab, data, cx),
            None if !self.snapshot.state.note.is_empty() => div().into_any_element(),
            None if self.groups.is_empty() => empty_state(
                IconName::Folder,
                "No projects",
                Some("Add a project from a terminal: vibest project add <folder>"),
                cx,
            ),
            None => empty_state(
                IconName::Inbox,
                "Not found",
                Some("This page doesn't exist, or its project is not listed."),
                cx,
            ),
        }
    }
}

impl Render for Desktop {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let selected = self.current().map(|(g, _)| g.key.as_str());
        h_flex()
            .size_full()
            .bg(cx.theme().sidebar)
            .text_size(px(14.))
            .text_color(cx.theme().foreground)
            .child(sidebar::sidebar(
                &self.groups,
                &self.page,
                selected,
                self.open,
                self.sidebar_open,
                cx,
            ))
            .child(
                div().flex_1().min_w_0().h_full().py(px(MARGIN)).pr(px(MARGIN)).child(
                    v_flex()
                        .size_full()
                        .rounded(px(12.))
                        .border_1()
                        .border_color(cx.theme().border)
                        .bg(cx.theme().background)
                        .shadow_xs()
                        .overflow_hidden()
                        .child(self.header(cx))
                        .children(self.banner(cx))
                        .child(
                            div().id("page").flex_1().overflow_y_scroll().child(
                                v_flex()
                                    .w_full()
                                    .max_w(px(800.))
                                    .mx_auto()
                                    .px_8()
                                    .pt_4()
                                    .pb_8()
                                    .gap_6()
                                    .child(self.body(cx)),
                            ),
                        ),
                ),
            )
    }
}

/// Blank title-bar room: drags the window, and a double click zooms it as the system title bar would.
pub fn drag_area() -> gpui_kit::Div {
    div()
        .h_full()
        .window_control_area(WindowControlArea::Drag)
        .on_mouse_down(MouseButton::Left, |event, window, cx| {
            cx.stop_propagation();
            match event.click_count {
                2 => window.titlebar_double_click(),
                _ => window.start_window_move(),
            }
        })
}

/// The colour a status word is drawn in (common.tsx `statusTone`).
pub fn tone(status: AgentStatus, cx: &App) -> Hsla {
    let c = &tokens(cx).colors;
    color(match (status, status_tone(status)) {
        (AgentStatus::Error, _) => c.destructive_foreground,
        (_, "working") => c.info_foreground,
        (_, "blocked") => c.warning_foreground,
        (_, "done") => c.success_foreground,
        _ => c.muted_foreground,
    })
}

pub fn status_word(status: AgentStatus, cx: &App) -> impl IntoElement {
    div()
        .text_size(px(13.))
        .text_color(tone(status, cx))
        .child(status_label(status))
}

pub fn empty_state(icon: IconName, title: &str, description: Option<&str>, cx: &App) -> AnyElement {
    let mut header = EmptyHeader::new()
        .media(
            EmptyMedia::new()
                .with_variant(EmptyMediaVariant::Icon)
                .child(Icon::new(icon)),
        )
        .title(EmptyTitle::new().child(SharedString::from(title.to_string())));
    if let Some(description) = description {
        header = header.description(EmptyDescription::new().child(SharedString::from(description.to_string())));
    }
    let _ = cx;
    Empty::new().header(header).into_any_element()
}

/// A small outlined label, such as a machine name.
pub fn chip(text: impl Into<SharedString>, cx: &App) -> impl IntoElement {
    div()
        .px_1p5()
        .rounded(px(4.))
        .border_1()
        .border_color(cx.theme().border)
        .text_xs()
        .text_color(cx.theme().muted_foreground)
        .child(text.into())
}

pub fn small_icon(icon: IconName, color: Hsla) -> Icon {
    Icon::new(icon).xsmall().text_color(color)
}
