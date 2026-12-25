//! From apps/vibest-desktop/crates/app/src/ui/panel/changes/read.rs at c1ba40413.
//!
//! What git says about the branch the Changes page shows.

use std::collections::{BTreeMap, HashMap, HashSet};

use vibest_state::changes::{
    BranchOption, ChangedFile, Commits, FileGroup, FileStatus, GroupKind, RepositoryBranches, Selection, Target,
    branch_key, changed_files, file_groups, repository_options, shown_branch, terminal_branch, untracked_files,
    worktree_of,
};
use vibest_state::git_refs::{BASE_REFS, compare_base};
use vibest_state::panel_tabs::file_name;
use vibest_state::worktrees::{Repository, Worktree, parse_worktrees};

use crate::exec::{Command, Exec};

pub const NO_REPOSITORY: &str = "Not a git checkout";

/// The files git does not know, the first 500 with their lines: git starts anew for each. It ends with 1 for every file
/// that is not empty.
const UNTRACKED: &str = "new() { git ls-files --others --exclude-standard -z | tr '\\0' '\\n'; }
  new | head -n 500 | tr '\\n' '\\0' |
    xargs -0 -n 1 git -c core.quotepath=false diff --no-index --numstat -- /dev/null 2>/dev/null
  new | sed -n '501,$s|^|0\t0\t/dev/null => |p'; true";

/// The patches of files git does not know. The first argument is how git shows a patch.
const FRESH: &str =
    r#"how=$1; shift; for file do git -c core.quotepath=false diff --no-index $how -- /dev/null "$file"; done; true"#;

/// Stands for what a file that git does not know is compared with.
const NEW: &str = "/dev/null";

/// How git shows a patch, whatever the person has set: with the whole hashes of both sides, which tell its version.
const PATCH: &str = "--no-ext-diff --no-textconv --no-color --full-index --src-prefix=a/ --dst-prefix=b/";

#[derive(Clone, Debug)]
pub struct Read {
    pub lists: Vec<RepositoryBranches>,
    pub branch: BranchOption,
    pub on: Option<String>,
    /// The branch its commits are compared with; None without a main branch.
    pub base: Option<String>,
    pub groups: Vec<FileGroup>,
    /// Its folder has commits that no remote has.
    pub is_unpushed: bool,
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
    let picked = target.picked.as_deref();
    let branch = if target.terminal {
        let root = worktree_at(exec, on, &place.wanted).await;
        if let Ok(root) = &root
            && !options_of(&lists).iter().any(|option| option.key == *root)
        {
            lists.push(repository_at(exec, on, root).await?);
        }
        let shown = terminal_branch(&options_of(&lists), place, root.as_deref().ok(), picked).cloned();
        shown.ok_or_else(|| root.err().unwrap_or_default())?
    } else {
        let options = options_of(&lists);
        // A session may be in any folder of a worktree.
        let worktree = worktree_of(&options, &place.wanted);
        let wanted = worktree.as_deref().unwrap_or(&place.wanted);
        let shown = shown_branch(&options, Some(wanted), picked).cloned();
        shown.ok_or("The project has no repository")?
    };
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
    let (staged, unstaged, committed, is_unpushed) = tokio::try_join!(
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
        async {
            if !working || range.is_none() {
                return Ok(false);
            }
            let count = git.ask(&["rev-list", "--count", "HEAD", "--not", "--remotes"]).await?;
            Ok(count.trim() != "0")
        },
    )?;
    let commits = commits.zip(base.clone()).map(|((_, count), base)| Commits {
        count,
        base,
        files: committed,
    });
    Ok(Read {
        groups: file_groups(staged, unstaged, commits),
        is_unpushed,
        lists,
        on: place.on.clone(),
        base,
        range,
        branch,
    })
}

fn options_of(lists: &[RepositoryBranches]) -> Vec<BranchOption> {
    lists.iter().flat_map(|list| repository_options(list, &[])).collect()
}

/// What git refused, in the words of the window for a folder without a repository.
pub(crate) fn refused(problem: String) -> String {
    match problem.contains("not a git repository") {
        true => NO_REPOSITORY.into(),
        false => problem,
    }
}

/// The worktree a folder is in, or why there is none.
async fn worktree_at(exec: &Exec, on: Option<&str>, folder: &str) -> Result<String, String> {
    let top = exec.git(on, folder, &["rev-parse", "--show-toplevel"]).await;
    top.map(|top| top.trim_end_matches('\n').to_string()).map_err(refused)
}

