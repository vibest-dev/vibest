//! The conversation with a bot: only messages, as with a person. The bot's stand on the left and those of the person on the
//! right, with their time after a pause. What it does meanwhile is not shown: three dots while it writes back, and one
//! line when it cannot.

use rune::{Align, El, Tx, col, text};
use vibest_api::types::{SessionIdleOutcome, VibestUiMessageRole as Role};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::bot::time_above;
use vibest_state::chat::{Chat, ended};
use vibest_state::model::millis;
use vibest_ui::parts::{pill, writing_mark};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    CONTROL_INSET_X, INLINE_GAP, RADIUS_2XL, SPACING_1_5, SPACING_2, SPACING_3, SPACING_6, TEXT_SM_PROSE, TEXT_XS,
};

use crate::line::{Drawing, markdown, words};
use crate::rows::{Line as Of, NOW, Row};
use crate::turns::{File, Item, Message, Sender, items_of};

/// A message takes at most this part of the column, and this much of a wide one.
const WIDTH: f32 = 0.8;
const WIDEST: f32 = 520.0;

#[derive(Clone, Debug, PartialEq)]
pub enum Line {
    /// When what stands below was said.
    Time(String),
    Says {
        item: Box<Item>,
        /// The bot by its name; None for the person.
        from: Option<String>,
        /// It follows another one of the same side.
        is_next: bool,
    },
    Writes,
    /// Why no answer came.
    Failed {
        why: String,
        can_try: bool,
    },
}

/// The lines of the conversation with the bot of this `name`; whether it `writes` back now.
pub fn rows(chat: &Chat, name: &str, writes: bool, now: i64) -> Vec<Row> {
    let row = |key: String, line: Line| Row {
        key,
        is_inside: false,
        line: Of::Bot(line),
    };
    let mut rows: Vec<Row> = vec![];
    // When the last message was sent, and whether the person waits for an answer.
    let (mut before, mut is_asked) = (None, false);
    let mut say = |rows: &mut Vec<Row>, item: Item, at: Option<i64>, is_person: bool| {
        let time = at.and_then(|at| time_above(before, at, now));
        before = at.or(before);
        rows.extend(time.map(|time| row(format!("time-{}", item.id()), Line::Time(time))));
        let from = (!is_person).then(|| name.to_owned());
        let is_next =
            matches!(rows.last(), Some(Row { line: Of::Bot(Line::Says { from: last, .. }), .. }) if *last == from);
        let key = item.id().into();
        let item = Box::new(item);
        rows.push(row(key, Line::Says { item, from, is_next }));
    };
    for message in &chat.messages {
        if let Some(end) = ended(message) {
            let is_over = matches!(
                end.outcome,
                SessionIdleOutcome::Completed | SessionIdleOutcome::Interrupted
            );
            if !is_over {
                let why = end.error.as_ref().map(|error| format!(": {}", error.message));
                let why = format!("{name} cannot answer{}", why.unwrap_or_default());
                let can_try = is_asked;
                rows.push(row(message.id.clone(), Line::Failed { why, can_try }));
            }
            is_asked = false;
            continue;
        }
        let is_person = message.role == Role::User;
        is_asked |= is_person;
        let at = message.metadata.time.as_ref().map(|time| millis(time) as i64);
        for item in items_of(message) {
            say(&mut rows, item, at, is_person);
        }
    }
    // What was sent from another window or a phone and the bot takes next.
    for waits in chat.waiting.iter().filter(|each| each.failed.is_none()) {
        let item = Item::Message(Message {
            id: format!("message-{}", waits.id),
            from: Sender::Person,
            text: waits.payload.text.clone(),
            files: vec![],
            sent_at: Some(waits.time.created),
            is_on_its_way: true,
        });
        say(&mut rows, item, Some(waits.time.created), true);
    }
    let last = rows.len().saturating_sub(1);
    for (at, row) in rows.iter_mut().enumerate() {
        if let Of::Bot(Line::Failed { can_try, .. }) = &mut row.line {
            *can_try &= at == last;
        }
    }
    rows.extend(writes.then(|| row(NOW.into(), Line::Writes)));
    rows
}

