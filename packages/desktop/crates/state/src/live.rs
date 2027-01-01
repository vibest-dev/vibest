//! What an agent is writing that its conversation does not have yet, from the events of its session. A text stays until the
//! page was read that has it, so that it is never gone in between, and disappears as soon as a page already holds it.

use std::collections::HashSet;

use vibest_api::types::{Event, SessionMessagePart as Part, VibestUiMessage, VibestUiMessageRole as Role};

use crate::chat::ended;

/// A text that the agent is writing, or what it is thinking.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Writing {
    /// Stays the same while the text grows.
    pub id: u64,
    pub is_thought: bool,
    pub text: String,
    /// When the latest page already holds a shorter prefix of this text, its item id (`<message_id>/<part_index>`).
    pub extends: Option<String>,
}

/// Identifies one assistant text or reasoning part within a message by its ordinal among parts of the same kind,
/// which does not shift when a resolved tool call splices edit or file parts ahead of it.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct PartKey {
    message_id: String,
    is_thought: bool,
    index: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RecordedPart {
    key: PartKey,
    item_id: String,
    text: String,
    is_tail: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Entry {
    writing: Writing,
    /// Its stream ordinal while still being written; None once ended.
    ordinal: Option<i64>,
    /// Ended before the page currently in flight was asked for.
    asked: bool,
    /// The recorded part in the latest page corresponding to this writing, if matched.
    matched: Option<PartKey>,
    /// True when the latest page already holds all of this writing.
    covered: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Live {
    entries: Vec<Entry>,
    /// Parts from earlier turns or already claimed by finished writings, never matched again.
    past: HashSet<PartKey>,
    /// Idle message ids of turns already finished or preceding a new turn.
    past_idles: HashSet<String>,
    /// Assistant text and reasoning parts in the current turn of the latest page, in order.
    current_turn: Vec<RecordedPart>,
    /// Idle message id of the current turn in the latest page, if it has ended.
    current_idle: Option<String>,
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

    /// In the order they were written, omitting any writing the latest page already holds.
    pub fn parts(&self) -> impl Iterator<Item = &Writing> {
        self.entries
            .iter()
            .filter(|entry| !entry.covered)
            .map(|entry| &entry.writing)
    }

    /// Marks everything already recorded in the latest page as belonging to an earlier turn.
    pub fn start_turn(&mut self) {
        self.past.extend(self.current_turn.iter().map(|part| part.key.clone()));
        if let Some(idle) = self.current_idle.clone() {
            self.past_idles.insert(idle);
        }
        self.reconcile();
    }

    /// Takes what an event says of it. True when a page is to be read. An ended text is not reason enough: vibestd says
    /// when the conversation has it. It may have said so already when a page was asked for since the text began, unless
    /// the page already holds it.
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

    /// Nothing more is told of what it writes now: the conversation has it. True when something uncovered was still
    /// being written.
    pub fn end_all(&mut self) -> bool {
        let mut ended_uncovered = false;
        let mut finished = Vec::new();
        let mut i = 0;
        while i < self.entries.len() {
            if self.entries[i].ordinal.is_some() {
                self.entries[i].ordinal = None;
                if self.entries[i].covered {
                    finished.push(self.entries.remove(i));
                    continue;
                }
                ended_uncovered = true;
            }
            i += 1;
        }
        for entry in finished {
            self.finish_covered(entry);
        }
        ended_uncovered
    }

    fn begin(&mut self, ordinal: i64, is_thought: bool) {
        // A turn that was cut off did not end it.
        self.end(ordinal, is_thought);
        self.count += 1;
        self.entries.push(Entry {
            writing: Writing {
                id: self.count,
                is_thought,
                text: String::new(),
                extends: None,
            },
            ordinal: Some(ordinal),
            asked: false,
            matched: None,
            covered: false,
        });
        if is_thought {
            self.reconcile();
        }
    }

    fn write(&mut self, ordinal: i64, words: &str) {
        // Who comes in the middle of a text did not hear it begin.
        if self.place(ordinal, false).is_none() {
            self.begin(ordinal, false);
        }
        if let Some(at) = self.place(ordinal, false) {
            self.entries[at].writing.text.push_str(words);
            self.reconcile();
        }
    }

    fn end(&mut self, ordinal: i64, is_thought: bool) -> bool {
        let Some(at) = self.place(ordinal, is_thought) else {
            return false;
        };
        self.entries[at].ordinal = None;
        if self.entries[at].covered {
            let entry = self.entries.remove(at);
            self.finish_covered(entry);
            return false;
        }
        self.entries[at].writing.id <= self.begun
    }

    fn place(&self, ordinal: i64, is_thought: bool) -> Option<usize> {
        self.entries
            .iter()
            .position(|entry| entry.ordinal == Some(ordinal) && entry.writing.is_thought == is_thought)
    }

    fn finish_covered(&mut self, entry: Entry) {
        if let Some(key) = entry.matched {
            self.past.insert(key);
        } else if entry.writing.is_thought
            && let Some(idle) = &self.current_idle
        {
            self.past_idles.insert(idle.clone());
        }
    }

    /// A page is asked for now: it has all that ended by then.
    pub fn ask(&mut self) {
        for entry in &mut self.entries {
            if entry.ordinal.is_none() {
                entry.asked = true;
            }
        }
        self.begun = self.count;
    }

    /// That page is there, with the conversation's messages (oldest first). One that could not be read leaves all as it
    /// is.
    pub fn settle(&mut self, messages: &[VibestUiMessage]) {
        let (recorded, idle) = turn_parts(messages);
        self.past.retain(|key| recorded.iter().any(|part| part.key == *key));
        self.past_idles.retain(|seen| idle.as_deref() == Some(seen.as_str()));
        self.current_turn = recorded;
        self.current_idle = idle;

        self.reconcile();

        let mut finished = Vec::new();
        let mut i = 0;
        while i < self.entries.len() {
            if self.entries[i].asked || (self.entries[i].ordinal.is_none() && self.entries[i].covered) {
                finished.push(self.entries.remove(i));
            } else {
                i += 1;
            }
        }
        for entry in finished {
            self.finish_covered(entry);
        }
    }

    /// Reconciles live writings against the current turn's recorded parts: texts anchor by their words and order,
    /// thoughts match unclaimed reasoning parts between surrounding anchors or clear once a later part or turn end is
    /// recorded.
    fn reconcile(&mut self) {
        let mut claimed = self.past.clone();
        for entry in &mut self.entries {
            if let Some(key) = &entry.matched {
                let part = (!self.past.contains(key))
                    .then(|| self.current_turn.iter().find(|part| part.key == *key))
                    .flatten();
                match part {
                    Some(part) if matches_part(part, &entry.writing) => {
                        claimed.insert(key.clone());
                        entry.covered = covers(part, &entry.writing);
                        entry.writing.extends = (!entry.covered).then(|| part.item_id.clone());
                    }
                    _ => {
                        entry.matched = None;
                        entry.covered = false;
                        entry.writing.extends = None;
                    }
                }
            } else {
                entry.covered = false;
                entry.writing.extends = None;
            }
        }

        let mut search_from = 0usize;
        for entry in &mut self.entries {
            if let Some(key) = &entry.matched {
                if let Some(pos) = part_pos(&self.current_turn, key) {
                    search_from = search_from.max(pos + 1);
                }
                continue;
            }
            if entry.writing.is_thought {
                continue;
            }
            if let Some((offset, part)) = self.current_turn[search_from..]
                .iter()
                .enumerate()
                .find(|(_, part)| !claimed.contains(&part.key) && matches_part(part, &entry.writing))
            {
                let pos = search_from + offset;
                claimed.insert(part.key.clone());
                entry.matched = Some(part.key.clone());
                entry.covered = covers(part, &entry.writing);
                entry.writing.extends = (!entry.covered).then(|| part.item_id.clone());
                search_from = pos + 1;
            }
        }

        for idx in 0..self.entries.len() {
            if !self.entries[idx].writing.is_thought || self.entries[idx].matched.is_some() {
                continue;
            }
            let lo = self.entries[..idx]
                .iter()
                .filter_map(|entry| entry.matched.as_ref())
                .filter_map(|key| part_pos(&self.current_turn, key))
                .map(|pos| pos + 1)
                .max()
                .unwrap_or(0);
            let hi = self.entries[idx + 1..]
                .iter()
                .filter_map(|entry| entry.matched.as_ref())
                .filter_map(|key| part_pos(&self.current_turn, key))
                .min()
                .unwrap_or(self.current_turn.len());
            if lo >= hi {
                continue;
            }
            if let Some(part) = self.current_turn[lo..hi]
                .iter()
                .find(|part| part.key.is_thought && !claimed.contains(&part.key))
            {
                claimed.insert(part.key.clone());
                self.entries[idx].matched = Some(part.key.clone());
                self.entries[idx].covered = true;
            }
        }

        let last_covered = self.entries.iter().rposition(|entry| entry.covered);
        let idle_covers = self.current_idle.as_ref().is_some_and(|idle| {
            !self.past_idles.contains(idle)
                && (self.current_turn.is_empty() || self.current_turn.iter().any(|part| !self.past.contains(&part.key)))
        });
        for (idx, entry) in self.entries.iter_mut().enumerate() {
            if entry.writing.is_thought && !entry.covered {
                let before_covered = last_covered.is_some_and(|last| idx < last);
                if before_covered || idle_covers {
                    entry.covered = true;
                }
            }
        }
    }
}

fn part_pos(parts: &[RecordedPart], key: &PartKey) -> Option<usize> {
    parts.iter().position(|part| part.key == *key)
}

fn covers(part: &RecordedPart, writing: &Writing) -> bool {
    if writing.is_thought {
        return part.key.is_thought;
    }
    if part.key.is_thought {
        return false;
    }
    let live = writing.text.trim();
    !live.is_empty() && part.text.trim().starts_with(live)
}

fn matches_part(part: &RecordedPart, writing: &Writing) -> bool {
    if covers(part, writing) {
        return true;
    }
    if writing.is_thought || part.key.is_thought || !part.is_tail {
        return false;
    }
    let (live, page) = (writing.text.trim(), part.text.trim());
    !live.is_empty() && !page.is_empty() && live.starts_with(page)
}

/// Extracts the assistant text and reasoning parts of the latest turn in `messages` (oldest first), along with its
/// idle message id when that turn has ended.
fn turn_parts(messages: &[VibestUiMessage]) -> (Vec<RecordedPart>, Option<String>) {
    let Some(last) = messages.last() else {
        return (Vec::new(), None);
    };
    let start = match last.metadata.execution_id {
        Some(turn) => messages
            .iter()
            .position(|message| message.metadata.execution_id == Some(turn))
            .unwrap_or(messages.len()),
        None => {
            let mut from = messages.len();
            for (at, message) in messages.iter().enumerate().rev() {
                if message.metadata.execution_id.is_some() || ended(message).is_some() {
                    break;
                }
                from = at;
                if message.role == Role::User {
                    break;
                }
            }
            from
        }
    };
    let turn = &messages[start..];
    let idle = turn
        .iter()
        .rev()
        .find(|message| ended(message).is_some())
        .map(|message| message.id.clone());
    let mut recorded = Vec::new();
    for (msg_idx, message) in turn.iter().enumerate() {
        if message.role != Role::Assistant {
            continue;
        }
        let is_last_message = idle.is_none() && msg_idx + 1 == turn.len();
        let last_part = message.parts.len().checked_sub(1);
        let (mut texts, mut thoughts) = (0usize, 0usize);
        for (part_idx, part) in message.parts.iter().enumerate() {
            match part {
                Part::Text(text) => {
                    recorded.push(RecordedPart {
                        key: PartKey {
                            message_id: message.id.clone(),
                            is_thought: false,
                            index: texts,
                        },
                        item_id: format!("{}/{part_idx}", message.id),
                        text: text.text.clone(),
                        is_tail: is_last_message && last_part == Some(part_idx),
                    });
                    texts += 1;
                }
                Part::Reasoning(_) => {
                    recorded.push(RecordedPart {
                        key: PartKey {
                            message_id: message.id.clone(),
                            is_thought: true,
                            index: thoughts,
                        },
                        item_id: format!("{}/{part_idx}", message.id),
                        text: String::new(),
                        is_tail: false,
                    });
                    thoughts += 1;
                }
                _ => {}
            }
        }
    }
    (recorded, idle)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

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

    fn message(id: &str, role: &str, execution_id: Option<i64>, parts: Value) -> VibestUiMessage {
        let mut metadata = json!({ "harness": "claude" });
        if let Some(execution_id) = execution_id {
            metadata["executionId"] = json!(execution_id);
        }
        serde_json::from_value(json!({ "id": id, "role": role, "metadata": metadata, "parts": parts })).unwrap()
    }

    fn user(id: &str, execution_id: Option<i64>, text: &str) -> VibestUiMessage {
        message(id, "user", execution_id, json!([{ "type": "text", "text": text }]))
    }

    fn assistant(id: &str, execution_id: Option<i64>, parts: Value) -> VibestUiMessage {
        message(id, "assistant", execution_id, parts)
    }

    fn idle(execution_id: i64) -> VibestUiMessage {
        message(
            &format!("idle:{execution_id}"),
            "system",
            Some(execution_id),
            json!([{
                "type": "data-vibest-idle",
                "data": {
                    "outcome": "completed",
                    "allocatedAt": 1,
                    "endedAt": 2,
                    "files": [],
                    "commands": { "total": 0, "failed": 0 },
                }
            }]),
        )
    }

    fn text_part(text: &str) -> Value {
        json!({ "type": "text", "text": text })
    }

    fn reasoning_part(ref_id: &str) -> Value {
        json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": ref_id, "size": 2 } } })
    }

    fn tool_part(id: &str) -> Value {
        json!({
            "type": "dynamic-tool",
            "toolName": "Read",
            "toolCallId": id,
            "input": null,
            "state": "input-available",
            "callProviderMetadata": { "vibest": { "ref": id, "size": 1, "title": "a.rs", "kind": "read" } },
        })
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
    fn a_page_before_the_end_of_the_text_hides_recorded_words_and_keeps_growing_prefixes() {
        let mut live = Live::default();
        let u1 = user("u1", Some(1), "Check it");
        take(&mut live, "reasoning.started", 0, "");
        take(&mut live, "text.started", 1, "");
        take(&mut live, "text.delta", 1, "Verified");

        // An earlier page with only the prompt leaves both thought and text growing in place.
        live.ask();
        live.settle(std::slice::from_ref(&u1));
        assert_eq!(parts(&live), [(1, ""), (2, "Verified")]);

        // A partial page shorter than live keeps the live writing growing over that part without losing words.
        take(&mut live, "text.delta", 1, " the Mermaid");
        let partial = [
            u1.clone(),
            assistant("a1", Some(1), json!([reasoning_part("r1"), text_part("Verified")])),
        ];
        live.ask();
        live.settle(&partial);
        let active: Vec<_> = live.parts().collect();
        assert_eq!(active.len(), 1, "reasoning is covered, text keeps growing");
        assert_eq!(
            (active[0].id, active[0].text.as_str(), active[0].extends.as_deref()),
            (2, "Verified the Mermaid", Some("a1/1"))
        );

        // Once the page holds the full reply before text.ended, nothing stays live and trailing deltas do not reopen it.
        let full = [
            u1,
            assistant(
                "a1",
                Some(1),
                json!([
                    reasoning_part("r1"),
                    text_part("Verified the Mermaid diagram and HTML preview."),
                ]),
            ),
            idle(1),
        ];
        live.ask();
        live.settle(&full);
        assert!(parts(&live).is_empty());
        take(&mut live, "text.delta", 1, " diagram and HTML preview.");
        assert!(parts(&live).is_empty(), "trailing delta stays covered by the page");
        assert!(!take(&mut live, "reasoning.ended", 0, ""));
        assert!(!take(&mut live, "text.ended", 1, ""), "no second page read is needed");
        assert!(parts(&live).is_empty());

        // When the page arrives before the stream events at all, late replay never shows a duplicate.
        let mut late = Live::default();
        let turn = [
            user("u2", Some(2), "Check"),
            assistant("a2", Some(2), json!([reasoning_part("r2"), text_part("Done.")])),
            idle(2),
        ];
        late.ask();
        late.settle(&turn);
        take(&mut late, "reasoning.started", 0, "");
        take(&mut late, "text.started", 1, "");
        take(&mut late, "text.delta", 1, "Done.");
        assert!(parts(&late).is_empty());
        assert!(!take(&mut late, "reasoning.ended", 0, ""));
        assert!(!take(&mut late, "text.ended", 1, ""));
        assert!(parts(&late).is_empty());

        // A live thought disappears as soon as a page records it before a running tool step.
        let mut thinking = Live::default();
        let u3 = user("u3", Some(3), "Read a.rs");
        thinking.settle(std::slice::from_ref(&u3));
        take(&mut thinking, "reasoning.started", 0, "");
        assert_eq!(parts(&thinking), [(1, "")]);
        thinking.ask();
        thinking.settle(&[
            u3,
            assistant("a3", Some(3), json!([reasoning_part("r3"), tool_part("s1")])),
        ]);
        assert!(parts(&thinking).is_empty());
        assert!(!take(&mut thinking, "reasoning.ended", 0, ""));
    }

    #[test]
    fn same_words_in_two_turns_both_stay() {
        let mut live = Live::default();
        let turn1 = [
            user("u1", Some(1), "First"),
            assistant("a1", Some(1), json!([text_part("Done.")])),
            idle(1),
        ];
        take(&mut live, "text.started", 0, "");
        take(&mut live, "text.delta", 0, "Done.");
        live.ask();
        live.settle(&turn1);
        assert!(parts(&live).is_empty());
        assert!(!take(&mut live, "text.ended", 0, ""));

        // Turn 2 starts with the exact same words even before Turn 2's prompt arrives in a page.
        take(&mut live, "text.started", 0, "");
        take(&mut live, "text.delta", 0, "Done.");
        assert_eq!(
            parts(&live),
            [(2, "Done.")],
            "Turn 1's recorded reply must not hide Turn 2's live reply"
        );

        let mut turn2_prompt = turn1.to_vec();
        turn2_prompt.push(user("u2", Some(2), "Second"));
        live.ask();
        live.settle(&turn2_prompt);
        assert_eq!(parts(&live), [(2, "Done.")]);

        let mut turn2_reply = turn2_prompt;
        turn2_reply.push(assistant("a2", Some(2), json!([text_part("Done.")])));
        turn2_reply.push(idle(2));
        live.ask();
        live.settle(&turn2_reply);
        assert!(parts(&live).is_empty());
        assert!(!take(&mut live, "text.ended", 0, ""));

        // Also when Turn 1 finished before the client started watching, start_turn keeps Turn 2's same words live.
        let mut opened_later = Live::default();
        opened_later.settle(&turn1);
        opened_later.start_turn();
        take(&mut opened_later, "reasoning.started", 0, "");
        take(&mut opened_later, "text.started", 1, "");
        take(&mut opened_later, "text.delta", 1, "Done.");
        assert_eq!(parts(&opened_later), [(1, ""), (2, "Done.")]);
        opened_later.settle(&turn2_reply);
        assert!(parts(&opened_later).is_empty());
    }
}
