//! Lazy per-link GitHub pull request state and issue detail cache, queried via `gh api` only when a link becomes
//! visible or is hovered.

use std::collections::HashMap;

use serde_json::Value;
use vibest_kernel::Slot;
use vibest_state::github_links::GitHubIssueState;
use vibest_state::pulls::PullState;

use crate::exec::{Command, Exec};
use crate::work::{Job, Work};

const CAP: usize = 256;
const PULL_STATE: &str = r#"gh api --hostname github.com "repos/$1/pulls/$2""#;
const ISSUE_INFO: &str = r#"gh api --hostname github.com "repos/$1/issues/$2""#;

/// Summary of a GitHub issue for its inline link icon and hover still.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitHubIssueInfo {
    pub title: String,
    pub state: GitHubIssueState,
    pub body: String,
    pub comments: u64,
}

/// Shared cache of GitHub pull request states and issue details referenced in Markdown links.
pub static GITHUB_LINKS: Slot<GitHubLinks> = Slot::new();

enum Entry<T> {
    Loading(Job<Option<T>>),
    Ready(T),
    Missing,
}

type Key = (String, u64);

#[derive(Default)]
pub struct GitHubLinks {
    pulls: HashMap<Key, Entry<PullState>>,
    issues: HashMap<Key, Entry<GitHubIssueInfo>>,
    version: u64,
}

impl GitHubLinks {
    pub fn version(&self) -> u64 {
        self.version
    }

    pub fn has_news(&self) -> bool {
        self.pulls
            .values()
            .any(|e| matches!(e, Entry::Loading(job) if job.is_ready()))
            || self
                .issues
                .values()
                .any(|e| matches!(e, Entry::Loading(job) if job.is_ready()))
    }

    pub fn ready(&self) -> bool {
        !self.pulls.values().any(|e| matches!(e, Entry::Loading(_)))
            && !self.issues.values().any(|e| matches!(e, Entry::Loading(_)))
    }

    pub fn poll(&mut self) -> bool {
        let mut changed = false;
        for entry in self.pulls.values_mut() {
            if let Entry::Loading(job) = entry
                && let Some(found) = job.take()
            {
                *entry = match found {
                    Some(state) => Entry::Ready(state),
                    None => Entry::Missing,
                };
                changed = true;
            }
        }
        for entry in self.issues.values_mut() {
            if let Entry::Loading(job) = entry
                && let Some(found) = job.take()
            {
                *entry = match found {
                    Some(info) => Entry::Ready(info),
                    None => Entry::Missing,
                };
                changed = true;
            }
        }
        if changed {
            self.version += 1;
        }
        changed
    }

    pub fn pull_state(&self, repo: &str, number: u64) -> Option<PullState> {
        match self.pulls.get(&(repo.to_ascii_lowercase(), number)) {
            Some(Entry::Ready(state)) => Some(*state),
            _ => None,
        }
    }

    pub fn is_pull_known(&self, repo: &str, number: u64) -> bool {
        self.pulls.contains_key(&(repo.to_ascii_lowercase(), number))
    }

    pub fn record_pull_state(&mut self, repo: &str, number: u64, state: PullState) {
        let key = (repo.to_ascii_lowercase(), number);
        if matches!(self.pulls.get(&key), Some(Entry::Ready(existing)) if *existing == state) {
            return;
        }
        self.pulls.insert(key, Entry::Ready(state));
        self.version += 1;
    }

    pub fn request_pull(&mut self, exec: &Exec, work: &Work, on: Option<&str>, repo: &str, number: u64) -> bool {
        let key = (repo.to_ascii_lowercase(), number);
        if self.pulls.contains_key(&key) {
            return false;
        }
        if self.pulls.len() >= CAP {
            self.pulls.retain(|_, e| matches!(e, Entry::Loading(_)));
        }
        let num = number.to_string();
        let command = Command::new(on, None, &["sh", "-c", PULL_STATE, "pr-state", &key.0, &num]);
        let exec = exec.clone();
        let job = work.start(async move {
            let output = exec.run(command).await.ok()?;
            output.ok().then(|| parse_pull_state(&output.stdout)).flatten()
        });
        self.pulls.insert(key, Entry::Loading(job));
        true
    }

