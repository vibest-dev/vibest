//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/{mod,page}.rs at c1ba40413; changed: only
//! what asks GitHub and keeps its answers, as jobs that `poll` takes.
//!
//! What the PRs page is about: the pull requests of the project on GitHub, the open one, and what GitHub said of them. It
//! is asked once a minute while the page is on screen.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::OnceCell;
use vibest_state::finish::{Act, Errand, LOOKS, PullNext};
use vibest_state::identity::ProjectKey;
use vibest_state::model::Session;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::FilePull;
use vibest_state::pulls::{
    CONNECTIONS, Connection, Folds, Loaded, PullDetail, PullFilter, PullList, PullRow, PullState, github_pull,
    pull_agents,
};
use vibest_state::worktrees::Worktree;

use crate::github::{GitHub, PullNow};
use crate::store::Store;
use crate::work::Job;

const REFRESH: Duration = Duration::from_secs(60);
/// So soon GitHub knows whether a pull request can be merged.
const SOON: Duration = Duration::from_secs(3);

/// What was asked from GitHub, and why the last question had no answer.
pub struct Asked<T> {
    pub value: Option<T>,
    pub notice: String,
    /// When it was asked the last time.
    pub at: Option<Instant>,
}

impl<T> Default for Asked<T> {
    fn default() -> Self {
        Asked {
            value: None,
            notice: String::new(),
            at: None,
        }
    }
}

impl<T> Asked<T> {
    pub(crate) fn answered(&mut self, answer: Result<T, String>) {
        self.at = Some(Instant::now());
        match answer {
            Ok(value) => {
                self.value = Some(value);
                self.notice.clear();
            }
            Err(notice) => self.notice = notice,
        }
    }

    /// How long until it is asked again.
    pub(crate) fn rest(&self) -> Duration {
        self.at
            .map_or(Duration::ZERO, |at| REFRESH.saturating_sub(at.elapsed()))
    }
}

/// The list of one project.
#[derive(Default)]
pub struct ProjectPulls {
    pub list: Asked<PullList>,
    /// The words of its search, and what the filter menu chose.
    pub filter: PullFilter,
    pub folds: Folds,
}

impl ProjectPulls {
    pub fn search(&mut self, words: &str) {
        self.filter.query = words.into();
        self.folds.search.clear();
    }

    pub fn fold(&mut self, group: PullState) {
        let folds = &mut self.folds;
        let changed = match self.filter.query.trim().is_empty() {
            true => &mut folds.expanded,
            false => &mut folds.search,
        };
        toggle(changed, group);
    }
}

/// Takes the value out, or puts it in.
pub fn toggle<T: Hash + Eq>(set: &mut HashSet<T>, value: T) {
    if !set.remove(&value) {
        set.insert(value);
    }
}

/// A part of a pull request's page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Section {
    #[default]
    Description,
    Changes,
    Commits,
    Checks,
    Reviews,
}

/// In the order of their tabs.
pub const SECTIONS: [Section; 5] = [
    Section::Description,
    Section::Changes,
    Section::Commits,
    Section::Checks,
    Section::Reviews,
];

/// The changes of a pull request.
#[derive(Default)]
pub enum Patch {
    #[default]
    Unread,
    Reading(Job<Result<Option<String>, String>>),
    Read(String),
    /// It cannot be previewed; the files are listed.
    Missing,
    /// Why GitHub did not give them; the files are listed.
    Failed(String),
}

/// The page of one pull request.
#[derive(Default)]
pub struct PullPage {
    pub detail: Asked<PullDetail>,
    pub next: Option<PullNext>,
    /// What has an agent follow it until it is merged.
    pub follow: Option<Errand>,
    /// Those of its repository.
    worktrees: Vec<Worktree>,
    /// What the person told GitHub to do, and the page after it.
    acting: Option<Job<Result<Result<PullNow, String>, String>>>,
    /// Why GitHub did not do it.
    pub refused: Option<String>,
    pub section: Section,
    pub patch: Patch,
}

