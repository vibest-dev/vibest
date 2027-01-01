//! What an agent is writing that its conversation does not have yet, from the events of its session. A text stays until the
//! page was read that has it, so that it is never gone in between.

use vibest_api::types::{Event, SessionMessagePart as Part, VibestUiMessage, VibestUiMessageRole as Role};

/// A text that the agent is writing, or what it is thinking.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Writing {
    /// Stays the same while the text grows.
    pub id: u64,
    pub is_thought: bool,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Live {
    /// The conversation has these; the page with them is still to be read.
    ended: Vec<Writing>,
    /// Each with its place in the turn, and the recorded text of the page that holds it.
    now: Vec<(i64, Writing, Option<String>)>,
    /// So many of the ended ones are in the page that is asked for.
    asked: usize,
    /// The last one that had begun when a page was asked for.
    begun: u64,
    count: u64,
}

impl Live {
    /// Nothing is followed any more. The numbers go on: a conversation that is shown again still has its lines by them.
    pub fn stop(&mut self) {
        *self = Self {
            count: self.count,
            ..Self::default()
        };
    }

    /// In the order they were written.
    pub fn parts(&self) -> impl Iterator<Item = &Writing> {
        let now = self
            .now
            .iter()
            .filter(|(_, _, recorded)| recorded.is_none())
            .map(|(_, writing, _)| writing);
        self.ended.iter().chain(now)
    }

    /// Takes what an event says of it. True when a page is to be read. An ended text is not reason enough: vibestd says
    /// when the conversation has it. It may have said so already when a page was asked for since the text began.
    pub fn take(&mut self, event: &Event) -> bool {
        match event {
            Event::SessionTextStarted(e) => self.begin(e.data.ordinal, false),
            Event::SessionTextDelta(e) => self.write(e.data.ordinal, &e.data.delta),
            Event::SessionTextEnded(e) => return self.end(e.data.ordinal, false),
            Event::SessionReasoningStarted(e) => self.begin(e.data.ordinal, true),
            Event::SessionReasoningEnded(e) => return self.end(e.data.ordinal, true),
            _ => {}
        }
        false
    }

    /// Nothing more is told of what it writes now: the conversation has it. True when that is something.
    pub fn end_all(&mut self) -> bool {
        let before = self.ended.len();
        let ended = self
            .now
            .drain(..)
            .filter(|(_, _, recorded)| recorded.is_none())
            .map(|(_, writing, _)| writing);
        self.ended.extend(ended);
        self.ended.len() > before
    }

    fn begin(&mut self, ordinal: i64, is_thought: bool) {
        // A turn that was cut off did not end it.
        self.end(ordinal, is_thought);
        self.count += 1;
        let writing = Writing {
            id: self.count,
            is_thought,
            text: String::new(),
        };
        self.now.push((ordinal, writing, None));
    }

    fn write(&mut self, ordinal: i64, words: &str) {
        // Who comes in the middle of a text did not hear it begin.
        if self.place(ordinal, false).is_none() {
            self.begin(ordinal, false);
        }
        if let Some(at) = self.place(ordinal, false) {
            let (_, writing, recorded) = &mut self.now[at];
            writing.text.push_str(words);
            if recorded
                .as_deref()
                .is_some_and(|said| !said.starts_with(writing.text.trim()))
            {
                *recorded = None;
            }
        }
    }

    fn end(&mut self, ordinal: i64, is_thought: bool) -> bool {
        let Some(at) = self.place(ordinal, is_thought) else {
            return false;
        };
        let (_, writing, recorded) = self.now.remove(at);
        if recorded.is_some() {
            return false;
        }
        let may_be_told = writing.id <= self.begun;
        self.ended.push(writing);
        may_be_told
    }

    fn place(&self, ordinal: i64, is_thought: bool) -> Option<usize> {
        let mut now = self.now.iter();
        now.position(|(at, writing, _)| *at == ordinal && writing.is_thought == is_thought)
    }

    /// A page is asked for now: it has all that ended by then.
    pub fn ask(&mut self) {
        self.asked = self.ended.len();
        self.begun = self.count;
    }

    /// That page is there. One that could not be read leaves all as it is.
    pub fn settle(&mut self, messages: &[VibestUiMessage]) {
        self.ended.drain(..std::mem::take(&mut self.asked));
        let recorded = last_turn_texts(messages);
        let found = |writing: &Writing| {
            let text = writing.text.trim();
            if writing.is_thought || text.is_empty() {
                return None;
            }
            recorded.iter().copied().find(|said| said.starts_with(text))
        };
        let upto = self
            .ended
            .iter()
            .chain(self.now.iter().map(|(_, writing, _)| writing))
            .filter(|writing| found(writing).is_some())
            .map(|writing| writing.id)
            .max();
        if let Some(upto) = upto {
            self.ended.retain(|writing| writing.id > upto);
            for (_, writing, held) in &mut self.now {
                if writing.id <= upto {
                    *held = Some(found(writing).unwrap_or_default().to_owned());
                }
            }
        }
    }
}

