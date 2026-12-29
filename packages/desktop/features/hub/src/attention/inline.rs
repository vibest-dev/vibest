//! What waits for the person inside a project's Overview: one card per open item or waiting agent, unfolded in place on
//! click, using the same form and answer views as the page Attention.

use rune::{Cx, El, Transition, Tx, col, el, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::model::issue_of;
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::focus::Waiting;
use vibest_state::watch::{List, unread_lines_of};
use vibest_ui::motion;
use vibest_ui::parts::{AlertTone, alert_frame, chevron, section_label};
use vibest_ui::prose::readable;
use vibest_ui::style::{
    ALERT_PADDING_X, ALERT_PADDING_Y, ALERT_ROUNDED, BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_PADDING,
    SPACING_1, SPACING_3, TEXT_SM, TEXT_SM_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::choice::{Place, waiting_key};
use super::item::{answer_key, issue_link, item_parts};
use super::list::{resolve_button, row_facts, row_info};
use super::{ATTENTION, agent};
use crate::unread;

/// The "N waiting for you" section of Overview; None when nothing waits and every machine answered.
pub fn view(app: &App, cx: &Cx<App>) -> Option<El> {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let group = store.group()?;
    let place = Place::Overview(group.key.clone());
    let (listed, shown) = app[&ATTENTION].listed(&place, store, false);
    let selected = shown.as_ref().map(waiting_key);
    let state = &store.snapshot().state;
    let is_of = |id: &str| group.members.iter().any(|member| member.place.environment_id == id);
    let lines = unread_lines_of(state, &List::Attention, is_of);
    if listed.is_empty() && lines.is_empty() {
        return None;
    }
    let count = store.attention_in(&group.key);
    let heading = (!listed.is_empty()).then(|| {
        let title = match count {
            0 => "Waiting for you".into(),
            n => format!("{n} waiting for you"),
        };
        section_label(&title, p.blocked)
    });
    let errors = unread(lines, &p).into_iter().map(|line| line.px(LIST_ROW_PADDING));
    let cards = listed.iter().map(|waiting| {
        let is_open = selected.as_ref() == Some(&waiting_key(waiting));
        card(app, cx, waiting, is_open, &k)
    });
    Some(
        col()
            .key("overview-needs-you")
            .w_full()
            .gap(SPACING_1)
            .on_mount(|app: &mut App, tx: &mut Tx| {
                if app[&ATTENTION].take_section_scroll() {
                    scroll_section(tx);
                }
            })
            .children(heading)
            .children(errors)
            .children(cards),
    )
}

fn card(app: &App, cx: &Cx<App>, waiting: &Waiting, is_open: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let info = row_info(app, waiting);
    let key = info.key.clone();
    let id = key.1.clone();
    let tone = if info.is_away || info.is_closed {
        p.muted_foreground
    } else {
        p.foreground
    };
    let issue = match waiting {
        Waiting::Item(ask) => {
            issue_of(store.snapshot(), ask.ask.info, ask.ask.environment_id).map(|issue| issue_link(ask, issue, &p))
        }
        Waiting::Agent { .. } => None,
    };
    let (open, body) = match is_open {
        false => (None, None),
        true => {
            let (open, contents) = match waiting {
                Waiting::Item(ask) => {
                    let is_kept = app[&ATTENTION].known.get(&key).is_some_and(|known| known.is_closed);
                    let parts = item_parts(app, cx, ask, is_kept, true, k);
                    (parts.open, inline_body(&id, parts.words, parts.answer))
                }
                Waiting::Agent { session, .. } => {
                    let known = app[&ATTENTION].known.get(&key);
                    let parts = agent::parts(app, cx, session, known, true, k);
                    (parts.open, inline_body(&id, parts.words, parts.answer))
                }
            };
            let scrolled = key.clone();
            let body = col()
                .w_full()
                .transition(Transition::none())
                .child(el().w_full().h(BORDER_LINE).fill(p.border))
                .child(
                    col()
                        .key(format!("attention-open-body-{id}"))
                        .w_full()
                        .px(ALERT_PADDING_X)
                        .py(ALERT_PADDING_Y)
                        .gap(SPACING_3)
                        .transition(Transition::none())
                        .on_mount(move |app: &mut App, tx: &mut Tx| {
                            let mut page = std::mem::take(&mut app[&ATTENTION]);
                            let jump = page.on_item_mount(&app[&STORE], &scrolled);
                            app[&ATTENTION] = page;
                            if let Some(to_top) = jump {
                                scroll_item(tx, &scrolled, to_top);
                            }
                        })
                        .child(contents),
                );
            (open, Some(body))
        }
    };
    let title = match is_open {
        true => text(info.full_summary.as_str())
            .font(TEXT_SM_MEDIUM)
            .color(tone)
            .wrap()
            .w_full(),
        false => text(info.summary.as_str())
            .font(TEXT_SM_MEDIUM)
            .color(tone)
            .max_lines(2)
            .w_full(),
    };
    let extra = issue.into_iter().chain(open);
    let controls = row()
        .h(TEXT_SM.line_height)
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .children(resolve_button(app, &info, is_open, k))
        .child(chevron(is_open, &p));
    let project = waiting.group().key.clone();
    let toggle_key = key.clone();
    let head_label = if info.summary.is_empty() {
        "Attention".into()
    } else {
        info.summary.clone()
    };
    let recovery = match waiting {
        Waiting::Agent { session, .. } => vibest_ui::recovery::recovery(session, store.at_reset(session), k)
            .map(|rec| col().w_full().px(ALERT_PADDING_X).pb(ALERT_PADDING_Y).child(rec)),
        Waiting::Item(_) => None,
    };
    let bottom = if is_open || recovery.is_some() {
        0.0
    } else {
        ALERT_ROUNDED
    };
    let head = col()
        .key(format!("ask-{id}"))
        .label(head_label)
        .expanded(is_open)
        .focusable(true)
        .w_full()
        .gap(SPACING_1)
        .px(ALERT_PADDING_X)
        .py(ALERT_PADDING_Y)
        .corners([ALERT_ROUNDED, ALERT_ROUNDED, bottom, bottom])
        .hover_group()
        .hover_fill(p.accent)
        .transition(motion::fade())
        .child(
            row()
                .w_full()
                .items_start()
                .gap(INLINE_GAP)
                .child(el().grow(1.0).shrink().min_w(0.0).child(title))
                .child(controls),
        )
        .child(row_facts(app, &info, waiting.at(), true, extra, k))
        .on_press(move |app: &mut App| {
            app[&ATTENTION].toggle_overview(project.clone(), toggle_key.clone());
        });
    alert_frame(col(), AlertTone::Default, k)
        .key(format!("overview-ask-{id}"))
        .w_full()
        .child(head)
        .children(recovery)
        .children(body)
}

fn inline_body(id: &str, words: Vec<El>, answer: Option<El>) -> El {
    let words = (!words.is_empty()).then(|| readable(col().w_full().gap(SPACING_3).children(words)));
    let answer = answer.map(|answer| col().key(answer_key(id)).w_full().child(answer));
    col().w_full().gap(SPACING_3).children(words).children(answer)
}

pub(super) fn scroll_section(tx: &mut Tx) {
    tx.scroll_key_to("overview-needs-you", EDGE);
}

pub(super) fn scroll_item(tx: &mut Tx, ask: &AskKey, to_top: bool) {
    let card_key = format!("overview-ask-{}", ask.1);
    if to_top {
        tx.scroll_key_to(card_key, EDGE);
    } else {
        let head_key = format!("ask-{}", ask.1);
        tx.scroll_into_view_in("overview", card_key);
        tx.scroll_into_view_in("overview", head_key);
    }
}