impl PullPage {
    /// Whether GitHub is doing what is next.
    pub fn is_acting(&self) -> bool {
        self.acting.is_some()
    }
}

/// An open pull request.
#[derive(Clone, PartialEq)]
pub struct Pull {
    pub url: String,
    /// `owner/name`.
    pub repository: String,
    pub tab: FilePull,
}

#[derive(Clone, Default, PartialEq)]
struct Shown {
    /// The project on screen, by its `Place.project`; None when it is not on GitHub.
    project: Option<(String, GitHub)>,
    /// None shows the list.
    pull: Option<Pull>,
    environment_id: Option<String>,
}

impl Shown {
    /// Whether this asks GitHub about the same project, repositories, and pull request,
    /// ignoring `GitHub.owners`, which changes with every live session in the project.
    fn same_target(&self, other: &Self) -> bool {
        self.pull == other.pull
            && self.environment_id == other.environment_id
            && match (&self.project, &other.project) {
                (None, None) => true,
                (Some((a_id, a)), Some((b_id, b))) => {
                    a_id == b_id && a.on == b.on && a.root == b.root && a.repositories == b.repositories
                }
                _ => false,
            }
    }
}

/// What GitHub has in one connection.
type Listed = (Connection, Vec<PullRow>, Loaded);

enum Asking {
    /// Until it is asked again.
    Resting(Job<()>),
    /// Each connection on its own, so that the open ones do not wait for the others.
    List {
        jobs: Vec<Job<Result<Listed, String>>>,
        /// Why one of them has no answer.
        notice: String,
    },
    Page(Job<Result<PullNow, String>>),
}

impl Asking {
    fn is_ready(&self) -> bool {
        match self {
            Asking::Resting(job) => job.is_ready(),
            Asking::List { jobs, .. } => jobs.iter().any(Job::is_ready),
            Asking::Page(job) => job.is_ready(),
        }
    }
}

#[derive(Default)]
pub struct PullUpdate {
    pub states: HashMap<String, PullState>,
    /// An action moved a pull request to another group in the project's list.
    pub regroup: bool,
}

/// Why a pull request page is asked for now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullsWatch {
    /// The PRs page (or an open pull request / Issues) is on screen: keep refreshing on its timer.
    Live,
    /// Overview needs pull request states for this key: read once, no timer.
    Once(u64),
}

#[derive(Default)]
pub struct PullsPage {
    watching: Option<PullsWatch>,
    /// What is on screen, or was there last.
    shown: Shown,
    list: ProjectPulls,
    detail: PullPage,
    asking: Option<Asking>,
    /// How many errands of agents were over at the last look.
    errands_over: usize,
}

fn wanted(store: &Store, item: Option<&PanelItem>) -> Option<Shown> {
    let item = item?;
    let project = store.project_place().filter(|place| !place.github.is_empty());
    let pull = item.file().and_then(|file| {
        Some(Pull {
            repository: github_pull(&file.path)?.repository,
            url: file.path.clone(),
            tab: file.pull.clone()?,
        })
    });
    let environment_id = project.as_ref().map(|place| place.place.environment_id.clone());
    Some(Shown {
        project: project.map(|place| {
            let github = GitHub {
                on: place.place.on,
                root: place.root,
                repositories: place.github,
                owners: place.place.owners,
            };
            (place.place.project, github)
        }),
        pull,
        environment_id,
    })
}

fn standalone_shown(target: Option<(&str, &str, &GitHub, &Pull)>) -> Option<Shown> {
    let (environment_id, project, github, pull) = target?;
    Some(Shown {
        project: Some((project.to_owned(), github.clone())),
        pull: Some(pull.clone()),
        environment_id: Some(environment_id.to_owned()),
    })
}

impl PullsPage {
    fn is_behind(&self, wanted: Option<&Shown>, watch: PullsWatch) -> bool {
        match wanted {
            Some(shown) => match watch {
                PullsWatch::Once(_) => self.watching != Some(watch) || !self.shown.same_target(shown),
                PullsWatch::Live => self.watching != Some(watch) || self.shown != *shown,
            },
            None => self.watching.is_some(),
        }
    }

