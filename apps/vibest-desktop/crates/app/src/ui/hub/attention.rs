//! The Attention and Automation pages (herdr-app vibest-hub): Attention lists the open items by project on the left
//! and shows the selected one on the right, with its issue, the session that asks and the answer; Automation lists
//! every automation.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::text::TextView;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Div, FontWeight, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement,
    Styled, Window, div, px,
};
use vibest_state::focus::OpenAsk;
use vibest_state::model::{environment_place, is_disconnected, millis};

use super::parts::{color, icon_button, id, pane, pill, tile};
use super::sidebar::first_bar;
use super::{AskKey, Desktop, Page, PanelMode, Read, Tab, form};
use crate::live::now;
use crate::model::{ago, ask_key, ask_sections, ask_target, asker, automation_row, issue_line, open_asks};
use crate::style::{BODY, CARD_INSET_X, INLINE_GAP, META, RADIUS, SECTION, SECTION_GAP, TITLE, palette};
use crate::theme::Palette;

const PAGE_X: f32 = 16.;
const LIST_WIDTH: f32 = 320.;
const TABLE_ROW: f32 = 52.;
/// The last message scrolls past this height (herdr-app vibest-hub REPLY_MAX).
const REPLY_MAX: f32 = 240.;

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The page's pane: its title level with the traffic lights, its one-line description, then its body.
fn page(
    desktop: &Desktop,
    title: &'static str,
    description: &'static str,
    body: AnyElement,
    cx: &mut Context<Desktop>,
) -> AnyElement {
    let p = palette(cx);
    pane(cx)
        .flex_1()
        .child(
            first_bar(desktop, cx)
                .when(desktop.sidebar_open, |bar| bar.pl(px(PAGE_X)))
                .gap(px(INLINE_GAP * 2.))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(TITLE))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(color(p.foreground))
                        .child(title),
                ),
        )
        .child(
            v_flex()
                .flex_1()
                .min_h_0()
                .px(px(PAGE_X))
                .pt(px(2.))
                .gap(px(SECTION_GAP * 2.))
                .child(
                    div()
                        .flex_none()
                        .text_size(px(BODY))
                        .text_color(color(p.dim))
                        .child(description),
                )
                .child(body),
        )
        .into_any_element()
}

fn quiet(text: &'static str, p: &Palette) -> AnyElement {
    div()
        .py(px(24.))
        .text_size(px(BODY))
        .text_color(color(p.dim))
        .child(text)
        .into_any_element()
}

fn part(label: &'static str, body: impl IntoElement, p: &Palette) -> Div {
    v_flex()
        .gap(px(INLINE_GAP))
        .child(
            div()
                .text_size(px(META))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.dim))
                .child(label),
        )
        .child(body)
}

fn prose(name: String, text: String, p: &Palette) -> Div {
    div()
        .text_size(px(BODY))
        .text_color(color(p.foreground))
        .child(TextView::markdown(id(name), text).selectable(true))
}

