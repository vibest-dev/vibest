//! changes.ts and changed-files.ts: the branches, changed files and diff lines of the Changes page.

use std::collections::{HashMap, HashSet};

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

/// The lines of a file git does not know, from `git diff --no-index --numstat`.
pub fn new_file_stat(numstat: &str) -> LineStat {
    let mut fields = numstat.split('\t');
    stat_of(fields.next().unwrap_or(""), fields.next().unwrap_or(""))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Untracked {
    pub path: String,
    pub stat: LineStat,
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
            key: format!("{}#{branch}", list.path),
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

/// What the page reads. It is read again when the key changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Target {
    pub key: String,
    pub place: Place,
    pub picked: Option<String>,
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
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum DiffKind {
    #[serde(rename = "@")]
    Hunk,
    #[serde(rename = "+")]
    Added,
    #[serde(rename = "-")]
    Removed,
    #[serde(rename = " ")]
    Same,
    /// Not a line of the file.
    #[serde(rename = "")]
    Note,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DiffRow {
    pub kind: DiffKind,
    /// The number of the line in the old file.
    pub before: Option<u32>,
    /// The number of the line in the new file.
    pub after: Option<u32>,
    pub text: String,
}

const TAB: usize = 4;

fn untab(text: &str) -> String {
    let mut out = String::new();
    let mut column = 0;
    for c in text.chars() {
        let width = if c == '\t' { TAB - column % TAB } else { 1 };
        if c == '\t' {
            out.extend(std::iter::repeat_n(' ', width));
        } else {
            out.push(c);
        }
        column += width;
    }
    out
}

/// The first old and the first new line of `@@ -10,2 +10,2 @@`.
fn hunk_start(line: &str) -> Option<(u32, u32)> {
    let mut ranges = line.strip_prefix("@@ -")?.split(' ');
    let first = |range: &str| range.split(',').next()?.parse().ok();
    Some((first(ranges.next()?)?, first(ranges.next()?.strip_prefix('+')?)?))
}

/// The lines of a diff with their numbers in the old and in the new file.
pub fn diff_rows(lines: &[impl AsRef<str>]) -> Vec<DiffRow> {
    let (mut old, mut new) = (0, 0);
    let next = |line: &mut u32| {
        *line += 1;
        Some(*line - 1)
    };
    let row = |line: &str| {
        let (kind, before, after) = if let Some(start) = hunk_start(line) {
            (old, new) = start;
            (DiffKind::Hunk, None, None)
        } else if line.starts_with('-') {
            (DiffKind::Removed, next(&mut old), None)
        } else if line.starts_with('+') {
            (DiffKind::Added, None, next(&mut new))
        } else if line.starts_with(' ') {
            (DiffKind::Same, next(&mut old), next(&mut new))
        } else {
            (DiffKind::Note, None, None)
        };
        let text = match kind {
            DiffKind::Hunk | DiffKind::Note => line.into(),
            // An empty line keeps its height.
            _ if line.len() == 1 => " ".into(),
            _ => untab(&line[1..]),
        };
        DiffRow {
            kind,
            before,
            after,
            text,
        }
    };
    lines.iter().map(AsRef::as_ref).map(row).collect()
}

/// The lines of `git diff` from the first hunk on.
pub fn hunk_lines(diff: &str, binary: bool) -> Vec<&str> {
    let lines: Vec<&str> = diff.lines().skip_while(|line| !line.starts_with("@@")).collect();
    if !lines.is_empty() {
        lines
    } else if binary {
        vec!["Binary file changed"]
    } else {
        vec!["No text diff available"]
    }
}

/// A new file as added lines; None for one that could not be read.
pub fn new_file_lines(text: Option<&str>) -> Vec<String> {
    let Some(text) = text else {
        return vec!["Cannot preview this file (binary, too large, or unreadable)".into()];
    };
    if text.contains('\0') {
        return vec!["Binary file · no text diff".into()];
    }
    std::iter::once(format!("@@ -0,0 +1,{} @@", text.lines().count()))
        .chain(text.lines().map(|line| format!("+{line}")))
        .collect()
}

const MAX_LINES: usize = 1500;
const MAX_LINE: usize = 4000;

/// The lines without what is too long to show.
pub fn shown_lines(lines: &[impl AsRef<str>]) -> Vec<String> {
    let cut = |line: &str| match line.char_indices().nth(MAX_LINE) {
        Some((end, _)) => format!("{}…", &line[..end]),
        None => line.into(),
    };
    let mut shown: Vec<String> = lines.iter().take(MAX_LINES).map(|line| cut(line.as_ref())).collect();
    if lines.len() > MAX_LINES {
        shown.push(format!("… {} more lines", lines.len() - MAX_LINES));
    }
    shown
}