    /// Whether the page currently holds a refresh timer waiting to ask GitHub again.
    pub fn is_resting(&self) -> bool {
        matches!(self.asking, Some(Asking::Resting(_)))
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store, item: Option<&PanelItem>, watch: PullsWatch) -> bool {
        self.has_news_shown(store, wanted(store, item), watch)
    }

    /// Whether `poll_for` has something to do for a standalone pull request target.
    pub fn has_news_for(&self, store: &Store, target: Option<(&str, &str, &GitHub, &Pull)>, watch: PullsWatch) -> bool {
        self.has_news_shown(store, standalone_shown(target), watch)
    }

    fn has_news_shown(&self, store: &Store, wanted: Option<Shown>, watch: PullsWatch) -> bool {
        self.asking.as_ref().is_some_and(Asking::is_ready)
            || self.detail.acting.as_ref().is_some_and(Job::is_ready)
            || self.errands_over != store.errands_over()
            || matches!(&self.detail.patch, Patch::Reading(job) if job.is_ready())
            || self.is_behind(wanted.as_ref(), watch)
    }

    /// Takes what came. Says the states of the pull requests GitHub told of, for the tabs that show them.
    pub fn poll(&mut self, store: &Store, item: Option<&PanelItem>, watch: PullsWatch) -> PullUpdate {
        self.poll_shown(store, wanted(store, item), watch)
    }

    /// Polls a standalone pull request page for a specific project environment.
    pub fn poll_for(
        &mut self,
        store: &Store,
        target: Option<(&str, &str, &GitHub, &Pull)>,
        watch: PullsWatch,
    ) -> PullUpdate {
        self.poll_shown(store, standalone_shown(target), watch)
    }

    fn poll_shown(&mut self, store: &Store, wanted: Option<Shown>, watch: PullsWatch) -> PullUpdate {
        if self.is_behind(wanted.as_ref(), watch) {
            self.locate(store, wanted, watch);
        }
        if self.errands_over != store.errands_over() {
            self.errands_over = store.errands_over();
            self.detail.detail.at = None;
            if self.watching == Some(PullsWatch::Live) && self.shown.pull.is_some() {
                self.ask(store);
            }
        }
        let mut update = PullUpdate::default();
        if let Some(done) = self.detail.acting.as_mut().and_then(Job::take) {
            self.detail.acting = None;
            match done {
                Ok(now) => {
                    update.states = self.take_page(now);
                    update.regroup = true;
                }
                Err(why) => self.detail.refused = Some(why),
            }
        }
        if let Patch::Reading(job) = &mut self.detail.patch
            && let Some(patch) = job.take()
        {
            self.detail.patch = match patch {
                Ok(Some(patch)) => Patch::Read(patch),
                Ok(None) => Patch::Missing,
                Err(why) => Patch::Failed(why),
            };
        }
        let taken = match self.asking.take_if(|asking| asking.is_ready()) {
            None => return update,
            Some(Asking::Resting(_)) => {
                self.ask(store);
                return update;
            }
            Some(Asking::List { mut jobs, mut notice }) => {
                jobs.retain_mut(|job| {
                    match job.take() {
                        None => return true,
                        Some(Ok(listed)) => update.states.extend(self.take_listed(listed)),
                        Some(Err(why)) => notice = why,
                    }
                    false
                });
                if !jobs.is_empty() {
                    self.asking = Some(Asking::List { jobs, notice });
                    return update;
                }
                self.end_list(notice);
                None
            }
            Some(Asking::Page(mut job)) => job.take().map(|now| self.take_page(now)),
        };
        update.states.extend(taken.unwrap_or_default());
        if self.watching == Some(PullsWatch::Live) {
            let looks = self.detail.next == Some(PullNext::Wait(LOOKS));
            self.rest(store, if looks { SOON } else { REFRESH });
        }
        self.read_patch(store);
        update
    }

    pub fn regroup(&mut self, store: &Store) {
        self.list.list.at = None;
        if self.watching.is_some() {
            self.ask(store);
        }
    }