    pub fn issue_info(&self, repo: &str, number: u64) -> Option<&GitHubIssueInfo> {
        match self.issues.get(&(repo.to_ascii_lowercase(), number)) {
            Some(Entry::Ready(info)) => Some(info),
            _ => None,
        }
    }

    pub fn issue_state(&self, repo: &str, number: u64) -> Option<GitHubIssueState> {
        self.issue_info(repo, number).map(|info| info.state)
    }

    pub fn is_issue_known(&self, repo: &str, number: u64) -> bool {
        self.issues.contains_key(&(repo.to_ascii_lowercase(), number))
    }

    pub fn record_issue_info(&mut self, repo: &str, number: u64, info: GitHubIssueInfo) {
        let key = (repo.to_ascii_lowercase(), number);
        if matches!(self.issues.get(&key), Some(Entry::Ready(existing)) if *existing == info) {
            return;
        }
        self.issues.insert(key, Entry::Ready(info));
        self.version += 1;
    }

    pub fn request_issue(&mut self, exec: &Exec, work: &Work, on: Option<&str>, repo: &str, number: u64) -> bool {
        let key = (repo.to_ascii_lowercase(), number);
        if self.issues.contains_key(&key) {
            return false;
        }
        if self.issues.len() >= CAP {
            self.issues.retain(|_, e| matches!(e, Entry::Loading(_)));
        }
        let num = number.to_string();
        let command = Command::new(on, None, &["sh", "-c", ISSUE_INFO, "gh-issue", &key.0, &num]);
        let exec = exec.clone();
        let job = work.start(async move {
            let output = exec.run(command).await.ok()?;
            output.ok().then(|| parse_issue_info(&output.stdout)).flatten()
        });
        self.issues.insert(key, Entry::Loading(job));
        true
    }
}

/// Parses a GitHub REST pull request JSON object into [`PullState`].
pub fn parse_pull_state(bytes: &[u8]) -> Option<PullState> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    if value["merged"].as_bool() == Some(true) || value["merged_at"].as_str().is_some_and(|s| !s.is_empty()) {
        return Some(PullState::Merged);
    }
    if value["draft"].as_bool() == Some(true) {
        return Some(PullState::Draft);
    }
    match value["state"].as_str()? {
        s if s.eq_ignore_ascii_case("closed") => Some(PullState::Closed),
        s if s.eq_ignore_ascii_case("open") => Some(PullState::Open),
        _ => None,
    }
}

/// Parses a GitHub REST issue JSON object into [`GitHubIssueInfo`].
pub fn parse_issue_info(bytes: &[u8]) -> Option<GitHubIssueInfo> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    let title = value["title"].as_str()?.to_owned();
    let state = match value["state"].as_str()? {
        s if s.eq_ignore_ascii_case("closed") => GitHubIssueState::Closed,
        s if s.eq_ignore_ascii_case("open") => GitHubIssueState::Open,
        _ => return None,
    };
    let body = value["body"]
        .as_str()
        .unwrap_or_default()
        .lines()
        .take(5)
        .collect::<Vec<_>>()
        .join("\n");
    let comments = value["comments"].as_u64().unwrap_or(0);
    Some(GitHubIssueInfo {
        title,
        state,
        body,
        comments,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_pull_states_and_issue_info() {
        assert_eq!(
            parse_pull_state(br#"{"state":"open","draft":false,"merged":false}"#),
            Some(PullState::Open)
        );
        assert_eq!(
            parse_pull_state(br#"{"state":"open","draft":true,"merged":false}"#),
            Some(PullState::Draft)
        );
        assert_eq!(
            parse_pull_state(br#"{"state":"closed","draft":false,"merged":true}"#),
            Some(PullState::Merged)
        );
        assert_eq!(
            parse_pull_state(br#"{"state":"closed","draft":false,"merged":false}"#),
            Some(PullState::Closed)
        );
        let issue = parse_issue_info(
            br#"{"title":"Retry never gives up","state":"open","body":"Line 1\nLine 2","comments":2}"#,
        )
        .expect("issue info");
        assert_eq!(issue.title, "Retry never gives up");
        assert_eq!(issue.state, GitHubIssueState::Open);
        assert_eq!(issue.comments, 2);
        assert_eq!(issue.body, "Line 1\nLine 2");
    }
}
