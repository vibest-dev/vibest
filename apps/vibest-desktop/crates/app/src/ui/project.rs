//! A project (herdr-app vibest-topbar, vibest-panel-tabs, vibest-agents): its sessions as tabs over the selected
//! session's terminal, and the panel beside it with Overview, Agents and Issues.
//!
//! The terminal is the session's own while herdr-core runs it here (live_terminal.rs). Otherwise, and until it is
//! attached, the pane shows the session's screen as vibestd reads it (`session.read`), read again when the session's
//! activity or status changes, and says why it is not live.

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement,
    Stateful, StatefulInteractiveElement, Styled, Window, div, px, relative,
};
use vibest_api::types::IssueStatus;
use vibest_state::Watched;
use vibest_state::focus::{AgentCard, FocusItem, FocusKind, first_branch, issue_label, waits_for_you};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, SessionReply, is_disconnected, relative_time, shown_status, status_label_of};

use super::parts::{bar, color, drag_area, harness_tile, icon, icon_button, id, pane, tip, tone};
use super::{Desktop, Page, Tab};
use crate::live::now;
use crate::model::{
    IssueColumn, PlacedIssue, ProjectData, artifact_label, issue_columns, label_of, latest_reply, state_word,
};
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CARD_ROW_HEIGHT, CARD_STACK_GAP, CHROME_ICON, CONTROL_INSET_X, EDGE,
    HEADING_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, MONO, RADIUS, SECTION, SECTION_GAP, TAB_HEIGHT,
    palette,
};
use crate::terminal::{look, view::cell_size};
use crate::theme::Palette;

const PANEL_WIDTH: f32 = 480.;
/// A session tab fits its title, up to herdr-app's tab width; the strip scrolls when the tabs do not fit.
const TAB_WIDTH: f32 = 152.;
const PANEL_TAB_WIDTH: f32 = 128.;
const COLUMN_WIDTH: f32 = 268.;

pub fn page(desktop: &mut Desktop, window: &mut Window, cx: &mut Context<Desktop>) -> AnyElement {
    if desktop.search.is_none() {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search issues"));
        let changes = cx.subscribe(&search, |_, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                cx.notify();
            }
        });
        desktop.search = Some((search, changes));
    }
    let desktop: &Desktop = desktop;
    let Some((group, tab, data)) = desktop.project() else {
        return div().into_any_element();
    };
    let terminal = (!desktop.panel_full).then(|| terminal(desktop, group, window, cx));
    let panel = desktop.panel_open.then(|| panel(desktop, group, tab, data, cx));
    h_flex()
        .flex_1()
        .h_full()
        .min_w_0()
        .gap(px(EDGE))
        .children(terminal)
        .children(panel)
        .into_any_element()
}

fn session_tab(session: &Session, group: &ProjectGroup, active: bool, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let status = shown_status(session);
    let badge = status_label_of(status).map(|_| tone(status, cx));
    let hover = color(p.hover);
    let (group_key, session_key) = (group.key.clone(), session.key());
    let tab = h_flex()
        .id(id(format!("session-tab-{session_key}")))
        .flex_none()
        .max_w(px(TAB_WIDTH))
        .h(px(TAB_HEIGHT))
        .pl(px(8.))
        .pr(px(4.))
        .gap(px(6.))
        .items_center()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(if active {
            color(p.border)
        } else {
            gpui_kit::transparent_black()
        })
        .when(active, |el| el.bg(color(p.selected)).text_color(color(p.foreground)))
        .when(!active, |el| el.text_color(color(p.muted)).hover(move |s| s.bg(hover)))
        .cursor_pointer()
        .child(harness_tile(
            &session.session.harness,
            18.,
            badge,
            color(if active { p.selected } else { p.background }),
        ))
        .child(
            div()
                .flex_initial()
                .min_w_0()
                .pr(px(4.))
                .truncate()
                .child(session.session.title.clone()),
        )
        .on_click(cx.listener(move |this, _, _, cx| this.select_session(group_key.clone(), session_key.clone(), cx)));
    tip(tab, session.session.title.clone())
        .test_support()
        .into_any_element()
}

