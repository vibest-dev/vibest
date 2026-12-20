//! The sidebar (herdr-app vibest-sidebar-header, vibest-sidebar, vibest-sidebar-footer): the traffic lights and the
//! sidebar toggle; Attention and Automation with their counts; Projects, each an app-icon tile with its status word;
//! Spaces; and the settings button at the bottom.

use std::path::Path;

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Div, FontWeight, InteractiveElement, IntoElement, ParentElement, SharedString, Stateful,
    StatefulInteractiveElement, Styled, div, px,
};
use vibest_state::groups::ProjectGroup;

use super::parts::{color, drag_area, group_status, icon, icon_button, id, status_word, tile, tip};
use super::{Desktop, Page, TITLE_BAR, Tab};
use crate::model::elsewhere;
use crate::style::{BODY, CHROME_ICON, EDGE, META, RADIUS, SECTION, palette, toggle_mode};

pub const WIDTH: f32 = 226.;
/// Room for AppKit's traffic lights (main.rs places them).
const TRAFFIC_LIGHTS: f32 = 70.;
const ROW: f32 = 32.;
const TILE: f32 = 22.;

fn row(name: impl Into<String>, on: bool, cx: &Context<Desktop>) -> Stateful<Div> {
    let p = palette(cx);
    let hover = color(p.hover);
    h_flex()
        .id(id(name))
        .flex_none()
        .h(px(ROW))
        .mx(px(4.))
        .px(px(8.))
        .gap(px(8.))
        .items_center()
        .rounded(px(RADIUS))
        .when(on, |el| el.bg(color(p.selected)).shadow_xs())
        .when(!on, |el| el.hover(move |s| s.bg(hover)))
        .cursor_pointer()
}

fn title(text: impl Into<SharedString>, cx: &Context<Desktop>) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .truncate()
        .text_size(px(BODY))
        .font_weight(FontWeight::MEDIUM)
        .text_color(color(palette(cx).foreground))
        .child(text.into())
}

fn hub_row(
    page: Page,
    glyph: IconName,
    label: &'static str,
    count: usize,
    loud: bool,
    current: &Page,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let on = *current == page;
    let name = match page {
        Page::Attention => "attention",
        _ => "automation",
    };
    row(name, on, cx)
        .child(icon(glyph, CHROME_ICON, color(if on { p.foreground } else { p.muted })))
        .child(title(label, cx))
        .when(count > 0, |el| {
            el.child(
                div()
                    .flex_none()
                    .text_size(px(META + 1.))
                    .text_color(color(if loud { p.foreground } else { p.dim }))
                    .when(loud, |s| s.font_weight(FontWeight::MEDIUM))
                    .child(count.to_string()),
            )
        })
        .on_click(cx.listener(move |this, _, _, cx| this.open(page.clone(), cx)))
        .test_support()
        .into_any_element()
}

fn project_row(group: &ProjectGroup, favicon: Option<&Path>, on: bool, cx: &mut Context<Desktop>) -> AnyElement {
    let key = group.key.clone();
    let row = row(format!("project-{}", group.key), on, cx)
        .child(tile(&group.label, favicon, TILE))
        .child(title(group.label.clone(), cx))
        .children(status_word(group_status(group), cx))
        .on_click(cx.listener(move |this, _, _, cx| {
            this.open(
                Page::Project {
                    key: key.clone(),
                    tab: Tab::Overview,
                },
                cx,
            )
        }));
    let row = match elsewhere(group) {
        Some(on) => tip(row, on),
        None => row,
    };
    row.test_support().into_any_element()
}

/// A section heading with its add button (projects-view.ts section header).
fn heading(text: &'static str, add: Stateful<Div>, cx: &Context<Desktop>) -> impl IntoElement {
    let p = palette(cx);
    h_flex()
        .flex_none()
        .h(px(32.))
        .mt(px(4.))
        .pl(px(12.))
        .pr(px(8.))
        .gap(px(8.))
        .items_center()
        .child(
            div()
                .flex_1()
                .text_size(px(SECTION + 1.))
                .text_color(color(p.muted))
                .child(text),
        )
        .child(add)
}

