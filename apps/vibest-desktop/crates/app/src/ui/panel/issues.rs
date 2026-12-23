//! The panel's Issues (herdr-app vibest-agents issues-panel.ts).

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AppContext as _, ClickEvent, Context, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, Stateful, StatefulInteractiveElement, Styled, Window, div, relative,
};
use vibest_api::types::IssueInfo;
use vibest_state::focus::issue_label;
use vibest_state::panel_state::IssuesView;

use crate::model::{IssueColumn, artifact_label, issue_columns};
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CARD_ROW_HEIGHT, CARD_STACK_GAP, CHROME_ICON, CONTROL_INSET_X, EDGE,
    HEADING_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, SECTION, SECTION_GAP, palette, scaled,
};
use crate::theme::Palette;
use crate::ui::Slot;
use crate::ui::parts::{color, icon, icon_button, id, status_icon};

const COLUMN_WIDTH: f32 = 268.;

pub const VIEW: Slot = Some(|store, window, cx| cx.new(|cx| Issues::new(store, window, cx)).into());

pub struct Issues {
    store: Entity<Store>,
    search: Entity<InputState>,
    /// The closed ones are listed too.
    closed: bool,
}

/// A column's or a list group's heading (issues-panel.ts heading).
fn issue_heading(column: &IssueColumn, board: bool, p: &Palette) -> Div {
    h_flex()
        .flex_none()
        .h(scaled(CARD_ROW_HEIGHT))
        .px(scaled(CONTROL_INSET_X))
        .gap(scaled(INLINE_GAP))
        .items_center()
        .rounded(scaled(RADIUS))
        .bg(color(p.hover))
        .text_size(scaled(SECTION + 1.))
        .child(status_icon(column.status, CHROME_ICON, p))
        .child(
            div()
                .font_weight(FontWeight::MEDIUM)
                .text_color(color(p.foreground))
                .child(issue_label(column.status)),
        )
        .child(
            div()
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child(column.issues.len().to_string()),
        )
        .when(board, |el| {
            el.child(div().flex_1())
                .child(icon("mods/vibest-agents/eye.svg", CHROME_ICON).text_color(color(p.muted)))
        })
}

fn chips(issue: &IssueInfo, board: bool, p: &Palette) -> Div {
    h_flex()
        .min_w_0()
        .flex_wrap()
        .gap(scaled(INLINE_GAP_TIGHT))
        .when(!board, |el| el.justify_end())
        .children(issue.artifacts.iter().map(|artifact| {
            h_flex()
                .h(scaled(24.))
                .px(scaled(6.))
                .gap(scaled(INLINE_GAP_TIGHT))
                .items_center()
                .min_w_0()
                .max_w(relative(1.))
                .rounded_full()
                .border_1()
                .border_color(color(p.border))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(icon("file-text", INLINE_ICON))
                .child(div().min_w_0().truncate().child(artifact_label(artifact).to_string()))
        }))
}

fn issue_card(issue: &IssueInfo, board: bool, p: &Palette) -> Stateful<Div> {
    let hover = color(if board { p.selected } else { p.hover });
    let has_chips = !issue.artifacts.is_empty();
    v_flex()
        .id(id(format!("issue-{}", issue.issue_id.as_str())))
        .w_full()
        .min_w_0()
        .flex_none()
        .justify_center()
        .min_h(scaled(42.))
        .gap(scaled(INLINE_GAP_TIGHT))
        .px(scaled(CONTROL_INSET_X))
        .py(scaled(CARD_INSET_Y))
        .rounded(scaled(RADIUS))
        .text_color(color(p.foreground))
        .when(board, |el| {
            el.bg(color(p.background)).border_1().border_color(color(p.border))
        })
        .hover(move |s| s.bg(hover))
        .child(
            h_flex()
                .items_center()
                .gap(scaled(INLINE_GAP_TIGHT + 2.))
                .child(status_icon(issue.status, CHROME_ICON, p))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(scaled(BODY))
                        .child(issue.title.to_string()),
                )
                .when(!board && has_chips, |el| {
                    el.child(chips(issue, board, p).max_w(relative(0.6)))
                }),
        )
        .when(board && has_chips, |el| el.child(chips(issue, board, p)))
}

