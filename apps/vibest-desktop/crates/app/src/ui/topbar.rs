//! The bar above the terminal (herdr-app vibest-topbar): the project's sessions as tabs.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::h_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled, div, px,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, shown_status, status_label_of};

use super::Desktop;
use super::parts::{bar, color, drag_area, harness_tile, icon_button, id, tip, tone};
use crate::style::{RADIUS, TAB_HEIGHT, palette};

/// A session tab fits its title, up to herdr-app's tab width; the strip scrolls when the tabs do not fit.
const TAB_WIDTH: f32 = 152.;

fn session_tab(session: &Session, group: &ProjectGroup, active: bool, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let status = shown_status(session);
    let badge = status_label_of(status).map(|_| tone(status, cx));
    let hover = color(p.hover);
    let (group_key, session_key) = (group.key.clone(), session.key());
    let tab = h_flex()
        .id(id(format!("session-tab-{session_key}")))
        .flex_none()
        .max_w(px(TAB_WIDTH))
        .h(px(TAB_HEIGHT))
        .pl(px(8.))
        .pr(px(4.))
        .gap(px(6.))
        .items_center()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(if active {
            color(p.border)
        } else {
            gpui_kit::transparent_black()
        })
        .when(active, |el| el.bg(color(p.selected)).text_color(color(p.foreground)))
        .when(!active, |el| el.text_color(color(p.muted)).hover(move |s| s.bg(hover)))
        .cursor_pointer()
        .child(harness_tile(
            &session.session.harness,
            18.,
            badge,
            color(if active { p.selected } else { p.background }),
        ))
        .child(
            div()
                .flex_initial()
                .min_w_0()
                .pr(px(4.))
                .truncate()
                .child(session.session.title.clone()),
        )
        .on_click(cx.listener(move |this, _, _, cx| this.select_session(group_key.clone(), session_key.clone(), cx)));
    tip(tab, session.session.title.clone())
        .test_support()
        .into_any_element()
}

pub fn topbar(desktop: &Desktop, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let selected = desktop.selected_session(group);
    let mut shown: Vec<&Session> = group.tops.iter().collect();
    // A subagent an attention item opened gets a tab of its own while it is selected.
    if let Some(session) = selected.filter(|s| !shown.iter().any(|t| t.key() == s.key())) {
        shown.push(session);
    }
    let tabs: Vec<AnyElement> = shown
        .into_iter()
        .map(|s| session_tab(s, group, selected.is_some_and(|c| c.key() == s.key()), cx))
        .collect();
    let add = icon_button(
        "new-session",
        "plus",
        "Start a session from a terminal in the project folder: vibest",
        false,
        cx,
    );
    let show_panel = (!desktop.panel_open).then(|| {
        icon_button("show-panel", "panel-right", "Show panel", false, cx)
            .on_click(cx.listener(|this, _, _, cx| {
                this.panel_open = true;
                cx.notify();
            }))
            .test_support()
    });
    bar(cx)
        .child(
            h_flex()
                .id("session-tabs")
                .flex_initial()
                .min_w_0()
                .h(px(TAB_HEIGHT))
                .gap(px(4.))
                .items_center()
                .overflow_x_scroll()
                .children(tabs),
        )
        .child(add)
        .child(drag_area().flex_1().min_w(px(24.)))
        .children(show_panel)
        .into_any_element()
}
