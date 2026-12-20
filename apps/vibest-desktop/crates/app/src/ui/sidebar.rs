//! One flat Projects list that merges a project across machines (shell.tsx): Attention with its open count, then each
//! project with its mark colour, the other machines it is on and its status.

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{ActiveTheme, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, ElementId, FontWeight, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div, px,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::mark::project_mark;
use vibest_state::model::{project_status, status_label_of};

use super::{Desktop, Page, Tab, small_icon, status_word};
use crate::live::Snapshot;
use crate::model::elsewhere;
use crate::style::hex;

const WIDTH: f32 = 256.;

fn row(id: impl Into<ElementId>, active: bool, cx: &mut Context<Desktop>) -> gpui_kit::Stateful<gpui_kit::Div> {
    let theme = cx.theme();
    let (hover, accent) = (theme.sidebar_accent, theme.sidebar_accent_foreground);
    h_flex()
        .id(id)
        .h(px(32.))
        .px_2()
        .gap_2()
        .rounded(theme.radius)
        .text_sm()
        .text_color(theme.sidebar_foreground)
        .hover(move |s| s.bg(hover).text_color(accent))
        .when(active, |row| {
            row.bg(hover).text_color(accent).font_weight(FontWeight::MEDIUM)
        })
}

fn project_row(group: &ProjectGroup, active: bool, cx: &mut Context<Desktop>) -> AnyElement {
    let status = project_status(&group.sessions, 0);
    let muted = cx.theme().muted_foreground;
    let key = group.key.clone();
    row(ElementId::Name(format!("project-{}", group.key).into()), active, cx)
        .child(
            div()
                .size(px(8.))
                .flex_shrink_0()
                .rounded_full()
                .bg(hex(project_mark(&group.label).color)),
        )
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

pub fn sidebar(
    _snapshot: &Snapshot,
    groups: &[ProjectGroup],
    page: &Page,
    selected: Option<&str>,
    open: usize,
    cx: &mut Context<Desktop>,
) -> impl IntoElement {
    let muted = cx.theme().muted_foreground;
    let foreground = cx.theme().sidebar_foreground;
    let attention = row("attention", *page == Page::Attention, cx)
        .child(small_icon(IconName::Inbox, foreground))
        .child(div().flex_1().child("Attention"))
        .when(open > 0, |row| row.child(div().text_xs().child(open.to_string())))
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
        .p_2()
        .gap_4()
        .child(
            div()
                .h(px(32.))
                .px_2()
                .flex()
                .items_center()
                .font_weight(FontWeight::SEMIBOLD)
                .child("vibest"),
        )
        .child(v_flex().child(attention))
        .child(
            v_flex()
                .id("projects")
                .flex_1()
                .overflow_y_scroll()
                .child(
                    h_flex()
                        .h(px(32.))
                        .px_2()
                        .justify_between()
                        .text_xs()
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(muted)
                        .child("Projects")
                        .child(
                            div()
                                .id("add-project")
                                .tooltip(|window, cx| {
                                    gpui_kit::component::tooltip::Tooltip::new(
                                        "Add a project from a terminal: vibest project add <folder>",
                                    )
                                    .build(window, cx)
                                })
                                .child(small_icon(IconName::Plus, muted)),
                        ),
                )
                .children(projects),
        )
}
