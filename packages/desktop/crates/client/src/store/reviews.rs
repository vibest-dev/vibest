//! Comments written on changed lines, pull requests and Markdown documents, kept in state.json under `"reviews"` and
//! sent to an agent as one ordinary message.

use std::collections::{BTreeMap, HashSet};

use serde_json::json;
use vibest_api::Target as At;
use vibest_api::types::SessionSendInput;
use vibest_state::comments::{Comment, Review, chosen_agent, document_agent, pull_agent};
use vibest_state::identity::RowId;
use vibest_state::model::Session;
use vibest_state::panel_tabs::PanelFile;

use super::Store;
use crate::saved::Saved;

/// Key in `state.json` `"reviews"` for a pull request.
pub fn pull_review_key(url: &str) -> String {
    format!("pull\0{url}")
}

/// Key in `state.json` `"reviews"` for a Markdown document.
pub fn doc_review_key(file: &PanelFile) -> String {
    format!("doc\0{}\0{}", file.on.as_deref().unwrap_or_default(), file.path)
}

#[derive(Default)]
pub(super) struct Reviews {
    pub(super) by_key: BTreeMap<String, Review>,
    pub(super) sending: HashSet<String>,
    pub(super) turn: u64,
    pub(super) sent_turn: u64,
}

impl Reviews {
    pub(super) fn save(&self, saved: &mut Saved) {
        if !self.by_key.is_empty() {
            saved.insert("reviews".into(), json!(self.by_key));
        }
    }
}

impl Store {
    pub fn review(&self, key: &str) -> Option<&Review> {
        self.reviews.by_key.get(key)
    }

    pub fn reviews(&self) -> &BTreeMap<String, Review> {
        &self.reviews.by_key
    }

    /// Another number each time the editor opens or switches comment.
    pub fn review_turn(&self) -> u64 {
        self.reviews.turn
    }

    /// Another number each time a message of comments finishes sending.
    pub fn review_sent_turn(&self) -> u64 {
        self.reviews.sent_turn
    }

    pub fn is_sending_comments(&self, key: &str) -> bool {
        self.reviews.sending.contains(key)
    }

    pub fn change_review(&mut self, key: &str, change: impl FnOnce(&mut Review)) {
        if key.is_empty() {
            return;
        }
        change(self.reviews.by_key.entry(key.into()).or_default());
        self.reviews.by_key.retain(|_, review| !review.is_empty());
    }

    /// Keeps any in-progress comment, then opens the editor on `comment`. Returns the new id of the kept comment if any.
    pub fn write_comment(&mut self, key: &str, comment: Comment) -> Option<u64> {
        let kept = self.keep_writing_comment(key);
        self.change_review(key, |review| review.writing = Some(comment));
        self.reviews.turn += 1;
        kept
    }

    /// Keeps any in-progress comment, then opens the editor on an existing comment by id.
    pub fn edit_comment(&mut self, key: &str, id: u64) -> Option<u64> {
        let kept = self.keep_writing_comment(key);
        if let Some(comment) = self.review(key).and_then(|review| review.get(id)).cloned() {
            self.change_review(key, |review| review.writing = Some(comment));
            self.reviews.turn += 1;
        }
        kept
    }

    /// Updates the in-progress text of the comment in the editor.
    pub fn keep_comment_words(&mut self, key: &str, words: &str) {
        let differs = self
            .review(key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.text != words);
        if differs {
            self.change_review(key, |review| {
                if let Some(comment) = &mut review.writing {
                    comment.text = words.into();
                }
            });
        }
    }

    /// Moves the comment out of the editor into the list. Returns the newly assigned id if a new comment was added.
    pub fn keep_writing_comment(&mut self, key: &str) -> Option<u64> {
        if self.review(key).is_none_or(|review| review.writing.is_none()) {
            return None;
        }
        let mut id = None;
        self.change_review(key, |review| id = review.keep_writing());
        id
    }

    pub fn stop_writing_comment(&mut self, key: &str) {
        self.change_review(key, |review| review.writing = None);
    }

    pub fn remove_comment(&mut self, key: &str, id: u64) {
        self.change_review(key, |review| review.remove(id));
    }

    pub fn choose_comment_agent(&mut self, key: &str, agent: RowId) {
        self.change_review(key, |review| review.agent = Some(agent));
    }

    /// The chosen recipient for `key` if one was picked (None when that session is gone), else `fallback`.
    pub fn comment_agent<'a>(&'a self, key: &str, fallback: Option<&'a Session>) -> Option<&'a Session> {
        if let Some(chosen) = self.review(key).and_then(|review| review.agent.as_ref()) {
            let sessions = self.group().map_or(&[][..], |group| group.sessions.as_slice());
            return chosen_agent(sessions, Some(chosen));
        }
        fallback
    }

    /// Default recipient for comments on a pull request: chosen one, else the session on its branch, else the project's main agent.
    pub fn pull_comment_agent<'a>(
        &'a self,
        key: &str,
        branch: &str,
        worker: Option<&'a Session>,
    ) -> Option<&'a Session> {
        let fallback = self.group().and_then(|group| pull_agent(group, branch, worker));
        self.comment_agent(key, fallback)
    }

    /// Default recipient for comments on a document: chosen one, else the session that wrote it, else the project's main agent.
    pub fn document_comment_agent<'a>(&'a self, key: &str, file: &PanelFile) -> Option<&'a Session> {
        let env = self.environment_for(file.on.as_deref());
        let fallback = self.group().and_then(|group| {
            let issues = self.project().map_or(&[][..], |data| data.issues.as_slice());
            document_agent(group, issues, file, env)
        });
        self.comment_agent(key, fallback)
    }

    fn environment_for(&self, machine: Option<&str>) -> Option<&str> {
        match machine {
            None => self.snapshot.state.local_environment_id.as_deref(),
            Some(machine) => self
                .group()?
                .members
                .iter()
                .find(|member| member.place.machine.as_deref() == Some(machine))
                .map(|member| member.place.environment_id.as_str()),
        }
    }

    /// Builds and sends one ordinary message with all unsent comments for `key` to `agent`.
    pub fn send_comments<F>(&mut self, key: String, agent: &Session, build: F)
    where
        F: Future<Output = Result<(Vec<Comment>, String), String>> + Send + 'static,
    {
        if key.is_empty() || self.reviews.sending.contains(&key) {
            return;
        }
        self.reviews.sending.insert(key.clone());
        let (client, to, session) = (
            self.client.clone(),
            At::environment(agent.environment_id()),
            agent.id().to_string(),
        );
        let work = async move {
            let (went, text) = build.await?;
            if went.is_empty() {
                return Ok(went);
            }
            let input = SessionSendInput {
                text,
                actor: None,
                delivery: None,
                files: None,
                request_id: None,
            };
            client
                .session_send(&to, &session, &input)
                .await
                .map_err(|error| error.message())?;
            Ok(went)
        };
        let done_key = key.clone();
        self.after(work, move |store, result: Result<Vec<Comment>, String>| {
            store.reviews.sending.remove(&done_key);
            match result {
                Ok(went) => {
                    store.change_review(&done_key, |review| review.sent(&went));
                    store.reviews.sent_turn += 1;
                }
                Err(why) => store.fail("Couldn't send the comments", why),
            }
        })
        .detach();
    }
}
