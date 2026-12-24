//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/mod.rs at 1761c6f50; changed: Rune's elements.
//!
//! The sidebar: machines, projects, their sessions, and what waits for the person.

#![forbid(unsafe_code)]

use rune::{Cx, El, Tx, col, row};
use rune_kit::KitCx as _;
use vibest_kernel::App;
use vibest_ui::icons;
use vibest_ui::parts::{beside_lights, icon_button};
use vibest_ui::style::{SIDEBAR_HEADER, SIDEBAR_HEADER_PAD};

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    col().w_full().h_full().child(header(app, cx))
}

/// The title-bar row: the traffic lights' room and the button that hides the sidebar.
fn header(app: &App, cx: &mut Cx<App>) -> El {
    let hide = icon_button(&icons::PANEL_LEFT_CLOSE, "Hide sidebar", false).on_press(|app: &mut App, tx: &mut Tx| {
        app.run("sidebar.toggle", tx);
    });
    row()
        .w_full()
        .h(SIDEBAR_HEADER)
        .pt(SIDEBAR_HEADER_PAD)
        .pl(beside_lights(app, cx))
        .center_y()
        .window_drag()
        .child(hide.build(&cx.kit()).key("hide-sidebar"))
}