pub fn attention(desktop: &mut Desktop, window: &mut Window, cx: &mut Context<Desktop>) -> AnyElement {
    // The selected item, read before the form is followed, which needs the window.
    let chosen = {
        let open: Vec<OpenAsk> = open_asks(&desktop.snapshot, &desktop.groups)
            .into_iter()
            .filter(|a| !desktop.done.contains(&ask_key(a.ask.environment_id, a.ask.info)))
            .collect();
        let sections = ask_sections(&open);
        let ordered: Vec<&OpenAsk> = sections.iter().flat_map(|s| s.asks.iter().copied()).collect();
        ordered
            .iter()
            .find(|a| Some(ask_key(a.ask.environment_id, a.ask.info)) == desktop.selected_ask)
            .or(ordered.first())
            .map(|a| {
                (
                    ask_key(a.ask.environment_id, a.ask.info),
                    a.ask.info.project_id.as_str().to_string(),
                    asker(a.group, a.ask.info, a.ask.environment_id)
                        .filter(|_| !is_disconnected(&desktop.snapshot.state, a.ask.environment_id))
                        .map(Read::of),
                    a.ask.info.ui.is_some(),
                )
            })
    };
    let chosen = chosen.map(|(key, project_id, asker, form)| {
        // A form answers its session; with none to send the answer to, vibestd refuses it, so none is offered. Nothing
        // is read from a disconnected machine.
        if let Some(asker) = asker {
            if form {
                form::follow(desktop, &key, &project_id, window, cx);
            }
            desktop.follow_reply(asker, cx);
        }
        key
    });
    let desktop: &Desktop = desktop;
    let p = palette(cx);
    let open: Vec<OpenAsk> = open_asks(&desktop.snapshot, &desktop.groups)
        .into_iter()
        .filter(|a| !desktop.done.contains(&ask_key(a.ask.environment_id, a.ask.info)))
        .collect();
    let body = match &chosen {
        None => quiet("Nothing needs you right now.", p),
        Some(selected) => {
            let sections = ask_sections(&open);
            let list: Vec<AnyElement> = sections
                .iter()
                .map(|section| {
                    let rows: Vec<AnyElement> = section
                        .asks
                        .iter()
                        .map(|ask| list_row(desktop, ask, selected, cx))
                        .collect();
                    v_flex()
                        .gap(px(2.))
                        .child(
                            h_flex()
                                .gap(px(INLINE_GAP))
                                .items_center()
                                .px(px(4.))
                                .pb(px(4.))
                                .child(tile(&section.group.label, desktop.favicon(section.group), 22.))
                                .child(
                                    div()
                                        .flex_1()
                                        .min_w_0()
                                        .truncate()
                                        .text_size(px(SECTION + 1.))
                                        .text_color(color(p.muted))
                                        .child(section.group.label.clone()),
                                )
                                .child(
                                    div()
                                        .text_size(px(META))
                                        .text_color(color(p.dim))
                                        .child(section.asks.len().to_string()),
                                ),
                        )
                        .children(rows)
                        .into_any_element()
                })
                .collect();
            let item = open
                .iter()
                .find(|a| ask_key(a.ask.environment_id, a.ask.info) == *selected);
            h_flex()
                .flex_1()
                .min_h_0()
                .items_start()
                .gap(px(SECTION_GAP * 2.))
                .child(
                    v_flex()
                        .id("attention-list")
                        .w(px(LIST_WIDTH))
                        .flex_none()
                        .h_full()
                        .overflow_y_scroll()
                        .pb(px(PAGE_X))
                        .gap(px(SECTION_GAP))
                        .children(list),
                )
                .child(
                    v_flex()
                        .id("attention-detail")
                        .flex_1()
                        .min_w_0()
                        .h_full()
                        .overflow_y_scroll()
                        .pb(px(PAGE_X))
                        .children(item.map(|item| detail(desktop, item, cx))),
                )
                .into_any_element()
        }
    };
    page(
        desktop,
        "Attention",
        "Decisions, reviews and blockers your agents are waiting on, in every project.",
        body,
        cx,
    )
}

