//! The Automation page: every automation, with its next run.

use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, StatefulInteractiveElement, Styled,
    Window, div,
};
use vibest_state::model::is_disconnected;

use super::{page, quiet};
use crate::live::now;
use crate::model::automation_row;
use crate::store::Store;
use crate::style::{BODY, CARD_INSET_X, META, RADIUS, palette, scaled};
use crate::ui::parts::{color, id};

const TABLE_ROW: f32 = 52.;

pub struct Automation {
    store: Entity<Store>,
}

impl Automation {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self { store }
    }
}

impl Render for Automation {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let now = now();
        let store = self.store.read(cx);
        let mut rows: Vec<_> = store
            .snapshot()
            .automations
            .iter()
            .flat_map(|(environment_id, list)| {
                let disconnected = is_disconnected(&store.snapshot().state, environment_id);
                list.iter()
                    .map(move |a| automation_row(a, environment_id, store.groups(), disconnected, now))
            })
            .collect();
        rows.sort_by_key(|row| row.name.to_lowercase());
        let body = match rows.is_empty() {
            true => quiet("No automations yet. Agents create them with vibest automation.", p),
            false => {
                let cell = |w: f32| div().w(scaled(w)).flex_none().truncate();
                let head = h_flex()
                    .h(scaled(32.))
                    .px(scaled(CARD_INSET_X))
                    .gap(scaled(12.))
                    .items_center()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .border_b_1()
                    .border_color(color(p.border))
                    .child(div().flex_1().min_w_0().child("Title"))
                    .child(cell(168.).child("Trigger"))
                    .child(cell(64.).child("Status"))
                    .child(cell(80.).child("Next run"));
                let lines = rows.into_iter().enumerate().map(|(i, row)| {
                    h_flex()
                        .id(id(format!("automation-{}", row.key)))
                        .h(scaled(TABLE_ROW))
                        .px(scaled(CARD_INSET_X))
                        .gap(scaled(12.))
                        .items_center()
                        .text_size(scaled(META))
                        .when(i > 0, |el| el.border_t_1().border_color(color(p.border)))
                        .child(
                            v_flex()
                                .flex_1()
                                .min_w_0()
                                .gap(scaled(2.))
                                .child(
                                    div()
                                        .truncate()
                                        .text_size(scaled(BODY))
                                        .when(row.disconnected, |el| el.text_color(color(p.dim)))
                                        .child(row.name),
                                )
                                .child(div().truncate().text_color(color(p.dim)).child(row.detail)),
                        )
                        .child(cell(168.).text_color(color(p.muted)).child(row.trigger))
                        .child(
                            cell(64.)
                                .text_color(color(if row.active { p.foreground } else { p.dim }))
                                .child(row.status),
                        )
                        .child(cell(80.).text_color(color(p.muted)).child(row.next))
                });
                v_flex()
                    .id("automation-list")
                    .overflow_y_scroll()
                    .child(
                        v_flex()
                            .rounded(scaled(RADIUS))
                            .border_1()
                            .border_color(color(p.border))
                            .bg(color(p.selected))
                            .overflow_hidden()
                            .child(head)
                            .children(lines),
                    )
                    .into_any_element()
            }
        };
        page(
            &self.store,
            "Automation",
            "Scheduled and event-driven runs your agents set up, in every project.",
            body,
            cx,
        )
    }
}
