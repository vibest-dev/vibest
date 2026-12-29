//! Inline comments on pull request changes: review key, default branch-session recipient, and sending one message to
//! an agent in Vibest (never writing to GitHub).

use vibest_state::comments::{Subject, message, split_file_patches};
use vibest_state::model::Session;

use super::{Patch, PullsPage};
use crate::store::{Store, pull_review_key};

impl PullsPage {
    /// Key in `Store` reviews for the open pull request.
    pub fn review_key(&self) -> Option<String> {
        self.pull().map(|pull| pull_review_key(&pull.url))
    }

    /// The session that gets comments on the open pull request.
    pub fn agent<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let key = self.review_key()?;
        let page = self.page()?;
        // Fork branches (such as a fork's `main`) never match a local branch or worktree.
        let branch = (!page.is_fork)
            .then(|| page.detail.value.as_ref().map(|detail| detail.head.as_str()))
            .flatten()
            .unwrap_or("");
        store.pull_comment_agent(&key, branch, self.branch_worker(store, branch))
    }

    /// Sends all unsent comments on the open pull request to the chosen agent (never to GitHub).
    /// Refuses to send while another comment is still open in the editor.
    pub fn send_comments(&self, store: &mut Store) {
        let Some(key) = self.review_key() else { return };
        if store.review(&key).is_some_and(|review| review.writing.is_some()) {
            return;
        }
        let (Some(pull), Some(page), Some(agent)) = (self.pull().cloned(), self.page(), self.agent(store).cloned())
        else {
            return;
        };
        let Some(detail) = page.detail.value.as_ref() else {
            return;
        };
        let went = store.review(&key).map_or(vec![], |review| review.unsent());
        if went.is_empty() || store.is_sending_comments(&key) {
            return;
        }
        let (number, title, head) = (pull.tab.number, detail.title.clone(), detail.head.clone());
        let loaded = match &page.patch {
            Patch::Read(patch) => Some(patch.clone()),
            _ => None,
        };
        let github = self
            .pull_github()
            .cloned()
            .or_else(|| self.project().map(|(_, github)| github.clone()));
        let exec = store.exec().clone();
        store.send_comments(key, &agent, async move {
            let fresh = match github {
                Some(github) => github.diff(&exec, &pull.repository, number).await.ok().flatten(),
                None => None,
            };
            let patch = fresh.or(loaded).unwrap_or_default();
            let files = split_file_patches(&patch);
            let placed: Vec<_> = went
                .iter()
                .map(|comment| {
                    files
                        .iter()
                        .find(|(path, _)| path == comment.path())
                        .and_then(|(_, section)| comment.place_in_diff(section))
                })
                .collect();
            let refs: Vec<_> = went.iter().zip(placed.iter().map(Option::as_ref)).collect();
            let text = message(
                Subject::Pull {
                    number,
                    title: &title,
                    head: &head,
                },
                &refs,
            );
            Ok((went, text))
        });
    }
}
