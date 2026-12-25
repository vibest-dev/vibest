//! The conversation of a session as it was read from vibestd (`experimental.session.transcript`), and how each page of it
//! goes into what is there. What a message, a step and a turn are, vibestd says.

use vibest_api::TranscriptQuery;
use vibest_api::types::{
    SessionRequest, SessionTranscript, SessionTranscriptPart, SessionTranscriptPartDataVibestNoticeDataKind,
    SessionTranscriptTurn, SessionTranscriptWaiting, VibestUiMessage,
};

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Chat {
    /// The oldest first.
    pub messages: Vec<VibestUiMessage>,
    /// The turns of these messages, as far as vibestd knows them.
    pub turns: Vec<SessionTranscriptTurn>,
    /// What the agent has not taken yet, the next one first.
    pub waiting: Vec<SessionTranscriptWaiting>,
    /// What the agent asks now, the oldest first.
    pub requests: Vec<SessionRequest>,
    /// Why the conversation cannot be read.
    pub unread: Option<String>,
    /// Where the older messages end; None when there are none.
    before: Option<String>,
    /// Where the newer messages begin; None before the first page.
    after: Option<String>,
}

impl Chat {
    /// A conversation of which nothing could be read.
    pub fn unread(why: String) -> Self {
        Self {
            unread: Some(why),
            ..Self::default()
        }
    }

    pub fn has_older(&self) -> bool {
        self.before.is_some()
    }

    /// What to ask for the messages that came or changed since the last page.
    pub fn newer(&self) -> TranscriptQuery {
        match &self.after {
            Some(after) => TranscriptQuery::After(after.clone()),
            None => TranscriptQuery::First,
        }
    }

    /// What to ask for the page before the first message.
    pub fn older(&self) -> Option<TranscriptQuery> {
        self.before.clone().map(TranscriptQuery::Before)
    }

    /// Puts the page that vibestd answered to `query` in its place.
    pub fn take(&mut self, query: &TranscriptQuery, page: SessionTranscript) {
        match query {
            TranscriptQuery::Before(_) => self.add_older(page),
            TranscriptQuery::After(_) if !page.replaced => self.add_newer(page),
            _ => {
                let unread = unsupported(&page);
                *self = Self {
                    messages: if unread.is_some() { vec![] } else { page.messages },
                    turns: page.turns,
                    waiting: page.waiting.unwrap_or_default(),
                    requests: std::mem::take(&mut self.requests),
                    unread,
                    before: page.cursor.before,
                    after: page.cursor.after,
                };
            }
        }
    }

    /// Nothing is told of what waits: that is said with the newest messages only.
    fn add_older(&mut self, page: SessionTranscript) {
        self.messages.splice(0..0, page.messages);
        let known = |turn: &SessionTranscriptTurn| self.turns.iter().any(|t| t.execution_id == turn.execution_id);
        let turns: Vec<_> = page.turns.into_iter().filter(|turn| !known(turn)).collect();
        self.turns.splice(0..0, turns);
        self.before = page.cursor.before;
    }

    /// The page begins with a message that is there, and has all from it on as it is now.
    fn add_newer(&mut self, page: SessionTranscript) {
        let first = page.messages.first();
        let from = first.and_then(|first| self.messages.iter().position(|message| message.id == first.id));
        if let Some(from) = from {
            self.messages.truncate(from);
        }
        self.messages.extend(page.messages);
        let is_new = |turn: &SessionTranscriptTurn| page.turns.iter().any(|t| t.execution_id == turn.execution_id);
        self.turns.retain(|turn| !is_new(turn));
        self.turns.extend(page.turns);
        self.waiting = page.waiting.unwrap_or_default();
        self.after = page.cursor.after.or(self.after.take());
    }
}

