//! The panel's Issues (herdr-app vibest-agents issues-panel.ts).

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::Input;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Div, FontWeight, InteractiveElement, IntoElement, ParentElement, Stateful,
    StatefulInteractiveElement, Styled, div, px, relative,
};
use vibest_api::types::IssueStatus;
use vibest_state::focus::issue_label;

use super::Desktop;
use super::parts::{color, icon, icon_button, id};
use crate::model::{IssueColumn, PlacedIssue, ProjectData, artifact_label, issue_columns};
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CARD_ROW_HEIGHT, CARD_STACK_GAP, CHROME_ICON, CONTROL_INSET_X, EDGE,
    HEADING_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, SECTION, SECTION_GAP, palette,
};
use crate::theme::Palette;

const COLUMN_WIDTH: f32 = 268.;

fn issue_icon(status: IssueStatus, p: &Palette) -> impl IntoElement {
    let tone = match status {
        IssueStatus::Backlog => p.issue_backlog,
        IssueStatus::Todo => p.issue_todo,
        IssueStatus::InProgress => p.issue_in_progress,
        IssueStatus::InReview => p.issue_in_review,
        IssueStatus::Blocked => p.issue_blocked,
        IssueStatus::Done => p.issue_done,
        IssueStatus::Canceled => p.issue_canceled,
    };
    icon(&format!("mods/vibest-agents/status-{status}.svg"), CHROME_ICON).text_color(color(tone))
}

/// A column's or a list group's heading (issues-panel.ts heading).
fn issue_heading(column: &IssueColumn, board: bool, p: &Palette) -> Div {
    h_flex()
        .flex_none()
        .h(px(CARD_ROW_HEIGHT))
        .px(px(CONTROL_INSET_X))
        .gap(px(INLINE_GAP))
        .items_center()
        .rounded(px(RADIUS))
        .bg(color(p.hover))
        .text_size(px(SECTION + 1.))
        .child(issue_icon(column.status, p))
        .child(
            div()
                .font_weight(FontWeight::MEDIUM)
                .text_color(color(p.foreground))
                .child(issue_label(column.status)),
        )
        .child(
            div()
                .text_size(px(META))
                .text_color(color(p.dim))
                .child(column.issues.len().to_string()),
        )
        .when(board, |el| {
            el.child(div().flex_1())
                .child(icon("mods/vibest-agents/eye.svg", CHROME_ICON).text_color(color(p.muted)))
        })
}

fn chips(issue: &PlacedIssue, board: bool, p: &Palette) -> Div {
    h_flex()
        .min_w_0()
        .flex_wrap()
        .gap(px(INLINE_GAP_TIGHT))
        .when(!board, |el| el.justify_end())
        .children(issue.issue.artifacts.iter().map(|artifact| {
            h_flex()
                .h(px(24.))
                .px(px(6.))
                .gap(px(INLINE_GAP_TIGHT))
                .items_center()
                .min_w_0()
                .max_w(relative(1.))
                .rounded_full()
                .border_1()
                .border_color(color(p.border))
                .text_size(px(META))
                .text_color(color(p.muted))
                .child(icon("file-text", INLINE_ICON))
                .child(div().min_w_0().truncate().child(artifact_label(artifact).to_string()))
        }))
}

fn issue_card(issue: &PlacedIssue, board: bool, p: &Palette) -> Stateful<Div> {
    let hover = color(if board { p.selected } else { p.hover });
    let has_chips = !issue.issue.artifacts.is_empty();
    v_flex()
        .id(id(format!("issue-{}", issue.issue.issue_id.as_str())))
        .w_full()
        .min_w_0()
        .flex_none()
        .justify_center()
        .min_h(px(42.))
        .gap(px(INLINE_GAP_TIGHT))
        .px(px(CONTROL_INSET_X))
        .py(px(CARD_INSET_Y))
        .rounded(px(RADIUS))
        .text_color(color(p.foreground))
        .when(board, |el| {
            el.bg(color(p.background)).border_1().border_color(color(p.border))
        })
        .hover(move |s| s.bg(hover))
        .child(
            h_flex()
                .items_center()
                .gap(px(INLINE_GAP_TIGHT + 2.))
                .child(issue_icon(issue.issue.status, p))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(BODY))
                        .child(issue.issue.title.to_string()),
                )
                .when(!board && has_chips, |el| {
                    el.child(chips(issue, board, p).max_w(relative(0.6)))
                }),
        )
        .when(board && has_chips, |el| el.child(chips(issue, board, p)))
}

