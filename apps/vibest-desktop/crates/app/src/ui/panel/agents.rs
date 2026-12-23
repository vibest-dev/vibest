//! The panel's Agents (herdr-app vibest-agents agents-panel.ts): those under the open conversation.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Div, FontWeight, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement,
    Styled, div, px,
};
use vibest_api::types::IssueInfo;
use vibest_state::focus::{AgentCard, first_branch};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{is_busy, relative_time, shown_status, status_label};
use vibest_state::panel_data::{environment_note, project_offline_environments};

use super::parts::{card, color, harness_tile, hover_fill, id, status_icon, tone};
use super::{Desktop, Tab};
use crate::live::now;
use crate::model::{ProjectData, label_of};
use crate::style::{
    BODY, CARD_INSET_X, CARD_PART_GAP, CARD_STACK_GAP, INLINE_GAP, INLINE_GAP_TIGHT, META, PANEL_INSET, RADIUS_SMALL,
    ROW_HEIGHT, TAG_HEIGHT, TAG_INSET_X, palette,
};
use crate::theme::Palette;

const AGENT_TILE: f32 = 20.;
const TAG_ICON: f32 = 12.;

fn card_attribute(text: impl Into<String>, p: &Palette) -> Div {
    div()
        .flex_initial()
        .min_w_0()
        .truncate()
        .text_size(px(META))
        .text_color(color(p.dim))
        .child(text.into())
}

/// An issue the agent works on; it opens Issues.
fn issue_tag(issue: &IssueInfo, agent: &str, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let hover = hover_fill(p);
    h_flex()
        .id(id(format!("agent-issue-{agent}-{}", issue.issue_id.as_str())))
        .flex_none()
        .h(px(TAG_HEIGHT))
        .px(px(TAG_INSET_X))
        .gap(px(INLINE_GAP_TIGHT))
        .rounded(px(RADIUS_SMALL))
        .bg(color(p.hover))
        .text_size(px(META))
        .cursor_pointer()
        .hover(move |s| s.bg(hover))
        .on_click(cx.listener(|this, _, _, cx| {
            cx.stop_propagation();
            this.show_tab(Tab::Issues, cx);
        }))
        .child(status_icon(issue.status, TAG_ICON, p))
        .child(format!("I-{}", issue.number))
        .test_support()
        .into_any_element()
}

fn agent_card(item: &AgentCard, group: &ProjectGroup, now: i64, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let s = &item.session;
    let status = shown_status(s);
    let issues: Vec<AnyElement> = item.issues.iter().map(|issue| issue_tag(issue, &s.key(), cx)).collect();
    let branch = first_branch(&s.branch);
    let from = item.started_by.as_ref().map(|from| format!("from {from}"));
    let machine = (!s.local).then(|| {
        let id = s.environment_id();
        label_of(group, id).unwrap_or(id).to_string()
    });
    let placed = !issues.is_empty() || !branch.is_empty() || from.is_some() || machine.is_some();
    card(format!("agent-{}", s.key()), p)
        .text_color(color(p.muted))
        .gap(px(CARD_PART_GAP))
        .child(
            h_flex()
                .gap(px(INLINE_GAP))
                .child(harness_tile(&s.session.harness, AGENT_TILE, None, color(p.selected)))
                .child(
                    div()
                        .flex_initial()
                        .min_w_0()
                        .truncate()
                        .text_size(px(BODY))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(color(if is_busy(status) { p.foreground } else { p.muted }))
                        .child(s.session.title.clone()),
                )
                .children(item.role.clone().map(|role| card_attribute(role, p)))
                .child(div().flex_1())
                .child(
                    div()
                        .flex_none()
                        .text_size(px(META))
                        .text_color(tone(status, cx))
                        .child(status_label(status)),
                )
                .child(
                    div()
                        .flex_none()
                        .text_size(px(META))
                        .text_color(color(p.dim))
                        .child(relative_time(Some(s.active_at() as i64), now)),
                ),
        )
        .when(placed, |el| {
            el.child(
                h_flex()
                    .gap(px(INLINE_GAP))
                    .children(issues)
                    .when(!branch.is_empty(), |row| row.child(card_attribute(branch, p)))
                    .children(from.map(|from| card_attribute(from, p)))
                    .children(machine.map(|machine| {
                        div()
                            .flex_none()
                            .px(px(TAG_INSET_X))
                            .rounded(px(RADIUS_SMALL))
                            .bg(color(p.hover))
                            .text_size(px(META))
                            .child(machine)
                    })),
            )
        })
        .test_support()
        .into_any_element()
}

/// The last line of the panel while the client is not connected (view.ts panelNote).
fn panel_note(note: &str, p: &Palette) -> Div {
    div()
        .h(px(ROW_HEIGHT))
        .px(px(PANEL_INSET))
        .flex_none()
        .truncate()
        .text_size(px(META))
        .text_color(color(p.dim))
        .child(note.to_string())
}

pub fn agents(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let state = &desktop.snapshot.state;
    let now = now();
    let cards: Vec<AnyElement> = data
        .agents
        .iter()
        .map(|item| agent_card(item, group, now, cx))
        .collect();
    let offline = project_offline_environments(group, &state.environments)
        .into_iter()
        .map(|e| {
            div()
                .px(px(CARD_INSET_X))
                .text_size(px(META))
                .text_color(color(p.dim))
                .truncate()
                .child(environment_note(&state.environments, e))
        });
    let list = v_flex()
        .id("agents-list")
        .flex_1()
        .min_h_0()
        .p(px(PANEL_INSET))
        .gap(px(CARD_STACK_GAP))
        .overflow_y_scroll()
        .when(cards.is_empty(), |el| {
            el.child(
                div()
                    .text_size(px(BODY))
                    .text_color(color(p.muted))
                    .child("No agents under this conversation."),
            )
        })
        .children(cards)
        .children(offline);
    v_flex()
        .flex_1()
        .min_h_0()
        .child(list)
        .when(!state.note.is_empty(), |el| el.child(panel_note(&state.note, p)))
        .into_any_element()
}
