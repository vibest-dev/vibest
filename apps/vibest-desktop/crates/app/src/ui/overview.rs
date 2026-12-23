//! The panel's Overview (herdr-app vibest-agents overview-panel.ts).

use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, FontWeight, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement,
    Styled, div, px,
};
use vibest_state::Watched;
use vibest_state::focus::{FocusItem, FocusKind, waits_for_you};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::is_disconnected;

use super::Desktop;
use super::parts::{card, color, section_label, small};
use crate::model::{ProjectData, label_of};
use crate::style::{BODY, CARD_INSET_X, CARD_STACK_GAP, EDGE, INLINE_GAP, SECTION_GAP, palette};
use crate::theme::Palette;

fn focus_card(item: &FocusItem, group: &ProjectGroup, data: &ProjectData, state: &Watched, p: &Palette) -> AnyElement {
    let environment_id = match item.kind {
        FocusKind::Issue => data
            .issues
            .iter()
            .find(|i| i.issue.issue_id.as_str() == item.id)
            .map(|i| i.environment_id.as_str()),
        FocusKind::Attention => data
            .attention
            .iter()
            .find(|a| a.info.attention_id.as_str() == item.id)
            .map(|a| a.environment_id.as_str()),
        FocusKind::Session => item.session.as_ref().map(|s| s.environment_id()),
    };
    let disconnected =
        matches!(item.kind, FocusKind::Attention) && environment_id.is_some_and(|e| is_disconnected(state, e));
    let detail = match (disconnected, item.detail.as_str()) {
        (true, "") => "disconnected".to_string(),
        (true, detail) => format!("disconnected · {detail}"),
        (false, detail) => detail.to_string(),
    };
    let machine = environment_id.and_then(|e| label_of(group, e).map(String::from));
    card(format!("focus-{}", item.id), p)
        .child(
            h_flex()
                .gap(px(INLINE_GAP))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(BODY))
                        .when(disconnected, |el| el.text_color(color(p.dim)))
                        .child(item.title.clone()),
                )
                .when_some(machine, |row, machine| row.child(small(machine, p))),
        )
        .when(!detail.is_empty(), |el| el.child(small(detail, p).truncate()))
        .into_any_element()
}

pub fn overview(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let focus = &data.focus;
    let state = &desktop.snapshot.state;
    let needs: Vec<AnyElement> = focus
        .needs_you
        .iter()
        .map(|item| focus_card(item, group, data, state, p))
        .collect();
    let review: Vec<AnyElement> = focus
        .to_review
        .iter()
        .map(|item| focus_card(item, group, data, state, p))
        .collect();
    let mut jumps = vec![];
    if !focus.working.is_empty() {
        jumps.push(format!("{} working", focus.working.len()));
    }
    match data.open_issues {
        0 => {}
        1 => jumps.push("1 open issue".into()),
        n => jumps.push(format!("{n} open issues")),
    }
    v_flex()
        .id("overview")
        .flex_1()
        .min_h_0()
        .overflow_y_scroll()
        .p(px(EDGE))
        .gap(px(SECTION_GAP * 2.))
        .child(
            div()
                .px(px(CARD_INSET_X))
                .pt(px(4.))
                .text_size(px(BODY + 1.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(color(if waits_for_you(focus.status) {
                    p.foreground
                } else {
                    p.muted
                }))
                .child(focus.headline.clone()),
        )
        .when(!needs.is_empty(), |page| {
            page.child(
                v_flex()
                    .gap(px(CARD_STACK_GAP))
                    .child(section_label("Waiting for you", color(p.blocked)))
                    .children(needs),
            )
        })
        .when(!review.is_empty(), |page| {
            page.child(
                v_flex()
                    .gap(px(CARD_STACK_GAP))
                    .child(section_label("Ready to review", color(p.done)))
                    .children(review),
            )
        })
        .when(!jumps.is_empty(), |page| {
            page.child(small(jumps.join(" · "), p).px(px(CARD_INSET_X)))
        })
        .into_any_element()
}