/// The repository of a worktree that the project does not have.
async fn repository_at(exec: &Exec, on: Option<&str>, worktree: &str) -> Result<RepositoryBranches, String> {
    let repository = Repository {
        path: worktree.into(),
        label: Some(file_name(worktree).into()),
    };
    let mut list = branches(exec, on, &repository).await?;
    // Git names the worktree of a submodule by its git folder.
    if !list.worktrees.iter().any(|tree| tree.path == worktree)
        && let Some(main) = list.worktrees.first_mut()
    {
        main.path = worktree.into();
    }
    Ok(list)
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
    pub fn options(&self) -> Vec<BranchOption> {
        options_of(&self.lists)
    }

    /// The same for a branch at every read, on whichever machine it is and wherever it is checked out; for a commit
    /// without a branch, the same for its folder.
    pub fn key(&self) -> String {
        let checked_out = self
            .worktree()
            .and_then(|(list, tree)| Some(branch_key(&list.path, tree.branch.as_ref()?)));
        let branch = checked_out.unwrap_or_else(|| self.branch.key.clone());
        format!("{}:{branch}", self.on.as_deref().unwrap_or_default())
    }

    /// The worktree that is shown, and its repository; None for a branch without one.
    pub fn worktree(&self) -> Option<(&RepositoryBranches, &Worktree)> {
        self.lists.iter().find_map(|list| {
            let tree = list.worktrees.iter().find(|tree| tree.path == self.branch.key)?;
            Some((list, tree))
        })
    }

    pub fn file(&self, selection: &Selection) -> Option<&ChangedFile> {
        let group = self.groups.iter().find(|group| group.kind == selection.group)?;
        group.files.iter().find(|file| file.path == selection.path)
    }

    /// The patches of these files, each asked for with the others of its group. Empty for a file that is not changed.
    pub async fn patches(&self, exec: &Exec, files: HashSet<Selection>) -> Result<HashMap<Selection, String>, String> {
        let mut asked: BTreeMap<Vec<&str>, Vec<&Selection>> = BTreeMap::new();
        for selection in &files {
            if let Some(file) = self.file(selection) {
                asked.entry(self.against(selection, file)).or_default().push(selection);
            }
        }
        let mut patches: HashMap<Selection, String> = HashMap::new();
        for (against, files) in asked {
            let paths = files.iter().map(|file| file.path.as_str());
            let text = if against == [NEW] {
                let argv: Vec<&str> = ["sh", "-c", FRESH, "sh", PATCH].into_iter().chain(paths).collect();
                let command = Command::new(self.on.as_deref(), Some(&self.branch.path), &argv);
                exec.run(command).await?.text()
            } else {
                let mut args = vec!["-c", "core.quotepath=false", "diff"];
                args.extend(against);
                args.extend(PATCH.split(' ').chain(["--no-renames", "--"]).chain(paths));
                exec.git(self.on.as_deref(), &self.branch.path, &args).await?
            };
            for patch in split_patches(&text) {
                let is = |file: &&&Selection| patch.starts_with(&format!("diff --git a/{0} b/{0}\n", file.path));
                if let Some(file) = files.iter().find(is) {
                    patches.insert((*file).clone(), patch.into());
                }
            }
        }
        for file in files {
            patches.entry(file).or_default();
        }
        Ok(patches)
    }

    /// The whole of a file that its diff ends with, for the lines between the changes.
    pub async fn text(&self, exec: &Exec, selection: &Selection) -> Result<String, String> {
        let file = self.file(selection).ok_or("It is not changed any more")?;
        let (on, folder, path) = (self.on.as_deref(), self.branch.path.as_str(), file.path.as_str());
        let kept = match self.against(selection, file)[..] {
            ["--cached"] => format!(":{path}"),
            [_, tip] => format!("{tip}:{path}"),
            _ => {
                let read = exec.run(Command::new(on, Some(folder), &["cat", "--", path])).await?;
                return if read.ok() { Ok(read.text()) } else { Err(read.stderr) };
            }
        };
        exec.git(on, folder, &["cat-file", "blob", &kept]).await
    }

    /// What git compares a file with.
    fn against(&self, selection: &Selection, file: &ChangedFile) -> Vec<&str> {
        match (selection.group, &self.range) {
            _ if file.fresh => vec![NEW],
            // Both sides of a conflict, as they are in the file.
            _ if file.status == FileStatus::Conflicted => vec!["HEAD"],
            (GroupKind::Staged, _) => vec!["--cached"],
            (GroupKind::Commits, Some([from, tip])) => vec![from, tip],
            (GroupKind::Unstaged | GroupKind::Commits, _) => vec![],
        }
    }
}

/// The patch of each file in what git wrote for several.
fn split_patches(text: &str) -> impl Iterator<Item = &str> {
    let starts = text.match_indices("diff --git ").map(|(at, _)| at);
    let mut starts: Vec<usize> = starts
        .filter(|at| *at == 0 || text.as_bytes()[at - 1] == b'\n')
        .collect();
    starts.push(text.len());
    let pairs: Vec<(usize, usize)> = starts.windows(2).map(|pair| (pair[0], pair[1])).collect();
    pairs.into_iter().map(|(start, end)| &text[start..end])
}