fn terminal(desktop: &Desktop, group: &ProjectGroup, window: &Window, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let selected = desktop.selected_session(group);
    let mut shown: Vec<&Session> = group.tops.iter().collect();
    // A subagent an attention item opened gets a tab of its own while it is selected.
    if let Some(session) = selected.filter(|s| !shown.iter().any(|t| t.key() == s.key())) {
        shown.push(session);
    }
    let tabs: Vec<AnyElement> = shown
        .into_iter()
        .map(|s| session_tab(s, group, selected.is_some_and(|c| c.key() == s.key()), cx))
        .collect();
    let add = icon_button(
        "new-session",
        IconName::Plus,
        "Start a session from a terminal in the project folder: vibest",
        false,
        cx,
    );
    let show_panel = (!desktop.panel_open).then(|| {
        icon_button("show-panel", IconName::PanelRight, "Show panel", false, cx)
            .on_click(cx.listener(|this, _, _, cx| {
                this.panel_open = true;
                cx.notify();
            }))
            .test_support()
    });
    let screen = match selected {
        None => placeholder(
            "No sessions yet",
            "Start one from a terminal in the project folder: vibest".into(),
            p,
        ),
        Some(session) => v_flex()
            .relative()
            .flex_1()
            .min_h_0()
            .when(!desktop.shows_live(session, cx), |el| {
                el.children(still(desktop, session, window, cx))
            })
            .children(
                desktop
                    .terminal_of(session)
                    .cloned()
                    .map(|terminal| div().absolute().inset(px(EDGE)).child(terminal)),
            )
            .into_any_element(),
    };
    let focused = selected
        .and_then(|session| desktop.terminal_of(session))
        .is_some_and(|terminal| terminal.read(cx).has_focus(window, cx));
    pane(cx)
        .flex_1()
        .min_w(px(320.))
        .when(focused, |el| el.border_color(color(p.dim)))
        .child(
            bar(cx)
                .child(
                    h_flex()
                        .id("session-tabs")
                        .flex_initial()
                        .min_w_0()
                        .h(px(TAB_HEIGHT))
                        .gap(px(4.))
                        .items_center()
                        .overflow_x_scroll()
                        .children(tabs),
                )
                .child(add)
                .child(drag_area().flex_1().min_w(px(24.)))
                .children(show_panel),
        )
        .child(screen)
        .into_any_element()
}

/// The session's screen as it was last read, set as the live terminal sets it, and why it is not live.
fn still(desktop: &Desktop, session: &Session, window: &Window, cx: &App) -> Vec<AnyElement> {
    let p = palette(cx);
    let why = match desktop.cores.place(&session.session) {
        None => None,
        Some(Err(why)) => Some(why),
        Some(Ok(_)) => desktop
            .terminal_of(session)
            .and_then(|terminal| terminal.read(cx).refusal().map(String::from)),
    };
    let Some(text) = desktop
        .screen
        .text
        .as_ref()
        .filter(|_| desktop.screen.key == session.key())
    else {
        let text =
            why.unwrap_or_else(|| format!("{}'s screen shows here once vibest reads it.", session.session.title));
        return vec![placeholder("Terminal", text, p)];
    };
    let [x, y] = look::get().terminal_padding;
    let line = cell_size(window).height;
    let screen = v_flex()
        .id("terminal")
        .flex_1()
        .min_h_0()
        .px(px(EDGE + x))
        .py(px(EDGE + y))
        .overflow_y_scroll()
        .font_family(MONO)
        .text_size(px(look::font_size()))
        .line_height(line)
        .font_weight(FontWeight(look::get().font_weight.into()))
        .text_color(color(p.foreground))
        .children(
            text.trim_end()
                .lines()
                .map(|text| div().h(line).whitespace_nowrap().child(text.to_string())),
        )
        .test_support();
    let why = why.map(|why| {
        div()
            .id("terminal-not-live")
            .flex_none()
            .px(px(CARD_INSET_X))
            .py(px(CARD_INSET_Y))
            .border_t_1()
            .border_color(color(p.border))
            .text_size(px(META))
            .text_color(color(p.muted))
            .child(why)
            .test_support()
            .into_any_element()
    });
    std::iter::once(screen.into_any_element()).chain(why).collect()
}

/// A bounded placeholder where a pane has nothing to show.
fn placeholder(title: &'static str, text: String, p: &Palette) -> AnyElement {
    v_flex()
        .flex_1()
        .m(px(CARD_INSET_X))
        .items_center()
        .justify_center()
        .gap(px(INLINE_GAP))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.canvas))
        .child(icon(IconName::SquareTerminal, 20., color(p.dim)))
        .child(
            div()
                .text_size(px(BODY))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.foreground))
                .child(title),
        )
        .child(
            div()
                .max_w(px(360.))
                .px(px(CARD_INSET_X))
                .text_center()
                .text_size(px(META + 1.))
                .text_color(color(p.muted))
                .child(text),
        )
        .into_any_element()
}

