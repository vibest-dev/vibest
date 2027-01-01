//! Lazy per-link GitHub pull request state and issue detail cache, queried via `gh api` only when a link becomes
//! visible or is hovered.

use serde_json::Value;
use vibest_kernel::Slot;
use vibest_state::github_links::GitHubIssueState;
use vibest_state::pulls::PullState;

use crate::exec::{Command, Exec};
use crate::favicons::{CacheEntry, LazyCache};
use crate::work::Work;

const PULL_STATE: &str = r#"gh api --hostname github.com "repos/$1/pulls/$2""#;
const ISSUE_INFO: &str = r#"gh api --hostname github.com "repos/$1/issues/$2""#;

/// Key identifying one GitHub pull request or issue lookup (lowercase `owner/name` + number).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum GitHubKey {
    Pull(String, u64),
    Issue(String, u64),
}

impl GitHubKey {
    pub fn pull(repo: &str, number: u64) -> Self {
        Self::Pull(repo.to_ascii_lowercase(), number)
    }

    pub fn issue(repo: &str, number: u64) -> Self {
        Self::Issue(repo.to_ascii_lowercase(), number)
    }
}

/// Summary of a GitHub issue for its inline link icon and hover still.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitHubIssueInfo {
    pub title: String,
    pub state: GitHubIssueState,
    pub body: String,
    pub comments: u64,
}

/// Hover-still view of an issue lookup in [`GITHUB_LINKS`].
pub enum GitHubIssueLookup<'a> {
    Loading,
    Ready(&'a GitHubIssueInfo),
    Missing,
}

enum GitHubValue {
    Pull(PullState),
    Issue(GitHubIssueInfo),
}

/// Shared cache of GitHub pull request states and issue details referenced in Markdown links.
pub static GITHUB_LINKS: Slot<GitHubLinks> = Slot::new();

#[derive(Default)]
pub struct GitHubLinks {
    cache: LazyCache<GitHubKey, GitHubValue>,
}

impl GitHubLinks {
    pub fn has_news(&self) -> bool {
        self.cache.has_news()
    }

    pub fn ready(&self) -> bool {
        self.cache.ready()
    }

    pub fn poll(&mut self) -> bool {
        self.cache.poll()
    }

    pub fn is_known(&self, key: &GitHubKey) -> bool {
        self.cache.is_known(key)
    }

    pub fn pull_state(&self, repo: &str, number: u64) -> Option<PullState> {
        match self.cache.get(&GitHubKey::pull(repo, number)) {
            Some(GitHubValue::Pull(state)) => Some(*state),
            _ => None,
        }
    }

    pub fn issue_state(&self, repo: &str, number: u64) -> Option<GitHubIssueState> {
        match self.cache.get(&GitHubKey::issue(repo, number)) {
            Some(GitHubValue::Issue(info)) => Some(info.state),
            _ => None,
        }
    }

    pub fn issue_lookup(&self, repo: &str, number: u64) -> Option<GitHubIssueLookup<'_>> {
        match self.cache.state(&GitHubKey::issue(repo, number))? {
            CacheEntry::Loading(_) => Some(GitHubIssueLookup::Loading),
            CacheEntry::Ready(GitHubValue::Issue(info)) => Some(GitHubIssueLookup::Ready(info)),
            CacheEntry::Ready(GitHubValue::Pull(_)) | CacheEntry::Missing => Some(GitHubIssueLookup::Missing),
        }
    }

    pub fn request(&mut self, exec: &Exec, work: &Work, on: Option<&str>, key: GitHubKey) -> bool {
        let (script, name, repo, number, is_pull) = match &key {
            GitHubKey::Pull(repo, num) => (PULL_STATE, "pr-state", repo.as_str(), *num, true),
            GitHubKey::Issue(repo, num) => (ISSUE_INFO, "gh-issue", repo.as_str(), *num, false),
        };
        let num = number.to_string();
        let command = Command::new(on, None, &["sh", "-c", script, name, repo, &num]);
        let exec = exec.clone();
        self.cache.start(key, move || {
            work.start(async move {
                let output = exec.run(command).await.ok()?;
                if !output.ok() {
                    return None;
                }
                if is_pull {
                    let value: Value = serde_json::from_slice(&output.stdout).ok()?;
                    parse_pull_state(&value).map(GitHubValue::Pull)
                } else {
                    parse_issue_info(&output.stdout).map(GitHubValue::Issue)
                }
            })
        })
    }
}

/// Converts a GitHub REST pull request JSON object into [`PullState`] (shared by inline icons and hover stills).
pub fn parse_pull_state(value: &Value) -> Option<PullState> {
    if value["merged"].as_bool() == Some(true) || value["merged_at"].as_str().is_some_and(|s| !s.is_empty()) {
        return Some(PullState::Merged);
    }
    match value["state"].as_str()? {
        s if s.eq_ignore_ascii_case("closed") => Some(PullState::Closed),
        s if s.eq_ignore_ascii_case("open") => Some(if value["draft"].as_bool() == Some(true) {
            PullState::Draft
        } else {
            PullState::Open
        }),
        _ => None,
    }
}

/// Parses a GitHub REST issue JSON object into [`GitHubIssueInfo`].
fn parse_issue_info(bytes: &[u8]) -> Option<GitHubIssueInfo> {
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
    use serde_json::json;

    use super::*;

    #[test]
    fn parses_pull_states_and_issue_info() {
        assert_eq!(
            parse_pull_state(&json!({"state":"open","draft":false,"merged":false})),
            Some(PullState::Open)
        );
        assert_eq!(
            parse_pull_state(&json!({"state":"open","draft":true,"merged":false})),
            Some(PullState::Draft)
        );
        assert_eq!(
            parse_pull_state(&json!({"state":"closed","draft":false,"merged":true})),
            Some(PullState::Merged)
        );
        assert_eq!(
            parse_pull_state(&json!({"state":"closed","draft":false,"merged":false})),
            Some(PullState::Closed)
        );
        assert_eq!(
            parse_pull_state(&json!({"state":"closed","draft":true,"merged":false})),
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
