//! changes.ts and changed-files.ts: the branches, changed files and diff lines of the Changes page.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::model::locale_compare;
use crate::worktrees::{OwnerSession, Place, Worktree, owns_worktree, trimmed};

/// The state of a file, the most urgent last.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum FileStatus {
    #[serde(rename = "A")]
    Added,
    #[serde(rename = "M")]
    Modified,
    #[serde(rename = "D")]
    Deleted,
    #[serde(rename = "U")]
    Conflicted,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LineStat {
    pub add: u64,
    pub del: u64,
    pub binary: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChangedFile {
    pub path: String,
    pub status: FileStatus,
    #[serde(flatten)]
    pub stat: LineStat,
    /// Git does not know the file yet.
    pub fresh: bool,
}

fn stat_of(add: &str, del: &str) -> LineStat {
    LineStat {
        add: add.parse().unwrap_or(0),
        del: del.parse().unwrap_or(0),
        binary: add == "-",
    }
}

/// A file git does not know.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Untracked {
    pub path: String,
    pub stat: LineStat,
}

/// The files of `git diff --no-index --numstat -- /dev/null <file>`, one line for each.
pub fn untracked_files(listing: &str) -> Vec<Untracked> {
    let file = |line: &str| {
        let mut fields = line.splitn(3, '\t');
        let stat = stat_of(fields.next()?, fields.next()?);
        let path = fields.next()?.strip_prefix("/dev/null => ")?.into();
        Some(Untracked { path, stat })
    };
    listing.lines().filter_map(file).collect()
}

/// One list from `git diff -z --name-status`, `git diff -z --numstat` and the files git does not know.
pub fn changed_files(name_status: &str, numstat: &str, untracked: &[Untracked]) -> Vec<ChangedFile> {
    let stats: HashMap<&str, LineStat> = numstat
        .split('\0')
        .filter_map(|entry| {
            let mut fields = entry.splitn(3, '\t');
            let stat = stat_of(fields.next()?, fields.next()?);
            Some((fields.next()?, stat))
        })
        .collect();
    let fields: Vec<&str> = name_status.split('\0').collect();
    let (known, _) = fields.as_chunks::<2>();
    let mut files: Vec<ChangedFile> = known
        .iter()
        .map(|[letter, path]| ChangedFile {
            path: path.to_string(),
            status: match letter.chars().next() {
                Some('A') => FileStatus::Added,
                Some('D') => FileStatus::Deleted,
                Some('U') => FileStatus::Conflicted,
                _ => FileStatus::Modified,
            },
            stat: stats.get(path).copied().unwrap_or_default(),
            fresh: false,
        })
        .chain(untracked.iter().map(|file| ChangedFile {
            path: file.path.clone(),
            status: FileStatus::Added,
            stat: file.stat,
            fresh: true,
        }))
        .collect();
    files.sort_by(|a, b| locale_compare(&a.path, &b.path));
    files
}

/// A worktree, or a branch without one, that the page can show.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BranchOption {
    pub key: String,
    pub path: String,
    /// The branch, when it has no worktree.
    #[serde(rename = "ref")]
    pub reference: Option<String>,
    pub name: String,
    pub title: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RepositoryBranches {
    pub path: String,
    /// Its name, when the project has several repositories.
    pub label: Option<String>,
    pub worktrees: Vec<Worktree>,
    pub branches: Vec<String>,
}

fn worktree_option(worktree: &Worktree, owners: &[OwnerSession], label: Option<&str>) -> BranchOption {
    let path = &worktree.path;
    let branch = match &worktree.branch {
        Some(branch) => branch.clone(),
        None => format!("detached {}", worktree.head.get(..7).unwrap_or(&worktree.head)),
    };
    let owner = owners
        .iter()
        .find(|owner| owns_worktree(&owner.directory, path))
        .map(|owner| owner.title.clone())
        .filter(|title| !title.is_empty());
    let folder = || {
        let mut parts = trimmed(path).rsplit('/');
        let leaf = parts.next().unwrap_or(path);
        match parts.next() {
            Some(parent) if Some(leaf) == label => format!("{parent}/{leaf}"),
            _ => leaf.into(),
        }
    };
    BranchOption {
        key: path.clone(),
        path: path.clone(),
        reference: None,
        name: named(label, &branch),
        title: owner.or_else(|| worktree.branch.is_none().then(folder)),
    }
}

/// A branch of a repository, wherever it is checked out.
pub fn branch_key(repository: &str, branch: &str) -> String {
    format!("{repository}#{branch}")
}

fn named(repository: Option<&str>, branch: &str) -> String {
    repository.map_or(branch.into(), |repository| format!("{repository} · {branch}"))
}

/// The worktrees, each with the session that works in it, then the branches without one.
pub fn repository_options(list: &RepositoryBranches, owners: &[OwnerSession]) -> Vec<BranchOption> {
    let label = list.label.as_deref();
    let checked_out: HashSet<&str> = list.worktrees.iter().filter_map(|w| w.branch.as_deref()).collect();
    let branches = list
        .branches
        .iter()
        .filter(|branch| !checked_out.contains(branch.as_str()))
        .map(|branch| BranchOption {
            key: branch_key(&list.path, branch),
            path: list.path.clone(),
            reference: Some(branch.clone()),
            name: named(label, branch),
            title: None,
        });
    list.worktrees
        .iter()
        .map(|worktree| worktree_option(worktree, owners, label))
        .chain(branches)
        .collect()
}

