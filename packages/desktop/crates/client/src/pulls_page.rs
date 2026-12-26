//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/{mod,page}.rs at c1ba40413; changed: only
//! what asks GitHub and keeps its answers, as jobs that `poll` takes.
//!
//! What the PRs page is about: the pull requests of the project on GitHub, the open one, and what GitHub said of them. It
//! is asked once a minute while the page is on screen.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::time::{Duration, Instant};

use vibest_state::finish::{Act, Errand, LOOKS, PullNext};
use vibest_state::model::Session;
use vibest_state::panel_tabs::{FilePull, PanelTab};
use vibest_state::pulls::{Folds, PullDetail, PullFilter, PullList, PullState, github_pull, pull_agents};
use vibest_state::worktrees::Worktree;

use crate::files_page::on_screen;
use crate::github::{GitHub, PullNow};
use crate::store::Store;
use crate::work::Job;

const REFRESH: Duration = Duration::from_secs(60);
/// So soon GitHub knows whether a pull request can be merged.
const SOON: Duration = Duration::from_secs(3);
const UNREADABLE: &str = "Cannot preview this diff";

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
    Reading(Job<Result<String, String>>),
    Read(String),
    /// Why GitHub gave none; the files are listed.
    Missing(String),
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
}

enum Asking {
    /// Until it is asked again.
    Resting(Job<()>),
    List(String, Job<Result<PullList, String>>),
    Page(String, Job<Result<PullNow, String>>),
}

impl Asking {
    fn is_ready(&self) -> bool {
        match self {
            Asking::Resting(job) => job.is_ready(),
            Asking::List(_, job) => job.is_ready(),
            Asking::Page(_, job) => job.is_ready(),
        }
    }
}

#[derive(Default)]
pub struct PullsPage {
    is_on_screen: bool,
    /// What is on screen, or was there last.
    shown: Shown,
    lists: HashMap<String, ProjectPulls>,
    /// By link.
    pages: HashMap<String, PullPage>,
    /// The project on screen, and the links of the pull requests that have a tab there.
    open: (String, Vec<String>),
    asking: Option<Asking>,
    /// How many errands of agents were over at the last look.
    errands_over: usize,
}

fn wanted(store: &Store) -> Option<Shown> {
    if !on_screen(store, PanelTab::Prs) {
        return None;
    }
    let project = store.project_place().filter(|place| !place.github.is_empty());
    let pull = store.panel().visible_doc().and_then(|file| {
        Some(Pull {
            repository: github_pull(&file.path)?.repository,
            url: file.path.clone(),
            tab: file.pull.clone()?,
        })
    });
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
    })
}

fn open(store: &Store) -> Option<(String, Vec<String>)> {
    let files = store.panel().files.iter().filter(|file| file.pull.is_some());
    Some((
        store.group()?.key.clone(),
        files.map(|file| file.path.clone()).collect(),
    ))
}

impl PullsPage {
    fn is_behind(&self, wanted: Option<&Shown>) -> bool {
        match wanted {
            Some(shown) => !self.is_on_screen || self.shown != *shown,
            None => self.is_on_screen,
        }
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self, store: &Store) -> bool {
        self.asking.as_ref().is_some_and(Asking::is_ready)
            || self.pages.values().any(|page| {
                let is_read = matches!(&page.patch, Patch::Reading(job) if job.is_ready());
                is_read || page.acting.as_ref().is_some_and(Job::is_ready)
            })
            || self.errands_over != store.errands_over()
            || self.is_behind(wanted(store).as_ref())
            || open(store).is_some_and(|open| open != self.open)
    }

    /// Takes what came. Says the states of the pull requests GitHub told of, for the tabs that show them.
    pub fn poll(&mut self, store: &Store) -> HashMap<String, PullState> {
        self.forget_closed(store);
        let wanted = wanted(store);
        if self.is_behind(wanted.as_ref()) {
            self.locate(store, wanted);
        }
        if self.errands_over != store.errands_over() {
            self.errands_over = store.errands_over();
            for page in self.pages.values_mut() {
                page.detail.at = None;
            }
            if self.is_on_screen && self.shown.pull.is_some() {
                self.ask(store);
            }
        }
        let mut states = self.take_acts();
        for page in self.pages.values_mut() {
            if let Patch::Reading(job) = &mut page.patch
                && let Some(patch) = job.take()
            {
                page.patch = match patch {
                    Ok(patch) if patch.contains("diff --git ") => Patch::Read(patch),
                    _ => Patch::Missing(UNREADABLE.into()),
                };
            }
        }
        let taken = match self.asking.take_if(|asking| asking.is_ready()) {
            None => return states,
            Some(Asking::Resting(_)) => {
                self.ask(store);
                return states;
            }
            Some(Asking::List(project, mut job)) => job.take().map(|list| self.take_list(project, list)),
            Some(Asking::Page(url, mut job)) => job.take().map(|now| self.take_page(url, now)),
        };
        states.extend(taken.unwrap_or_default());
        let looks = self.page().is_some_and(|page| page.next == Some(PullNext::Wait(LOOKS)));
        self.rest(store, if looks { SOON } else { REFRESH });
        self.read_patch(store);
        states
    }

    /// Takes what GitHub did for the person.
    fn take_acts(&mut self) -> HashMap<String, PullState> {
        let mut states = HashMap::new();
        for url in self.pages.keys().cloned().collect::<Vec<_>>() {
            let page = self.pages.entry(url.clone()).or_default();
            let Some(done) = page.acting.as_mut().and_then(Job::take) else {
                continue;
            };
            page.acting = None;
            match done {
                Ok(now) => {
                    states.extend(self.take_page(url, now));
                    // It is in another group now.
                    self.lists.values_mut().for_each(|pulls| pulls.list.at = None);
                }
                Err(why) => page.refused = Some(why),
            }
        }
        states
    }

