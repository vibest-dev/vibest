//! One flat Projects list that merges a project across machines (shell.tsx), laid out like Monocode's sidebar: the
//! traffic lights and the sidebar toggle on top, each project with its mark as an avatar, its other machines and its
//! status, and Attention with its open count pinned at the bottom.

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{ActiveTheme, Icon, Sizable, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, ElementId, FontWeight, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div, px,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::mark::project_mark;
use vibest_state::model::{project_status, status_label_of};

use super::{Desktop, Page, TITLE_BAR, Tab, drag_area, small_icon, status_word};
use crate::model::elsewhere;
use crate::style::hex;

const WIDTH: f32 = 248.;
/// Room for AppKit's traffic lights (main.rs places them).
const TRAFFIC_LIGHTS: f32 = 76.;
const AVATAR: f32 = 22.;

/// A project's mark: its letters in its colour on a 14% fill, as a rounded square.
pub fn avatar(label: &str) -> impl IntoElement {
    let mark = project_mark(label);
    let tint = hex(mark.color);
    div()
        .size(px(AVATAR))
        .flex_shrink_0()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(6.))
        .bg(tint.opacity(0.14))
        .text_color(tint)
        .text_size(px(11.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(mark.text)
}

/// An icon in the avatar's square, for rows that are not projects.
pub fn glyph(icon: IconName, cx: &App) -> impl IntoElement {
    div()
        .size(px(AVATAR))
        .flex_shrink_0()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(6.))
        .border_1()
        .border_color(cx.theme().border)
        .child(Icon::new(icon).small().text_color(cx.theme().muted_foreground))
}

fn row(id: impl Into<ElementId>, active: bool, cx: &mut Context<Desktop>) -> gpui_kit::Stateful<gpui_kit::Div> {
    let theme = cx.theme();
    let (fill, accent) = (theme.sidebar_accent, theme.sidebar_accent_foreground);
    h_flex()
        .id(id)
        .h(px(34.))
        .px_2()
        .gap_2p5()
        .rounded(px(8.))
        .text_size(px(15.))
        .text_color(theme.sidebar_foreground)
        .hover(move |s| s.bg(fill.opacity(0.6)))
        .when(active, |row| row.bg(fill).text_color(accent))
}

fn project_row(group: &ProjectGroup, active: bool, cx: &mut Context<Desktop>) -> AnyElement {
    let status = project_status(&group.sessions, 0);
    let muted = cx.theme().muted_foreground;
    let key = group.key.clone();
    row(ElementId::Name(format!("project-{}", group.key).into()), active, cx)
        .child(avatar(&group.label))
        .child(div().flex_1().min_w_0().truncate().child(group.label.clone()))
        .when_some(elsewhere(group), |row, on| {
            row.child(
                div()
                    .id(ElementId::Name(format!("elsewhere-{}", group.key).into()))
                    .tooltip(move |window, cx| gpui_kit::component::tooltip::Tooltip::new(on.clone()).build(window, cx))
                    .child(small_icon(IconName::Monitor, muted)),
            )
        })
        .when(status_label_of(status).is_some(), |row| {
            row.child(status_word(status, cx))
        })
        .on_click(cx.listener(move |this, _, _, cx| {
            this.open(
                Page::Project {
                    key: key.clone(),
                    tab: Tab::Overview,
                },
                cx,
            )
        }))
        .test_support()
        .into_any_element()
}

/// The title-bar row: the traffic lights' room, the sidebar toggle, then (open) the hint for adding a project.
fn title_bar(open: bool, cx: &mut Context<Desktop>) -> impl IntoElement {
    h_flex()
        .h(px(TITLE_BAR))
        .flex_shrink_0()
        .pr_2()
        .gap_1()
        .child(traffic_lights())
        .child(
            Button::new("toggle-sidebar")
                .ghost()
                .small()
                .icon(IconName::PanelLeft)
                .tooltip(if open { "Hide the sidebar" } else { "Show the sidebar" })
                .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx))),
        )
        .child(drag_area().flex_1())
        .when(open, |bar| {
            bar.child(
                Button::new("add-project")
                    .ghost()
                    .small()
                    .icon(IconName::Plus)
                    .tooltip("Add a project from a terminal: vibest project add <folder>"),
            )
        })
}

/// Blank room that AppKit draws the traffic lights over. The driver renders the window's own scene, which has no
/// AppKit buttons, so its screenshots draw them here in the same place.
fn traffic_lights() -> impl IntoElement {
    let room = drag_area().w(px(TRAFFIC_LIGHTS)).flex_shrink_0();
    #[cfg(feature = "driver")]
    let room = room
        .flex()
        .items_center()
        .pl(px(17.))
        .gap(px(8.))
        .children(["#ff5f57", "#febc2e", "#28c840"].map(|c| div().size(px(12.)).rounded_full().bg(hex(c))));
    room
}

pub fn sidebar(
    groups: &[ProjectGroup],
    page: &Page,
    selected: Option<&str>,
    open: usize,
    sidebar_open: bool,
    cx: &mut Context<Desktop>,
) -> impl IntoElement {
    let muted = cx.theme().muted_foreground;
    if !sidebar_open {
        return v_flex().flex_shrink_0().child(title_bar(false, cx));
    }
    let attention = row("attention", *page == Page::Attention, cx)
        .child(glyph(IconName::Inbox, cx))
        .child(div().flex_1().child("Attention"))
        .when(open > 0, |row| {
            row.child(div().text_sm().text_color(muted).child(open.to_string()))
        })
        .on_click(cx.listener(|this, _, _, cx| this.open(Page::Attention, cx)))
        .test_support();
    let projects: Vec<AnyElement> = groups
        .iter()
        .map(|group| {
            project_row(
                group,
                *page != Page::Attention && selected == Some(group.key.as_str()),
                cx,
            )
        })
        .collect();
    v_flex()
        .w(px(WIDTH))
        .h_full()
        .flex_shrink_0()
        .child(title_bar(true, cx))
        .child(
            v_flex()
                .id("projects")
                .flex_1()
                .px_2()
                .gap_0p5()
                .overflow_y_scroll()
                .child(
                    div()
                        .px_2()
                        .pt_2()
                        .pb_1p5()
                        .text_sm()
                        .text_color(muted)
                        .child("Projects"),
                )
                .children(projects),
        )
        .child(div().p_2().child(attention))
}
