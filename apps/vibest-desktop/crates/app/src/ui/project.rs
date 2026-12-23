//! A project (herdr-app vibest-topbar, vibest-panel-tabs, vibest-agents): its sessions as tabs over the selected
//! session's terminal, and the panel beside it with Overview, Agents and Issues.
//!
//! The terminal is read-only: it shows the session's screen as vibestd reads it (`session.read`), read again when
//! the session's activity or status changes. Typing into it needs a terminal vibestd does not serve.

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, AppContext as _, Context, Div, DragMoveEvent, FontWeight, InteractiveElement, IntoElement,
    ParentElement, StatefulInteractiveElement, Styled, Window, div, px,
};
use vibest_state::groups::ProjectGroup;

use super::agents::agents;
use super::issues::issues;
use super::overview::overview;
use super::panel_tabs::{self, panel_tabs};
use super::parts::{color, divider, icon, pane};
use super::topbar::{self, topbar};
use super::widths::Widths;
use super::{Desktop, PanelMode, Tab};
use crate::model::ProjectData;
use crate::style::{
    BODY, CARD_INSET_X, EMPTY_STATE_ICON, INLINE_GAP, META, MONO, RADIUS, TERMINAL, TERMINAL_WEIGHT, palette,
};
use crate::theme::Palette;

const SCREEN_LINE: f32 = 18.;

/// What a drag on the room between the conversation and the panel carries.
struct PanelEdge;

pub fn page(desktop: &mut Desktop, window: &mut Window, cx: &mut Context<Desktop>) -> AnyElement {
    if desktop.search.is_none() {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search issues"));
        let changes = cx.subscribe(&search, |_, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                cx.notify();
            }
        });
        desktop.search = Some((search, changes));
    }
    let selected = topbar::selected(desktop);
    desktop.session_tabs.show(selected);
    let selected = panel_tabs::selected(desktop);
    desktop.panel_strip.show(selected);
    let desktop: &Desktop = desktop;
    let Some((group, tab, data)) = desktop.project() else {
        return div().into_any_element();
    };
    let widths = desktop.widths(window);
    let split = desktop.panel == PanelMode::Split;
    let fit = |pane: Div, width: f32| match split {
        true => pane.flex_none().w(px(width)),
        false => pane.flex_1(),
    };
    let terminal = (desktop.panel != PanelMode::Panel).then(|| fit(terminal(desktop, group, data, cx), widths.main));
    let panel = matches!(desktop.panel, PanelMode::Split | PanelMode::Panel)
        .then(|| fit(panel(desktop, group, tab, data, cx), widths.panel));
    let edge = split.then(|| divider("panel-edge", PanelEdge));
    h_flex()
        .flex_1()
        .h_full()
        .min_w_0()
        .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<PanelEdge>, window, cx| {
            let Widths { main, panel, .. } = this.widths(window);
            this.main_share = f32::from(drag.event.position.x - drag.bounds.left()) / (main + panel);
            this.main_share = this.widths(window).main / (main + panel);
            cx.notify();
        }))
        .children(terminal)
        .children(edge)
        .children(panel)
        .into_any_element()
}

fn terminal(desktop: &Desktop, group: &ProjectGroup, data: &ProjectData, cx: &mut Context<Desktop>) -> Div {
    let p = palette(cx);
    let selected = desktop.selected_session(group);
    let screen = match selected {
        None => placeholder(
            "No sessions yet",
            "Start one from a terminal in the project folder: vibest".into(),
            p,
        ),
        Some(session) => match &desktop.screen.text {
            Some(text) if desktop.screen.key == session.key() => v_flex()
                .id("terminal")
                .flex_1()
                .min_h_0()
                .px(px(CARD_INSET_X))
                .py(px(8.))
                .overflow_y_scroll()
                .font_family(MONO)
                .text_size(px(TERMINAL))
                .font_weight(TERMINAL_WEIGHT)
                .text_color(color(p.foreground))
                .children(
                    text.trim_end()
                        .lines()
                        .map(|line| div().h(px(SCREEN_LINE)).whitespace_nowrap().child(line.to_string())),
                )
                .into_any_element(),
            _ => placeholder(
                "Terminal",
                format!(
                    "{}'s screen shows here once vibest reads it. Typing into the session needs a terminal, which vibestd does not serve yet.",
                    session.session.title
                ),
                p,
            ),
        },
    };
    pane(cx)
        .children((desktop.panel == PanelMode::Chat).then(|| panel_tabs(desktop, group, data, cx)))
        .child(topbar(desktop, group, cx))
        .child(screen)
}

/// A bounded placeholder where a pane has nothing to show.
fn placeholder(title: &'static str, text: String, p: &Palette) -> AnyElement {
    v_flex()
        .flex_1()
        .m(px(CARD_INSET_X))
        .items_center()
        .justify_center()
        .gap(px(INLINE_GAP))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.canvas))
        .child(icon("terminal", EMPTY_STATE_ICON).text_color(color(p.dim)))
        .child(
            div()
                .text_size(px(BODY))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.foreground))
                .child(title),
        )
        .child(
            div()
                .max_w(px(360.))
                .px(px(CARD_INSET_X))
                .text_center()
                .text_size(px(META + 1.))
                .text_color(color(p.muted))
                .child(text),
        )
        .into_any_element()
}

fn panel(desktop: &Desktop, group: &ProjectGroup, tab: Tab, data: &ProjectData, cx: &mut Context<Desktop>) -> Div {
    let body = match tab {
        Tab::Overview => overview(desktop, data, group, cx),
        Tab::Agents => agents(desktop, data, group, cx),
        Tab::Issues => issues(desktop, data, cx),
    };
    pane(cx).child(panel_tabs(desktop, group, data, cx)).child(body)
}
