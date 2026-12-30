//! The messages that the agent has not taken yet, the next one on top. The person takes their own back into the field, or
//! has the agent read it at its next step. Those of others are one quiet line, which opens to them.

use rune::{El, ScrollSpec, Tx, col, row, text};
use rune_kit::Kit;
use vibest_api::types::{SessionInboxItem, SessionInboxItemDelivery};
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::identity::{Field, RowId};
use vibest_ui::icons;
use vibest_ui::parts::{chevron, pill};
use vibest_ui::style::{
    CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, SPACING_1, SPACING_2, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::conversation::{CHATS, page_of};
use crate::field::choose;
use crate::line::{framed, side_by_side, single_line};
use crate::progress::part;
use crate::rows::{count, notice_title};
use crate::turns::Sender;

/// With less room than this for the words of a message, what can be done with it goes below them.
const WORDS_MIN: f32 = 96.0;
/// The most of a row that is for whose message it is.
const FROM_MAX: f32 = 0.4;
/// So many of the person's own have a row over the field, the last ones. The rest is with those of others.
const OWN: usize = 3;
/// So many of those of others are in sight where they are open.
const IN_SIGHT: f32 = 5.0;
/// The name of their line among those the person opened.
const OTHERS: &str = "waiting";

pub fn view(app: &App, pane: &RowId, k: &Kit, p: &Palette) -> Option<El> {
    let page = app[&CHATS].pages.get(pane);
    let is_open = page.is_some_and(|page| page.open.contains(OTHERS));
    let chat = app[&STORE].chat(pane)?;
    list(pane, &chat.waiting, |id| chat.is_delivered(id), is_open, k, p)
}

pub fn list(
    pane: &RowId,
    waiting: &[SessionInboxItem],
    is_delivered: impl Fn(i64) -> bool,
    is_open: bool,
    k: &Kit,
    p: &Palette,
) -> Option<El> {
    let (own, others) = split(waiting);
    let rows = |name: &str, messages: &[&SessionInboxItem]| {
        let rows = messages
            .iter()
            .map(|each| message(pane, each, is_delivered(each.id), k, p));
        let list = framed(col(), p)
            .key(format!("chat-{name}-{pane}"))
            .w_full()
            .shrink()
            .min_h(0.0)
            .gap(INLINE_GAP_TIGHT)
            .scroll(ScrollSpec::default());
        (!messages.is_empty()).then(|| list.children(rows))
    };
    let line = (!others.is_empty()).then(|| {
        let words = format!("{} waiting", count(others.len(), "message", "messages"));
        let pane = pane.to_owned();
        let line = part(format!("chat-others-{pane}"), &icons::MESSAGE_SQUARE, p)
            .label(words.clone())
            .expanded(is_open)
            .self_start()
            .max_w_full()
            .px(CONTROL_INSET_X);
        line.child(
            text(words)
                .font(TEXT_SM)
                .color(p.muted_foreground)
                .group_color(p.foreground)
                .truncate(),
        )
        .child(chevron(is_open, p))
        .on_press(move |app: &mut App| {
            let open = &mut page_of(app, &pane).open;
            if !open.remove(OTHERS) {
                open.insert(OTHERS.into());
            }
        })
    });
    let highest = IN_SIGHT * LIST_ROW_HEIGHT + (IN_SIGHT - 1.0) * INLINE_GAP_TIGHT + 2.0 * SPACING_2;
    let opened = is_open.then(|| rows("opened", &others)).flatten();
    let all = col().w_full().shrink().min_h(0.0).gap(INLINE_GAP_TIGHT);
    let all = all.children(line).children(opened.map(|opened| opened.max_h(highest)));
    (!waiting.is_empty()).then(|| all.children(rows("waiting", &own)))
}

/// The person's own that have a row each, and all others.
fn split(waiting: &[SessionInboxItem]) -> (Vec<&SessionInboxItem>, Vec<&SessionInboxItem>) {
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
            let from = single_line(&title).font(TEXT_SM).color(p.foreground);
            let words = words.wrap_anywhere().grow(1.0).flex_basis(WORDS_MIN).min_w(0.0);
            row()
                .items_start()
                .py(SPACING_1)
                .child(from.max_w_frac(FROM_MAX))
                .child(words)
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

/// What the person can do with a message of theirs.
fn own(pane: &RowId, message: &SessionInboxItem, is_delivered: bool, k: &Kit, p: &Palette) -> Vec<El> {
    let id = message.id;
    let button = |name: &str, words: &str, press: fn(&mut Store, &RowId, i64)| {
        let pane = pane.clone();
        let press = move |app: &mut App, tx: &mut Tx| {
            press(&mut app[&STORE], &pane, id);
            choose(&Field::Message { row: pane.clone() }, tx);
        };
        pill(words, false)
            .on_press(press)
            .build(k)
            .key(format!("chat-{name}-{id}"))
    };
    if message.failed.is_some() {
        return vec![button("edit", "Edit", Store::take_back)];
    }
    // One that vibestd does not have yet has a number below zero.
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
    let now = waits_for_the_end.then(|| button("now", "Send now", Store::send_now));
    let back = button("back", "Take back", Store::take_back);
    // Both go below the words together.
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
}