fn list_row(desktop: &Desktop, ask: &OpenAsk, selected: &AskKey, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let info = ask.ask.info;
    let key = ask_key(ask.ask.environment_id, info);
    let on = key == *selected;
    let hovered = desktop.hovered_ask.as_ref() == Some(&key);
    let busy = desktop.busy.contains(&key);
    let disconnected = is_disconnected(&desktop.snapshot.state, ask.ask.environment_id);
    let age = ago(millis(&info.updated_at) as i64, now());
    let meta = match info.ui.is_some() {
        true => format!("Form · {age}"),
        false => age,
    };
    let meta = match disconnected {
        true => format!("disconnected · {meta}"),
        false => meta,
    };
    let hover = color(p.hover);
    let (select, hover_key) = (key.clone(), key.clone());
    let resolve = {
        let (key, project_id) = (key.clone(), info.project_id.as_str().to_string());
        icon_button(
            format!("resolve-{}", info.attention_id.as_str()),
            "check",
            "Resolve",
            false,
            cx,
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            cx.stop_propagation();
            this.resolve(key.clone(), project_id.clone(), None, cx);
        }))
        .test_support()
    };
    h_flex()
        .id(id(format!("ask-{}", info.attention_id.as_str())))
        .items_start()
        .gap(px(INLINE_GAP))
        .px(px(CARD_INSET_X))
        .py(px(8.))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(if on {
            color(p.border)
        } else {
            gpui_kit::transparent_black()
        })
        .when(on, |el| el.bg(color(p.selected)))
        .when(!on, |el| el.cursor_pointer().hover(move |s| s.bg(hover)))
        .on_hover(cx.listener(move |this, hovered: &bool, _, cx| {
            match hovered {
                true => this.hovered_ask = Some(hover_key.clone()),
                false if this.hovered_ask.as_ref() == Some(&hover_key) => this.hovered_ask = None,
                false => return,
            }
            cx.notify();
        }))
        .on_click(cx.listener(move |this, _, _, cx| {
            this.selected_ask = Some(select.clone());
            cx.notify();
        }))
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .gap(px(2.))
                .child(
                    div()
                        .line_clamp(2)
                        .text_size(px(BODY))
                        .text_color(color(if disconnected { p.dim } else { p.foreground }))
                        .child(one_line(&info.summary)),
                )
                .child(
                    div()
                        .truncate()
                        .text_size(px(META))
                        .text_color(color(p.dim))
                        .child(meta),
                ),
        )
        .when((on || hovered) && !busy && !disconnected, |el| el.child(resolve))
        .test_support()
        .into_any_element()
}

fn detail(desktop: &Desktop, ask: &OpenAsk, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let (info, environment_id, group) = (ask.ask.info, ask.ask.environment_id, ask.group);
    let key = ask_key(environment_id, info);
    let attention_id = info.attention_id.to_string();
    let disconnected = is_disconnected(&desktop.snapshot.state, environment_id);
    let place = environment_place(&desktop.snapshot.state, environment_id);
    let machine = place.label.unwrap_or_else(|| "This machine".into());
    let age = ago(millis(&info.updated_at) as i64, now());
    let session = asker(group, info, environment_id);
    let issue = issue_line(&desktop.snapshot, info, environment_id);
    // Offered only when there is a session to open.
    let open = ask_target(group, info, environment_id).map(|target| {
        let (group_key, session_key) = (group.key.clone(), target.key());
        pill(
            format!("attention-open-{attention_id}"),
            "Open session",
            false,
            false,
            cx,
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            this.select_session(group_key.clone(), session_key.clone(), cx);
            if this.panel == PanelMode::Panel {
                this.panel = PanelMode::Split;
            }
            this.open(
                Page::Project {
                    key: group_key.clone(),
                    tab: Tab::Overview,
                },
                cx,
            );
        }))
        .test_support()
    });
    let asked = session.map(|s| {
        let reply = (desktop.reply.key == s.key())
            .then(|| desktop.reply.text.clone())
            .flatten()
            .filter(|text| !text.trim().is_empty());
        let task = s.session.task.clone().filter(|t| !t.trim().is_empty());
        let harness = {
            let h = &s.session.harness;
            h.chars()
                .next()
                .map(|c| c.to_uppercase().collect::<String>() + &h[c.len_utf8()..])
                .unwrap_or_default()
        };
        v_flex()
            .gap(px(SECTION_GAP * 2.))
            .child(part(
                "Asked by",
                h_flex().gap(px(INLINE_GAP)).items_center().child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(BODY))
                        .child(format!("{harness} · {}", s.session.title)),
                ),
                p,
            ))
            .when_some(task, |el, task| {
                el.child(part(
                    "Working on",
                    prose(format!("attention-task-{attention_id}"), task, p),
                    p,
                ))
            })
            .when_some(reply, |el, reply| {
                el.child(part(
                    "Last message",
                    div()
                        .id(id(format!("attention-reply-{attention_id}")))
                        .max_h(px(REPLY_MAX))
                        .overflow_y_scroll()
                        .child(prose(format!("attention-reply-text-{attention_id}"), reply, p)),
                    p,
                ))
            })
    });
    let has_asker = asked.is_some();
    let without_form = match info.session_id {
        _ if disconnected => format!("{machine} is disconnected. Answer when it is back."),
        Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
        None => "No session asked this, so there is no one to answer. Resolve it when it is done.".into(),
    };
    let answer = match form::answer(desktop, &key, info.project_id.as_str(), cx) {
        Some(form) if !disconnected => form,
        None if !disconnected && form::loading(desktop, &key) => div()
            .text_size(px(META))
            .text_color(color(p.dim))
            .child("Loading the form…")
            .into_any_element(),
        _ => h_flex()
            .gap(px(INLINE_GAP))
            .items_center()
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .text_size(px(BODY))
                    .text_color(color(p.muted))
                    .child(without_form),
            )
            .into_any_element(),
    };
    let refusal = desktop.refusals.get(&key).map(|why| {
        div()
            .id(id(format!("refusal-{attention_id}")))
            .text_size(px(META + 1.))
            .text_color(color(p.issue_blocked))
            .child(format!("vibest refused: {why}"))
            .test_support()
    });
    // "Open session" sits with the session that asks, or with the answer when there is none.
    let (open_by_asker, open_by_answer) = match has_asker {
        true => (open, None),
        false => (None, open),
    };
    let asked = asked.map(|asked| match open_by_asker {
        Some(open) => asked.child(h_flex().justify_end().child(open)),
        None => asked,
    });
    v_flex()
        .flex_1()
        .min_w_0()
        .p(px(CARD_INSET_X * 2.))
        .gap(px(SECTION_GAP * 2.))
        .rounded(px(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.selected))
        .child(
            v_flex()
                .gap(px(INLINE_GAP))
                .child(
                    h_flex()
                        .gap(px(INLINE_GAP))
                        .items_center()
                        .text_size(px(META + 1.))
                        .text_color(color(p.dim))
                        .child(tile(&group.label, desktop.favicon(group), 22.))
                        .child(format!("{} · {machine} · {age}", group.label)),
                )
                .child(
                    div()
                        .text_size(px(BODY + 1.))
                        .text_color(color(if disconnected { p.dim } else { p.foreground }))
                        .child(info.summary.to_string()),
                ),
        )
        .when_some(issue, |el, issue| {
            el.child(part("Issue", div().text_size(px(BODY)).child(issue), p))
        })
        .children(asked)
        .child(part(
            "Your answer",
            h_flex()
                .gap(px(INLINE_GAP))
                .items_center()
                .child(div().flex_1().min_w_0().child(answer))
                .children(open_by_answer),
            p,
        ))
        .children(refusal)
        .into_any_element()
}

