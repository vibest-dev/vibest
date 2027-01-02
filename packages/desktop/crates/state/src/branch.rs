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

/// `↑2 ↓1 · 3 ahead of main`.
pub fn sync_label(work: &WorkContext) -> String {
    let status = &work.status;
    let arrows: Vec<String> = [('↑', status.ahead), ('↓', status.behind)]
        .into_iter()
        .filter(|(_, count)| *count > 0)
        .map(|(arrow, count)| format!("{arrow}{count}"))
        .collect();
    let upstream = match (&status.upstream, &status.branch) {
        (Some(_), _) if arrows.is_empty() => Some("synced".into()),
        (Some(_), _) => Some(arrows.join(" ")),
        (None, Some(_)) if work.remote && work.commits > 0 => Some("not pushed yet".into()),
        (None, _) => None,
    };
    let base = work.base.as_ref().filter(|_| work.commits > 0);
    let base = base.map(|base| format!("{} ahead of {base}", work.commits));
    upstream.into_iter().chain(base).collect::<Vec<String>>().join(" · ")
}
