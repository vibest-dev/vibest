//! The conversation with a bot: only messages, as with a person. How they stand together is as in the chat of coss ui
//! (packages/ui/src/chat at 30e2d2bc): those that one side says in one go are a group, with a face and a name over the first
//! and a time under the last, and each day has its name. What the bot asks in Attention is a message too, with its buttons
//! under it until it is answered. What it does meanwhile is not shown: that it writes, and one line when it cannot.

use rune::El;
use rune_kit::Kit;
use vibest_api::types::{SessionIdleOutcome, SessionInboxItem, VibestUiMessage, VibestUiMessageRole as Role};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::{App, Slot};
use vibest_state::bot::{Question, day, without_question};
use vibest_state::chat::{Chat, ended};
use vibest_state::identity::RowId;
use vibest_state::model::millis;

use crate::conversation::{CHATS, Page};
use crate::rows::{Line as Of, NOW, Row};
use crate::turns::{Item, Message, Sender, items_of};

/// So long nothing was said, in milliseconds, before the same side begins another group.
const PAUSE: i64 = 5 * 60_000;

/// Draws what an open question asks and the buttons that answer it: Attention has them.
type Form = fn(&App, &AskKey, &Kit) -> (Option<El>, Option<El>);

pub static FORM: Slot<Option<Form>> = Slot::new();

pub fn join(app: &mut App, form: Form) {
    app.put(&FORM, Some(form));
}

