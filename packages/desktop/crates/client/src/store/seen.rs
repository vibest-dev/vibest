//! From apps/vibest-desktop/crates/app/src/store/seen.rs; changed: a pane is known by a number, and the window says whether it has the focus.
//!
//! What the person has in front of them: a session that finishes there is looked at, and makes no message.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash as _, Hasher as _};

use vibest_api::types::{SessionAck, SessionNeeds};
use vibest_api::{Error, Target};
use vibest_state::focus::needs;
use vibest_state::identity::RowId;
use vibest_state::issues::has_pull;
use vibest_state::model::{Session, millis};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::github_pull;
use vibest_state::review::{ReadyToReview, ready_to_review};

use super::Store;

/// A pane that shows a session, by a number that its feature gives it.
pub type PaneId = u64;

fn seen_stamp(session: &Session) -> (i64, Option<i64>) {
    let execution = session
        .session
        .execution
        .as_ref()
        .map(|last| millis(&last.execution_id) as i64);
    (session.active_at() as i64, execution)
}

impl Store {
    /// The pane shows its session as it is now, by the key a tab has for it, or does not.
    pub fn set_picture(&mut self, pane: PaneId, key: Option<RowId>) {
        match key {
            Some(key) => self.pictures.insert(pane, key),
            None => self.pictures.remove(&pane),
        };
    }

    pub fn forget_pane(&mut self, pane: PaneId) {
        self.set_picture(pane, None);
    }

    /// The panes in front of the person, each with the key of its session: on screen with a current picture, in a
    /// window that is visible and has the focus.
    pub fn looked_at(&self, has_focus: bool) -> Vec<(PaneId, &RowId)> {
        if !self.visible || !has_focus {
            return vec![];
        }
        self.pictures.iter().map(|(pane, key)| (*pane, key)).collect()
    }

    pub(super) fn prune_seen(&mut self) {
        let mut marked = std::mem::take(&mut self.marked_seen);
        marked.retain(|key, stamp| {
            self.session_at(key)
                .is_some_and(|session| needs(session) == Some(SessionNeeds::Look) && seen_stamp(session) == *stamp)
        });
        self.marked_seen = marked;
    }

    /// Whether this session was already marked seen here for its current finished turn.
    pub fn is_marked_seen(&self, session: &Session) -> bool {
        self.marked_seen
            .get(&session.key())
            .is_some_and(|stamp| *stamp == seen_stamp(session))
    }

    /// Marks one or more finished sessions as seen, hiding them right away and telling vibestd for
    /// each session whose `needs` is `Look`.
    pub fn mark_seen(&mut self, sessions: Vec<(String, String)>) {
        for (environment_id, session_id) in sessions {
            let key = RowId::session(&environment_id, &session_id);
            let Some(session) = self.session_at(&key) else {
                continue;
            };
            if needs(session) != Some(SessionNeeds::Look) {
                continue;
            }
            let stamp = seen_stamp(session);
            if self.marked_seen.get(&key) == Some(&stamp) {
                continue;
            }
            let ask_server = session.session.needs == Some(Some(SessionNeeds::Look));
            self.marked_seen.insert(key.clone(), stamp);
            if !ask_server {
                continue;
            }
            let client = self.client().clone();
            let target = Target::environment(&environment_id);
            let id = session_id.clone();
            let call = async move { client.session_mark_seen(&target, &id).await };
            let then = move |store: &mut Self, answer: Result<SessionAck, Error>| {
                if let Err(error) = answer {
                    if store.marked_seen.get(&key) == Some(&stamp) {
                        store.marked_seen.remove(&key);
                    }
                    store.fail("Couldn't mark as seen", error.message());
                }
            };
            self.after(call, then).detach();
        }
    }

    /// What Overview shows under "Ready to review" for the project on screen.
    pub fn ready_to_review(&self) -> ReadyToReview<'_> {
        let Some((data, group)) = self.project().filter(|data| !data.loading).zip(self.group()) else {
            return ReadyToReview::default();
        };
        ready_to_review(group.listed(), &data.issues, &self.snapshot.state.replies, |session| {
            self.is_marked_seen(session)
        })
    }

    /// A fingerprint of the Ready-to-review rows and waiting items while Overview shows and at least one shown row has
    /// a linked pull request on GitHub; None when no pull request is linked or Overview is hidden.
    pub fn review_pulls_key(&self) -> Option<u64> {
        if !self.shows(PanelTab::Overview) || !self.project_place().is_some_and(|place| !place.github.is_empty()) {
            return None;
        }
        let group = self.group()?;
        let ready = self.ready_to_review();
        let ask_pulls: Vec<(&str, &str)> = self
            .open_asks()
            .into_iter()
            .filter(|ask| ask.group.key == group.key)
            .flat_map(|ask| {
                let from_issue = crate::model::issue_of(&self.snapshot, ask.ask.info, ask.ask.environment_id)
                    .into_iter()
                    .flat_map(|issue| issue.artifacts.iter().map(|artifact| artifact.as_str()))
                    .filter(|artifact| github_pull(artifact).is_some())
                    .map(move |artifact| (ask.ask.info.attention_id.as_str(), artifact));
                let from_summary = github_pull(ask.ask.info.summary.as_str())
                    .map(|_| (ask.ask.info.attention_id.as_str(), ask.ask.info.summary.as_str()));
                from_issue.chain(from_summary)
            })
            .collect();
        let has_linked = ready
            .agents
            .iter()
            .any(|agent| agent.issues.iter().any(|issue| has_pull(issue)))
            || ready.issues.iter().any(|issue| has_pull(issue))
            || !ask_pulls.is_empty();
        if !has_linked {
            return None;
        }
        let mut hasher = DefaultHasher::new();
        group.key.hash(&mut hasher);
        for agent in &ready.agents {
            agent.session.key().hash(&mut hasher);
            seen_stamp(agent.session).hash(&mut hasher);
            for issue in &agent.issues {
                issue.issue_id.as_str().hash(&mut hasher);
                for artifact in &issue.artifacts {
                    if github_pull(artifact).is_some() {
                        artifact.as_str().hash(&mut hasher);
                    }
                }
            }
        }
        0u8.hash(&mut hasher);
        for issue in &ready.issues {
            issue.issue_id.as_str().hash(&mut hasher);
            for artifact in &issue.artifacts {
                if github_pull(artifact).is_some() {
                    artifact.as_str().hash(&mut hasher);
                }
            }
        }
        1u8.hash(&mut hasher);
        for (ask_id, artifact) in &ask_pulls {
            ask_id.hash(&mut hasher);
            artifact.hash(&mut hasher);
        }
        Some(hasher.finish())
    }

    /// Whether Overview has Ready-to-review rows with a linked pull request on GitHub.
    pub fn shows_review_pulls(&self) -> bool {
        self.review_pulls_key().is_some()
    }
}