/// The title-bar row: the traffic lights' room and the sidebar toggle.
fn title_bar(open: bool, cx: &mut Context<Desktop>) -> impl IntoElement {
    h_flex()
        .h(px(TITLE_BAR))
        .flex_none()
        .pt(px(EDGE))
        .pr(px(8.))
        .gap(px(4.))
        .items_center()
        .child(traffic_lights())
        .child(
            icon_button(
                "toggle-sidebar",
                IconName::PanelLeft,
                if open { "Hide sidebar" } else { "Show sidebar" },
                false,
                cx,
            )
            .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx)))
            .test_support(),
        )
        .child(drag_area().flex_1())
}

/// Blank room that AppKit draws the traffic lights over. The driver renders the window's own scene, which has no
/// AppKit buttons, so its screenshots draw them here in the same place.
fn traffic_lights() -> impl IntoElement {
    let room = drag_area().w(px(TRAFFIC_LIGHTS)).flex_none();
    #[cfg(feature = "driver")]
    let room = room.flex().items_center().pl(px(13.)).gap(px(8.)).children(
        ["#ff5f57", "#febc2e", "#28c840"].map(|c| div().size(px(12.)).rounded_full().bg(crate::style::hex(c))),
    );
    room
}

pub fn sidebar(desktop: &Desktop, cx: &mut Context<Desktop>) -> AnyElement {
    if !desktop.sidebar_open {
        return v_flex()
            .flex_none()
            .h_full()
            .w(px(TRAFFIC_LIGHTS + 32.))
            .child(title_bar(false, cx))
            .into_any_element();
    }
    let selected = desktop.current().map(|(g, _)| g.key.clone());
    let page = desktop.page.clone();
    let hubs = [
        hub_row(
            Page::Attention,
            IconName::Bell,
            "Attention",
            desktop.open,
            true,
            &page,
            cx,
        ),
        hub_row(
            Page::Automation,
            IconName::Bot,
            "Automation",
            desktop.automations,
            false,
            &page,
            cx,
        ),
    ];
    let projects: Vec<AnyElement> = match desktop.groups.is_empty() {
        true => vec![
            div()
                .mx(px(4.))
                .px(px(8.))
                .pt(px(8.))
                .text_color(color(palette(cx).muted))
                .child("No vibest projects yet.")
                .into_any_element(),
        ],
        false => desktop
            .groups
            .iter()
            .map(|group| {
                project_row(
                    group,
                    desktop.favicon(group),
                    selected.as_deref() == Some(group.key.as_str()),
                    cx,
                )
            })
            .collect(),
    };
    let add_project = icon_button(
        "add-project",
        IconName::Plus,
        "Add a project from a terminal: vibest project add <folder>",
        false,
        cx,
    );
    let add_space = icon_button(
        "add-space",
        IconName::Plus,
        "Spaces are herdr-app terminals; open them in herdr-app",
        false,
        cx,
    );
    let settings = icon_button(
        "settings",
        IconName::Settings,
        "Switch between light and dark",
        false,
        cx,
    )
    .on_click(cx.listener(|_, _, window, cx| toggle_mode(window, cx)))
    .test_support();
    v_flex()
        .w(px(WIDTH))
        .h_full()
        .flex_none()
        .px(px(EDGE - 4.))
        .child(title_bar(true, cx))
        .child(
            v_flex()
                .id("sidebar-lists")
                .flex_1()
                .min_h_0()
                .gap(px(2.))
                .overflow_y_scroll()
                .children(hubs)
                .child(heading("Projects", add_project, cx))
                .children(projects)
                .child(heading("Spaces", add_space, cx)),
        )
        .child(
            h_flex()
                .flex_none()
                .h(px(40.))
                .px(px(8.))
                .items_center()
                .child(settings),
        )
        .into_any_element()
}
