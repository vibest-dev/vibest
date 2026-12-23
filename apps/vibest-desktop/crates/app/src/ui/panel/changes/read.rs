//! What git says about the branch the Changes page shows.

use std::collections::HashMap;

use vibest_state::changes::{
    BranchOption, ChangedFile, Commits, FileGroup, FileStatus, GroupKind, RepositoryBranches, Selection, Target,
    changed_files, file_groups, repository_options, shown_branch, untracked_files,
};
use vibest_state::git_refs::{BASE_REFS, compare_base};
use vibest_state::worktrees::{Repository, parse_worktrees};

use crate::exec::{Command, Exec};

/// The files git does not know, each with its lines. Git ends with 1 for every file that is not empty.
const UNTRACKED: &str = "git ls-files --others --exclude-standard -z |
  xargs -0 -n 1 git -c core.quotepath=false diff --no-index --numstat -- /dev/null 2>/dev/null; true";

/// What each file is now: its hash in the worktree, or on the branch when there is one.
const VERSIONS: &str = r#"branch=$1; shift; for file do
  if [ "$branch" ]; then git rev-parse -q --verify "$branch:$file"; else git hash-object -- "$file"; fi 2>/dev/null ||
    echo gone
done"#;

#[derive(Clone, Debug)]
pub struct Read {
    pub lists: Vec<RepositoryBranches>,
    pub branch: BranchOption,
    pub on: Option<String>,
    /// The branch its commits are compared with; None without a main branch.
    pub base: Option<String>,
    pub groups: Vec<FileGroup>,
    /// The first and the last commit of the commits group.
    range: Option<[String; 2]>,
}

/// Git in one folder.
pub struct Git<'a> {
    pub exec: &'a Exec,
    pub on: Option<&'a str>,
    pub folder: &'a str,
}

impl Git<'_> {
    pub async fn ask(&self, args: &[&str]) -> Result<String, String> {
        self.exec.git(self.on, self.folder, args).await
    }

    /// The files that differ from `against`, with their lines; `untracked` adds the ones git does not know.
    pub async fn changed(&self, against: &[&str], untracked: bool) -> Result<Vec<ChangedFile>, String> {
        let names = [&["diff"][..], against, &["--name-status", "-z", "--no-renames", "--"]].concat();
        let lines = [&["diff"][..], against, &["--numstat", "-z", "--no-renames", "--"]].concat();
        let fresh = async {
            if !untracked {
                return Ok::<_, String>(String::new());
            }
            let list = Command::new(self.on, Some(self.folder), &["sh", "-c", UNTRACKED]);
            Ok(self.exec.run(list).await?.text())
        };
        let (names, lines, fresh) = tokio::try_join!(self.ask(&names), self.ask(&lines), fresh)?;
        Ok(changed_files(&names, &lines, &untracked_files(&fresh)))
    }

    /// The branch that commits are compared with; None without a main branch.
    pub async fn base(&self) -> Result<Option<String>, String> {
        let format = "--format=%(refname)%09%(symref)";
        let refs = self.ask(&[&["for-each-ref", format][..], &BASE_REFS].concat()).await?;
        Ok(compare_base(&refs).map(String::from))
    }

    /// Where the branch left its base, and how many commits it has since then; None without any.
    pub async fn commits(&self, base: &str, tip: &str) -> Result<Option<(String, usize)>, String> {
        let Ok(from) = self.ask(&["merge-base", base, tip]).await else {
            return Ok(None);
        };
        let from = from.trim().to_string();
        let count = self
            .ask(&["rev-list", "--count", &format!("{from}..{tip}"), "--"])
            .await?;
        let count = count.trim().parse().unwrap_or(0);
        Ok((count > 0).then_some((from, count)))
    }
}

