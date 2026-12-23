//! A project (herdr-app vibest-topbar, vibest-panel-tabs, vibest-agents): its sessions as tabs over the selected
//! session's terminal, and the panel beside it with Overview, Agents and Issues.
//!
//! The terminal is the session's own while herdr-core runs it here (live_terminal.rs). Otherwise, and until it is
//! attached, the pane shows the session's screen as vibestd reads it (`session.read`), read again when the session's
//! activity or status changes, and says why it is not live.

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, DragMoveEvent, FontWeight, InteractiveElement, IntoElement,
    ParentElement, StatefulInteractiveElement, Styled, Window, div, px,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::Session;

use super::agents::agents;
use super::issues::issues;
use super::overview::overview;
use super::panel_tabs::{self, panel_tabs};
use super::parts::{color, divider, icon, pane};
use super::topbar::{self, topbar};
use super::{Desktop, PanelMode, Tab};
use crate::model::ProjectData;
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, EDGE, EMPTY_STATE_ICON, GAP, INLINE_GAP, MAIN_MIN, META, MONO, PANEL_MIN, RADIUS,
    palette,
};
use crate::terminal::{look, view::cell_size};
use crate::theme::Palette;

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
    let terminal = (desktop.panel != PanelMode::Panel).then(|| terminal(desktop, group, data, window, cx));
    let panel =
        matches!(desktop.panel, PanelMode::Split | PanelMode::Panel).then(|| panel(desktop, group, tab, data, cx));
    let edge = (desktop.panel == PanelMode::Split).then(|| divider("panel-edge", PanelEdge, palette(cx)));
    h_flex()
        .flex_1()
        .h_full()
        .min_w_0()
        .on_drag_move(cx.listener(|this, drag: &DragMoveEvent<PanelEdge>, _, cx| {
            let room = f32::from(drag.bounds.size.width) - GAP;
            let main = f32::from(drag.event.position.x - drag.bounds.left());
            this.main_share = main.min(room - PANEL_MIN).max(MAIN_MIN) / room;
            cx.notify();
        }))
        .children(terminal)
        .children(edge)
        .children(panel)
        .into_any_element()
}

fn terminal(
    desktop: &Desktop,
    group: &ProjectGroup,
    data: &ProjectData,
    window: &Window,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let selected = desktop.selected_session(group);
    let screen = match selected {
        None => placeholder(
            "No sessions yet",
            "Start one from a terminal in the project folder: vibest".into(),
            p,
        ),
        Some(session) => v_flex()
            .relative()
            .flex_1()
            .min_h_0()
            .when(!desktop.shows_live(session, cx), |el| {
                el.children(still(desktop, session, window, cx))
            })
            .children(
                desktop
                    .terminal_of(session)
                    .cloned()
                    .map(|terminal| div().absolute().inset(px(EDGE)).child(terminal)),
            )
            .into_any_element(),
    };
    let focused = selected
        .and_then(|session| desktop.terminal_of(session))
        .is_some_and(|terminal| terminal.read(cx).has_focus(window, cx));
    pane(cx)
        .flex_1()
        .when(desktop.panel == PanelMode::Split, |el| el.flex_grow(desktop.main_share))
        .min_w(px(MAIN_MIN))
        .when(focused, |el| el.border_color(color(p.dim)))
        .children((desktop.panel == PanelMode::Chat).then(|| panel_tabs(desktop, group, data, cx)))
        .child(topbar(desktop, group, cx))
        .child(screen)
        .into_any_element()
}

/// The session's screen as it was last read, set as the live terminal sets it, and why it is not live.
fn still(desktop: &Desktop, session: &Session, window: &Window, cx: &App) -> Vec<AnyElement> {
    let p = palette(cx);
    let why = match desktop.cores.place(&session.session) {
        None => None,
        Some(Err(why)) => Some(why),
        Some(Ok(_)) => desktop
            .terminal_of(session)
            .and_then(|terminal| terminal.read(cx).refusal().map(String::from)),
    };
    let Some(text) = desktop
        .screen
        .text
        .as_ref()
        .filter(|_| desktop.screen.key == session.key())
    else {
        let text =
            why.unwrap_or_else(|| format!("{}'s screen shows here once vibest reads it.", session.session.title));
        return vec![placeholder("Terminal", text, p)];
    };
    let [x, y] = look::get().terminal_padding;
    let line = cell_size(window).height;
    let screen = v_flex()
        .id("terminal")
        .flex_1()
        .min_h_0()
        .px(px(EDGE + x))
        .py(px(EDGE + y))
        .overflow_y_scroll()
        .font_family(MONO)
        .text_size(px(look::font_size()))
        .line_height(line)
        .font_weight(FontWeight(look::get().font_weight.into()))
        .text_color(color(p.foreground))
        .children(
            text.trim_end()
                .lines()
                .map(|text| div().h(line).whitespace_nowrap().child(text.to_string())),
        )
        .test_support();
    let why = why.map(|why| {
        div()
            .id("terminal-not-live")
            .flex_none()
            .px(px(CARD_INSET_X))
            .py(px(CARD_INSET_Y))
            .border_t_1()
            .border_color(color(p.border))
            .text_size(px(META))
            .text_color(color(p.muted))
            .child(why)
            .test_support()
            .into_any_element()
    });
    std::iter::once(screen.into_any_element()).chain(why).collect()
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

fn panel(
    desktop: &Desktop,
    group: &ProjectGroup,
    tab: Tab,
    data: &ProjectData,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let body = match tab {
        Tab::Overview => overview(desktop, data, group, cx),
        Tab::Agents => agents(desktop, data, group, cx),
        Tab::Issues => issues(desktop, data, cx),
    };
    pane(cx)
        .flex_1()
        .when(desktop.panel == PanelMode::Split, |el| {
            el.flex_grow(1. - desktop.main_share).min_w(px(PANEL_MIN))
        })
        .child(panel_tabs(desktop, group, data, cx))
        .child(body)
        .into_any_element()
}
