//! The messages that the agent has not taken yet, the next one on top. The person takes their own back into the field, or
//! has the agent read it at its next step. Those of others are one quiet line, which opens to them.

use rune::{El, ScrollSpec, Tx, col, row, text};
use rune_kit::Kit;
use vibest_api::types::{SessionInboxItem, SessionInboxItemDelivery};
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_ui::icons;
use vibest_ui::parts::{card, chevron, pill};
use vibest_ui::style::{BODY, CARD_INSET_Y, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, META, ROW_HEIGHT};
use vibest_ui::theme::Palette;

use crate::conversation::{CHATS, page_of};
use crate::field::choose;
use crate::progress::part;
use crate::rows::{count, notice_title};
use crate::turns::Sender;

/// With less room than this for the words of a message, what can be done with it goes below them.
const WORDS_MIN: f32 = 120.0;
/// The most of a row that is for whose message it is.
const FROM_MAX: f32 = 0.4;
/// So many of the person's own have a row over the field. The rest is with those of others.
const OWN: usize = 3;
/// So many of those of others are in sight where they are open.
const IN_SIGHT: f32 = 5.0;
/// The name of their line among those the person opened.
const OTHERS: &str = "waiting";

pub fn view(app: &App, pane: &str, k: &Kit, p: &Palette) -> Option<El> {
    let page = app[&CHATS].pages.get(pane);
    let is_open = page.is_some_and(|page| page.open.contains(OTHERS));
    list(pane, &app[&STORE].chat(pane)?.waiting, is_open, k, p)
}

pub fn list(pane: &str, waiting: &[SessionInboxItem], is_open: bool, k: &Kit, p: &Palette) -> Option<El> {
    let (own, others) = split(waiting);
    let rows = |name: &str, messages: &[&SessionInboxItem]| {
        let rows = messages.iter().map(|each| message(pane, each, k, p));
        let list = card(p)
            .key(format!("chat-{name}-{pane}"))
            .w_full()
            .shrink()
            .min_h(0.0)
            .scroll(ScrollSpec::default())
            .gap(INLINE_GAP_TIGHT);
        (!messages.is_empty()).then(|| list.children(rows))
    };
    let line = (!others.is_empty()).then(|| {
        let words = format!("{} waiting", count(others.len(), "message", "messages"));
        let pane = pane.to_owned();
        let line = part(format!("chat-others-{pane}"), &icons::MESSAGE_SQUARE, p)
            .label(words.clone())
            .expanded(is_open)
            .self_start()
            .px(CONTROL_INSET_X);
        line.child(text(words).font(META).color(p.muted).group_color(p.foreground))
            .child(chevron(is_open, p))
            .on_press(move |app: &mut App| {
                let open = &mut page_of(app, &pane).open;
                if !open.remove(OTHERS) {
                    open.insert(OTHERS.into());
                }
            })
    });
    let highest = IN_SIGHT * (ROW_HEIGHT + INLINE_GAP_TIGHT) - INLINE_GAP_TIGHT + 2.0 * CARD_INSET_Y;
    let opened = is_open.then(|| rows("opened", &others)).flatten();
    let all = col().w_full().shrink().min_h(0.0).gap(INLINE_GAP_TIGHT);
    let all = all.children(rows("waiting", &own)).children(line);
    (!waiting.is_empty()).then(|| all.children(opened.map(|opened| opened.max_h(highest))))
}

/// The person's own that have a row each, and all others.
fn split(waiting: &[SessionInboxItem]) -> (Vec<&SessionInboxItem>, Vec<&SessionInboxItem>) {
    let (mut own, mut others) = (vec![], vec![]);
    for message in waiting {
        let is_own = Sender::from(&message.sender) == Sender::Person;
        match is_own && own.len() < OWN {
            true => own.push(message),
            false => others.push(message),
        }
    }
    (own, others)
}

/// One of somebody else says whose it is. One that was not delivered says why.
fn message(pane: &str, message: &SessionInboxItem, k: &Kit, p: &Palette) -> El {
    let words = text(summary(message)).font(BODY).color(p.muted).truncate();
    let words = words.grow(1.0).flex_basis(WORDS_MIN).shrink().min_w(0.0);
    let line = row().w_full().min_h(ROW_HEIGHT).gap(INLINE_GAP).center_y();
    let line = match Sender::from(&message.sender) {
        Sender::Person => line.flex_wrap().child(words).children(own(pane, message, k, p)),
        Sender::Session { title, .. } | Sender::System(title) => {
            let from = text(title).font(BODY).color(p.foreground).truncate();
            line.child(from.shrink().min_w(0.0).max_w_frac(FROM_MAX)).child(words)
        }
    };
    let why = message.failed.as_ref().map(|why| {
        let why = text(format!("Not delivered: {why}")).font(META).color(p.blocked);
        why.wrap_anywhere().w_full()
    });
    let whole = col().key(format!("chat-message-{}", message.id)).w_full();
    whole.child(line).children(why)
}

/// What the person can do with a message of theirs. That it waits is said only where it is not theirs to change.
fn own(pane: &str, message: &SessionInboxItem, k: &Kit, p: &Palette) -> Vec<El> {
    let id = message.id;
    let button = |name: &str, words: &str, press: fn(&mut Store, &str, i64)| {
        let pane = pane.to_string();
        let press = move |app: &mut App, tx: &mut Tx| {
            press(&mut app[&STORE], &pane, id);
            choose(&pane, tx);
        };
        pill(words, false)
            .on_press(press)
            .build(k)
            .key(format!("chat-{name}-{id}"))
    };
    let fact = |words: &str| text(words).font(META).color(p.dim);
    if message.failed.is_some() {
        return vec![button("edit", "Edit", Store::take_back)];
    }
    // One that vibestd does not have yet has a number below zero.
    if id < 0 {
        return vec![fact("Waiting")];
    }
    let waits_for_the_end = message.delivery == SessionInboxItemDelivery::Queue;
    let now = waits_for_the_end.then(|| button("now", "Send now", Store::send_now));
    let back = button("back", "Take back", Store::take_back);
    // Both go below the words together.
    let buttons = row().gap(INLINE_GAP).children(now).child(back);
    let waits = (!waits_for_the_end).then(|| fact("Waiting for the next step"));
    waits.into_iter().chain([buttons]).collect()
}

/// The words of a message and the names of its files, in one line.
fn summary(message: &SessionInboxItem) -> String {
    let payload = &message.payload;
    let files = payload.files.iter().map(|file| file.name.as_str());
    let words = match Sender::from(&message.sender) {
        Sender::System(_) => notice_title(&payload.text),
        _ => one_line(&payload.text),
    };
    let parts = std::iter::once(words.as_str())
        .chain(files)
        .filter(|part| !part.is_empty());
    parts.collect::<Vec<_>>().join(" · ")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn three_of_the_person_have_a_row_and_the_rest_is_with_the_others() {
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
        assert_eq!((ids(own), ids(others)), (vec![2, 3, 4], vec![1, 5]));
    }

    #[test]
    fn only_a_notice_leaves_out_the_id_of_a_session() {
        let says = |sender| {
            let text = "ses_2ab7c0315001Qm4RtY8uIoPaSd (Ask the warehouse) (opencode) is blocked";
            let item = json!({ "id": 9, "type": "user", "payload": { "text": text, "files": [] },
                "delivery": "queue", "sender": sender, "time": { "created": 1 } });
            summary(&serde_json::from_value(item).unwrap())
        };
        assert_eq!(says(json!({ "type": "vibest" })), "Ask the warehouse is blocked");
        assert!(says(json!({ "type": "user" })).starts_with("ses_"));
    }
}
