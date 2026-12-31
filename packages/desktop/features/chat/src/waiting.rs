//! The messages that the agent has not taken yet, the next one on top. The person's last three stay as rows over the
//! field, to take back or send at once; older ones and those of others open as a floating list from the pill above them.

use rune::text::{RichLayoutOptions, measure, measure_with};
use rune::{Cx, El, ScrollSpec, Tx, col, el, row, text};
use rune_kit::{Kit, KitCx as _, Placement, Popover};
use vibest_api::types::{SessionInboxItem, SessionInboxItemDelivery};
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::attention::one_line;
use vibest_state::identity::{Field, RowId};
use vibest_ui::parts::pill;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_SM_PADDING, BUTTON_SM_TYPOGRAPHY, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT,
    MENU_POPUP_ROUNDED, SPACING_1, SPACING_2, SPACING_3, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::conversation::{dock_key, page_key};
use crate::field::choose;
use crate::line::{framed, side_by_side, single_line};
use crate::rows::notice_title;
use crate::turns::Sender;

/// With less room than this for the words of a message, what can be done with it goes below them.
const WORDS_MIN: f32 = 96.0;
/// The most of a row that is for whose message it is.
const FROM_MAX: f32 = 0.4;
/// So many of the person's own have a row over the field, the last ones. The rest is with those of others.
const OWN: usize = 3;
/// So many of those of others are in sight where they are open.
const IN_SIGHT: usize = 5;
/// The widest the floating list of waiting messages gets, clamped to the conversation column.
const LIST_MAX_WIDTH: f32 = 480.0;

static OPEN: Slot<Option<RowId>> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&OPEN).layer(Layer::Menu, draw);
}

pub fn trigger_key(pane: &RowId) -> String {
    format!("chat-others-{pane}")
}

pub fn is_open(app: &App, pane: &RowId) -> bool {
    app[&OPEN].as_ref() == Some(pane)
}

pub fn toggle(app: &mut App, pane: &RowId) {
    if app[&OPEN].as_ref() == Some(pane) {
        app[&OPEN] = None;
    } else {
        app[&OPEN] = Some(pane.clone());
    }
}

pub fn close(app: &mut App, pane: &RowId) -> bool {
    if app[&OPEN].as_ref() != Some(pane) {
        return false;
    }
    app[&OPEN] = None;
    others_count(app, pane) > 0
}

/// Closes the floating list when its conversation leaves the screen or has no more waiting messages from others.
pub fn follow(app: &mut App, shown: &[RowId]) -> bool {
    let Some(pane) = app[&OPEN].clone() else {
        return false;
    };
    if !shown.contains(&pane) || others_count(app, &pane) == 0 {
        app[&OPEN] = None;
        return true;
    }
    false
}

fn others_count(app: &App, pane: &RowId) -> usize {
    app[&STORE].chat(pane).map_or(0, |chat| split(&chat.waiting).1.len())
}

/// The person's own waiting messages, which stay between the pills and the field.
pub fn own_rows(
    pane: &RowId,
    own: &[&SessionInboxItem],
    is_delivered: impl Fn(i64) -> bool,
    k: &Kit,
    p: &Palette,
) -> Option<El> {
    if own.is_empty() {
        return None;
    }
    let rows = own.iter().map(|each| message(pane, each, is_delivered(each.id), k, p));
    Some(
        framed(col(), p)
            .key(format!("chat-waiting-{pane}"))
            .w_full()
            .shrink()
            .min_h(0.0)
            .gap(INLINE_GAP_TIGHT)
            .scroll(ScrollSpec::default())
            .children(rows),
    )
}

