//! The machines in the sidebar that need something before their projects are here.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, App, Context, Div, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled,
    div,
};
use vibest_state::machine_links::MachineLinkRow;

use super::Sidebar;
use crate::style::{META, palette, scaled};
use crate::ui::overlay::machine::command;
use crate::ui::parts::{color, id, machine_icon, tip};

const LINK_ROW: f32 = 44.;

/// Which list a machine could not say, and why.
pub fn unread_row(line: String, cx: &App) -> Div {
    div()
        .flex_none()
        .mx(scaled(4.))
        .px(scaled(8.))
        .py(scaled(4.))
        .text_size(scaled(META))
        .text_color(color(palette(cx).dim))
        .child(line)
}

/// A machine that is not connected: what it needs, and a button that runs the command for that in a terminal, beside
/// one that copies it.
pub fn machine_row(sidebar: &Sidebar, link: MachineLinkRow, cx: &Context<Sidebar>) -> AnyElement {
    let p = palette(cx);
    let help = link.help();
    let about = match &help {
        Some(help) => format!("{} · {}: {}", link.name, link.note, help.line),
        None if link.why.is_empty() => format!("{} · {}", link.name, link.note),
        None => format!("{} · {}", link.name, link.why),
    };
    let button = help.map(|help| {
        let name = format!("machine-run-{}", link.environment_id);
        div()
            .pt(scaled(4.))
            .child(command(&name, help.label.into(), help.line, &sidebar.store, cx))
    });
    let row = h_flex()
        .id(id(format!("machine-link-{}", link.environment_id)))
        .flex_none()
        .min_h(scaled(LINK_ROW))
        .py(scaled(4.))
        .mx(scaled(4.))
        .px(scaled(8.))
        .gap(scaled(8.))
        .text_size(scaled(META))
        .child(machine_icon(sidebar.store.read(cx), &link.environment_id).text_color(color(p.dim)))
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .child(div().truncate().text_color(color(p.muted)).child(link.name))
                .child(div().truncate().text_color(color(p.dim)).child(link.note))
                .children(button),
        );
    tip(row, about).test_support().into_any_element()
}
