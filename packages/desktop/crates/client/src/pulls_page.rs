//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/{mod,page}.rs at c1ba40413; changed: only
//! what asks GitHub and keeps its answers, as jobs that `poll` takes.
//!
//! What the PRs page is about: the pull requests of the project on GitHub, the open one, and what GitHub said of them. It
//! is asked once a minute while the page is on screen.

mod comments;

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::OnceCell;
use vibest_state::finish::{Act, Errand, LOOKS, PullNext};
use vibest_state::issues::has_pull;
use vibest_state::model::Session;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FilePull, PanelTab};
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
    /// Incremented each time a new value is loaded.
    pub version: u64,
}

impl<T> Default for Asked<T> {
    fn default() -> Self {
        Asked {
            value: None,
            notice: String::new(),
            at: None,
            version: 0,
        }
    }
}

impl<T> Asked<T> {
    pub(crate) fn answered(&mut self, answer: Result<T, String>) {
        self.at = Some(Instant::now());
        match answer {
            Ok(value) => {
                self.version = crate::prose_files::next_revision();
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
    /// True when the pull request's head branch lives in a fork repository.
    pub is_fork: bool,
    pub next: Option<PullNext>,
    /// What has an agent follow it until it is merged.
    pub follow: Option<Errand>,
    /// Those of its repository.
    worktrees: Vec<Worktree>,
    /// Whether GitHub is doing what is next for this pull request.
    acting: bool,
    /// Why GitHub did not do it.
    pub refused: Option<String>,
    pub section: Section,
    pub patch: Patch,
}

impl PullPage {
    /// Whether GitHub is doing what is next.
    pub fn is_acting(&self) -> bool {
        self.acting
    }
}

struct Acting {
    act: Act,
    /// Notice title if GitHub refuses after the person moved to another pull request.
    failed: String,
    job: Job<Result<Result<PullNow, String>, String>>,
}

struct Refused {
    act: Act,
    why: String,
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
    /// Whether this page owns the list (the PRs tab, not a kept pull request tab).
    wants_list: bool,
    /// Whether the open pull request is on screen and should ask GitHub.
    wants_pull: bool,
    /// None shows only the list.
    pull: Option<Pull>,
}

impl Shown {
    /// Whether this asks GitHub about the same project and repositories for the list,
    /// ignoring `GitHub.owners` (which changes with live sessions) and any hidden open pull request.
    fn same_list_target(&self, other: &Self) -> bool {
        self.wants_list == other.wants_list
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

enum ListAsking {
    /// Until the list is asked again.
    Resting(Job<()>),
    /// Each connection on its own, so that the open ones do not wait for the others.
    Running {
        jobs: Vec<Job<Result<Listed, String>>>,
        /// Why one of them has no answer.
        notice: String,
    },
}

impl ListAsking {
    fn is_ready(&self) -> bool {
        match self {
            ListAsking::Resting(job) => job.is_ready(),
            ListAsking::Running { jobs, .. } => jobs.iter().any(Job::is_ready),
        }
    }
}

enum PageAsking {
    /// Until the open pull request is asked again.
    Resting(Job<()>),
    Running(Job<Result<PullNow, String>>),
}

impl PageAsking {
    fn is_ready(&self) -> bool {
        match self {
            PageAsking::Resting(job) => job.is_ready(),
            PageAsking::Running(job) => job.is_ready(),
        }
    }
}

#[derive(Default)]
pub struct PullUpdate {
    pub states: HashMap<String, PullState>,
    /// An action moved a pull request to another group in the project's list.
    pub regroup: bool,
    /// Refusals of actions whose pull request is no longer the one open on screen: (title, reason).
    pub refused: Vec<(String, String)>,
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
    list_asking: Option<ListAsking>,
    page_asking: Option<PageAsking>,
    /// Actions in flight, keyed by pull request URL so switching away does not drop them.
    acting: HashMap<String, Acting>,
    /// Refusals remembered by pull request URL with the refused action, so returning keeps the reason while that
    /// action still stands.
    refused: HashMap<String, Refused>,
    /// How many errands of agents were over at the last look.
    errands_over: usize,
}

fn wanted(store: &Store, item: Option<&PanelItem>) -> Option<Shown> {
    let item = item?;
    let project = store.project_place().filter(|place| !place.github.is_empty());
    let wants_list = *item == PanelItem::Tab(PanelTab::Prs);
    let file = match item {
        PanelItem::Tab(PanelTab::Prs) => store.panel().lists.open(PanelTab::Prs),
        _ => item.file(),
    };
    let pull = file.and_then(|file| {
        Some(Pull {
            repository: github_pull(&file.path)?.repository,
            url: file.path.clone(),
            tab: file.pull.clone()?,
        })
    });
    let wants_pull = pull.is_some()
        && match item {
            PanelItem::Tab(PanelTab::Prs) => store.shows(PanelTab::Prs),
            _ => true,
        };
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
        wants_list,
        wants_pull,
        pull,
    })
}

/// Whether an Issues tab or kept issue tab needs pull request rows from the project's list.
pub fn shows_issue_pulls(store: &Store, item: &PanelItem) -> bool {
    let open = match item {
        PanelItem::Tab(PanelTab::Issues) => store.panel().lists.open(PanelTab::Issues),
        _ => item.file(),
    };
    let open_has = open
        .and_then(|file| file.issue.as_ref())
        .is_some_and(|at| store.issue(at).is_some_and(has_pull));
    let list_has = *item == PanelItem::Tab(PanelTab::Issues)
        && store.project().is_some_and(|data| data.issues.iter().any(has_pull));
    open_has || list_has
}

/// Issues and Overview show the titles and states of pull requests, which the list has.
pub fn shows_pulls(store: &Store, item: &PanelItem) -> bool {
    match item.page() {
        PanelTab::Issues => shows_issue_pulls(store, item),
        PanelTab::Overview => store.shows_review_pulls(),
        _ => false,
    }
}

/// How this pull request page asks GitHub: a kept pull request, a visible PRs tab, or a visible Issues tab with pull
/// links refreshes on a timer; Overview alone reads the list once.
pub fn watch_for(store: &Store, item: Option<&PanelItem>) -> PullsWatch {
    match item {
        Some(item) if item.file().and_then(|file| file.pull.as_ref()).is_some() => PullsWatch::Live,
        Some(_) => {
            let live = store.shows(PanelTab::Prs)
                || store
                    .panel()
                    .layout
                    .visible()
                    .any(|each| each.page() == PanelTab::Issues && shows_issue_pulls(store, each));
            match live {
                true => PullsWatch::Live,
                false => store.review_pulls_key().map_or(PullsWatch::Live, PullsWatch::Once),
            }
        }
        None => PullsWatch::Live,
    }
}

fn wait(store: &Store, rest: Duration) -> Job<()> {
    store.work().start(async move { tokio::time::sleep(rest).await })
}

impl PullsPage {
    fn is_behind(&self, wanted: Option<&Shown>, watch: PullsWatch) -> bool {
        match wanted {
            Some(shown) => match watch {
                PullsWatch::Once(_) => self.watching != Some(watch) || !self.shown.same_list_target(shown),
                PullsWatch::Live => self.watching != Some(watch) || self.shown != *shown,
            },
            None => self.watching.is_some(),
        }
    }

    /// Whether the page currently holds a refresh timer waiting to ask GitHub again.
    pub fn is_resting(&self) -> bool {
        matches!(self.list_asking, Some(ListAsking::Resting(_)))
            || matches!(self.page_asking, Some(PageAsking::Resting(_)))
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store, item: Option<&PanelItem>, watch: PullsWatch) -> bool {
        self.list_asking.as_ref().is_some_and(ListAsking::is_ready)
            || self.page_asking.as_ref().is_some_and(PageAsking::is_ready)
            || self.acting.values().any(|acting| acting.job.is_ready())
            || self.errands_over != store.errands_over()
            || matches!(&self.detail.patch, Patch::Reading(job) if job.is_ready())
            || self.is_behind(wanted(store, item).as_ref(), watch)
    }

    /// Takes what came. Says the states of the pull requests GitHub told of, for the tabs that show them.
    pub fn poll(&mut self, store: &Store, item: Option<&PanelItem>, watch: PullsWatch) -> PullUpdate {
        let wanted = wanted(store, item);
        if self.is_behind(wanted.as_ref(), watch) {
            self.locate(store, wanted, watch);
        }
        if self.errands_over != store.errands_over() {
            self.errands_over = store.errands_over();
            self.detail.detail.at = None;
            if self.watching == Some(PullsWatch::Live) && self.shown.wants_pull {
                self.ask_page(store);
            }
        }
        let mut update = PullUpdate::default();
        let ready: Vec<String> = self
            .acting
            .iter()
            .filter(|(_, acting)| acting.job.is_ready())
            .map(|(url, _)| url.clone())
            .collect();
        for url in ready {
            let Some(mut acting) = self.acting.remove(&url) else {
                continue;
            };
            let Some(done) = acting.job.take() else {
                continue;
            };
            let is_open = self.shown.pull.as_ref().is_some_and(|pull| pull.url == url);
            if is_open {
                self.detail.acting = false;
            }
            match done {
                Ok(now) => {
                    self.refused.remove(&url);
                    if is_open {
                        update.states.extend(self.take_page(now));
                    } else if let Ok(now) = now {
                        update.states.insert(now.detail.url, now.detail.state);
                    }
                    update.regroup = true;
                }
                Err(why) => {
                    self.refused.insert(
                        url,
                        Refused {
                            act: acting.act,
                            why: why.clone(),
                        },
                    );
                    if is_open && self.watching == Some(PullsWatch::Live) && self.shown.wants_pull {
                        self.detail.refused = Some(why);
                    } else {
                        if is_open {
                            self.detail.refused = Some(why.clone());
                        }
                        update.refused.push((acting.failed, why));
                    }
                }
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
        match self.list_asking.take_if(|asking| asking.is_ready()) {
            None => {}
            Some(ListAsking::Resting(_)) => self.ask_list(store),
            Some(ListAsking::Running { mut jobs, mut notice }) => {
                jobs.retain_mut(|job| {
                    match job.take() {
                        None => return true,
                        Some(Ok(listed)) => update.states.extend(self.take_listed(listed)),
                        Some(Err(why)) => notice = why,
                    }
                    false
                });
                if !jobs.is_empty() {
                    self.list_asking = Some(ListAsking::Running { jobs, notice });
                } else {
                    self.end_list(notice);
                    if self.watching == Some(PullsWatch::Live) && self.shown.wants_list {
                        self.list_asking = Some(ListAsking::Resting(wait(store, REFRESH)));
                    }
                }
            }
        }
        match self.page_asking.take_if(|asking| asking.is_ready()) {
            None => {}
            Some(PageAsking::Resting(_)) => self.ask_page(store),
            Some(PageAsking::Running(mut job)) => {
                if let Some(now) = job.take() {
                    update.states.extend(self.take_page(now));
                }
                if self.watching == Some(PullsWatch::Live) && self.shown.wants_pull {
                    let looks = self.detail.next == Some(PullNext::Wait(LOOKS));
                    let rest = if looks { SOON } else { REFRESH };
                    self.page_asking = Some(PageAsking::Resting(wait(store, rest)));
                    self.read_patch(store);
                }
            }
        }
        update
    }

    pub fn regroup(&mut self, store: &Store) {
        self.list.list.at = None;
        if self.watching.is_some() && self.shown.wants_list {
            self.ask_list(store);
        }
    }

    /// Shows the pull request the panel has open alongside or over the list of the project.
    fn locate(&mut self, store: &Store, wanted: Option<Shown>, watch: PullsWatch) {
        let was = self.watching;
        self.watching = wanted.as_ref().map(|_| watch);
        let Some(shown) = wanted else {
            if matches!(self.list_asking, Some(ListAsking::Resting(_))) {
                self.list_asking = None;
            }
            if matches!(self.page_asking, Some(PageAsking::Resting(_))) {
                self.page_asking = None;
            }
            return;
        };
        let target_changed = !self.shown.same_list_target(&shown);
        let project_changed = self.shown.project.as_ref().map(|(id, _)| id) != shown.project.as_ref().map(|(id, _)| id);
        let pull_changed = self.shown.pull.as_ref().map(|pull| &pull.url) != shown.pull.as_ref().map(|pull| &pull.url);
        self.shown = shown;
        if was.is_none() && self.shown.project.is_none() {
            // The person may have added a remote since.
            store.read_projects();
        }
        if project_changed {
            self.list = ProjectPulls::default();
            self.detail = PullPage::default();
            self.list_asking = None;
            self.page_asking = None;
            self.acting.clear();
            self.refused.clear();
        } else if pull_changed {
            self.detail = PullPage::default();
            self.page_asking = None;
            if let Some(pull) = &self.shown.pull {
                self.detail.acting = self.acting.contains_key(&pull.url);
                self.detail.refused = self.refused.get(&pull.url).map(|refused| refused.why.clone());
            }
        }
        if self.shown.project.is_none() {
            self.list_asking = None;
            self.page_asking = None;
            return;
        }
        if !self.shown.wants_list && matches!(self.list_asking, Some(ListAsking::Resting(_))) {
            self.list_asking = None;
        }
        if (!self.shown.wants_pull || watch != PullsWatch::Live)
            && matches!(self.page_asking, Some(PageAsking::Resting(_)))
        {
            self.page_asking = None;
        }
        match watch {
            PullsWatch::Once(_) => {
                if matches!(self.list_asking, Some(ListAsking::Resting(_))) {
                    self.list_asking = None;
                }
                if self.shown.wants_list && self.list_asking.is_none() && (was != Some(watch) || target_changed) {
                    self.ask_list(store);
                }
            }
            PullsWatch::Live => {
                if self.shown.wants_list && self.list_asking.is_none() {
                    let rest = self.list.list.rest();
                    match rest.is_zero() {
                        true => self.ask_list(store),
                        false => self.list_asking = Some(ListAsking::Resting(wait(store, rest))),
                    }
                }
                if self.shown.wants_pull {
                    if self.page_asking.is_none() {
                        let rest = self.detail.detail.rest();
                        match rest.is_zero() {
                            true => self.ask_page(store),
                            false => self.page_asking = Some(PageAsking::Resting(wait(store, rest))),
                        }
                    }
                    self.read_patch(store);
                }
            }
        }
    }

    fn ask_list(&mut self, store: &Store) {
        let Some((_, github)) = self.shown.project.clone() else {
            return;
        };
        let exec = store.exec().clone();
        let checked_out = Arc::new(OnceCell::new());
        let jobs = CONNECTIONS.map(|of| {
            let (github, exec, checked_out) = (github.clone(), exec.clone(), checked_out.clone());
            store.work().start(async move {
                let repositories = checked_out.get_or_init(|| github.checked_out(&exec)).await;
                let (rows, total) = github.list(&exec, of, repositories).await?;
                Ok((of, rows, total))
            })
        });
        self.list_asking = Some(ListAsking::Running {
            jobs: jobs.into(),
            notice: String::new(),
        });
    }

    fn ask_page(&mut self, store: &Store) {
        let (Some((_, github)), Some(pull)) = (self.shown.project.clone(), self.shown.pull.clone()) else {
            return;
        };
        let exec = store.exec().clone();
        self.page_asking =
            Some(PageAsking::Running(store.work().start(async move {
                github.pull(&exec, &pull.repository, pull.tab.number).await
            })));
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
        let mut next_answer = None;
        let page = &mut self.detail;
        let before = page.detail.value.as_ref().map(size);
        page.detail.answered(answer.map(|now| {
            next_answer = Some((now.detail.url.clone(), now.next.clone()));
            (page.next, page.worktrees) = (now.next, now.worktrees);
            page.is_fork = now.is_fork;
            page.follow = now.follow;
            now.detail
        }));
        if let Some((url, next)) = next_answer {
            let kept = self
                .refused
                .get(&url)
                .filter(|refused| matches!(&next, Some(PullNext::Do(act)) if *act == refused.act))
                .map(|refused| refused.why.clone());
            if kept.is_none() {
                self.refused.remove(&url);
            }
            self.detail.refused = kept;
        }
        // The diff is read again after another push.
        if before.is_some() && before != self.detail.detail.value.as_ref().map(size) {
            self.detail.patch = Patch::Unread;
        }
        states
    }

    /// Reads the diff when Changes is shown.
    fn read_patch(&mut self, store: &Store) {
        if !self.shown.wants_pull {
            return;
        }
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
        let url = pull.url.clone();
        if self.acting.contains_key(&url) {
            return;
        }
        let (github, exec, pull) = (github.clone(), store.exec().clone(), pull.clone());
        let failed = format!("{} #{}", act.failed, pull.tab.number);
        let mutation = act.mutation.clone();
        self.refused.remove(&url);
        self.detail.refused = None;
        self.detail.acting = true;
        let job = store.work().start(async move {
            github.act(&exec, &mutation).await?;
            Ok(github.pull(&exec, &pull.repository, pull.tab.number).await)
        });
        self.acting.insert(url, Acting { act, failed, job });
    }

    /// The session that works on a branch of the open pull request's repository.
    pub fn branch_worker<'a>(&self, store: &'a Store, branch: &str) -> Option<&'a Session> {
        if branch.is_empty() {
            return None;
        }
        let page = self.page()?;
        let tree = page
            .worktrees
            .iter()
            .find(|tree| tree.branch.as_deref() == Some(branch))?;
        let folders: Vec<&str> = page.worktrees.iter().map(|tree| tree.path.as_str()).collect();
        store.worker(&store.project_place()?.place.environment_id, &folders, &tree.path)
    }

    /// The session that works on the branch of the open pull request; None for one from a fork.
    pub fn worker<'a>(&self, store: &'a Store, errand: &Errand) -> Option<&'a Session> {
        self.branch_worker(store, errand.branch.as_deref()?)
    }

    /// Asks at once for the open pull request, also for a diff that GitHub did not give.
    pub fn refresh_page(&mut self, store: &Store) {
        if matches!(self.detail.patch, Patch::Missing | Patch::Failed(_)) {
            self.detail.patch = Patch::Unread;
        }
        self.detail.detail.notice.clear();
        self.read_patch(store);
        self.ask_page(store);
    }

    /// Asks at once for the pull request list.
    pub fn refresh_list(&mut self, store: &Store) {
        self.list.list.notice.clear();
        self.list.list.at = None;
        self.ask_list(store);
    }

    /// Asks at once for what is shown. What was said of the last answer goes.
    pub fn refresh(&mut self, store: &Store) {
        if self.shown.pull.is_some() {
            self.refresh_page(store);
        } else {
            self.refresh_list(store);
        }
    }
}

/// What another push changes.
fn size(detail: &PullDetail) -> (usize, Option<String>, u64, u64) {
    let last = detail.commits.last().map(|commit| commit.oid.clone());
    (detail.commit_count, last, detail.additions, detail.deletions)
}
