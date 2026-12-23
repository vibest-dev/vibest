//! The machines in the sidebar that need something before their projects are here.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, ClipboardItem, Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement,
    Styled, div,
};
use vibest_state::machine_links::MachineLinkRow;

use super::Sidebar;
use crate::style::{META, palette, scaled};
use crate::ui::parts::{color, id, machine_icon, pill, tip};

const LINK_ROW: f32 = 44.;

/// A machine that is not connected: what it needs, and the command that logs in.
pub fn machine_row(sidebar: &Sidebar, link: MachineLinkRow, cx: &Context<Sidebar>) -> AnyElement {
    let p = palette(cx);
    let about = match &link.login {
        Some(login) => format!("{} needs a login: run {login}", link.name),
        None if link.why.is_empty() => format!("{} · {}", link.name, link.note),
        None => format!("{} · {}", link.name, link.why),
    };
    let copy = link.login.map(|login| {
        let label = match sidebar.copied_login.as_ref() == Some(&login) {
            true => "Copied",
            false => "Copy login",
        };
        pill(
            format!("machine-login-copy-{}", link.environment_id),
            label,
            false,
            false,
            cx,
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(login.clone()));
            this.copied_login = Some(login.clone());
            cx.notify();
        }))
        .test_support()
    });
    let row = h_flex()
        .id(id(format!("machine-link-{}", link.environment_id)))
        .flex_none()
        .h(scaled(LINK_ROW))
        .mx(scaled(4.))
        .px(scaled(8.))
        .gap(scaled(8.))
        .text_size(scaled(META))
        .child(machine_icon(&sidebar.store.read(cx).snapshot().state, &link.environment_id).text_color(color(p.dim)))
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .child(div().truncate().text_color(color(p.muted)).child(link.name))
                .child(div().truncate().text_color(color(p.dim)).child(link.note)),
        )
        .children(copy);
    tip(row, about).test_support().into_any_element()
}