/// Tells vibestd that the person read what a bot wrote, once they see the end of its conversation.
pub fn mark_read(app: &mut App) {
    let chats = &app[&CHATS];
    let is_seen = |bot: &&RowId| chats.in_front && chats.pages.get(*bot).is_some_and(Page::shows_the_end);
    if let Some(bot) = app[&STORE].unread_bot().filter(is_seen).cloned() {
        app[&STORE].read_bot(&bot);
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Line {
    /// The day on which what stands below was said.
    Day(String),
    /// What stands below came while the person looked elsewhere.
    New,
    Says(Box<Says>),
    /// The bot of this name writes back.
    Writes(String),
    /// Why no answer came.
    Failed {
        why: String,
        can_try: bool,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Says {
    pub item: Item,
    /// The bot by its name; None for the person.
    pub from: Option<String>,
    pub at: Option<i64>,
    /// The first and the last one of its group.
    pub is_first: bool,
    pub is_last: bool,
    pub way: Way,
    /// The question in Attention that it is, until that is answered.
    pub asks: Option<AskKey>,
}

/// How far a message got.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Way {
    There,
    Sending,
    /// It did not get there; its number among what waits.
    Unsent {
        id: i64,
        why: String,
    },
}

/// The time in which the person did not look at the end of the conversation.
#[derive(Clone, Copy, Debug, Default)]
pub struct Away {
    /// When the last message was sent that they saw.
    since: Option<i64>,
    /// None as long as it goes on.
    until: Option<i64>,
}

impl Away {
    /// The person looks there now, or does not. What stands in `rows` is known to them.
    pub fn look(&mut self, is_there: bool, rows: &[Row], now: i64) {
        if is_there {
            self.until.get_or_insert(now);
        } else if self.since.is_none() || self.until.is_some() {
            let said = rows.iter().rev().find_map(|row| match &row.line {
                Of::Bot(Line::Says(says)) => says.at,
                _ => None,
            });
            (self.since, self.until) = (Some(said.unwrap_or_default()), None);
        }
    }

    fn has(self, at: i64) -> bool {
        self.since.is_some_and(|since| since < at) && self.until.is_none_or(|until| at <= until)
    }
}

/// The lines of the conversation with the bot of this `name`, with the `questions` it asked among them, the oldest first;
/// whether it `writes` back now, and when the person was `away`.
pub fn rows(chat: &Chat, name: &str, questions: &[Question], writes: bool, (away, now): (Away, i64)) -> Vec<Row> {
    let says = |mut item: Item, at: Option<i64>, from: Option<&str>| {
        if let Item::Message(message) = &mut item {
            message.text = without_question(&message.text).into();
        }
        Says {
            way: match &item {
                Item::Message(message) if chat.is_sending(&message.id) => Way::Sending,
                _ => Way::There,
            },
            item,
            from: from.map(String::from),
            at,
            is_first: true,
            is_last: true,
            asks: None,
        }
    };
    let time_of = |message: &VibestUiMessage| message.metadata.time.as_ref().map(|time| millis(time) as i64);
    let asked = questions.iter().map(|asked| {
        let (id, text) = (asked.key.1.clone(), asked.text.clone());
        let asks = asked.is_open.then(|| asked.key.clone());
        Says {
            asks,
            ..says(Item::Text { id, text }, Some(asked.at), Some(name))
        }
    });
    // What an agent or an automation wakes the bot with is no message to the person.
    let own = || {
        let own = chat.waiting.iter();
        own.filter(|each| Sender::from(&each.sender) == Sender::Person)
    };
    let unsent = own().filter_map(|each| {
        let (id, why) = (each.id, each.failed.as_ref()?.to_string());
        Some(Says {
            way: Way::Unsent { id, why },
            ..says(written(each), Some(each.time.created), None)
        })
    });
    // What it asked before the first message that was read stands there once that part is read.
    let since = chat.messages.first().filter(|_| chat.has_older()).and_then(time_of);
    let mut beside: Vec<Says> = asked.chain(unsent).filter(|each| each.at >= since).collect();
    beside.sort_by_key(|each| each.at);
    let mut beside = beside.into_iter().peekable();

    let mut lines: Vec<(String, Line)> = vec![];
    let line = |says: Says| (says.item.id().to_owned(), Line::Says(Box::new(says)));
    // Whether the person waits for an answer.
    let mut is_asked = false;
    for message in &chat.messages {
        let at = time_of(message);
        lines.extend(std::iter::from_fn(|| beside.next_if(|each| each.at <= at)).map(line));
        if let Some(end) = ended(message) {
            let is_over = matches!(
                end.outcome,
                SessionIdleOutcome::Completed | SessionIdleOutcome::Interrupted
            );
            if !is_over {
                let why = end.error.as_ref().map(|error| format!(": {}", error.message));
                let why = format!("{name} cannot answer{}", why.unwrap_or_default());
                let can_try = is_asked;
                lines.push((message.id.clone(), Line::Failed { why, can_try }));
            }
            is_asked = false;
            continue;
        }
        let is_person = message.role == Role::User;
        is_asked |= is_person;
        let from = (!is_person).then_some(name);
        let said = items_of(message).into_iter().filter(is_said);
        lines.extend(said.map(|item| line(says(item, at, from))));
    }
    lines.extend(beside.map(line));
    // What was sent from another window or a phone and the bot takes next.
    let waits = own().filter(|each| each.failed.is_none());
    lines.extend(waits.map(|each| line(says(written(each), Some(each.time.created), None))));
    let last = lines.len().saturating_sub(1);
    for (_, line) in lines.iter_mut().take(last) {
        if let Line::Failed { can_try, .. } = line {
            *can_try = false;
        }
    }
    let mut rows = together(lines, away, now);
    if writes {
        rows.push(row(NOW.into(), Line::Writes(name.into())));
    }
    rows
}

/// Whether it is something said, and not something done.
fn is_said(item: &Item) -> bool {
    matches!(item, Item::Message(_) | Item::Text { .. } | Item::Files { .. })
}

fn row(key: String, line: Line) -> Row {
    Row {
        key,
        is_inside: false,
        line: Of::Bot(line),
    }
}

/// A message that waits, with the names of its files under its words.
fn written(waits: &SessionInboxItem) -> Item {
    let files = waits.payload.files.iter().map(|file| file.name.as_str());
    let parts = std::iter::once(waits.payload.text.as_str()).chain(files);
    let parts: Vec<&str> = parts.filter(|part| !part.is_empty()).collect();
    Item::Message(Message {
        id: format!("message-{}", waits.id),
        from: Sender::Person,
        text: parts.join("\n"),
        files: vec![],
        sent_at: Some(waits.time.created),
        is_on_its_way: true,
    })
}

/// Puts what one side says in one go into groups, the day over the first message of each, and a line over what is new.
fn together(lines: Vec<(String, Line)>, away: Away, now: i64) -> Vec<Row> {
    // The first one the bot said while the person was away. Once they write, all before that is known to them.
    let is_own = |line: &Line| matches!(line, Line::Says(says) if says.from.is_none());
    let is_unseen = |line: &Line| matches!(line, Line::Says(says) if says.at.is_some_and(|at| away.has(at)));
    let since = lines.iter().rev().take_while(|(_, line)| !is_own(line));
    let new = since.filter(|(_, line)| is_unseen(line)).last();
    let new = new.map(|(key, _)| key.clone());

    let (mut rows, mut today): (Vec<Row>, _) = (vec![], None);
    for (key, line) in lines {
        let mut says = match line {
            Line::Says(says) => says,
            line => {
                rows.push(row(key, line));
                continue;
            }
        };
        if let Some(day) = says.at.map(|at| day(at, now))
            && today.as_ref() != Some(&day)
        {
            rows.push(row(format!("day-{key}"), Line::Day(day.clone())));
            today = Some(day);
        }
        if new.as_ref() == Some(&key) {
            rows.push(row("new".into(), Line::New));
        }
        if let Some(Row {
            line: Of::Bot(Line::Says(before)),
            ..
        }) = rows.last_mut()
        {
            let is_soon = before.at.zip(says.at).is_none_or(|(before, at)| at - before < PAUSE);
            let goes_on = before.from == says.from && is_soon;
            before.is_last = !goes_on;
            says.is_first = !goes_on;
        }
        rows.push(row(key, Line::Says(says)));
    }
    rows
}

/// How many messages stand under "New messages"; none without that line.
pub fn new_ones(rows: &[Row]) -> usize {
    let at = rows.iter().position(|row| row.line == Of::Bot(Line::New));
    let new = at.map_or(&[][..], |at| &rows[at..]);
    let said = new.iter().filter(|row| matches!(row.line, Of::Bot(Line::Says(_))));
    said.count()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use vibest_state::chat::Which;
    use vibest_state::composer::Letter;

    use super::*;

    const ID: &str = "ses_2ab7c0b07001JunoJunoJunoJu";
    const NOW_IS: i64 = 1_800_000_000_000;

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
        shown(rows(chat, "Juno", questions, writes, (Away::default(), NOW_IS)))
    }

    fn shown(rows: Vec<Row>) -> Vec<Line> {
        let bots = rows.into_iter().filter_map(|row| match row.line {
            Of::Bot(line) => Some(line),
            _ => None,
        });
        bots.collect()
    }

    /// Each line in a few words, without the days, whose names hang on the time zone.
    fn told(lines: Vec<Line>) -> Vec<String> {
        let told = lines.into_iter().filter_map(|line| match line {
            Line::Day(_) => None,
            Line::New => Some("new".into()),
            Line::Says(says) => {
                let of = match (says.is_first, says.is_last) {
                    (true, true) => "",
                    (true, false) => " begins",
                    (false, true) => " ends",
                    (false, false) => " goes on",
                };
                Some(format!("{}{of}", says.from.as_deref().unwrap_or("You")))
            }
            Line::Writes(name) => Some(format!("{name} writes")),
            Line::Failed { why, .. } => Some(why),
        });
        told.collect()
    }

    #[test]
    fn what_one_side_says_in_one_go_is_a_group_and_each_day_has_its_name() {
        let lines = lines(&chat(&[]), true);
        assert!(matches!(lines[0], Line::Day(_)));
        let days: Vec<&Line> = lines.iter().filter(|line| matches!(line, Line::Day(_))).collect();
        assert!(days.windows(2).all(|two| two[0] != two[1]), "each once");
        let groups = [
            "You",
            "Juno",
            "Juno",
            "You",
            "Juno begins",
            "Juno ends",
            "Juno",
            "Juno writes",
        ];
        assert_eq!(told(lines), groups);
    }

    #[test]
    fn what_came_while_the_person_was_away_stands_under_a_line_until_they_write() {
        let mut away = Away::default();
        let rows_of = |more: &[Value], away: Away| rows(&chat(more), "Juno", &[], false, (away, NOW_IS));
        let new = |more: &[Value], away: Away| {
            let rows = rows_of(more, away);
            let new = new_ones(&rows);
            (new, told(shown(rows)).split_off(7))
        };
        let said = |id: i64, time: i64| {
            json!({ "id": format!("inbox:{id}"), "role": "assistant", "parts": [{ "type": "text", "text": "Done." }],
                "metadata": { "harness": "claude", "time": time, "executionId": 45 } })
        };
        let came = [said(94, 1_799_999_100_000), said(95, 1_799_999_110_000)];
        let later = [came.as_slice(), &[said(96, 1_799_999_300_000)]].concat();
        let known = rows_of(&[], away);
        away.look(true, &known, 1_799_999_000_000);
        assert_eq!(new(&came, away), (0, vec!["Juno begins".into(), "Juno ends".into()]));

        away.look(false, &known, 1_799_999_050_000);
        let lines = vec!["new".into(), "Juno begins".into(), "Juno ends".into()];
        assert_eq!(new(&came, away), (2, lines));
        away.look(true, &known, 1_799_999_200_000);
        assert_eq!(new(&later, away).0, 3, "it stays, with what comes then");
        assert_eq!(new(&[came.as_slice(), &[asked()]].concat(), away).0, 0);
        away.look(false, &rows_of(&later, away), 1_799_999_400_000);
        assert_eq!(new(&later, away).0, 0, "they saw it");
    }

    #[test]
    fn a_message_that_did_not_get_there_stays_where_it_was_said() {
        let mut chat = chat(&[]);
        let letter = Letter {
            text: "And the shop?".into(),
            files: vec![],
        };
        let way = |chat: &Chat| {
            let said = lines(chat, false).into_iter().rev().find_map(|line| match line {
                Line::Says(says) => Some((says.from, says.way)),
                _ => None,
            });
            said.unwrap()
        };
        let (id, _) = chat.send(letter, 1_799_999_000_000, true);
        assert_eq!(way(&chat), (None, Way::Sending));
        chat.sent(id, Err("vibest is not running".into()));
        let why = "vibest is not running".into();
        assert_eq!(way(&chat), (None, Way::Unsent { id, why }));
        chat.take_inbox(vec![]);
        assert!(matches!(way(&chat), (None, Way::Unsent { .. })));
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
            Line::Says(says) => Some((says.item, says.asks)),
            _ => None,
        });
        let said: Vec<(String, bool)> = said
            .map(|(item, asks)| match item {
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
            Line::Says(says) => Some(says.item),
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
        assert!(matches!(last(&[asked(), end("interrupted")]), Some(Line::Says(_))));
    }
}
