//! What an agent is writing that its conversation does not have yet (`experimental.session.live`). Each answer of vibestd
//! holds all of it. A text stays until the page was read that has it, so that it is never gone in between.

use vibest_api::types::{SessionTranscriptLive, SessionTranscriptLivePartsItemType as Kind};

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
    now: Vec<Writing>,
    /// So many of the ended ones are in the page that is asked for.
    asked: usize,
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
        self.ended.iter().chain(&self.now)
    }

    /// Takes the place of what was written before. True when the conversation has more now: a page is to be read.
    pub fn take(&mut self, live: SessionTranscriptLive) -> bool {
        let mut was = std::mem::take(&mut self.now);
        let ended = self.ended.len();
        for part in live.parts {
            let (is_thought, text) = (part.type_ == Kind::Reasoning, part.text);
            let grew = |was: &Writing| was.is_thought == is_thought && text.starts_with(&was.text);
            let id = match was.iter().position(grew) {
                Some(at) => {
                    self.ended.extend(was.drain(..at));
                    was.remove(0).id
                }
                None => {
                    self.count += 1;
                    self.count
                }
            };
            self.now.push(Writing { id, is_thought, text });
        }
        self.ended.extend(was);
        self.ended.len() > ended
    }

    /// A page is asked for now: it has all that ended by then.
    pub fn ask(&mut self) {
        self.asked = self.ended.len();
    }

    /// That page is there.
    pub fn settle(&mut self) {
        self.ended.drain(..std::mem::take(&mut self.asked));
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn take(live: &mut Live, parts: &[(&str, &str)]) -> bool {
        let parts = parts.iter().map(|(kind, text)| json!({ "type": kind, "text": text }));
        let parts: serde_json::Value = parts.collect();
        live.take(serde_json::from_value(json!({ "parts": parts })).unwrap())
    }

    fn parts(live: &Live) -> Vec<(u64, &str)> {
        live.parts().map(|part| (part.id, part.text.as_str())).collect()
    }

    #[test]
    fn a_text_grows_and_stays_until_the_page_that_has_it_was_read() {
        let mut live = Live::default();
        assert!(!take(&mut live, &[("reasoning", "Hm")]));
        assert!(!take(&mut live, &[("reasoning", "Hm."), ("text", "The")]));
        assert_eq!(parts(&live), [(1, "Hm."), (2, "The")]);
        assert!(
            take(&mut live, &[("text", "The wait")]),
            "the conversation has the thought"
        );
        live.ask();
        assert!(take(&mut live, &[]));
        assert_eq!(parts(&live), [(1, "Hm."), (2, "The wait")]);
        live.settle();
        assert_eq!(parts(&live), [(2, "The wait")], "it ended after the page was asked for");
        assert!(!take(&mut live, &[("text", "Next")]));
        live.ask();
        live.settle();
        assert_eq!(parts(&live), [(3, "Next")]);

        live.stop();
        assert!(parts(&live).is_empty());
        take(&mut live, &[("text", "Again")]);
        assert_eq!(parts(&live), [(4, "Again")], "no text has the number of one before");
    }
}