impl Issues {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search issues"));
        cx.subscribe(&search, |_, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                cx.notify();
            }
        })
        .detach();
        Self {
            store,
            search,
            closed: false,
        }
    }

    fn switch_view(&mut self, _: &ClickEvent, _: &mut Window, cx: &mut Context<Self>) {
        self.store.update(cx, |store, cx| {
            let Some(project) = store.group().map(|group| group.key.clone()) else {
                return;
            };
            let next = match store.panel().issues_view {
                IssuesView::Board => IssuesView::List,
                IssuesView::List => IssuesView::Board,
            };
            store.update_panel(&project, |panel| panel.issues_view = next, cx);
        });
    }
}

impl Render for Issues {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let body = v_flex()
            .flex_1()
            .min_h_0()
            .p(scaled(EDGE))
            .gap(scaled(CARD_STACK_GAP))
            .text_size(scaled(BODY))
            .text_color(color(p.muted));
        let Some(data) = store.project().filter(|data| !data.issues.is_empty()) else {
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
                        .px(scaled(CARD_INSET_X))
                        .text_center()
                        .child("Ask your agent to create an issue and track its progress here."),
                )
                .into_any_element();
        };
        let columns = issue_columns(&data.issues, &self.search.read(cx).value(), self.closed);
        let board = store.panel().issues_view == IssuesView::Board;
        let toolbar = h_flex()
            .flex_none()
            .h(scaled(CARD_ROW_HEIGHT))
            .gap(scaled(INLINE_GAP_TIGHT))
            .items_center()
            .child(
                h_flex()
                    .flex_1()
                    .max_w(scaled(320.))
                    .min_w_0()
                    .h(scaled(HEADING_HEIGHT + 4.))
                    .px(scaled(EDGE))
                    .items_center()
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .rounded(scaled(RADIUS))
                    .border_1()
                    .border_color(color(p.border))
                    .child(icon("search", INLINE_ICON))
                    .child(
                        div()
                            .id("issues-search")
                            .flex_1()
                            .min_w_0()
                            .child(Input::new(&self.search).appearance(false).text_size(scaled(BODY)))
                            .test_support(),
                    ),
            )
            .child(div().flex_1())
            .child(
                icon_button(
                    "issues-filter",
                    "mods/vibest-agents/filter.svg",
                    if self.closed {
                        "Hide closed issues"
                    } else {
                        "Show closed issues"
                    },
                    self.closed,
                    cx,
                )
                .on_click(cx.listener(|this, _, _, cx| {
                    this.closed = !this.closed;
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
                .on_click(cx.listener(Self::switch_view))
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
                .gap(scaled(SECTION_GAP))
                .items_start()
                .children(columns.iter().map(|column| {
                    v_flex()
                        .w(scaled(COLUMN_WIDTH))
                        .flex_none()
                        .max_h_full()
                        .p(scaled(CARD_STACK_GAP))
                        .gap(scaled(CARD_STACK_GAP))
                        .rounded(scaled(RADIUS))
                        .bg(color(p.hover))
                        .child(issue_heading(column, true, p))
                        .child(
                            v_flex()
                                .id(id(format!("issues-cards-{:?}", column.status)))
                                .min_h_0()
                                .gap(scaled(CARD_STACK_GAP))
                                .overflow_y_scroll()
                                .children(column.issues.iter().map(|issue| issue_card(issue, true, p))),
                        )
                }))
                .into_any_element(),
            (false, false) => v_flex()
                .id("issues-list")
                .flex_1()
                .min_h_0()
                .gap(scaled(2.))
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
}