/// Draws the open floating list of waiting messages above its pill, over the conversation, without moving anything.
fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(pane) = app[&OPEN].as_ref() else {
        return;
    };
    let Some(chat) = app[&STORE].chat(pane) else {
        return;
    };
    let (_, others) = split(&chat.waiting);
    if others.is_empty() {
        return;
    }
    let Some(trigger) = cx.layout(&trigger_key(pane)) else {
        return;
    };
    let Some(dock) = cx.layout(&dock_key(pane)) else {
        return;
    };
    let width = dock[2].min(LIST_MAX_WIDTH);
    let max_left = (dock[0] + dock[2] - width).max(dock[0]);
    let left = trigger[0].clamp(dock[0], max_left);
    let anchor = [left, trigger[1], width, trigger[3]];
    let top = cx.layout(&page_key(pane)).map_or(0.0, |rect| rect[1]);
    let available = trigger[1] - top - INLINE_GAP - SPACING_3;
    popover(
        pane,
        &others,
        |id| chat.is_delivered(id),
        anchor,
        Some(page_key(pane)),
        width,
        available,
        cx,
        over,
    );
}

fn list_height(cx: &Cx<App>, scope: &str, others: &[&SessionInboxItem], width: f32, available: f32) -> f32 {
    let shown = others.len().min(IN_SIGHT);
    let gaps = shown.saturating_sub(1) as f32 * INLINE_GAP_TIGHT;
    let pad = 2.0 * SPACING_2;
    let cap = available.max(LIST_ROW_HEIGHT + pad);
    let inner = (width - 2.0 * SPACING_3).max(1.0);
    let mut measured = 0.0;
    for each in &others[..shown] {
        let high = match cx.layout_size_in(scope, &format!("chat-message-{}", each.id)) {
            Some([wide, high]) if (wide - inner).abs() <= 0.5 => high,
            _ => row_height(each, inner),
        };
        measured += high;
    }
    (measured.ceil() + gaps + pad).min(cap)
}

fn action_width(message: &SessionInboxItem) -> f32 {
    if message.failed.is_some() || message.id < 0 {
        return 0.0;
    }
    if message.delivery != SessionInboxItemDelivery::Queue {
        return measure("Waiting for the next step", &[], TEXT_XS, None).0 + INLINE_GAP;
    }
    measure("Send now", &[], BUTTON_SM_TYPOGRAPHY, None).0 + 2.0 * (BUTTON_SM_PADDING + BORDER_LINE) + INLINE_GAP
}

