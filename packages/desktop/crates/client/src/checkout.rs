//! From apps/vibest-desktop/crates/app/src/ui/panel/overview.rs; changed: jobs that the window's tick takes.
//!
//! What git says of the folder the panel works in, and GitHub of its branch, for the Overview.

use std::collections::HashMap;
use std::time::Duration;

use vibest_state::branch::{WorkContext, change_totals, parse_status};
use vibest_state::finish::{BranchPull, base_name};
use vibest_state::panel_tabs::PanelTab;

use crate::changes::{Git, refused};
use crate::exec::Exec;
use crate::github::GitHub;
use crate::store::Store;
use crate::work::Job;

const REFRESH: Duration = Duration::from_secs(10);
/// How often GitHub is asked about the branch.
const PULL_REFRESH: Duration = Duration::from_secs(60);
/// How many folders keep their answer. With more, all are forgotten, and git is asked once more.
const FOLDERS: usize = 64;

/// A folder git is asked about, and its machine as herdr-core knows it. A project without a repository has none.
type Folder = (String, Option<String>);
type Answer = Result<WorkContext, String>;
type PullAnswer = Result<Option<BranchPull>, String>;

/// The branch of a folder, and its repository on GitHub.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Branch {
    folder: Folder,
    repository: String,
    name: String,
}

/// Asks git again every few seconds while the Overview is shown.
#[derive(Default)]
pub struct Checkout {
    /// None while the page is not shown.
    asked: Option<Folder>,
    reading: Option<Job<Answer>>,
    /// The last answers: a folder seen before has its numbers at once, while git is asked again.
    said: HashMap<Folder, Answer>,
    pull_asked: Option<Branch>,
    finding: Option<Job<PullAnswer>>,
    pulls: HashMap<Branch, BranchPull>,
}

fn folder(store: &Store) -> Option<Folder> {
    let place = store.work_place().filter(|_| store.has_repositories())?;
    Some((place.wanted, place.on))
}

fn wanted(store: &Store) -> Option<Folder> {
    folder(store).filter(|_| store.shows(PanelTab::Overview))
}

impl Checkout {
    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        self.asked != wanted(store)
            || self.reading.as_ref().is_some_and(Job::is_ready)
            || self.pull_asked != self.branch(store)
            || self.finding.as_ref().is_some_and(Job::is_ready)
    }

    pub fn poll(&mut self, store: &Store) {
        let wanted = wanted(store);
        if self.asked != wanted {
            self.reading = wanted.clone().map(|folder| ask(store, folder, Duration::ZERO));
            self.asked = wanted;
            // What failed may work by now.
            self.said.retain(|_, said| said.is_ok());
            if self.said.len() > FOLDERS {
                self.said.clear();
            }
        }
        let said = self.reading.as_mut().and_then(Job::take);
        if let Some((folder, said)) = self.asked.clone().zip(said) {
            self.reading = Some(ask(store, folder.clone(), REFRESH));
            self.said.insert(folder, said);
        }
        self.find_pull(store);
    }

    fn find_pull(&mut self, store: &Store) {
        let wanted = self.branch(store);
        if self.pull_asked != wanted {
            self.finding = wanted.clone().map(|branch| ask_pull(store, branch, Duration::ZERO));
            self.pull_asked = wanted;
            if self.pulls.len() > FOLDERS {
                self.pulls.clear();
            }
        }
        let found = self.finding.as_mut().and_then(Job::take);
        if let Some((branch, found)) = self.pull_asked.clone().zip(found) {
            self.finding = Some(ask_pull(store, branch.clone(), PULL_REFRESH));
            match found {
                Ok(Some(pull)) => {
                    self.pulls.insert(branch, pull);
                }
                Ok(None) => {
                    self.pulls.remove(&branch);
                }
                // What GitHub said before stays.
                Err(_) => {}
            }
        }
    }

    /// The branch on screen where it can have a pull request: not the one it is compared with.
    fn branch(&self, store: &Store) -> Option<Branch> {
        let folder = wanted(store)?;
        let work = self.said(store)?.as_ref().ok()?;
        let name = work.status.branch.clone()?;
        if work.base.as_deref().map(base_name) == Some(name.as_str()) {
            return None;
        }
        let repository = store.github_of(&store.work_place()?)?.to_string();
        Some(Branch {
            folder,
            repository,
            name,
        })
    }

    /// The newest pull request of the branch on screen, once GitHub told of it.
    pub fn pull(&self, store: &Store) -> Option<&BranchPull> {
        self.pulls.get(&self.branch(store)?)
    }

    /// What git said last of the folder the panel works in now; None until it did, and while its machine is away.
    pub fn said(&self, store: &Store) -> Option<&Answer> {
        let folder = folder(store).filter(|(_, on)| !store.is_away(on.as_deref()))?;
        self.said.get(&folder)
    }
}

fn ask(store: &Store, folder: Folder, wait: Duration) -> Job<Answer> {
    let exec = store.exec().clone();
    store.work().start(async move {
        tokio::time::sleep(wait).await;
        read(&exec, &folder).await
    })
}

fn ask_pull(store: &Store, branch: Branch, wait: Duration) -> Job<PullAnswer> {
    let exec = store.exec().clone();
    store.work().start(async move {
        tokio::time::sleep(wait).await;
        let (folder, on) = branch.folder;
        let github = GitHub {
            on,
            root: folder,
            repositories: vec![],
            owners: vec![],
        };
        github.branch_pull(&exec, &branch.repository, &branch.name).await
    })
}

async fn read(exec: &Exec, (folder, on): &Folder) -> Answer {
    let git = Git {
        exec,
        on: on.as_deref(),
        folder,
    };
    let (status, files, base, remotes) = tokio::join!(
        git.ask(&["status", "--porcelain=v2", "--branch"]),
        git.changed(&["HEAD"], true),
        git.base(),
        git.ask(&["remote"]),
    );
    let base = base.map_err(refused)?;
    let commits = match &base {
        Some(base) => git.commits(base, "HEAD").await?,
        None => None,
    };
    Ok(WorkContext {
        status: parse_status(&status?),
        // A repository without a commit has no HEAD to compare with.
        totals: change_totals(&files.unwrap_or_default()),
        base,
        commits: commits.map_or(0, |(_, count)| count),
        remote: !remotes?.trim().is_empty(),
    })
}
