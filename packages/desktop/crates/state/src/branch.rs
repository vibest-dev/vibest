//! branch.ts: the branch of the shown folder in words.

use serde::{Deserialize, Serialize};

use crate::changes::ChangedFile;
use crate::worktrees::trimmed;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkStatus {
    /// None for a commit without a branch.
    pub branch: Option<String>,
    pub head: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChangeTotals {
    pub files: usize,
    pub add: u64,
    pub del: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct WorkContext {
    #[serde(flatten)]
    pub status: WorkStatus,
    #[serde(flatten)]
    pub totals: ChangeTotals,
    /// The branch the commits are compared with.
    pub base: Option<String>,
    pub commits: usize,
    /// Whether the repository has a remote to push to.
    pub remote: bool,
}

/// The branch lines of `git status --porcelain=v2 --branch`.
pub fn parse_status(porcelain: &str) -> WorkStatus {
    let header = |name: &str| {
        porcelain
            .lines()
            .find_map(|line| line.strip_prefix("# branch.")?.strip_prefix(name)?.strip_prefix(' '))
    };
    let mut apart = header("ab")
        .unwrap_or("")
        .split(' ')
        .map(|count| count.trim_start_matches(['+', '-']).parse().unwrap_or(0));
    let head = header("oid").unwrap_or("");
    WorkStatus {
        branch: header("head").filter(|head| *head != "(detached)").map(String::from),
        head: head.get(..7).unwrap_or(head).into(),
        upstream: header("upstream").map(String::from),
        ahead: apart.next().unwrap_or(0),
        behind: apart.next().unwrap_or(0),
    }
}

pub fn change_totals(files: &[ChangedFile]) -> ChangeTotals {
    ChangeTotals {
        files: files.len(),
        add: files.iter().map(|file| file.stat.add).sum(),
        del: files.iter().map(|file| file.stat.del).sum(),
    }
}

/// The folder of the project by its last part, another one by its last two.
pub fn short_folder(directory: &str, root: &str) -> String {
    let directory = trimmed(directory);
    let shown = if directory == trimmed(root) { 1 } else { 2 };
    let parts: Vec<&str> = directory.split('/').collect();
    parts[parts.len().saturating_sub(shown)..].join("/")
}

pub fn changes_label(files: usize) -> String {
    match files {
        0 => "No changes".into(),
        1 => "1 file changed".into(),
        _ => format!("{files} files changed"),
    }
}

pub fn branch_label(status: &WorkStatus) -> String {
    match &status.branch {
        Some(branch) => branch.clone(),
        None => format!("commit {}", status.head),
    }
}

/// The one thing to say beside a branch: `2 ahead · 1 behind`, `not pushed yet`, `3 ahead` of its base, or `synced`.
pub fn sync_label(work: &WorkContext) -> String {
    let status = &work.status;
    let apart: Vec<String> = [(status.ahead, "ahead"), (status.behind, "behind")]
        .into_iter()
        .filter(|(count, _)| *count > 0)
        .map(|(count, word)| format!("{count} {word}"))
        .collect();
    if !apart.is_empty() {
        apart.join(" · ")
    } else if status.upstream.is_none() && status.branch.is_some() && work.remote && work.commits > 0 {
        "not pushed yet".into()
    } else if work.base.is_some() && work.commits > 0 {
        format!("{} ahead", work.commits)
    } else if status.upstream.is_some() {
        "synced".into()
    } else {
        String::new()
    }
}