impl Drawing<'_> {
    pub fn bot(&self, key: &str, line: &Line) -> El {
        let p = self.p;
        let quiet = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground).wrap_anywhere();
        let page = col().w_full().px(CONTROL_INSET_X);
        match line {
            Line::Time(time) => {
                let time = quiet(time).w_full().align(Align::Center);
                page.pt(SPACING_6).pb(SPACING_2).child(time)
            }
            Line::Says { item, from, is_next } => {
                let page = page
                    .key(format!("chat-message-{key}"))
                    .role("group")
                    .label(from.as_deref().unwrap_or("You"))
                    .pt(if *is_next { SPACING_1_5 } else { SPACING_3 });
                let page = if from.is_none() {
                    page.items_end()
                } else {
                    page.items_start()
                };
                page.children(self.said(key, item, from.is_none()))
            }
            Line::Writes => {
                let dots = self.bubble(false, writing_mark(p).h(TEXT_SM_PROSE.line_height));
                let dots = dots.key("chat-writes").role("status").label("Writing");
                page.pt(SPACING_3).items_start().child(dots)
            }
            Line::Failed { why, can_try } => {
                let pane = self.pane.clone();
                let again = can_try.then(|| {
                    let again = pill("Try again", false).on_press(move |app: &mut App, _: &mut Tx| {
                        app[&STORE].say_again(&pane);
                    });
                    again.build(self.k).key("chat-try-again")
                });
                let why = selectable(quiet(why).align(Align::Center));
                let page = page.pt(SPACING_3).gap(INLINE_GAP).items_center();
                page.child(why).children(again)
            }
        }
    }

    /// The files of a message, and under them its words.
    fn said(&self, key: &str, item: &Item, is_person: bool) -> Vec<El> {
        let none: &[File] = &[];
        let (files, said) = match item {
            Item::Message(message) => {
                let words = words(&message.text).color(self.p.primary_foreground);
                (message.files.as_slice(), (!message.text.is_empty()).then_some(words))
            }
            Item::Text { id, text } => {
                let said = markdown(self.app, self.pane, key, text, self.p.foreground, false, self.k);
                (none, Some(selectable(self.with_named(said, id, text).build(self.k))))
            }
            Item::Files { files, .. } => (files.as_slice(), None),
            _ => (none, None),
        };
        let files = self.files(files).map(|files| match is_person {
            true => files.justify_end(),
            false => files,
        });
        let said = said.map(|said| self.bubble(is_person, said));
        files.into_iter().chain(said).collect()
    }

    fn bubble(&self, is_person: bool, contents: El) -> El {
        let fill = if is_person { self.p.primary } else { self.p.selected };
        col()
            .max_w(WIDEST.min(self.width * WIDTH))
            .px(SPACING_3)
            .py(SPACING_2)
            .radius(RADIUS_2XL)
            .fill(fill)
            .child(contents)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use vibest_state::chat::Which;

    use super::*;

    const ID: &str = "ses_2ab7c0b07001JunoJunoJunoJu";

    /// The conversation of the fixture with these messages after it, the oldest first.
    fn chat(more: &[Value]) -> Chat {
        let fixture: Value = serde_json::from_str(include_str!("../../../crates/state/fixtures/bot.json")).unwrap();
        let mut page = fixture["answers"][format!("GET /api/experimental/session/{ID}/message")].clone();
        for message in more {
            page["data"].as_array_mut().unwrap().insert(0, message.clone());
        }
        let mut chat = Chat::default();
        chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
        chat
    }

    fn asked() -> Value {
        json!({ "id": "inbox:93", "role": "user", "parts": [{ "type": "text", "text": "And the shop?" }],
            "metadata": { "harness": "claude", "time": 1_799_999_000_000_i64, "executionId": 44,
                "delivered": [{ "messageId": 93, "text": "And the shop?" }] } })
    }

    fn end(outcome: &str) -> Value {
        let data = json!({ "outcome": outcome, "error": { "message": "Claude's limit is used up until 14:00." },
            "allocatedAt": 1, "endedAt": 2, "files": [], "commands": { "total": 0, "failed": 0 } });
        json!({ "id": "idle:44", "role": "system", "parts": [{ "type": "data-vibest-idle", "data": data }],
            "metadata": { "harness": "claude", "time": 1_799_999_009_000_i64, "executionId": 44 } })
    }

    fn lines(chat: &Chat, writes: bool) -> Vec<Line> {
        let rows = rows(chat, "Juno", writes, 1_800_000_000_000);
        let bots = rows.into_iter().filter_map(|row| match row.line {
            Of::Bot(line) => Some(line),
            _ => None,
        });
        bots.collect()
    }

    #[test]
    fn only_messages_show_each_on_its_side_and_a_time_after_a_pause() {
        let words = |line: Line| match line {
            Line::Time(_) => "time".to_owned(),
            Line::Says { from, is_next, .. } => {
                format!(
                    "{}{}",
                    from.as_deref().unwrap_or("You"),
                    if is_next { " again" } else { "" }
                )
            }
            Line::Writes => "writes".to_owned(),
            Line::Failed { why, .. } => why,
        };
        let shown: Vec<String> = lines(&chat(&[]), true).into_iter().map(words).collect();
        assert_eq!(
            shown,
            [
                "time",
                "You",
                "Juno",
                "time",
                "Juno",
                "You",
                "Juno",
                "Juno again",
                "time",
                "Juno",
                "writes"
            ]
        );
    }

    #[test]
    fn a_failed_turn_says_why_and_can_be_tried_again_until_something_comes_after_it() {
        let failed = |can_try| Line::Failed {
            why: "Juno cannot answer: Claude's limit is used up until 14:00.".into(),
            can_try,
        };
        let last = |more: &[Value]| lines(&chat(more), false).pop();
        assert_eq!(last(&[asked(), end("failed")]), Some(failed(true)));
        assert_eq!(last(&[end("failed")]), Some(failed(false)), "nobody asked anything");
        assert_eq!(
            lines(&chat(&[asked(), end("failed"), asked()]), false)
                .iter()
                .rfind(|line| matches!(line, Line::Failed { .. })),
            Some(&failed(false))
        );
        assert!(matches!(last(&[asked(), end("interrupted")]), Some(Line::Says { .. })));
    }
}
