//! The machines in the sidebar that need something before their projects are here.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled, div,
};
use vibest_state::machine_links::MachineLinkRow;

use super::Sidebar;
use crate::style::{META, palette, scaled};
use crate::terminals;
use crate::ui::parts::{color, id, machine_icon, pill, tip};

const LINK_ROW: f32 = 44.;

/// A machine that is not connected: what it needs, and a button that runs the command for that in a terminal.
pub fn machine_row(sidebar: &Sidebar, link: MachineLinkRow, cx: &Context<Sidebar>) -> AnyElement {
    let p = palette(cx);
    let help = link.help();
    let about = match &help {
        Some(help) => format!("{} · {}: {}", link.name, link.note, help.line),
        None if link.why.is_empty() => format!("{} · {}", link.name, link.note),
        None => format!("{} · {}", link.name, link.why),
    };
    let button = help.map(|help| {
        let store = sidebar.store.clone();
        let button = pill(
            format!("machine-run-{}", link.environment_id),
            help.label,
            false,
            false,
            cx,
        )
        .on_click(move |_, window, cx| terminals::run(&store, help.line.clone(), window, cx));
        h_flex().pt(scaled(4.)).child(button.test_support())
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
