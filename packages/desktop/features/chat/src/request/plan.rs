//! The whole plan over the page, as formatted text.

use rune::{Cx, El, ScrollSpec, col, el, row, spacer, text};
use rune_kit::KitCx as _;
use rune_kit::headless::Dialog;
use rune_kit::popover;
use vibest_kernel::App;
use vibest_ui::parts::icon_button;
use vibest_ui::prose::selectable;
use vibest_ui::style::{RADIUS_XL, SIZE_READ, SPACING_3, SPACING_4, TEXT_BASE_SEMIBOLD};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::CARDS;
use crate::line::markdown;

const PLAN_HEIGHT: f32 = 560.0;

fn close_plan(app: &mut App) {
    app[&CARDS].plan = None;
}

/// The whole plan over the page, as formatted text.
pub(super) fn draw_plan(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(pane) = &app[&CARDS].plan else { return };
    let Some(card) = app[&CARDS].open.get(pane) else { return };
    let Some(plan) = card.ask.plan() else { return };
    let ask_id = card.ask.id();
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let window = cx.window_size();
    let (width, height) = (SIZE_READ.min(window.0 * 0.9), PLAN_HEIGHT.min(window.1 * 0.8));
    let head = row()
        .w_full()
        .pl(SPACING_4)
        .pr(SPACING_3)
        .py(SPACING_3)
        .center_y()
        .child(text("Plan").font(TEXT_BASE_SEMIBOLD).color(p.foreground))
        .child(spacer())
        .child(
            icon_button(&icons::X, "Close", false)
                .on_press(close_plan)
                .build(&k)
                .key("chat-plan-close"),
        );
    let Some(row_id) = pane.row() else { return };
    let words = selectable(markdown(app, row_id, &format!("plan-{ask_id}"), plan, false, &k).build(&k));
    let words = col().w_full().px(SPACING_4).pb(SPACING_4).child(words);
    let words = col()
        .key("chat-plan-words")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .child(words);
    let sheet = col().size(width, height).child(head).child(k.scroll_bar(words));
    let sheet = popover::raised(&k, sheet, RADIUS_XL).transition(motion::sheet());
    Dialog::new("chat-plan")
        .open(true)
        .modal(true)
        .label("Plan")
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().center())
        .on_close(close_plan)
        .content(sheet)
        .build(over);
}
