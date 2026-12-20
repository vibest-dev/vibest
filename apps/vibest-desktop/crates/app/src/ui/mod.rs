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
    AnyElement, App, Context, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, Window, div, px,
};
use tokio::sync::watch;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, status_label, status_tone};

use crate::live::{Problem, Snapshot};
use crate::model::{self, open_asks};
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
    snapshot: Snapshot,
    page: Page,
    starting: bool,
    start: Start,
    show_finished: bool,
    show_closed: bool,
}

impl Desktop {
    pub fn new(snapshot: Snapshot, start: Start) -> Self {
        Self {
            snapshot,
            page: Page::Home,
            starting: false,
            start,
            show_finished: false,
            show_closed: false,
        }
    }

    /// Shows each snapshot the connection loop publishes.
    pub fn watch(mut receiver: watch::Receiver<Snapshot>, start: Start, cx: &mut Context<Self>) -> Self {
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

    pub fn set(&mut self, snapshot: Snapshot, cx: &mut Context<Self>) {
        self.starting = false;
        self.snapshot = snapshot;
        cx.notify();
    }

    pub fn page(&self) -> &Page {
        &self.page
    }

    pub fn open(&mut self, page: Page, cx: &mut Context<Self>) {
        self.page = page;
        self.show_finished = false;
        self.show_closed = false;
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
        Some(div().px_6().pt_4().child(element).into_any_element())
    }

    fn current<'g>(&self, groups: &'g [ProjectGroup]) -> Option<(&'g ProjectGroup, Tab)> {
        match &self.page {
            Page::Home => groups.first().map(|g| (g, Tab::Overview)),
            Page::Project { key, tab } => groups.iter().find(|g| &g.key == key).map(|g| (g, *tab)),
            Page::Attention => None,
        }
    }

    fn top_bar(&self, groups: &[ProjectGroup], cx: &mut Context<Self>) -> impl IntoElement {
        let note = self.snapshot.state.note.clone();
        let muted = cx.theme().muted_foreground;
        h_flex()
            .h(px(48.))
            .flex_shrink_0()
            .px_4()
            .gap_3()
            .border_b_1()
            .border_color(cx.theme().border)
            .when_some(self.current(groups), |bar, (group, tab)| {
                bar.child(project::tabs(&self.snapshot, group, tab, cx))
            })
            .when(self.page == Page::Attention, |bar| {
                bar.child(div().text_sm().font_weight(FontWeight::MEDIUM).child("Attention"))
            })
            .when(!note.is_empty(), |bar| {
                bar.child(div().text_sm().text_color(muted).child(note))
            })
    }

    fn body(&self, groups: &[ProjectGroup], cx: &mut Context<Self>) -> AnyElement {
        if self.page == Page::Attention {
            return project::attention(&self.snapshot, groups, cx);
        }
        match self.current(groups) {
            Some((group, tab)) => project::page(self, group, tab, cx),
            None if !self.snapshot.state.note.is_empty() => div().into_any_element(),
            None if groups.is_empty() => empty_state(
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
        let groups = model::groups(&self.snapshot);
        let open = open_asks(&self.snapshot, &groups).len();
        let selected = self.current(&groups).map(|(g, _)| g.key.clone());
        h_flex()
            .size_full()
            .bg(cx.theme().sidebar)
            .text_color(cx.theme().foreground)
            .child(sidebar::sidebar(
                &self.snapshot,
                &groups,
                &self.page,
                selected.as_deref(),
                open,
                cx,
            ))
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .my_2()
                    .mr_2()
                    .rounded(cx.theme().radius_lg)
                    .border_1()
                    .border_color(cx.theme().border)
                    .bg(cx.theme().background)
                    .overflow_hidden()
                    .child(self.top_bar(&groups, cx))
                    .children(self.banner(cx))
                    .child(
                        div().id("page").flex_1().overflow_y_scroll().child(
                            v_flex()
                                .w_full()
                                .max_w(px(768.))
                                .mx_auto()
                                .px_6()
                                .py_6()
                                .gap_6()
                                .child(self.body(&groups, cx)),
                        ),
                    ),
            )
    }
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
    div().text_xs().text_color(tone(status, cx)).child(status_label(status))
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
