//! A project's pages (project.tsx, common.tsx) and the Attention page (attention.tsx).

use gpui_kit::assets::IconName;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::{ActiveTheme, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, ElementId, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div, px,
};
use vibest_api::types::{AttentionInfo, IssueStatus};
use vibest_state::focus::{
    AgentCard, FocusItem, FocusKind, ISSUE_ORDER, first_branch, is_closed_issue, issue_label, waits_for_you,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, relative_time, shown_status};

use super::{Desktop, Page, Tab, chip, empty_state, small_icon, status_word};
use crate::live::Snapshot;
use crate::model::{PlacedIssue, ProjectData, label_of, latest_reply, open_asks, project_data, state_word};
use crate::style::{color, tokens};

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn tabs(snapshot: &Snapshot, group: &ProjectGroup, tab: Tab, cx: &mut Context<Desktop>) -> impl IntoElement {
    let data = project_data(snapshot, group);
    let agents = data.cards.active.len() + data.cards.finished.len();
    let issues = data.issues.iter().filter(|i| !is_closed_issue(i.issue.status)).count();
    let theme = cx.theme();
    let (muted, foreground, background, track) =
        (theme.muted_foreground, theme.foreground, theme.background, theme.muted);
    let radius = theme.radius;
    let item = |id: &'static str,
                this: Tab,
                icon: IconName,
                label: &'static str,
                count: Option<usize>,
                cx: &mut Context<Desktop>| {
        let key = group.key.clone();
        let active = this == tab;
        h_flex()
            .id(id)
            .h(px(26.))
            .px_2()
            .gap_1p5()
            .rounded(radius)
            .text_size(px(15.))
            .text_color(if active { foreground } else { muted })
            .when(active, |item| item.bg(background).shadow_xs())
            .child(small_icon(icon, if active { foreground } else { muted }))
            .child(label)
            .when_some(count, |item, n| {
                item.child(div().text_sm().text_color(muted).child(n.to_string()))
            })
            .on_click(cx.listener(move |this_, _, _, cx| {
                this_.open(
                    Page::Project {
                        key: key.clone(),
                        tab: this,
                    },
                    cx,
                )
            }))
            .test_support()
    };
    h_flex()
        .p_0p5()
        .gap_0p5()
        .rounded(radius)
        .bg(track)
        .child(item(
            "tab-overview",
            Tab::Overview,
            IconName::Monitor,
            "Overview",
            None,
            cx,
        ))
        .child(item(
            "tab-agents",
            Tab::Agents,
            IconName::Layers,
            "Agents",
            Some(agents),
            cx,
        ))
        .child(item(
            "tab-issues",
            Tab::Issues,
            IconName::CircleCheck,
            "Issues",
            Some(issues),
            cx,
        ))
}

pub fn page(desktop: &Desktop, group: &ProjectGroup, tab: Tab, cx: &mut Context<Desktop>) -> AnyElement {
    let data = project_data(&desktop.snapshot, group);
    match tab {
        Tab::Overview => overview(&data, group, cx),
        Tab::Agents => agents(desktop, &data, group, cx),
        Tab::Issues => issues(desktop, &data, group, cx),
    }
}

fn section_label(text: &str, tone: Hsla) -> impl IntoElement {
    div()
        .text_sm()
        .font_weight(FontWeight::MEDIUM)
        .text_color(tone)
        .child(text.to_string())
}

fn tile(id: impl Into<ElementId>, cx: &App) -> gpui_kit::Stateful<gpui_kit::Div> {
    v_flex()
        .id(id)
        .gap_1()
        .p_3()
        .rounded(cx.theme().radius_lg)
        .border_1()
        .border_color(cx.theme().border)
        .bg(color(tokens(cx).colors.card))
}

fn asker<'a>(group: &'a ProjectGroup, ask: &AttentionInfo, environment_id: &str) -> Option<&'a Session> {
    let id = ask.session_id.as_ref()?;
    group.sessions.iter().find(|s| s.is(environment_id, id))
}

