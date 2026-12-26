//! The messages that the agent has not taken yet, the next one on top. The person takes their own back into the field, or
//! has the agent read it at its next step.

use rune::{El, ScrollSpec, Tx, col, row, text};
use rune_kit::Kit;
use vibest_api::types::{SessionInboxItem, SessionInboxItemDelivery};
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_ui::parts::{card, pill};
use vibest_ui::style::{BODY, INLINE_GAP, INLINE_GAP_TIGHT, META, ROW_HEIGHT};
use vibest_ui::theme::Palette;

use crate::field::choose;
use crate::rows::notice_title;
use crate::turns::Sender;

/// With less room than this for the words of a message, what can be done with it goes below them.
const WORDS_MIN: f32 = 120.0;

pub fn view(app: &App, pane: &str, k: &Kit, p: &Palette) -> Option<El> {
    let waiting = &app[&STORE].chat(pane)?.waiting;
    let rows = waiting.iter().map(|each| message(pane, each, k, p));
    let list = card(p)
        .key(format!("chat-waiting-{pane}"))
        .w_full()
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .gap(INLINE_GAP_TIGHT);
    (!waiting.is_empty()).then(|| list.children(rows))
}

/// One of somebody else says whose it is. One that was not delivered says why.
fn message(pane: &str, message: &SessionInboxItem, k: &Kit, p: &Palette) -> El {
    let id = message.id;
    let words = text(summary(message)).font(BODY).color(p.muted).truncate();
    let line = row()
        .w_full()
        .min_h(ROW_HEIGHT)
        .flex_wrap()
        .gap(INLINE_GAP)
        .center_y()
        .child(words.grow(1.0).flex_basis(WORDS_MIN).shrink().min_w(0.0));
    let whole = col().key(format!("chat-message-{id}")).w_full();
    let from = match Sender::from(&message.sender) {
        Sender::Person => None,
        Sender::Session { title, .. } | Sender::System(title) => Some(title),
    };
    let fact = |words: String| text(words).font(META).color(p.dim);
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
    let Some(why) = &message.failed else {
        // One that vibestd does not have yet has a number below zero.
        let is_there = id >= 0;
        let waits_for_the_end = message.delivery == SessionInboxItemDelivery::Queue;
        // Only the person's own is theirs to change.
        let is_own = from.is_none() && is_there;
        let waits = match from {
            Some(from) => format!("{from} · Waiting"),
            None if waits_for_the_end || !is_there => "Waiting".into(),
            None => "Waiting for the next step".into(),
        };
        // Both go below the words together.
        let buttons = is_own.then(|| {
            let now = waits_for_the_end.then(|| button("now", "Send now", Store::send_now));
            let back = button("back", "Take back", Store::take_back);
            row().gap(INLINE_GAP).children(now).child(back)
        });
        return whole.child(line.child(fact(waits)).children(buttons));
    };
    let end = match from {
        Some(from) => fact(from),
        None => button("edit", "Edit", Store::take_back),
    };
    let why = text(format!("Not delivered: {why}"))
        .font(META)
        .color(p.blocked)
        .wrap_anywhere();
    whole.child(line.child(end)).child(why.w_full())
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
