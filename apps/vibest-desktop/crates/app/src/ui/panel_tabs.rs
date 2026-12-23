//! The panel's tabs (herdr-app vibest-panel-tabs): Overview, Agents and Issues, and the panel's own buttons. In full
//! screen they stand over the whole page, with a tab back to the conversation.

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::h_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Div, InteractiveElement, IntoElement, ParentElement, Stateful, StatefulInteractiveElement,
    Styled, div, linear_color_stop, linear_gradient, px,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::panel_tabs::{TAB_GAP, TabSize};

use super::parts::{bar, card_tab, color, icon, icon_button, tip};
use super::sidebar::bar_beside_lights;
use super::{Desktop, PanelMode, Tab};
use crate::model::ProjectData;
use crate::style::{BODY, HIT_BOX, INLINE_ICON, LIGHTS_INSET, META, TAB_HEIGHT, palette};
use crate::theme::Palette;

const CLOSE_SLOT: f32 = 16.;
const FADE: f32 = 12.;

fn tab_body(name: &'static str, glyph: &str, size: TabSize, on: bool, p: &Palette) -> Stateful<Div> {
    card_tab(h_flex().id(name), on, p)
        .flex_none()
        .h(px(TAB_HEIGHT))
        .w(px(size.width))
        .pl(px(if size.compact { 2. } else { 6. }))
        .pr(px(if size.compact { 2. } else { (HIT_BOX - CLOSE_SLOT) / 2. }))
        .gap(px(3.))
        .text_size(px(BODY))
        .cursor_pointer()
        .child(icon(glyph, INLINE_ICON))
}

/// A tab of the panel: its icon, its name, and how many there are.
fn tab(
    name: &'static str,
    glyph: &str,
    tab: Tab,
    count: usize,
    size: TabSize,
    desktop: &Desktop,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let label = tab.label();
    let about = match count {
        0 => label.to_string(),
        n => format!("{label} {n}"),
    };
    let body = tab_body(name, glyph, size, desktop.shows_tab(tab), p)
        .child(div().flex_1().min_w_0().truncate().child(label))
        .when(!size.compact, |el| {
            el.child(
                h_flex()
                    .flex_none()
                    .min_w(px(CLOSE_SLOT))
                    .h(px(HIT_BOX))
                    .text_size(px(META))
                    .text_color(color(p.dim))
                    .when(count > 0, |slot| slot.child(count.to_string())),
            )
        })
        .on_click(cx.listener(move |this, _, _, cx| this.show_tab(tab, cx)));
    tip(body, about).test_support().into_any_element()
}

/// Shows that the row goes on at this edge: dim, from clear to a third.
fn edge_fade(right: bool, p: &Palette) -> Div {
    let dim = color(p.dim);
    div()
        .absolute()
        .top_0()
        .h_full()
        .w(px(FADE))
        .when(right, |el| el.right_0())
        .when(!right, |el| el.left_0())
        .bg(linear_gradient(
            if right { 90. } else { 270. },
            linear_color_stop(dim.alpha(0.), 0.),
            linear_color_stop(dim.alpha(85. / 255.), 1.),
        ))
}

/// The selected tab of the row, to keep in view: the conversation comes first in full screen, and Overview is not in it.
pub fn selected(desktop: &Desktop) -> Option<(String, usize)> {
    let (group, tab) = desktop.current()?;
    let first = usize::from(desktop.panel.is_full());
    let at = match (desktop.panel, tab) {
        (PanelMode::Chat, _) | (_, Tab::Overview) => 0,
        (_, Tab::Agents) => first,
        (_, Tab::Issues) => first + 1,
    };
    Some((format!("{}:{:?}:{tab:?}", group.key, desktop.panel), at))
}

pub fn panel_tabs(
    desktop: &Desktop,
    group: &ProjectGroup,
    data: &ProjectData,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let full = desktop.panel.is_full();
    let (size, strip) = desktop.panel_strip.strip(2 + usize::from(full));
    let overview = card_tab(h_flex().id("tab-overview"), desktop.shows_tab(Tab::Overview), p)
        .flex_none()
        .size(px(TAB_HEIGHT))
        .justify_center()
        .cursor_pointer()
        .child(icon("mods/vibest-panel-tabs/overview.svg", INLINE_ICON))
        .on_click(cx.listener(|this, _, _, cx| this.show_tab(Tab::Overview, cx)));
    let conversation = full.then(|| {
        let body = tab_body("tab-chat", "terminal", size, desktop.panel == PanelMode::Chat, p)
            .child(div().flex_initial().min_w_0().truncate().child(group.label.clone()))
            .on_click(cx.listener(|this, _, _, cx| this.set_panel(PanelMode::Chat, cx)));
        tip(body, group.label.clone()).test_support()
    });
    let tabs = [
        tab(
            "tab-agents",
            "layers",
            Tab::Agents,
            data.agents.len(),
            size,
            desktop,
            cx,
        ),
        tab(
            "tab-issues",
            "circle-check",
            Tab::Issues,
            data.open_issues,
            size,
            desktop,
            cx,
        ),
    ];
    let (glyph, label, next) = match full {
        true => (
            "mods/vibest-panel-tabs/minimize.svg",
            "Exit full screen",
            PanelMode::Split,
        ),
        false => (
            "mods/vibest-panel-tabs/maximize.svg",
            "Enter full screen",
            PanelMode::Panel,
        ),
    };
    let grow = icon_button("panel-full", glyph, label, false, cx)
        .on_click(cx.listener(move |this, _, _, cx| this.set_panel(next, cx)))
        .test_support();
    let hide = icon_button("hide-panel", "panel-right", "Hide panel", false, cx)
        .on_click(cx.listener(|this, _, _, cx| this.set_panel(PanelMode::Hidden, cx)))
        .test_support();
    let bar = match full {
        true => bar_beside_lights(desktop, LIGHTS_INSET, "mods/vibest-panel-tabs/panel-left.svg", cx),
        false => bar(),
    };
    bar.overflow_hidden()
        .child(tip(overview, Tab::Overview.label()).test_support())
        .child(
            h_flex()
                .relative()
                .flex_1()
                .min_w_0()
                .child(
                    h_flex()
                        .id("panel-tab-strip")
                        .flex_1()
                        .min_w_0()
                        .h(px(TAB_HEIGHT))
                        .gap(px(TAB_GAP))
                        .overflow_x_scroll()
                        .track_scroll(&desktop.panel_strip.scroll)
                        .children(conversation)
                        .children(tabs),
                )
                .when(strip.fade_left, |row| row.child(edge_fade(false, p)))
                .when(strip.fade_right, |row| row.child(edge_fade(true, p)))
                .on_prepaint(desktop.panel_strip.measure(|size| size.width, cx)),
        )
        .child(grow)
        .child(hide)
        .into_any_element()
}