/// An open request: what it asks, who asks and on which machine. Replying comes with the conversation pages.
fn attention_card(ask: &AttentionInfo, environment_id: &str, group: &ProjectGroup, cx: &App) -> AnyElement {
    let from = asker(group, ask, environment_id).map(|s| s.session.title.clone());
    let mut detail = vec![];
    if let Some(label) = label_of(group, environment_id) {
        detail.push(label.to_string());
    }
    if let Some(from) = from {
        detail.push(format!("From {from}"));
    }
    let _ = cx;
    let id = ElementId::Name(format!("ask-{}", ask.attention_id.as_str()).into());
    let alert = match detail.is_empty() {
        true => Alert::warning(id.clone(), ask.summary.to_string()),
        false => Alert::warning(id.clone(), detail.join(" · ")).title(ask.summary.to_string()),
    };
    div().id(id).child(alert).test_support().into_any_element()
}

fn focus_tile(item: &FocusItem, group: &ProjectGroup, issues: &[PlacedIssue], cx: &App) -> AnyElement {
    let environment_id = match item.kind {
        FocusKind::Issue => issues
            .iter()
            .find(|i| i.issue.issue_id.as_str() == item.id)
            .map(|i| i.environment_id.clone()),
        _ => item.session.as_ref().map(|s| s.environment_id().to_string()),
    };
    let label = environment_id.and_then(|e| label_of(group, &e).map(String::from));
    tile(ElementId::Name(format!("focus-{}", item.id).into()), cx)
        .child(
            h_flex()
                .gap_2()
                .child(div().text_size(px(15.)).child(item.title.clone()))
                .when_some(label, |row, label| row.child(chip(label, cx))),
        )
        .when(!item.detail.is_empty(), |tile| {
            tile.child(
                div()
                    .text_sm()
                    .text_color(cx.theme().muted_foreground)
                    .truncate()
                    .child(item.detail.clone()),
            )
        })
        .into_any_element()
}

fn overview(data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let focus = &data.focus;
    let c = &tokens(cx).colors;
    let (warning, success, muted) = (
        color(c.warning_foreground),
        color(c.success_foreground),
        color(c.muted_foreground),
    );
    let headline = match waits_for_you(focus.status) {
        true => div()
            .text_size(px(15.))
            .font_weight(FontWeight::MEDIUM)
            .child(focus.headline.clone())
            .into_any_element(),
        false => empty_state(IconName::CircleCheck, &focus.headline, None, cx),
    };
    let needs: Vec<AnyElement> = focus
        .needs_you
        .iter()
        .map(|item| {
            let ask = (item.kind == FocusKind::Attention)
                .then(|| data.attention.iter().find(|a| a.info.attention_id.as_str() == item.id))
                .flatten();
            match ask {
                Some(ask) => attention_card(ask.info, ask.environment_id, group, cx),
                None => focus_tile(item, group, &data.issues, cx),
            }
        })
        .collect();
    let review: Vec<AnyElement> = focus
        .to_review
        .iter()
        .map(|item| focus_tile(item, group, &data.issues, cx))
        .collect();
    let open = data.issues.iter().filter(|i| !is_closed_issue(i.issue.status)).count();
    let working = focus.working.len();
    let mut jumps = vec![];
    if working > 0 {
        jumps.push(format!("{working} working"));
    }
    if open > 0 {
        jumps.push(match open {
            1 => "1 open issue".into(),
            n => format!("{n} open issues"),
        });
    }
    v_flex()
        .gap_6()
        .child(headline)
        .when(!needs.is_empty(), |page| {
            page.child(
                v_flex()
                    .gap_2()
                    .child(section_label("Waiting for you", warning))
                    .children(needs),
            )
        })
        .when(!review.is_empty(), |page| {
            page.child(
                v_flex()
                    .gap_2()
                    .child(section_label("Ready to review", success))
                    .children(review),
            )
        })
        .when(!jumps.is_empty(), |page| {
            page.child(div().text_sm().text_color(muted).child(jumps.join(" · ")))
        })
        .into_any_element()
}

