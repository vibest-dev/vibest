//! The conversation with a bot: only messages, as with a person. The bot's stand on the left and those of the person on the
//! right, with their time after a pause. What it asks in Attention is a message too, with its buttons under it until it is
//! answered. What it does meanwhile is not shown: three dots while it writes back, and one line when it cannot.

use rune::{Align, El, Tx, col, text};
use rune_kit::Kit;
use vibest_api::types::{SessionIdleOutcome, SessionInboxItem, VibestUiMessage, VibestUiMessageRole as Role};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::{App, Slot};
use vibest_state::bot::{Question, time_above, without_question};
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

/// Draws what an open question asks and the buttons that answer it: Attention has them.
type Form = fn(&App, &AskKey, &Kit) -> (Option<El>, Option<El>);

pub static FORM: Slot<Option<Form>> = Slot::new();

pub fn join(app: &mut App, form: Form) {
    app.put(&FORM, Some(form));
}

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
        /// The question in Attention that it is, until that is answered.
        asks: Option<AskKey>,
    },
    Writes,
    /// Why no answer came.
    Failed {
        why: String,
        can_try: bool,
    },
}

/// The lines of the conversation with the bot of this `name`, with the `questions` it asked among them, the oldest first;
/// whether it `writes` back now.
pub fn rows(chat: &Chat, name: &str, questions: &[Question], writes: bool, now: i64) -> Vec<Row> {
    let row = |key: String, line: Line| Row {
        key,
        is_inside: false,
        line: Of::Bot(line),
    };
    let mut rows: Vec<Row> = vec![];
    // When the last message was sent, and whether the person waits for an answer.
    let (mut before, mut is_asked) = (None, false);
    let mut say = |rows: &mut Vec<Row>, mut item: Item, at: Option<i64>, is_person: bool, asks: Option<AskKey>| {
        if let Item::Message(message) = &mut item {
            message.text = without_question(&message.text).into();
        }
        let time = at.and_then(|at| time_above(before, at, now));
        before = at.or(before);
        rows.extend(time.map(|time| row(format!("time-{}", item.id()), Line::Time(time))));
        let from = (!is_person).then(|| name.to_owned());
        let is_next =
            matches!(rows.last(), Some(Row { line: Of::Bot(Line::Says { from: last, .. }), .. }) if *last == from);
        let key = item.id().into();
        let item = Box::new(item);
        rows.push(row(
            key,
            Line::Says {
                item,
                from,
                is_next,
                asks,
            },
        ));
    };
    let time_of = |message: &VibestUiMessage| message.metadata.time.as_ref().map(|time| millis(time) as i64);
    // What it asked before the first message that was read stands there once that part is read.
    let since = chat.messages.first().filter(|_| chat.has_older()).and_then(time_of);
    let mut asked = questions.iter().filter(|asked| Some(asked.at) >= since).peekable();
    let question = |asked: &Question| Item::Text {
        id: asked.key.1.clone(),
        text: asked.text.clone(),
    };
    for message in &chat.messages {
        let at = time_of(message);
        while let Some(asked) = asked.next_if(|asked| Some(asked.at) <= at) {
            let key = asked.is_open.then(|| asked.key.clone());
            say(&mut rows, question(asked), Some(asked.at), false, key);
        }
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
        for item in items_of(message) {
            say(&mut rows, item, at, is_person, None);
        }
    }
    for asked in asked {
        let key = asked.is_open.then(|| asked.key.clone());
        say(&mut rows, question(asked), Some(asked.at), false, key);
    }
    // What was sent from another window or a phone and the bot takes next. What an agent or an automation wakes it with is
    // no message to the person.
    let is_said = |each: &&SessionInboxItem| each.failed.is_none() && Sender::from(&each.sender) == Sender::Person;
    for waits in chat.waiting.iter().filter(is_said) {
        let item = Item::Message(Message {
            id: format!("message-{}", waits.id),
            from: Sender::Person,
            text: waits.payload.text.clone(),
            files: vec![],
            sent_at: Some(waits.time.created),
            is_on_its_way: true,
        });
        say(&mut rows, item, Some(waits.time.created), true, None);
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
            Line::Says {
                item,
                from,
                is_next,
                asks,
            } => {
                let form = self.app[&FORM].zip(asks.as_ref());
                let (form, buttons) = form
                    .map(|(form, asks)| form(self.app, asks, self.k))
                    .unwrap_or_default();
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
                page.gap(SPACING_1_5)
                    .children(self.said(key, item, from.is_none(), form))
                    .children(buttons)
            }
            Line::Writes => {
                let dots = self.bubble(false).child(writing_mark(p).h(TEXT_SM_PROSE.line_height));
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

    /// The files of a message, and under them its words, with the form of what it asks.
    fn said(&self, key: &str, item: &Item, is_person: bool, form: Option<El>) -> Vec<El> {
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
        let said = said.map(|said| {
            let bubble = self.bubble(is_person);
            let bubble = if form.is_some() { bubble.w_full() } else { bubble };
            bubble.gap(SPACING_2).child(said).children(form)
        });
        files.into_iter().chain(said).collect()
    }

    fn bubble(&self, is_person: bool) -> El {
        let fill = if is_person { self.p.primary } else { self.p.selected };
        col()
            .max_w(WIDEST.min(self.width * WIDTH))
            .px(SPACING_3)
            .py(SPACING_2)
            .radius(RADIUS_2XL)
            .fill(fill)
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
        lines_with(chat, &[], writes)
    }

    fn lines_with(chat: &Chat, questions: &[Question], writes: bool) -> Vec<Line> {
        let rows = rows(chat, "Juno", questions, writes, 1_800_000_000_000);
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
    fn a_question_stands_where_it_was_asked_and_keeps_its_buttons_until_it_is_answered() {
        let question = |id: &str, at: i64, is_open: bool| Question {
            key: ("here".into(), id.into()),
            text: "Shall I merge it?".into(),
            at,
            is_open,
        };
        let questions = [
            question("att_1", 1_799_998_900_000, false),
            question("att_2", 1_799_999_100_000, true),
        ];
        let mut answer = asked();
        let text = "Re: \"Shall I merge it?\"\nAnd the shop?";
        answer["metadata"]["delivered"][0]["text"] = json!(text);
        answer["parts"][0]["text"] = json!(text);
        let said = lines_with(&chat(&[answer]), &questions, false).into_iter();
        let said = said.filter_map(|line| match line {
            Line::Says { item, asks, .. } => Some((item, asks)),
            _ => None,
        });
        let said: Vec<(String, bool)> = said
            .map(|(item, asks)| match *item {
                Item::Message(message) => (message.text, asks.is_some()),
                Item::Text { text, .. } => (text, asks.is_some()),
                _ => unreachable!("only words are said here"),
            })
            .collect();
        let last = said[said.len() - 3..].iter().map(|(text, asks)| (text.as_str(), *asks));
        assert_eq!(
            last.collect::<Vec<_>>(),
            [
                ("Shall I merge it?", false),
                ("And the shop?", false),
                ("Shall I merge it?", true)
            ]
        );
    }

    #[test]
    fn what_wakes_the_bot_is_not_shown_while_it_waits() {
        let waits = |id: i64, sender: Value, text: &str| {
            json!({ "id": id, "type": "user", "payload": { "text": text, "files": [] }, "delivery": "queue", "sender": sender,
                "time": { "created": 1_799_999_000_000_i64 } })
        };
        let juno = json!({ "type": "session", "environmentId": "00000000-0000-4000-8000-000000000001", "sessionId": ID, "agent": "juno", "title": "Juno" });
        let mut chat = chat(&[]);
        chat.take_inbox(vec![
            serde_json::from_value(waits(95, juno, "Tell the user what happened over night.")).unwrap(),
            serde_json::from_value(waits(96, json!({ "type": "user" }), "And the shop?")).unwrap(),
        ]);
        let said = lines(&chat, false).into_iter().filter_map(|line| match line {
            Line::Says { item, .. } => Some(*item),
            _ => None,
        });
        let own = said.filter(|item| matches!(item, Item::Message(message) if message.is_on_its_way));
        let own: Vec<Item> = own.collect();
        assert!(matches!(own.as_slice(), [Item::Message(message)] if message.text == "And the shop?"));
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