pub async fn read(exec: &Exec, target: &Target) -> Result<Read, String> {
    let place = &target.place;
    let on = place.on.as_deref();
    let mut lists = vec![];
    for repository in &place.repositories {
        lists.push(branches(exec, on, repository).await?);
    }
    let options: Vec<_> = lists.iter().flat_map(|list| repository_options(list, &[])).collect();
    let branch = shown_branch(&options, Some(&place.wanted), target.picked.as_deref())
        .ok_or("The project has no repository")?
        .clone();
    let git = Git {
        exec,
        on,
        folder: &branch.path,
    };
    let base = git.base().await?;
    let tip = branch.reference.as_deref().unwrap_or("HEAD");
    let commits = match &base {
        Some(base) => git.commits(base, tip).await?,
        None => None,
    };
    let range = commits.as_ref().map(|(from, _)| [from.clone(), tip.to_string()]);
    // A branch without a worktree has commits only.
    let working = branch.reference.is_none();
    let (staged, unstaged, committed) = tokio::try_join!(
        async {
            match working {
                true => git.changed(&["--cached"], false).await,
                false => Ok(vec![]),
            }
        },
        async {
            match working {
                true => git.changed(&[], true).await,
                false => Ok(vec![]),
            }
        },
        async {
            match &range {
                Some([from, tip]) => git.changed(&[from, tip], false).await,
                None => Ok(vec![]),
            }
        },
    )?;
    let commits = commits.zip(base.clone()).map(|((_, count), base)| Commits {
        count,
        base,
        files: committed,
    });
    Ok(Read {
        groups: file_groups(staged, unstaged, commits),
        lists,
        on: place.on.clone(),
        base,
        range,
        branch,
    })
}

async fn branches(exec: &Exec, on: Option<&str>, repository: &Repository) -> Result<RepositoryBranches, String> {
    let git = Git {
        exec,
        on,
        folder: &repository.path,
    };
    let (worktrees, heads) = tokio::try_join!(
        git.ask(&["worktree", "list", "--porcelain"]),
        git.ask(&["for-each-ref", "--format=%(refname:short)", "refs/heads"]),
    )?;
    Ok(RepositoryBranches {
        path: repository.path.clone(),
        label: repository.label.clone(),
        worktrees: parse_worktrees(&worktrees),
        branches: heads.lines().map(String::from).collect(),
    })
}

impl Read {
    /// The same for a worktree or a branch at every read, on whichever machine it is.
    pub fn key(&self) -> String {
        format!("{}:{}", self.on.as_deref().unwrap_or_default(), self.branch.key)
    }

    /// What tells whether these files changed since the last time.
    pub async fn versions(&self, exec: &Exec, files: Vec<String>) -> Result<HashMap<String, String>, String> {
        if files.is_empty() {
            return Ok(HashMap::new());
        }
        let branch = self.branch.reference.as_deref().unwrap_or_default();
        let mut argv = vec!["sh", "-c", VERSIONS, "sh", branch];
        argv.extend(files.iter().map(String::as_str));
        let command = Command::new(self.on.as_deref(), Some(&self.branch.path), &argv);
        let versions = exec.run(command).await?.text();
        Ok(files.into_iter().zip(versions.lines().map(String::from)).collect())
    }

    pub fn file(&self, selection: &Selection) -> Option<&ChangedFile> {
        let group = self.groups.iter().find(|group| group.kind == selection.group)?;
        group.files.iter().find(|file| file.path == selection.path)
    }

    /// The patch of one file.
    pub async fn patch(&self, exec: &Exec, selection: &Selection) -> Result<String, String> {
        let Some(file) = self.file(selection) else {
            return Ok(String::new());
        };
        let plain = ["--no-ext-diff", "--no-textconv", "--no-color"];
        if file.fresh {
            let new = ["git", "diff", "--no-index"];
            let argv = [&new[..], &plain, &["--", "/dev/null", &file.path]].concat();
            let command = Command::new(self.on.as_deref(), Some(&self.branch.path), &argv);
            return Ok(exec.run(command).await?.text());
        }
        let against: Vec<&str> = match (selection.group, &self.range) {
            // Both sides of a conflict, as they are in the file.
            _ if file.status == FileStatus::Conflicted => vec!["HEAD"],
            (GroupKind::Staged, _) => vec!["--cached"],
            (GroupKind::Commits, Some([from, tip])) => vec![from, tip],
            (GroupKind::Unstaged | GroupKind::Commits, _) => vec![],
        };
        let args = [&["diff"][..], &against, &plain, &["--no-renames", "--", &file.path]].concat();
        exec.git(self.on.as_deref(), &self.branch.path, &args).await
    }
}