/// The worktree a folder is in; the innermost, as one may be in another.
pub fn worktree_of(options: &[BranchOption], folder: &str) -> Option<String> {
    let holds = |option: &&BranchOption| Path::new(folder).starts_with(&option.path);
    let held = options.iter().filter(holds);
    Some(held.max_by_key(|option| option.path.len())?.path.clone())
}

/// The option the person picked, else the worktree of the folder `wanted`, else the first.
pub fn shown_branch<'a>(
    options: &'a [BranchOption],
    wanted: Option<&str>,
    picked: Option<&str>,
) -> Option<&'a BranchOption> {
    options
        .iter()
        .find(|option| Some(option.key.as_str()) == picked)
        .or_else(|| {
            options
                .iter()
                .find(|option| wanted.is_some_and(|wanted| owns_worktree(wanted, &option.path)))
        })
        .or(options.first())
}

/// The option the person picked, else the worktree a terminal is in. Outside of every repository there is none, but for a
/// terminal in the folder that holds the repositories of the project.
pub fn terminal_branch<'a>(
    options: &'a [BranchOption],
    place: &Place,
    worktree: Option<&str>,
    picked: Option<&str>,
) -> Option<&'a BranchOption> {
    let at = |key: Option<&str>| options.iter().find(|option| Some(option.key.as_str()) == key);
    let holds = |option: &&BranchOption| owns_worktree(&place.wanted, &option.path);
    at(picked).or_else(|| match worktree {
        Some(_) => at(worktree),
        None if place.repositories.len() > 1 => options.iter().find(holds),
        None => None,
    })
}

/// What the page reads. It is read again when the key changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Target {
    pub key: String,
    pub place: Place,
    pub picked: Option<String>,
    /// It is where a terminal is, which may be in a repository that the project does not have.
    #[serde(skip)]
    pub terminal: bool,
}

/// A branch picked for the project stays while the person looks at its other sessions. `picks` is by `Place.project`.
pub fn target_of(place: Place, picks: &HashMap<String, String>) -> Target {
    let picked = picks.get(&place.project).cloned();
    Target {
        key: match &picked {
            Some(picked) => json!(["picked", place.project, picked]).to_string(),
            None => place.key.clone(),
        },
        place,
        picked,
        terminal: false,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GroupKind {
    Staged,
    Unstaged,
    Commits,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileGroup {
    pub kind: GroupKind,
    pub title: String,
    pub files: Vec<ChangedFile>,
}

/// The commits of the branch that its base does not have.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Commits {
    pub count: usize,
    pub base: String,
    pub files: Vec<ChangedFile>,
}

pub fn file_groups(staged: Vec<ChangedFile>, unstaged: Vec<ChangedFile>, commits: Option<Commits>) -> Vec<FileGroup> {
    let group = |kind, title: String, files| FileGroup { kind, title, files };
    let mut groups = vec![
        group(GroupKind::Staged, "Staged".into(), staged),
        group(GroupKind::Unstaged, "Unstaged".into(), unstaged),
    ];
    groups.extend(commits.map(|commits| {
        let plural = if commits.count == 1 { "" } else { "s" };
        let title = format!("{} commit{plural} ahead of {}", commits.count, commits.base);
        group(GroupKind::Commits, title, commits.files)
    }));
    groups.retain(|group| !group.files.is_empty());
    groups
}

/// How many files go into a commit, and whether they are staged already: what is staged, or everything when nothing is.
pub fn files_to_commit(groups: &[FileGroup]) -> Option<(usize, bool)> {
    let count = |kind: GroupKind| {
        let group = groups.iter().find(|group| group.kind == kind);
        group.map_or(0, |group| group.files.len())
    };
    match (count(GroupKind::Staged), count(GroupKind::Unstaged)) {
        (0, 0) => None,
        (0, all) => Some((all, false)),
        (staged, _) => Some((staged, true)),
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Selection {
    pub group: GroupKind,
    pub path: String,
}

/// The selected file stays selected, also in the group it moved to; without its changes the first file is.
pub fn kept_selection(groups: &[FileGroup], previous: Option<&Selection>) -> Option<Selection> {
    let kept = previous.and_then(|previous| {
        let holds = |group: &&FileGroup| group.files.iter().any(|file| file.path == previous.path);
        let home = groups
            .iter()
            .find(|group| group.kind == previous.group && holds(group))
            .or_else(|| groups.iter().find(holds))?;
        Some((home.kind, &previous.path))
    });
    let (group, path) = kept.or_else(|| {
        let first = groups.first()?;
        Some((first.kind, &first.files.first()?.path))
    })?;
    Some(Selection {
        group,
        path: path.clone(),
    })
}

const MAX_LINES: usize = 1500;
const MAX_LINE: usize = 4000;

/// A patch without what is too long to show, and how many of its lines are left out.
pub fn shown_patch(patch: &str) -> (String, usize) {
    // What git writes above the first hunk is no line of the file.
    let above = patch.lines().take_while(|line| !line.starts_with("@@")).count();
    let mut shown = String::new();
    for line in patch.lines().take(above + MAX_LINES) {
        let end = line.char_indices().nth(MAX_LINE).map_or(line.len(), |(end, _)| end);
        shown.push_str(&line[..end]);
        shown.push('\n');
    }
    (shown, patch.lines().count().saturating_sub(above + MAX_LINES))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_patch_is_cut_and_says_how_much_is_left_out() {
        let head = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -0,0 +1,1509 @@\n";
        let (shown, more) = shown_patch(&format!("{head}{}", "+a\n".repeat(1509)));
        assert_eq!((shown.lines().count(), more), (1503, 10));
        assert_eq!(shown_patch(head), (head.to_string(), 0));
    }
}
