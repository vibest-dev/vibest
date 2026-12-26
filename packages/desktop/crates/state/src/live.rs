//! What an agent is writing that its conversation does not have yet, from the events of its session. A text stays until the
//! page was read that has it, so that it is never gone in between.

use vibest_api::types::Event;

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
    /// Each with its place in the turn.
    now: Vec<(i64, Writing)>,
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
        self.ended.iter().chain(self.now.iter().map(|(_, writing)| writing))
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
        let is_writing = !self.now.is_empty();
        let ended = self.now.drain(..).map(|(_, writing)| writing);
        self.ended.extend(ended);
        is_writing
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
        self.now.push((ordinal, writing));
    }

    fn write(&mut self, ordinal: i64, words: &str) {
        // Who comes in the middle of a text did not hear it begin.
        if self.place(ordinal, false).is_none() {
            self.begin(ordinal, false);
        }
        if let Some(at) = self.place(ordinal, false) {
            self.now[at].1.text.push_str(words);
        }
    }

    fn end(&mut self, ordinal: i64, is_thought: bool) -> bool {
        let Some(at) = self.place(ordinal, is_thought) else {
            return false;
        };
        let (_, writing) = self.now.remove(at);
        let may_be_told = writing.id <= self.begun;
        self.ended.push(writing);
        may_be_told
    }

    fn place(&self, ordinal: i64, is_thought: bool) -> Option<usize> {
        let mut now = self.now.iter();
        now.position(|(at, writing)| *at == ordinal && writing.is_thought == is_thought)
    }

    /// A page is asked for now: it has all that ended by then.
    pub fn ask(&mut self) {
        self.asked = self.ended.len();
        self.begun = self.count;
    }

    /// That page is there. One that could not be read leaves all as it is.
    pub fn settle(&mut self) {
        self.ended.drain(..std::mem::take(&mut self.asked));
    }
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
        live.settle();
        assert_eq!(parts(&live), [(2, "The wait")], "it ended after the page was asked for");
        live.ask();
        live.settle();
        assert!(parts(&live).is_empty());

        live.stop();
        take(&mut live, "text.delta", 0, "Again");
        assert_eq!(parts(&live), [(3, "Again")], "no text has the number of one before");
        assert!(live.end_all());
        live.ask();
        live.settle();
        assert!(!live.end_all());
    }
}