pub fn issues(desktop: &Desktop, data: &ProjectData, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let body = v_flex()
        .flex_1()
        .min_h_0()
        .p(px(EDGE))
        .gap(px(CARD_STACK_GAP))
        .text_size(px(BODY))
        .text_color(color(p.muted));
    if data.issues.is_empty() {
        return body
            .items_center()
            .justify_center()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(color(p.foreground))
                    .child("Nothing to track yet"),
            )
            .child(
                div()
                    .px(px(CARD_INSET_X))
                    .text_center()
                    .child("Ask your agent to create an issue and track its progress here."),
            )
            .into_any_element();
    }
    let query = desktop
        .search
        .as_ref()
        .map(|(search, _)| search.read(cx).value().to_string())
        .unwrap_or_default();
    let columns = issue_columns(&data.issues, &query, desktop.closed_issues);
    let board = desktop.board;
    let toolbar = h_flex()
        .flex_none()
        .h(px(CARD_ROW_HEIGHT))
        .gap(px(INLINE_GAP_TIGHT))
        .items_center()
        .child(
            h_flex()
                .flex_1()
                .max_w(px(320.))
                .min_w_0()
                .h(px(HEADING_HEIGHT + 4.))
                .px(px(EDGE))
                .items_center()
                .gap(px(INLINE_GAP_TIGHT))
                .rounded(px(RADIUS))
                .border_1()
                .border_color(color(p.border))
                .child(icon("search", INLINE_ICON))
                .children(desktop.search.as_ref().map(|(search, _)| {
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(Input::new(search).appearance(false).text_size(px(BODY)))
                })),
        )
        .child(div().flex_1())
        .child(
            icon_button(
                "issues-filter",
                "mods/vibest-agents/filter.svg",
                if desktop.closed_issues {
                    "Hide closed issues"
                } else {
                    "Show closed issues"
                },
                desktop.closed_issues,
                cx,
            )
            .on_click(cx.listener(|this, _, _, cx| {
                this.closed_issues = !this.closed_issues;
                cx.notify();
            }))
            .test_support(),
        )
        .child(
            icon_button(
                "issues-view",
                if board {
                    "mods/vibest-agents/view-list.svg"
                } else {
                    "mods/vibest-agents/view-board.svg"
                },
                if board { "Show issue list" } else { "Show issue board" },
                false,
                cx,
            )
            .on_click(cx.listener(|this, _, _, cx| {
                this.board = !this.board;
                cx.notify();
            }))
            .test_support(),
        );
    let content = match (columns.is_empty(), board) {
        (true, _) => div().child("No matching issues").into_any_element(),
        (false, true) => h_flex()
            .id("issues-board")
            .flex_1()
            .min_h_0()
            .min_w_0()
            .overflow_x_scroll()
            .gap(px(SECTION_GAP))
            .items_start()
            .children(columns.iter().map(|column| {
                v_flex()
                    .w(px(COLUMN_WIDTH))
                    .flex_none()
                    .max_h_full()
                    .p(px(CARD_STACK_GAP))
                    .gap(px(CARD_STACK_GAP))
                    .rounded(px(RADIUS))
                    .bg(color(p.hover))
                    .child(issue_heading(column, true, p))
                    .child(
                        v_flex()
                            .id(id(format!("issues-cards-{:?}", column.status)))
                            .min_h_0()
                            .gap(px(CARD_STACK_GAP))
                            .overflow_y_scroll()
                            .children(column.issues.iter().map(|issue| issue_card(issue, true, p))),
                    )
            }))
            .into_any_element(),
        (false, false) => v_flex()
            .id("issues-list")
            .flex_1()
            .min_h_0()
            .gap(px(2.))
            .overflow_y_scroll()
            .children(columns.iter().flat_map(|column| {
                std::iter::once(issue_heading(column, false, p).into_any_element()).chain(
                    column
                        .issues
                        .iter()
                        .map(|issue| issue_card(issue, false, p).into_any_element()),
                )
            }))
            .into_any_element(),
    };
    body.child(toolbar).child(content).into_any_element()
}