pub fn automation(desktop: &Desktop, cx: &mut Context<Desktop>) -> AnyElement {
    let p = palette(cx);
    let now = now();
    let mut rows: Vec<_> = desktop
        .snapshot
        .automations
        .iter()
        .flat_map(|(environment_id, list)| {
            let disconnected = is_disconnected(&desktop.snapshot.state, environment_id);
            list.iter()
                .map(move |a| automation_row(a, environment_id, &desktop.groups, disconnected, now))
        })
        .collect();
    rows.sort_by_key(|row| row.name.to_lowercase());
    let body = match rows.is_empty() {
        true => quiet("No automations yet. Agents create them with vibest automation.", p),
        false => {
            let cell = |w: f32| div().w(px(w)).flex_none().truncate();
            let head = h_flex()
                .h(px(32.))
                .px(px(CARD_INSET_X))
                .gap(px(12.))
                .items_center()
                .text_size(px(META))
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
                    .h(px(TABLE_ROW))
                    .px(px(CARD_INSET_X))
                    .gap(px(12.))
                    .items_center()
                    .text_size(px(META))
                    .when(i > 0, |el| el.border_t_1().border_color(color(p.border)))
                    .child(
                        v_flex()
                            .flex_1()
                            .min_w_0()
                            .gap(px(2.))
                            .child(
                                div()
                                    .truncate()
                                    .text_size(px(BODY))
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
                        .rounded(px(RADIUS))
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
        desktop,
        "Automation",
        "Scheduled and event-driven runs your agents set up, in every project.",
        body,
        cx,
    )
}