/// A panel tab: an icon, and a label with a count when it has one (panel-tabs cardTab).
fn panel_tab(
    name: &'static str,
    this: Tab,
    glyph: IconName,
    label: Option<(&'static str, usize)>,
    current: Tab,
    group: &ProjectGroup,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    let on = this == current;
    let hover = color(p.hover);
    let key = group.key.clone();
    let tab = h_flex()
        .id(name)
        .flex_none()
        .h(px(TAB_HEIGHT))
        .gap(px(6.))
        .px(px(8.))
        .items_center()
        .rounded(px(RADIUS))
        .border_1()
        .border_color(if on {
            color(p.border)
        } else {
            gpui_kit::transparent_black()
        })
        .when(on, |el| el.bg(color(p.selected)).text_color(color(p.foreground)))
        .when(!on, |el| el.text_color(color(p.muted)).hover(move |s| s.bg(hover)))
        .cursor_pointer()
        .child(icon(glyph, CHROME_ICON, color(if on { p.foreground } else { p.muted })))
        .when_some(label, |el, (label, count)| {
            el.w(px(PANEL_TAB_WIDTH))
                .child(div().flex_1().child(label))
                .when(count > 0, |el| {
                    el.child(
                        div()
                            .text_size(px(META))
                            .text_color(color(p.dim))
                            .child(count.to_string()),
                    )
                })
        })
        .on_click(cx.listener(move |this_, _, _, cx| {
            this_.open(
                Page::Project {
                    key: key.clone(),
                    tab: this,
                },
                cx,
            )
        }));
    let tab = match label {
        Some(_) => tab,
        None => tip(tab, "Overview"),
    };
    tab.test_support().into_any_element()
}

fn panel(
    desktop: &Desktop,
    group: &ProjectGroup,
    tab: Tab,
    data: &ProjectData,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let agent_count = data.cards.active.len() + data.cards.finished.len();
    let tabs = [
        panel_tab(
            "tab-overview",
            Tab::Overview,
            IconName::LayoutDashboard,
            None,
            tab,
            group,
            cx,
        ),
        panel_tab(
            "tab-agents",
            Tab::Agents,
            IconName::Layers,
            Some(("Agents", agent_count)),
            tab,
            group,
            cx,
        ),
        panel_tab(
            "tab-issues",
            Tab::Issues,
            IconName::CircleCheck,
            Some(("Issues", data.open_issues)),
            tab,
            group,
            cx,
        ),
    ];
    let full = desktop.panel_full;
    let grow = icon_button(
        "panel-full",
        if full { IconName::Minimize } else { IconName::Maximize },
        if full { "Show the terminal" } else { "Fill the window" },
        false,
        cx,
    )
    .on_click(cx.listener(|this, _, _, cx| {
        this.panel_full = !this.panel_full;
        cx.notify();
    }))
    .test_support();
    let hide = icon_button("hide-panel", IconName::PanelRight, "Hide panel", true, cx)
        .on_click(cx.listener(|this, _, _, cx| {
            this.panel_open = false;
            this.panel_full = false;
            cx.notify();
        }))
        .test_support();
    let body = match tab {
        Tab::Overview => overview(desktop, data, group, cx),
        Tab::Agents => agents(desktop, data, group, cx),
        Tab::Issues => issues(desktop, data, cx),
    };
    pane(cx)
        .when(full, |el| el.flex_1())
        .when(!full, |el| el.w(px(PANEL_WIDTH)).flex_none())
        .child(
            bar(cx)
                .children(tabs)
                .child(drag_area().flex_1())
                .child(grow)
                .child(hide),
        )
        .child(body)
        .into_any_element()
}

fn issue_icon(status: IssueStatus, p: &Palette) -> impl IntoElement {
    let (glyph, tone) = match status {
        IssueStatus::Backlog => (IconName::CircleDashed, p.issue_backlog),
        IssueStatus::Todo => (IconName::Circle, p.issue_todo),
        IssueStatus::InProgress => (IconName::CircleDotDashed, p.issue_in_progress),
        IssueStatus::InReview => (IconName::CircleDot, p.issue_in_review),
        IssueStatus::Blocked => (IconName::CircleAlert, p.issue_blocked),
        IssueStatus::Done => (IconName::CircleCheck, p.issue_done),
        IssueStatus::Canceled => (IconName::CircleX, p.issue_canceled),
    };
    icon(glyph, CHROME_ICON, color(tone))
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
                .child(icon(IconName::Eye, CHROME_ICON, color(p.muted)))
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
                .child(icon(IconName::FileText, INLINE_ICON, color(p.muted)))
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

fn issues(desktop: &Desktop, data: &ProjectData, cx: &mut Context<Desktop>) -> AnyElement {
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
                .child(icon(IconName::Search, INLINE_ICON, color(p.muted)))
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
                IconName::ListFilter,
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
                if board { IconName::List } else { IconName::Columns3 },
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

fn section_label(text: &str, tone: Hsla) -> impl IntoElement {
    div()
        .px(px(CARD_INSET_X))
        .text_size(px(META))
        .font_weight(FontWeight::MEDIUM)
        .text_color(tone)
        .child(text.to_string())
}

fn card(name: impl Into<String>, p: &Palette) -> Stateful<Div> {
    v_flex()
        .id(id(name))
        .flex_none()
        .gap(px(INLINE_GAP_TIGHT))
        .px(px(CARD_INSET_X))
        .py(px(CARD_INSET_Y + 2.))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.selected))
}

fn small(text: impl Into<String>, p: &Palette) -> Div {
    div().text_size(px(META)).text_color(color(p.muted)).child(text.into())
}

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

fn overview(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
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

fn agents(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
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