fn last_turn_texts(messages: &[VibestUiMessage]) -> Vec<&str> {
    let from = messages
        .iter()
        .rposition(|message| message.role == Role::User)
        .map_or(0, |at| at + 1);
    messages[from..]
        .iter()
        .filter(|message| message.role == Role::Assistant)
        .flat_map(|message| &message.parts)
        .filter_map(|part| match part {
            Part::Text(text) => Some(text.text.trim()),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn take(live: &mut Live, kind: &str, ordinal: i64, delta: &str) -> bool {
        let mut data = json!({ "sessionId": "ses_2ab7c0315001Qm4RtY8uIoPaSd", "ordinal": ordinal });
        if !delta.is_empty() {
            data["delta"] = delta.into();
        }
        let event = json!({
            "type": format!("session.{kind}"), "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": "00000000-0000-4000-8000-000000000001", "data": data,
        });
        live.take(&serde_json::from_value(event).unwrap())
    }

    fn parts(live: &Live) -> Vec<(u64, &str)> {
        live.parts().map(|part| (part.id, part.text.as_str())).collect()
    }

    fn said(id: &str, role: &str, text: &str) -> VibestUiMessage {
        let message = json!({ "id": id, "role": role, "metadata": { "harness": "claude" },
            "parts": [{ "type": "text", "text": text }] });
        serde_json::from_value(message).unwrap()
    }

    #[test]
    fn a_text_grows_and_stays_until_the_page_that_has_it_was_read() {
        let mut live = Live::default();
        take(&mut live, "reasoning.started", 0, "");
        take(&mut live, "text.started", 1, "");
        assert!(!take(&mut live, "text.delta", 1, "The"));
        assert_eq!(parts(&live), [(1, ""), (2, "The")]);
        assert!(!take(&mut live, "reasoning.ended", 0, ""), "vibestd is still to say so");
        live.ask();
        take(&mut live, "text.delta", 1, " wait");
        assert!(take(&mut live, "text.ended", 1, ""), "that page may have it");
        assert_eq!(parts(&live), [(1, ""), (2, "The wait")]);
        live.settle(&[]);
        assert_eq!(parts(&live), [(2, "The wait")], "it ended after the page was asked for");
        live.ask();
        live.settle(&[]);
        assert!(parts(&live).is_empty());

        live.stop();
        take(&mut live, "text.delta", 0, "Again");
        assert_eq!(parts(&live), [(3, "Again")], "no text has the number of one before");
        assert!(live.end_all());
        live.ask();
        live.settle(&[]);
        assert!(!live.end_all());
    }

    #[test]
    fn a_page_that_already_has_the_text_hides_it_and_earlier_thoughts_but_not_the_next_turn() {
        let mut live = Live::default();
        take(&mut live, "reasoning.started", 0, "");
        take(&mut live, "text.started", 1, "");
        take(&mut live, "text.delta", 1, "Done");
        live.ask();
        let turn1 = [said("u1", "user", "First"), said("a1", "assistant", "Done.")];
        live.settle(&turn1);
        assert!(parts(&live).is_empty(), "the page already has it and its thought");
        take(&mut live, "text.delta", 1, ".");
        assert!(parts(&live).is_empty(), "a late delta stays hidden");
        assert!(!take(&mut live, "reasoning.ended", 0, ""));
        assert!(!take(&mut live, "text.ended", 1, ""), "no second page is asked for");

        // Same words in the next turn stay live while the page only has the turn before.
        take(&mut live, "text.started", 0, "");
        take(&mut live, "text.delta", 0, "Done.");
        let turn2_prompt = [turn1[0].clone(), turn1[1].clone(), said("u2", "user", "Second")];
        live.ask();
        live.settle(&turn2_prompt);
        assert_eq!(parts(&live), [(3, "Done.")]);
        let mut turn2 = turn2_prompt.to_vec();
        turn2.push(said("a2", "assistant", "Done."));
        live.ask();
        live.settle(&turn2);
        assert!(parts(&live).is_empty());
        assert!(!live.end_all());

        take(&mut live, "text.delta", 1, "Do");
        live.settle(&turn2);
        take(&mut live, "text.delta", 1, "ing more.");
        assert_eq!(parts(&live), [(4, "Doing more.")]);
    }
}