    /// Shows the pull request the panel has open, else the list of the project.
    fn locate(&mut self, store: &Store, wanted: Option<Shown>) {
        self.is_on_screen = wanted.is_some();
        let Some(shown) = wanted else {
            self.asking = None;
            return;
        };
        let what = |shown: &Shown| {
            let project = shown.project.as_ref().map(|(project, _)| project.clone());
            (project, shown.pull.as_ref().map(|pull| pull.url.clone()))
        };
        let is_same = what(&shown) == what(&self.shown);
        self.shown = shown;
        if is_same && self.asking.is_some() {
            return;
        }
        let rest = match (&self.shown.project, &self.shown.pull) {
            (None, _) => {
                self.asking = None;
                return;
            }
            (Some(_), Some(pull)) => self.pages.entry(pull.url.clone()).or_default().detail.rest(),
            (Some((project, _)), None) => self.lists.entry(project.clone()).or_default().list.rest(),
        };
        match rest.is_zero() {
            true => self.ask(store),
            false => self.rest(store, rest),
        }
    }

    /// Forgets the page of a pull request once its tab is closed.
    fn forget_closed(&mut self, store: &Store) {
        let Some(open) = open(store).filter(|open| *open != self.open) else {
            return;
        };
        let (project, before) = std::mem::replace(&mut self.open, open);
        // Those of another project are still open there.
        if project == self.open.0 {
            self.pages
                .retain(|url, _| !before.contains(url) || self.open.1.contains(url));
        }
    }

    fn rest(&mut self, store: &Store, rest: Duration) {
        let rest = async move { tokio::time::sleep(rest).await };
        self.asking = Some(Asking::Resting(store.work().start(rest)));
    }

    /// Asks for what is shown, with the repositories and sessions the project has now.
    fn ask(&mut self, store: &Store) {
        let Some((project, github)) = self.shown.project.clone() else {
            return;
        };
        let exec = store.exec().clone();
        self.asking = Some(match self.shown.pull.clone() {
            Some(pull) => Asking::Page(
                pull.url.clone(),
                store
                    .work()
                    .start(async move { github.pull(&exec, &pull.repository, pull.tab.number).await }),
            ),
            None => Asking::List(project, store.work().start(async move { github.list(&exec).await })),
        });
    }

    fn take_list(&mut self, project: String, answer: Result<PullList, String>) -> HashMap<String, PullState> {
        let states = match &answer {
            Ok(list) => list.rows.iter().map(|row| (row.url.clone(), row.state)).collect(),
            Err(_) => HashMap::new(),
        };
        let pulls = self.lists.entry(project).or_default();
        pulls.list.answered(answer);
        if let Some(list) = &pulls.list.value {
            let agents = pull_agents(&list.rows);
            pulls.filter.agents.retain(|agent| agents.contains(agent.as_str()));
        }
        states
    }

    fn take_page(&mut self, url: String, answer: Result<PullNow, String>) -> HashMap<String, PullState> {
        let states = match &answer {
            Ok(now) => HashMap::from([(now.detail.url.clone(), now.detail.state)]),
            Err(_) => HashMap::new(),
        };
        let page = self.pages.entry(url).or_default();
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
        let Some(page) = self.pages.get_mut(&pull.url) else {
            return;
        };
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
        self.lists.get(self.project()?.0)
    }

    pub fn change_list(&mut self, change: impl FnOnce(&mut ProjectPulls)) {
        if let Some((project, _)) = &self.shown.project
            && let Some(list) = self.lists.get_mut(project)
        {
            change(list);
        }
    }

    /// The page of the open pull request.
    pub fn page(&self) -> Option<&PullPage> {
        self.pages.get(&self.pull()?.url)
    }

    /// The part that the page of a pull request shows, or will show.
    pub fn section(&self, url: &str) -> Section {
        self.pages.get(url).map(|page| page.section).unwrap_or_default()
    }

    pub fn show_section(&mut self, store: &Store, section: Section) {
        if let Some(pull) = &self.shown.pull
            && let Some(page) = self.pages.get_mut(&pull.url)
        {
            page.section = section;
        }
        self.read_patch(store);
    }

    /// Has GitHub do what the person chose for the open pull request.
    pub fn act(&mut self, store: &Store, act: Act) {
        let (Some((_, github)), Some(pull)) = (&self.shown.project, &self.shown.pull) else {
            return;
        };
        let Some(page) = self.pages.get_mut(&pull.url).filter(|page| !page.is_acting()) else {
            return;
        };
        let (github, exec, pull) = (github.clone(), store.exec().clone(), pull.clone());
        page.refused = None;
        page.acting = Some(store.work().start(async move {
            github.act(&exec, &act.mutation).await?;
            Ok(github.pull(&exec, &pull.repository, pull.tab.number).await)
        }));
    }

    /// The session that works on the branch of the open pull request; None for one from a fork.
    pub fn worker<'a>(&self, store: &'a Store, errand: &Errand) -> Option<&'a Session> {
        let page = self.page()?;
        let mut trees = page.worktrees.iter();
        let tree = trees.find(|tree| errand.branch.is_some() && tree.branch == errand.branch)?;
        let folders: Vec<&str> = page.worktrees.iter().map(|tree| tree.path.as_str()).collect();
        store.worker(&store.project_place()?.place.environment_id, &folders, &tree.path)
    }

    /// Asks at once, also for a diff that GitHub did not give.
    pub fn refresh(&mut self, store: &Store) {
        if let Some(pull) = &self.shown.pull
            && let Some(page) = self.pages.get_mut(&pull.url)
            && matches!(page.patch, Patch::Missing(_))
        {
            page.patch = Patch::Unread;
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
