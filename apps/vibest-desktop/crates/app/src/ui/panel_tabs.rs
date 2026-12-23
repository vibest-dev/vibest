//! The panel's tabs (herdr-app vibest-panel-tabs): Overview, Agents and Issues, and the panel's own buttons.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::h_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled, div, px,
};
use vibest_state::groups::ProjectGroup;

use super::parts::{bar, color, drag_area, icon, icon_button, tip};
use super::{Desktop, Page, Tab};
use crate::model::ProjectData;
use crate::style::{INLINE_ICON, META, RADIUS, TAB_HEIGHT, palette};

const PANEL_TAB_WIDTH: f32 = 128.;

/// A panel tab: an icon, and a label with a count when it has one (panel-tabs cardTab).
fn panel_tab(
    name: &'static str,
    this: Tab,
    glyph: &str,
    label: Option<(&'static str, usize)>,
    current: Tab,
    group: &ProjectGroup,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let on = this == current;
    let hover = color(p.hover);
    let key = group.key.clone();
    let tab = h_flex()
        .id(name)
        .flex_none()
        .h(px(TAB_HEIGHT))
        .gap(px(6.))
        .px(px(8.))
        .items_center()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(if on {
            color(p.border)
        } else {
            gpui_kit::transparent_black()
        })
        .when(on, |el| el.bg(color(p.selected)).text_color(color(p.foreground)))
        .when(!on, |el| el.text_color(color(p.muted)).hover(move |s| s.bg(hover)))
        .cursor_pointer()
        .child(icon(glyph, INLINE_ICON))
        .when_some(label, |el, (label, count)| {
            el.w(px(PANEL_TAB_WIDTH))
                .child(div().flex_1().child(label))
                .when(count > 0, |el| {
                    el.child(
                        div()
                            .text_size(px(META))
                            .text_color(color(p.dim))
                            .child(count.to_string()),
                    )
                })
        })
        .on_click(cx.listener(move |this_, _, _, cx| {
            this_.open(
                Page::Project {
                    key: key.clone(),
                    tab: this,
                },
                cx,
            )
        }));
    let tab = match label {
        Some(_) => tab,
        None => tip(tab, "Overview"),
    };
    tab.test_support().into_any_element()
}

pub fn panel_tabs(
    desktop: &Desktop,
    group: &ProjectGroup,
    tab: Tab,
    data: &ProjectData,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let agent_count = data.cards.active.len() + data.cards.finished.len();
    let tabs = [
        panel_tab(
            "tab-overview",
            Tab::Overview,
            "mods/vibest-panel-tabs/overview.svg",
            None,
            tab,
            group,
            cx,
        ),
        panel_tab(
            "tab-agents",
            Tab::Agents,
            "layers",
            Some(("Agents", agent_count)),
            tab,
            group,
            cx,
        ),
        panel_tab(
            "tab-issues",
            Tab::Issues,
            "circle-check",
            Some(("Issues", data.open_issues)),
            tab,
            group,
            cx,
        ),
    ];
    let full = desktop.panel_full;
    let grow = icon_button(
        "panel-full",
        if full {
            "mods/vibest-panel-tabs/minimize.svg"
        } else {
            "mods/vibest-panel-tabs/maximize.svg"
        },
        if full { "Show the terminal" } else { "Fill the window" },
        false,
        cx,
    )
    .on_click(cx.listener(|this, _, _, cx| {
        this.panel_full = !this.panel_full;
        cx.notify();
    }));
    let hide = icon_button("hide-panel", "panel-right", "Hide panel", true, cx)
        .on_click(cx.listener(|this, _, _, cx| {
            this.panel_open = false;
            this.panel_full = false;
            cx.notify();
        }))
        .test_support();
    bar(cx)
        .children(tabs)
        .child(drag_area().flex_1())
        .child(grow)
        .child(hide)
        .into_any_element()
}