    /// Shows the pull request the panel has open, else the list of the project.
    fn locate(&mut self, store: &Store, wanted: Option<Shown>, watch: PullsWatch) {
        let was = self.watching;
        self.watching = wanted.as_ref().map(|_| watch);
        let Some(shown) = wanted else {
            if matches!(self.asking, Some(Asking::Resting(_))) {
                self.asking = None;
            }
            return;
        };
        let target_changed = !self.shown.same_target(&shown);
        if target_changed && self.shown.pull != shown.pull {
            self.detail = PullPage::default();
            self.asking = None;
        }
        self.shown = shown;
        if was.is_none() && self.shown.project.is_none() {
            // The person may have added a remote since.
            store.read_projects();
        }
        if self.shown.project.is_none() {
            self.asking = None;
            return;
        }
        match watch {
            PullsWatch::Once(_) => {
                if matches!(self.asking, Some(Asking::Resting(_))) {
                    self.asking = None;
                }
                if self.asking.is_none() && (was != Some(watch) || target_changed) {
                    self.ask(store);
                }
            }
            PullsWatch::Live => {
                if self.asking.is_some() {
                    return;
                }
                let rest = match &self.shown.pull {
                    Some(_) => self.detail.detail.rest(),
                    None => self.list.list.rest(),
                };
                match rest.is_zero() {
                    true => self.ask(store),
                    false => self.rest(store, rest),
                }
            }
        }
    }

    fn rest(&mut self, store: &Store, rest: Duration) {
        let rest = async move { tokio::time::sleep(rest).await };
        self.asking = Some(Asking::Resting(store.work().start(rest)));
    }

    /// Asks for what is shown, with the repositories and sessions the project has now.
    fn ask(&mut self, store: &Store) {
        let Some((_, github)) = self.shown.project.clone() else {
            return;
        };
        let exec = store.exec().clone();
        self.asking = Some(match self.shown.pull.clone() {
            Some(pull) => Asking::Page(
                store
                    .work()
                    .start(async move { github.pull(&exec, &pull.repository, pull.tab.number).await }),
            ),
            None => {
                let checked_out = Arc::new(OnceCell::new());
                let jobs = CONNECTIONS.map(|of| {
                    let (github, exec, checked_out) = (github.clone(), exec.clone(), checked_out.clone());
                    store.work().start(async move {
                        let repositories = checked_out.get_or_init(|| github.checked_out(&exec)).await;
                        let (rows, total) = github.list(&exec, of, repositories).await?;
                        Ok((of, rows, total))
                    })
                });
                Asking::List {
                    jobs: jobs.into(),
                    notice: String::new(),
                }
            }
        });
    }

    fn take_listed(&mut self, (of, rows, total): Listed) -> HashMap<String, PullState> {
        let states = rows.iter().map(|row| (row.url.clone(), row.state)).collect();
        let list = self.list.list.value.get_or_insert_default();
        list.renew(of, rows, total);
        states
    }

    fn end_list(&mut self, notice: String) {
        let pulls = &mut self.list;
        pulls.list.at = Some(Instant::now());
        pulls.list.notice = notice;
        if pulls.list.notice.is_empty()
            && let Some(list) = &pulls.list.value
        {
            let agents = pull_agents(&list.rows);
            pulls.filter.agents.retain(|agent| agents.contains(agent.as_str()));
        }
    }

    fn take_page(&mut self, answer: Result<PullNow, String>) -> HashMap<String, PullState> {
        let states = match &answer {
            Ok(now) => HashMap::from([(now.detail.url.clone(), now.detail.state)]),
            Err(_) => HashMap::new(),
        };
        let page = &mut self.detail;
        let before = page.detail.value.as_ref().map(size);
        page.detail.answered(answer.map(|now| {
            if page.next != now.next {
                page.refused = None;
            }
            (page.next, page.worktrees) = (now.next, now.worktrees);
            page.follow = now.follow;
            now.detail
        }));
        // The diff is read again after another push.
        if before.is_some() && before != page.detail.value.as_ref().map(size) {
            page.patch = Patch::Unread;
        }
        states
    }