fn agent_tile(card: &AgentCard, snapshot: &Snapshot, group: &ProjectGroup, cx: &App) -> AnyElement {
    let s = &card.session;
    let muted = cx.theme().muted_foreground;
    let small = |text: String| div().text_sm().text_color(muted).child(text);
    let branch = first_branch(&s.branch);
    let machine = (!s.local).then(|| {
        label_of(group, s.environment_id())
            .unwrap_or(s.environment_id())
            .to_string()
    });
    let placed = !card.issues.is_empty() || !branch.is_empty() || card.started_by.is_some() || machine.is_some();
    let state = match state_word(s.session.state) {
        Some(word) => small(word.into()).into_any_element(),
        None => status_word(shown_status(s), cx).into_any_element(),
    };
    tile(ElementId::Name(format!("agent-{}", s.key()).into()), cx)
        .child(
            h_flex()
                .gap_2()
                .justify_between()
                .child(
                    h_flex()
                        .gap_2()
                        .min_w_0()
                        .child(
                            div()
                                .text_size(px(15.))
                                .font_weight(FontWeight::MEDIUM)
                                .truncate()
                                .child(s.session.title.clone()),
                        )
                        .child(small(s.session.harness.clone()))
                        .when_some(card.role.clone(), |row, role| row.child(small(role))),
                )
                .child(
                    h_flex()
                        .gap_2()
                        .flex_shrink_0()
                        .child(state)
                        .child(small(relative_time(Some(s.active_at() as i64), now()))),
                ),
        )
        .when(placed, |tile| {
            tile.child(
                h_flex()
                    .gap_2()
                    .flex_wrap()
                    .children(card.issues.iter().map(|issue| {
                        h_flex()
                            .gap_1()
                            .child(issue_icon(issue.status, cx))
                            .child(small(format!("I-{}", issue.number)))
                    }))
                    .when(!branch.is_empty(), |row| row.child(small(branch.clone())))
                    .when_some(card.started_by.clone(), |row, from| {
                        row.child(small(format!("from {from}")))
                    })
                    .when_some(machine, |row, machine| row.child(chip(machine, cx))),
            )
        })
        .when_some(latest_reply(s, &snapshot.state.replies), |tile, reply| {
            tile.child(div().text_sm().text_color(muted).truncate().child(reply))
        })
        .into_any_element()
}

fn fold(id: &'static str, label: String, cx: &mut Context<Desktop>, toggle: fn(&mut Desktop)) -> AnyElement {
    div()
        .id(id)
        .test_support()
        .text_sm()
        .text_color(cx.theme().muted_foreground)
        .cursor_pointer()
        .child(label)
        .on_click(cx.listener(move |this, _, _, cx| {
            toggle(this);
            cx.notify();
        }))
        .into_any_element()
}

fn agents(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    let cards = &data.cards;
    if cards.active.is_empty() && cards.finished.is_empty() {
        return empty_state(
            IconName::Users,
            "No agents",
            Some("Agents started in this project show up here."),
            cx,
        );
    }
    let tiles = |list: &[AgentCard], cx: &App| -> Vec<AnyElement> {
        list.iter()
            .map(|card| agent_tile(card, &desktop.snapshot, group, cx))
            .collect()
    };
    let folding = !cards.active.is_empty() && cards.finished.len() > 1;
    let active = tiles(&cards.active, cx);
    let finished = tiles(&cards.finished, cx);
    let page = v_flex().gap_2().children(active);
    match folding {
        false => page.children(finished),
        true => page
            .child(fold(
                "finished",
                format!("{} finished", cards.finished.len()),
                cx,
                |this| this.show_finished = !this.show_finished,
            ))
            .when(desktop.show_finished, |page| page.children(finished)),
    }
    .into_any_element()
}

fn issue_icon(status: IssueStatus, cx: &App) -> impl IntoElement {
    let c = &tokens(cx).colors;
    let (icon, tone) = match status {
        IssueStatus::Backlog => (IconName::CircleDashed, c.muted_foreground),
        IssueStatus::Todo => (IconName::Circle, c.muted_foreground),
        IssueStatus::InProgress => (IconName::CircleDot, c.success_foreground),
        IssueStatus::InReview => (IconName::CircleDotDashed, c.info_foreground),
        IssueStatus::Blocked => (IconName::CircleAlert, c.destructive_foreground),
        IssueStatus::Done => (IconName::CircleCheck, c.muted_foreground),
        IssueStatus::Canceled => (IconName::CircleX, c.muted_foreground),
    };
    small_icon(icon, color(tone))
}

