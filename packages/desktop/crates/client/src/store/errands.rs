//! What agents do for the person, who asked for it on a page of the panel.

use vibest_api::Target;
use vibest_api::types::SessionSendInput;
use vibest_state::composer::Letter;
use vibest_state::finish::Errand;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::Session;
use vibest_state::worktrees::{holding, owns_worktree};

use super::Store;

/// An errand that an agent has.
pub(super) struct Under {
    about: String,
    pane: RowId,
    /// It worked since it was asked, or did already.
    has_begun: bool,
}

impl Store {
    /// The session that works in one of the worktrees of a repository, else one whose folder holds it beside others; first
    /// the one on screen. One that ended goes on with the next message, so it counts when no other is there.
    pub fn worker(&self, environment_id: &str, worktrees: &[&str], folder: &str) -> Option<&Session> {
        self.worker_in(None, environment_id, worktrees, folder)
    }

    pub fn worker_in(
        &self,
        project: Option<&ProjectKey>,
        environment_id: &str,
        worktrees: &[&str],
        folder: &str,
    ) -> Option<&Session> {
        let group = project.and_then(|key| self.group_of(key)).or_else(|| self.group());
        let sessions = group.into_iter().flat_map(|group| &group.sessions);
        let is_in = |session: &Session| holding(worktrees.iter().copied(), &session.session.directory) == Some(folder);
        let works_there = |session: &&Session| {
            session.environment_id() == environment_id
                && (is_in(session) || owns_worktree(&session.session.directory, folder))
        };
        let there = self.session().into_iter().chain(sessions).filter(works_there);
        there.min_by_key(|session| (self.has_ended(&session.key()), !is_in(session)))
    }

    /// Has the agent in a pane do something, in the words of the person, and shows it. Without one the start page of a
    /// new one opens with the words.
    pub fn send_errand(&mut self, pane: Option<&RowId>, errand: Errand) {
        self.send_errand_in(None, pane, errand);
    }

    pub fn send_errand_in(&mut self, project: Option<(ProjectKey, String)>, pane: Option<&RowId>, errand: Errand) {
        let session = pane.and_then(|pane| self.session_at(pane)).cloned();
        let Some((pane, session)) = pane.zip(session) else {
            match project {
                Some((project, env_id)) => self.open_start_in(project, &env_id, errand.name, errand.task, None),
                None => self.open_start_with(errand.name, errand.task, None),
            }
            return;
        };
        self.open_session(session.environment_id(), session.id());
        self.errands.retain(|under| under.about != errand.about);
        self.errands.push(Under {
            about: errand.about.clone(),
            pane: pane.clone(),
            has_begun: self.is_busy(pane),
        });
        let letter = Letter {
            text: errand.words,
            files: vec![],
        };
        // A conversation on screen has the message at once.
        if self.shown_chats().any(|shown| shown == pane) && self.send_letter(pane, letter.clone()).is_ok() {
            return;
        }
        let (client, pane) = (self.client.clone(), pane.clone());
        let input = SessionSendInput {
            text: letter.text,
            actor: None,
            delivery: None,
            files: None,
            request_id: None,
        };
        let answer = async move {
            let to = Target::environment(session.environment_id());
            client.session_send(&to, session.id(), &input).await
        };
        let take = move |store: &mut Self, answer: Result<_, vibest_api::Error>| {
            if let Err(error) = answer {
                store.forget_errand(&pane);
                store.fail("Couldn't ask the agent", error.message());
            }
        };
        self.after(answer, take).detach();
    }

    /// Whether an agent was asked for something about the same and did not come to rest since. What is next changes while
    /// it works.
    pub fn is_under_way(&self, errand: &Errand) -> bool {
        self.errands.iter().any(|under| under.about == errand.about)
    }

    /// How many errands are over: what they changed is there now.
    pub fn errands_over(&self) -> usize {
        self.errands_over
    }

    pub(super) fn forget_errand(&mut self, pane: &RowId) {
        self.errands.retain(|under| &under.pane != pane);
    }

    /// An errand is over when its agent rests again, which nobody sees while its computer is away.
    pub(super) fn follow_errands(&mut self) {
        let before = self.errands.len();
        let mut errands = std::mem::take(&mut self.errands);
        errands.retain_mut(|under| {
            if self.is_cut_off(&under.pane) {
                return true;
            }
            let is_busy = self.is_busy(&under.pane);
            let is_over = under.has_begun && !is_busy;
            under.has_begun |= is_busy;
            !is_over
        });
        self.errands_over += before - errands.len();
        self.errands = errands;
    }
}