    /// Reads the diff when Changes is shown.
    fn read_patch(&mut self, store: &Store) {
        let (Some((_, github)), Some(pull)) = (&self.shown.project, &self.shown.pull) else {
            return;
        };
        let page = &mut self.detail;
        if page.section == Section::Changes && matches!(page.patch, Patch::Unread) {
            let (github, exec, pull) = (github.clone(), store.exec().clone(), pull.clone());
            let read = async move { github.diff(&exec, &pull.repository, pull.tab.number).await };
            page.patch = Patch::Reading(store.work().start(read));
        }
    }

    /// The project on screen on GitHub, with its `Place.project`; None when it is not there.
    pub fn project(&self) -> Option<(&str, &GitHub)> {
        let (project, github) = self.shown.project.as_ref()?;
        Some((project.as_str(), github))
    }

    /// The open pull request; None while the list is shown.
    pub fn pull(&self) -> Option<&Pull> {
        self.shown.pull.as_ref()
    }

    pub fn list(&self) -> Option<&ProjectPulls> {
        self.project().map(|_| &self.list)
    }

    pub fn change_list(&mut self, change: impl FnOnce(&mut ProjectPulls)) {
        change(&mut self.list);
    }

    pub fn page(&self) -> Option<&PullPage> {
        self.pull().map(|_| &self.detail)
    }

    pub fn show_section(&mut self, store: &Store, section: Section) {
        self.detail.section = section;
        self.read_patch(store);
    }

    /// Has GitHub do what the person chose for the open pull request.
    pub fn act(&mut self, store: &Store, act: Act) {
        let (Some((_, github)), Some(pull)) = (&self.shown.project, &self.shown.pull) else {
            return;
        };
        let page = &mut self.detail;
        if page.is_acting() {
            return;
        };
        let (github, exec, pull) = (github.clone(), store.exec().clone(), pull.clone());
        page.refused = None;
        page.acting = Some(store.work().start(async move {
            github.act(&exec, &act.mutation).await?;
            Ok(github.pull(&exec, &pull.repository, pull.tab.number).await)
        }));
    }

    /// The hc machine of the shown pull request; None for this computer.
    pub fn on(&self) -> Option<&str> {
        self.shown.project.as_ref().and_then(|(_, github)| github.on.as_deref())
    }

    /// The session that works on the branch of the open pull request; None for one from a fork.
    pub fn worker<'a>(&self, store: &'a Store, errand: &Errand) -> Option<&'a Session> {
        self.worker_in(store, None, errand)
    }

    pub fn worker_in<'a>(
        &self,
        store: &'a Store,
        project: Option<&ProjectKey>,
        errand: &Errand,
    ) -> Option<&'a Session> {
        let page = self.page()?;
        let mut trees = page.worktrees.iter();
        let tree = trees.find(|tree| errand.branch.is_some() && tree.branch == errand.branch)?;
        let folders: Vec<&str> = page.worktrees.iter().map(|tree| tree.path.as_str()).collect();
        let env_id = self.shown.environment_id.as_deref()?;
        store.worker_in(project, env_id, &folders, &tree.path)
    }

    /// Asks at once, also for a diff that GitHub did not give. What was said of the last answer goes.
    pub fn refresh(&mut self, store: &Store) {
        if matches!(self.detail.patch, Patch::Missing | Patch::Failed(_)) {
            self.detail.patch = Patch::Unread;
        }
        if self.shown.pull.is_some() {
            self.detail.detail.notice.clear();
        } else {
            self.list.list.notice.clear();
            self.list.list.at = None;
        }
        self.read_patch(store);
        self.ask(store);
    }
}

/// What another push changes.
fn size(detail: &PullDetail) -> (usize, Option<String>, u64, u64) {
    let last = detail.commits.last().map(|commit| commit.oid.clone());
    (detail.commit_count, last, detail.additions, detail.deletions)
}