fn issue_rows<'i>(issues: impl Iterator<Item = &'i PlacedIssue>, group: &ProjectGroup, cx: &App) -> AnyElement {
    let muted = cx.theme().muted_foreground;
    v_flex()
        .children(issues.map(|placed| {
            let issue = &placed.issue;
            h_flex()
                .id(ElementId::Name(format!("issue-{}", issue.issue_id.as_str()).into()))
                .h(px(32.))
                .px_2()
                .gap_2()
                .rounded(cx.theme().radius)
                .text_size(px(15.))
                .child(issue_icon(issue.status, cx))
                .child(
                    div()
                        .text_color(muted)
                        .flex_shrink_0()
                        .child(format!("I-{}", issue.number)),
                )
                .child(div().flex_1().min_w_0().truncate().child(issue.title.to_string()))
                .when_some(label_of(group, &placed.environment_id), |row, label| {
                    row.child(chip(label.to_string(), cx))
                })
        }))
        .into_any_element()
}

fn issues(desktop: &Desktop, data: &ProjectData, group: &ProjectGroup, cx: &mut Context<Desktop>) -> AnyElement {
    if data.issues.is_empty() {
        return empty_state(
            IconName::CircleDot,
            "No issues",
            Some("Issues filed in this project show up here."),
            cx,
        );
    }
    let muted = cx.theme().muted_foreground;
    let sections: Vec<AnyElement> = ISSUE_ORDER
        .iter()
        .filter(|status| !is_closed_issue(**status))
        .filter_map(|status| {
            let list: Vec<&PlacedIssue> = data.issues.iter().filter(|i| i.issue.status == *status).collect();
            (!list.is_empty()).then(|| {
                v_flex()
                    .gap_1()
                    .child(
                        h_flex().gap_2().child(issue_icon(*status, cx)).child(
                            div()
                                .text_sm()
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(muted)
                                .child(format!("{} {}", issue_label(*status), list.len())),
                        ),
                    )
                    .child(issue_rows(list.into_iter(), group, cx))
                    .into_any_element()
            })
        })
        .collect();
    let closed: Vec<&PlacedIssue> = ISSUE_ORDER
        .iter()
        .filter(|status| is_closed_issue(**status))
        .flat_map(|status| data.issues.iter().filter(move |i| i.issue.status == *status))
        .collect();
    let rows = issue_rows(closed.iter().copied(), group, cx);
    v_flex()
        .gap_4()
        .children(sections)
        .when(!closed.is_empty(), |page| {
            page.child(fold("closed", format!("{} closed", closed.len()), cx, |this| {
                this.show_closed = !this.show_closed
            }))
            .when(desktop.show_closed, |page| page.child(rows))
        })
        .into_any_element()
}

pub fn attention(snapshot: &Snapshot, groups: &[ProjectGroup], cx: &mut Context<Desktop>) -> AnyElement {
    let open = open_asks(snapshot, groups);
    if open.is_empty() {
        return empty_state(
            IconName::Inbox,
            "Nothing needs you",
            Some("Requests agents send you, in any project, show up here."),
            cx,
        );
    }
    let warning = color(tokens(cx).colors.warning_foreground);
    let mut page = v_flex().gap_6();
    let mut keys: Vec<&str> = vec![];
    for item in &open {
        if !keys.contains(&item.group.key.as_str()) {
            keys.push(&item.group.key);
        }
    }
    for key in keys {
        let asks: Vec<AnyElement> = open
            .iter()
            .filter(|item| item.group.key == key)
            .map(|item| attention_card(item.ask.info, item.ask.environment_id, item.group, cx))
            .collect();
        let label = open
            .iter()
            .find(|i| i.group.key == key)
            .map(|i| i.group.label.as_str())
            .unwrap_or("");
        page = page.child(v_flex().gap_2().child(section_label(label, warning)).children(asks));
    }
    page.child(
        div()
            .text_sm()
            .text_color(cx.theme().muted_foreground)
            .child(match open.len() {
                1 => "1 open request".to_string(),
                n => format!("{n} open requests"),
            }),
    )
    .into_any_element()
}