/// Height of one waiting row drawn at `inner` width before layout has measured it.
fn row_height(message: &SessionInboxItem, inner: f32) -> f32 {
    let wrap = RichLayoutOptions::new().wrap_anywhere();
    let line = match Sender::from(&message.sender) {
        Sender::Person => LIST_ROW_HEIGHT,
        Sender::Session { title, .. } | Sender::System(title) => {
            let from_w = measure(&title, &[], TEXT_SM, None).0.min(inner * FROM_MAX);
            let act_w = action_width(message);
            let fits_beside = act_w == 0.0 || inner >= from_w + INLINE_GAP + WORDS_MIN + act_w;
            let words_w = if fits_beside {
                (inner - from_w - INLINE_GAP - act_w).max(1.0)
            } else {
                (inner - from_w - INLINE_GAP).max(1.0)
            };
            let words_h = measure_with(&summary(message), &[], TEXT_SM, Some(words_w), wrap).1;
            let main = (words_h + 2.0 * SPACING_1).max(LIST_ROW_HEIGHT);
            if fits_beside {
                main
            } else {
                main + INLINE_GAP + LIST_ROW_HEIGHT
            }
        }
    };
    let why = message.failed.as_ref().map_or(0.0, |why| {
        measure_with(&format!("Not delivered: {why}"), &[], TEXT_XS, Some(inner), wrap).1
    });
    line + why
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn popover(
    pane: &RowId,
    others: &[&SessionInboxItem],
    is_delivered: impl Fn(i64) -> bool,
    anchor: [f32; 4],
    boundary: Option<String>,
    width: f32,
    available: f32,
    cx: &Cx<App>,
    over: &mut Vec<El>,
) {
    if others.is_empty() {
        return;
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let content_key = format!("chat-opened-{pane}");
    let highest = list_height(cx, &content_key, others, width, available);
    let rows = others
        .iter()
        .map(|each| message(pane, each, is_delivered(each.id), &k, &p));
    let list = col()
        .w_full()
        .max_h(highest)
        .px(SPACING_3)
        .py(SPACING_2)
        .gap(INLINE_GAP_TIGHT)
        .scroll(ScrollSpec::default())
        .children(rows);
    let body = col()
        .w_full()
        .clip_rounded(MENU_POPUP_ROUNDED)
        .child(k.scroll_bar(list));
    let pane_close = pane.clone();
    let mut pop = Popover::new(format!("chat-others-popover-{pane}"))
        .content_key(content_key)
        .anchor_rect(anchor)
        .placement(Placement::TopStart)
        .gutter(INLINE_GAP)
        .width(width)
        .padding(0.0)
        .label("Waiting messages")
        .open(true)
        .close_on_escape(true)
        .focus_return(false)
        .non_blocking_dismiss(true)
        .exclude_dismiss_key(trigger_key(pane))
        .on_close(move |app: &mut App| {
            close(app, &pane_close);
        })
        .child(body);
    if let Some(boundary) = boundary {
        pop = pop.boundary(boundary);
    }
    pop.build_overlay(&k, over);
}

pub(crate) fn story_block(
    row_id: &RowId,
    waiting: &[SessionInboxItem],
    is_open: bool,
    cx: &mut Cx<App>,
    over: &mut Vec<El>,
) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let (own, others) = split(waiting);
    let wait = (!others.is_empty()).then_some(crate::progress::Waiting {
        count: others.len(),
        is_open,
    });
    let pill_row = crate::progress::line(row_id, None, None, wait, 560.0, &k);
    if is_open && let Some(trigger) = cx.layout(&trigger_key(row_id)) {
        let anchor = [trigger[0], trigger[1], LIST_MAX_WIDTH, trigger[3]];
        let available = trigger[1] - INLINE_GAP - SPACING_3;
        popover(
            row_id,
            &others,
            |_| false,
            anchor,
            None,
            LIST_MAX_WIDTH,
            available,
            cx,
            over,
        );
    }
    let head = text(format!("{} waiting", waiting.len()))
        .font(TEXT_XS)
        .color(p.muted_foreground);
    let drawn = own_rows(row_id, &own, |_| false, &k, &p);
    let top = is_open.then(|| el().h(320.0));
    col()
        .w(560.0)
        .gap(INLINE_GAP)
        .children(top)
        .child(head)
        .children(pill_row)
        .children(drawn)
}

/// The person's own that have a row each, and all others.
pub(crate) fn split(waiting: &[SessionInboxItem]) -> (Vec<&SessionInboxItem>, Vec<&SessionInboxItem>) {
    let is_own = |each: &&SessionInboxItem| Sender::from(&each.sender) == Sender::Person;
    let mut own: Vec<_> = waiting.iter().filter(is_own).collect();
    own.drain(..own.len().saturating_sub(OWN));
    let is_other = |each: &&SessionInboxItem| own.iter().all(|own| own.id != each.id);
    let others = waiting.iter().filter(is_other).collect();
    (own, others)
}

/// One of somebody else says whose it is. One that was not delivered says why.
fn message(pane: &RowId, message: &SessionInboxItem, is_delivered: bool, k: &Kit, p: &Palette) -> El {
    let words = text(summary(message)).font(TEXT_SM).color(p.muted_foreground);
    let line = match Sender::from(&message.sender) {
        Sender::Person => {
            let words = words.truncate().grow(1.0).flex_basis(WORDS_MIN).min_w(0.0);
            side_by_side([words].into_iter().chain(own(pane, message, is_delivered, k, p)))
        }
        Sender::Session { title, .. } | Sender::System(title) => {
            let from = single_line(&title).font(TEXT_SM).color(p.foreground).py(SPACING_1);
            let words = words
                .wrap_anywhere()
                .py(SPACING_1)
                .grow(1.0)
                .shrink()
                .flex_basis(WORDS_MIN)
                .min_w(0.0);
            row()
                .flex_wrap()
                .items_start()
                .child(from.max_w_frac(FROM_MAX))
                .child(words)
                .children(other(pane, message, is_delivered, k, p))
        }
    };
    let line = line.w_full().min_h(LIST_ROW_HEIGHT).gap(INLINE_GAP);
    let why = message.failed.as_ref().map(|why| {
        let why = text(format!("Not delivered: {why}"))
            .font(TEXT_XS)
            .color(p.destructive_foreground);
        why.wrap_anywhere().w_full()
    });
    let whole = col().key(format!("chat-message-{}", message.id)).w_full();
    whole.child(line).children(why)
}

fn action(pane: &RowId, id: i64, name: &str, words: &str, press: fn(&mut Store, &RowId, i64), k: &Kit) -> El {
    let pane = pane.clone();
    let press = move |app: &mut App, tx: &mut Tx| {
        press(&mut app[&STORE], &pane, id);
        choose(&Field::Message { row: pane.clone() }, tx);
    };
    pill(words, false)
        .on_press(press)
        .build(k)
        .key(format!("chat-{name}-{id}"))
}

fn other(pane: &RowId, message: &SessionInboxItem, is_delivered: bool, k: &Kit, p: &Palette) -> Option<El> {
    let id = message.id;
    if message.failed.is_some() || id < 0 {
        return None;
    }
    if message.delivery != SessionInboxItemDelivery::Queue {
        let waits = text("Waiting for the next step")
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .wrap();
        return Some(row().h(LIST_ROW_HEIGHT).center_y().child(waits));
    }
    (!is_delivered).then(|| action(pane, id, "now", "Send now", Store::send_now, k).shrink_by(0.0))
}

/// What the person can do with a message of theirs.
fn own(pane: &RowId, message: &SessionInboxItem, is_delivered: bool, k: &Kit, p: &Palette) -> Vec<El> {
    let id = message.id;
    if message.failed.is_some() {
        return vec![action(pane, id, "edit", "Edit", Store::take_back, k)];
    }
    if id < 0 {
        return vec![];
    }
    let waits_for_the_end = message.delivery == SessionInboxItemDelivery::Queue;
    let waits = (!waits_for_the_end).then(|| {
        text("Waiting for the next step")
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .wrap()
    });
    if is_delivered {
        return waits.into_iter().collect();
    }
    let now = waits_for_the_end.then(|| action(pane, id, "now", "Send now", Store::send_now, k));
    let back = action(pane, id, "back", "Take back", Store::take_back, k);
    let buttons = side_by_side(now.into_iter().chain([back])).gap(INLINE_GAP);
    waits.into_iter().chain([buttons]).collect()
}

/// The words of a message and the names of its files, keeping every line so wrapped rows show the whole text.
fn summary(message: &SessionInboxItem) -> String {
    let payload = &message.payload;
    let files = payload.files.iter().map(|file| file.name.as_str());
    let words = match Sender::from(&message.sender) {
        Sender::System(_) => notice_summary(&payload.text),
        _ => one_line(&payload.text),
    };
    let parts = std::iter::once(words.as_str())
        .chain(files)
        .filter(|part| !part.is_empty());
    parts.collect::<Vec<_>>().join(" · ")
}

fn notice_summary(notice: &str) -> String {
    notice
        .lines()
        .map(|line| one_line(&notice_title(line)))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_last_three_of_the_person_have_a_row_and_the_rest_is_with_the_others() {
        let waits = |id: i64, sender| {
            let item = json!({ "id": id, "type": "user", "payload": { "text": "Go on", "files": [] },
                "delivery": "queue", "sender": { "type": sender }, "time": { "created": 1 } });
            serde_json::from_value(item).unwrap()
        };
        let waiting = [
            waits(1, "vibest"),
            waits(2, "user"),
            waits(3, "user"),
            waits(4, "user"),
            waits(5, "user"),
        ];
        let (own, others) = split(&waiting);
        let ids = |messages: Vec<&SessionInboxItem>| messages.iter().map(|each| each.id).collect::<Vec<_>>();
        assert_eq!((ids(own), ids(others)), (vec![3, 4, 5], vec![1, 2]));
    }

    #[test]
    fn only_a_notice_leaves_out_the_id_of_a_session() {
        let says = |sender, text| {
            let item = json!({ "id": 9, "type": "user", "payload": { "text": text, "files": [] },
                "delivery": "queue", "sender": sender, "time": { "created": 1 } });
            summary(&serde_json::from_value(item).unwrap())
        };
        let single = "ses_2ab7c0315001Qm4RtY8uIoPaSd (Ask the warehouse) (opencode) is blocked";
        assert_eq!(
            says(json!({ "type": "vibest" }), single),
            "Ask the warehouse is blocked"
        );
        assert!(says(json!({ "type": "user" }), single).starts_with("ses_"));
        let multi =
            "ses_2ab7c0315001Qm4RtY8uIoPaSd (Ask the warehouse) (opencode) is blocked\n\nNeeds a decision on shipping.";
        assert_eq!(
            says(json!({ "type": "vibest" }), multi),
            "Ask the warehouse is blocked Needs a decision on shipping."
        );
    }

    #[test]
    fn wrapped_rows_are_measured_at_the_lists_inner_width() {
        const GEIST: &[u8] = include_bytes!("../../../apps/desktop/assets/fonts/Geist-Regular.ttf");
        const GEIST_MEDIUM: &[u8] = include_bytes!("../../../apps/desktop/assets/fonts/Geist-Medium.ttf");
        let _fonts = rune::text::with_fonts(&[GEIST, GEIST_MEDIUM], (vibest_ui::look::SANS, vibest_ui::look::MONO));
        let item = |id: i64, sender, words: &str| -> SessionInboxItem {
            let value = json!({ "id": id, "type": "user", "payload": { "text": words, "files": [] },
                "delivery": "queue", "sender": sender, "time": { "created": 1 } });
            serde_json::from_value(value).unwrap()
        };
        let from = |title: &str| {
            json!({
                "type": "session",
                "environmentId": "00000000-0000-4000-8000-000000000001",
                "sessionId": "ses_2ab7c01f4001Kq8ZtW3nXcVbLm",
                "agent": "general",
                "title": title,
            })
        };
        let inner = LIST_MAX_WIDTH - 2.0 * SPACING_3;
        let rows = [
            item(
                21,
                from("Check the retry"),
                "The retry test passes on Linux now. The wait was read as seconds in one place and as milliseconds in the other.",
            ),
            item(
                22,
                from("Draw the invoice"),
                "The invoice has its new head. Two pictures are in the folder.",
            ),
            item(
                23,
                from("Ask the warehouse"),
                "The warehouse answers after nine seconds, so a wait of two is too short.",
            ),
            item(
                24,
                from("Write the notes for the release of the shop in December"),
                "The notes are written, please read the part about returns.",
            ),
            item(
                25,
                json!({ "type": "vibest" }),
                "ses_2ab7c01f4001Kq8ZtW3nXcVbLm (Check the retry) (claude) has finished",
            ),
        ];
        let heights: Vec<f32> = rows.iter().map(|each| row_height(each, inner)).collect();
        for height in &heights[..4] {
            assert!(*height > LIST_ROW_HEIGHT);
            assert!(((height - 2.0 * SPACING_1) % TEXT_SM.line_height).abs() < 0.01);
        }
        assert!(heights[0] > heights[1]);
        assert_eq!(heights[4], LIST_ROW_HEIGHT);
        assert!(row_height(&rows[4], 160.0) > LIST_ROW_HEIGHT);

        let borderline = "Finished checking all five pressings in the main bin A.";
        let with_button = item(26, from("Peer"), borderline);
        let without_button = item(-1, from("Peer"), borderline);
        assert!(row_height(&with_button, inner) > row_height(&without_button, inner));
    }
}