/// Why vibestd cannot read a conversation at all: then its one message has one notice that says so.
fn unsupported(page: &SessionTranscript) -> Option<String> {
    let [message] = page.messages.as_slice() else {
        return None;
    };
    match message.parts.as_slice() {
        [SessionTranscriptPart::DataVibestNotice(notice)]
            if notice.data.kind == SessionTranscriptPartDataVibestNoticeDataKind::Unsupported =>
        {
            Some(notice.data.text.clone())
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use vibest_api::types::SessionTranscriptPart as Part;

    use super::*;

    /// The example of the design, as the scripts play it.
    fn example() -> Value {
        let fixture: Value = serde_json::from_str(include_str!("../fixtures/chat.json")).unwrap();
        fixture["answers"]["GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/transcript"].clone()
    }

    fn page(value: Value) -> SessionTranscript {
        serde_json::from_value(value).unwrap()
    }

    /// A page with a message for each id, which says it, and a turn for each number.
    fn pages(ids: &[&str], turns: &[i64], before: Option<&str>, after: Option<&str>) -> SessionTranscript {
        let messages = ids.iter().map(|id| {
            json!({ "id": id, "role": "user", "metadata": { "harness": "claude" }, "parts": [{ "type": "text", "text": id }] })
        });
        let turns = turns.iter().map(|id| {
            json!({ "executionId": id, "allocatedAt": 1, "endedAt": null, "outcome": null, "failure": null,
                "files": [], "commands": { "total": 0, "failed": 0 } })
        });
        page(json!({
            "messages": messages.collect::<Value>(), "turns": turns.collect::<Value>(),
            "cursor": { "before": before, "after": after }, "replaced": false,
        }))
    }

    fn ids(chat: &Chat) -> Vec<&str> {
        chat.messages.iter().map(|message| message.id.as_str()).collect()
    }

    fn numbers(chat: &Chat) -> Vec<i64> {
        chat.turns.iter().map(|turn| turn.execution_id).collect()
    }

    #[test]
    fn the_first_page_has_messages_turns_and_what_waits() {
        let mut chat = Chat::default();
        assert_eq!(chat.newer(), TranscriptQuery::First);
        chat.take(&TranscriptQuery::First, page(example()));
        assert_eq!(ids(&chat), ["c41:0", "c41:612", "c41:4096", "c41:5020"]);
        assert_eq!(numbers(&chat), [4, 5]);
        assert_eq!(chat.waiting[0].text, "Then open a pull request.");
        assert_eq!(chat.messages[0].metadata.delivered[0].message_id, 7);
        let Part::DynamicTool4(failed) = &chat.messages[1].parts[1] else {
            panic!("{:?}", chat.messages[1].parts[1])
        };
        assert_eq!(failed.call_provider_metadata.vibest.exit_code, Some(1));
        assert!(!chat.has_older());
        assert_eq!(chat.newer(), TranscriptQuery::After("c41:4096".into()));
    }

    #[test]
    fn a_newer_page_takes_the_place_of_all_from_its_first_message_on() {
        let mut chat = Chat::default();
        chat.take(
            &TranscriptQuery::First,
            pages(&["a", "b", "c"], &[1, 2], Some("a"), Some("b")),
        );
        chat.take(&chat.newer(), pages(&["b", "d"], &[2, 3], None, Some("d")));
        assert_eq!(ids(&chat), ["a", "b", "d"]);
        assert_eq!(numbers(&chat), [1, 2, 3]);
        assert!(chat.has_older(), "a newer page says nothing of the older ones");
        assert_eq!(chat.newer(), TranscriptQuery::After("d".into()));
    }

    #[test]
    fn an_older_page_goes_before_the_first_message() {
        let mut chat = Chat::default();
        chat.take(&TranscriptQuery::First, page(example()));
        assert_eq!(chat.older(), None);
        chat.take(&TranscriptQuery::First, pages(&["c", "d"], &[2], Some("c"), Some("d")));
        chat.take(&chat.older().unwrap(), pages(&["a", "b"], &[1, 2], None, Some("b")));
        assert_eq!(ids(&chat), ["a", "b", "c", "d"]);
        assert_eq!(numbers(&chat), [1, 2]);
        assert!(!chat.has_older());
        assert_eq!(chat.newer(), TranscriptQuery::After("d".into()));
    }

    #[test]
    fn a_page_that_starts_over_leaves_nothing_of_before() {
        let mut chat = Chat::default();
        chat.take(&TranscriptQuery::First, page(example()));
        let mut over = pages(&["z"], &[], None, Some("z"));
        over.replaced = true;
        chat.take(&chat.newer(), over);
        assert_eq!((ids(&chat), chat.turns.len(), chat.waiting.len()), (vec!["z"], 0, 0));
    }

    #[test]
    fn a_conversation_that_vibestd_cannot_read_says_why() {
        let notice = json!({ "type": "data-vibest-notice", "data": { "kind": "unsupported", "text": "Not for Pi." } });
        let mut cannot = pages(&["m"], &[], None, None);
        cannot.messages[0].parts = serde_json::from_value(json!([notice])).unwrap();
        let mut chat = Chat::default();
        chat.take(&TranscriptQuery::First, cannot);
        assert_eq!((chat.unread.as_deref(), chat.messages.len()), (Some("Not for Pi."), 0));
    }
}
