//! The panel's Agents (herdr-app vibest-agents agents-panel.ts).

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, FontWeight, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement,
    Styled, div, px,
};
use vibest_state::focus::{AgentCard, first_branch};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{SessionReply, relative_time, shown_status};

use super::Desktop;
use super::parts::{card, color, harness_tile, small, tone};
use crate::live::now;
use crate::model::{ProjectData, label_of, latest_reply, state_word};
use crate::style::{BODY, CARD_INSET_X, CARD_PART_GAP, CARD_STACK_GAP, EDGE, INLINE_GAP, META, palette};

fn agent_card(card_: &AgentCard, replies: &[SessionReply], now: i64, group: &ProjectGroup, cx: &App) -> AnyElement {
    let p = palette(cx);
    let s = &card_.session;
    let branch = first_branch(&s.branch);
    let machine = (!s.local).then(|| {
        label_of(group, s.environment_id())
            .unwrap_or(s.environment_id())
            .to_string()
    });
    let status = shown_status(s);
    let state = match state_word(s.session.state) {
        Some(word) => small(word, p).into_any_element(),
        None => div()
            .text_size(px(META))
            .text_color(tone(status, cx))
            .child(vibest_state::model::status_label(status))
            .into_any_element(),
    };
    let mut place = vec![];
    place.extend(card_.issues.iter().map(|issue| format!("I-{}", issue.number)));
    if !branch.is_empty() {
        place.push(branch);
    }
    if let Some(from) = &card_.started_by {
        place.push(format!("from {from}"));
    }
    place.extend(machine);
    card(format!("agent-{}", s.key()), p)
        .gap(px(CARD_PART_GAP))
        .child(
            h_flex()
                .gap(px(INLINE_GAP))
                .items_center()
                .child(harness_tile(&s.session.harness, 18., None, color(p.selected)))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(BODY))
                        .font_weight(FontWeight::MEDIUM)
                        .child(s.session.title.clone()),
                )
                .child(state)
                .child(small(relative_time(Some(s.active_at() as i64), now), p)),
        )
        .when(!place.is_empty(), |el| el.child(small(place.join(" · "), p)))
        .when_some(latest_reply(s, replies), |el, reply| {
            el.child(small(reply, p).truncate())
        })
        .into_any_element()
}

pub fn agents(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let cards = &data.cards;
    let list = v_flex()
        .id("agents")
        .flex_1()
        .min_h_0()
        .overflow_y_scroll()
        .p(px(EDGE))
        .gap(px(CARD_STACK_GAP));
    if cards.active.is_empty() && cards.finished.is_empty() {
        return list
            .items_center()
            .justify_center()
            .child(div().font_weight(FontWeight::SEMIBOLD).child("No agents"))
            .child(small("Agents started in this project show up here.", p))
            .into_any_element();
    }
    let now = now();
    let replies = &desktop.snapshot.state.replies;
    let tiles = |list: &[AgentCard], cx: &App| -> Vec<AnyElement> {
        list.iter()
            .map(|card| agent_card(card, replies, now, group, cx))
            .collect()
    };
    let list = list.children(tiles(&cards.active, cx));
    if cards.active.is_empty() || cards.finished.len() < 2 {
        return list.children(tiles(&cards.finished, cx)).into_any_element();
    }
    // Folded finished agents are not built until they are shown.
    let finished = match desktop.show_finished {
        true => tiles(&cards.finished, cx),
        false => vec![],
    };
    list.child(
        div()
            .id("finished")
            .px(px(CARD_INSET_X))
            .py(px(4.))
            .text_size(px(META + 1.))
            .text_color(color(p.muted))
            .cursor_pointer()
            .child(format!("{} finished", cards.finished.len()))
            .on_click(cx.listener(|this, _, _, cx| {
                this.show_finished = !this.show_finished;
                cx.notify();
            }))
            .test_support(),
    )
    .children(finished)
    .into_any_element()
}
