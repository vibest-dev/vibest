//! The bar above the terminal (herdr-app vibest-topbar/view.ts): the project's sessions as tabs.

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::h_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled, div, px,
};
use vibest_state::Watched;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, environment_down, environment_place, shown_status, status_label_of};

use super::parts::{bar, card_tab, color, harness_label, harness_tile, icon_button, id, machine_icon, tip, tone};
use super::sidebar::first_bar;
use super::{Desktop, PanelMode};
use crate::style::{TAB_HEIGHT, palette};

const TAB_WIDTH: f32 = 152.;
const HARNESS_TILE: f32 = 18.;
/// CLOSE_BOX.
const TRAILING_SLOT: f32 = 18.;
const DRAG_MIN_W: f32 = 24.;

fn session_tab(
    session: &Session,
    state: &Watched,
    group: &ProjectGroup,
    active: bool,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let status = shown_status(session);
    let badge = status_label_of(status).map(|_| tone(status, cx));
    let environment_id = session.environment_id();
    let label = environment_place(state, environment_id).label;
    let machine = label.as_ref().map(|_| machine_icon(state, environment_id));
    let down = environment_down(state, environment_id);
    let title = session.session.title.clone();
    let name = format!("{} · {title}", harness_label(&session.session.harness));
    let name = match label.filter(|label| label != environment_id) {
        Some(label) => format!("{name} on {label}"),
        None => name,
    };
    let (group_key, session_key) = (group.key.clone(), session.key());
    let tab = h_flex().id(id(format!("session-tab-{session_key}")));
    let tab = card_tab(tab, active, p)
        .flex_none()
        .w(px(TAB_WIDTH))
        .h(px(TAB_HEIGHT))
        .pl(px(8.))
        .pr(px(4.))
        .gap(px(6.))
        .cursor_pointer()
        .when(down.is_some(), |tab| tab.opacity(0.6))
        .child(harness_tile(
            &session.session.harness,
            HARNESS_TILE,
            badge,
            color(if active { p.selected } else { p.background }),
        ))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .when(down.is_some(), |el| el.text_color(color(p.dim)))
                .child(title),
        )
        .child(
            h_flex()
                .flex_none()
                .size(px(TRAILING_SLOT))
                .justify_center()
                .text_color(color(if active { p.muted } else { p.dim }))
                .children(machine),
        )
        .on_click(cx.listener(move |this, _, _, cx| this.select_session(group_key.clone(), session_key.clone(), cx)));
    let about = match down {
        Some(why) => format!("{name}: {why}"),
        None => name,
    };
    tip(tab, about).test_support().into_any_element()
}

/// The project's sessions, and the subagent an attention item opened while it is selected; and the selected one's place.
fn tabs<'g>(desktop: &Desktop, group: &'g ProjectGroup) -> (Vec<&'g Session>, Option<usize>) {
    let mut tabs: Vec<&Session> = group.tops.iter().collect();
    let Some(selected) = desktop.selected_session(group) else {
        return (tabs, None);
    };
    let at = tabs.iter().position(|s| s.key() == selected.key()).unwrap_or_else(|| {
        tabs.push(selected);
        tabs.len() - 1
    });
    (tabs, Some(at))
}

/// The selected tab, to keep in view.
pub fn selected(desktop: &Desktop) -> Option<(String, usize)> {
    let (group, _) = desktop.current()?;
    let (tabs, at) = tabs(desktop, group);
    at.map(|at| (tabs[at].key(), at))
}

pub fn topbar(desktop: &Desktop, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let (tabs, selected) = tabs(desktop, group);
    let state = &desktop.snapshot.state;
    let tabs: Vec<AnyElement> = tabs
        .into_iter()
        .enumerate()
        .map(|(at, session)| session_tab(session, state, group, selected == Some(at), cx))
        .collect();
    let add = icon_button(
        "new-session",
        "plus",
        "Start a session from a terminal in the project folder: vibest",
        false,
        cx,
    );
    let show_panel = (desktop.panel == PanelMode::Hidden).then(|| {
        icon_button("show-panel", "panel-right", "Show panel", false, cx)
            .on_click(cx.listener(|this, _, _, cx| this.set_panel(PanelMode::Split, cx)))
            .test_support()
    });
    // The panel's tabs stand above it while they lead back to the conversation.
    let bar = match desktop.panel {
        PanelMode::Chat => bar(),
        _ => first_bar(desktop, cx),
    };
    bar.child(
        h_flex()
            .flex_initial()
            .min_w_0()
            .child(
                h_flex()
                    .id("session-tabs")
                    .flex_initial()
                    .min_w_0()
                    .h(px(TAB_HEIGHT))
                    .gap(px(4.))
                    .overflow_x_scroll()
                    .track_scroll(&desktop.session_tabs.scroll)
                    .children(tabs),
            )
            .on_prepaint(desktop.session_tabs.measure(|size| size.width, cx)),
    )
    .child(add)
    .child(div().flex_1().min_w(px(DRAG_MIN_W)))
    .children(show_panel)
    .into_any_element()
}
