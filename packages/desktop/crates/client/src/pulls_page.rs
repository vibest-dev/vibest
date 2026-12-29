//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/{mod,page}.rs at c1ba40413; changed: only
//! what asks GitHub and keeps its answers, as jobs that `poll` takes.
//!
//! What the PRs page is about: the pull requests of the project on GitHub, the open one, and what GitHub said of them. It
//! is asked once a minute while the page is on screen.

mod types;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::OnceCell;
use vibest_state::finish::{Act, Errand, LOOKS, PullNext};
use vibest_state::identity::ProjectKey;
use vibest_state::issues::has_pull;
use vibest_state::model::Session;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::{CONNECTIONS, Connection, Loaded, PullDetail, PullRow, PullState, github_pull, pull_agents};

use crate::github::{GitHub, PullNow};
use crate::store::Store;
use crate::work::Job;
pub use types::{Asked, Patch, ProjectPulls, Pull, PullPage, PullUpdate, PullsWatch, SECTIONS, Section, toggle};

pub(super) const REFRESH: Duration = Duration::from_secs(60);
/// So soon GitHub knows whether a pull request can be merged.
const SOON: Duration = Duration::from_secs(3);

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

#[derive(Clone, Default, PartialEq)]
struct Shown {
    /// The project on screen for the PRs list, by its `Place.project`; None when it is not on GitHub.
    project: Option<(String, GitHub)>,
    /// Exact `(environment_id, project_id, GitHub)` for the opened pull request, which may live on another computer.
    pull_project: Option<(String, String, GitHub)>,
    /// Why the opened pull request's exact computer cannot be read right now.
    pull_unavailable: Option<String>,
    /// Whether this page owns the list (the PRs tab, not a kept pull request tab).
    wants_list: bool,
    /// Whether the open pull request is on screen and should ask GitHub.
    wants_pull: bool,
    /// None shows only the list.
    pull: Option<Pull>,
    environment_id: Option<String>,
}

impl Shown {
    /// Whether this asks GitHub about the same project and repositories for the list,
    /// ignoring `GitHub.owners` (which changes with live sessions) and any hidden open pull request.
    fn same_list_target(&self, other: &Self) -> bool {
        self.wants_list == other.wants_list
            && self.environment_id == other.environment_id
            && match (&self.project, &other.project) {
                (None, None) => true,
                (Some((a_id, a)), Some((b_id, b))) => {
                    a_id == b_id && a.on == b.on && a.root == b.root && a.repositories == b.repositories
                }
                _ => false,
            }
    }

    fn pull_target_key(&self) -> Option<(&str, &str, Option<&str>, &str)> {
        self.pull_project
            .as_ref()
            .map(|(env, proj, github)| (env.as_str(), proj.as_str(), github.on.as_deref(), github.root.as_str()))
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
pub struct PullsPage {
    watching: Option<PullsWatch>,
    /// What is on screen, or was there last.
    shown: Shown,
    list: ProjectPulls,
    detail: PullPage,
    list_asking: Option<ListAsking>,
    page_asking: Option<PageAsking>,
    /// Actions in flight, keyed by `(environment_id, pull URL)` so switching away does not drop them or mix computers.
    acting: HashMap<(Option<String>, String), Acting>,
    /// Refusals remembered by `(environment_id, pull URL)` with the refused action, so returning keeps the reason
    /// while that action still stands.
    refused: HashMap<(Option<String>, String), Refused>,
    /// How many errands of agents were over at the last look.
    errands_over: usize,
}

fn resolve_pull_project(
    store: &Store,
    file: &vibest_state::panel_tabs::PanelFile,
    pull: &Pull,
    default_project: Option<(&str, &str, &GitHub)>,
) -> (Option<(String, String, GitHub)>, Option<String>) {
    if let (Some(env_id), Some(proj_id)) = (&pull.tab.environment_id, &pull.tab.project_id) {
        return match store.group().map(|group| store.github_for(group, env_id, proj_id)) {
            Some(Ok(Some(github))) => (Some((env_id.clone(), proj_id.clone(), github)), None),
            Some(Err(why)) => (None, Some(why)),
            Some(Ok(None)) | None => (None, None),
        };
    }
    if let Some(default) = default_project
        && default.2.on.as_deref() == file.on.as_deref()
    {
        return (
            Some((default.0.to_owned(), default.1.to_owned(), default.2.clone())),
            None,
        );
    }
    if let Some(group) = store.group()
        && let Some(member) = group.members.iter().find(|m| m.place.machine == file.on)
    {
        let env_id = member.place.environment_id.clone();
        let proj_id = member.project.id().to_owned();
        return match store.github_for(group, &env_id, &proj_id) {
            Ok(Some(github)) => (Some((env_id, proj_id, github)), None),
            Err(why) => (None, Some(why)),
            Ok(None) => (None, None),
        };
    }
    (
        default_project.map(|(env, proj, github)| (env.to_owned(), proj.to_owned(), github.clone())),
        None,
    )
}

fn wanted(store: &Store, item: Option<&PanelItem>) -> Option<Shown> {
    let item = item?;
    let place = store.project_place().filter(|place| !place.github.is_empty());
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
    let environment_id = place.as_ref().map(|place| place.place.environment_id.clone());
    let project_id = place.as_ref().map(|place| place.place.project_id.clone());
    let project = place.map(|place| {
        let github = GitHub {
            on: place.place.on,
            root: place.root,
            repositories: place.github,
            owners: place.place.owners,
        };
        (place.place.project, github)
    });
    let default_pull_project = environment_id
        .as_deref()
        .zip(project_id.as_deref())
        .zip(project.as_ref().map(|(_, github)| github))
        .map(|((env, proj), github)| (env, proj, github));
    let (pull_project, pull_unavailable) = match (file, &pull) {
        (Some(file), Some(pull)) => resolve_pull_project(store, file, pull, default_pull_project),
        _ => (None, None),
    };
    let wants_pull = pull.is_some()
        && match item {
            PanelItem::Tab(PanelTab::Prs) => store.shows(PanelTab::Prs),
            _ => true,
        };
    Some(Shown {
        project,
        pull_project,
        pull_unavailable,
        wants_list,
        wants_pull,
        pull,
        environment_id,
    })
}

fn standalone_shown(target: Option<(&str, &str, &GitHub, &Pull)>) -> Option<Shown> {
    let (environment_id, project, github, pull) = target?;
    Some(Shown {
        project: None,
        pull_project: Some((environment_id.to_owned(), project.to_owned(), github.clone())),
        pull_unavailable: None,
        wants_list: false,
        wants_pull: true,
        pull: Some(pull.clone()),
        environment_id: Some(environment_id.to_owned()),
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
        self.has_news_shown(store, wanted(store, item), watch)
    }

    /// Whether `poll_for` has something to do for a standalone pull request target.
    pub fn has_news_for(&self, store: &Store, target: Option<(&str, &str, &GitHub, &Pull)>, watch: PullsWatch) -> bool {
        self.has_news_shown(store, standalone_shown(target), watch)
    }

    fn has_news_shown(&self, store: &Store, wanted: Option<Shown>, watch: PullsWatch) -> bool {
        self.list_asking.as_ref().is_some_and(ListAsking::is_ready)
            || self.page_asking.as_ref().is_some_and(PageAsking::is_ready)
            || self.acting.values().any(|acting| acting.job.is_ready())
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
            if self.watching == Some(PullsWatch::Live) && self.shown.wants_pull {
                self.ask_page(store);
            }
        }
        let mut update = PullUpdate::default();
        let ready: Vec<(Option<String>, String)> = self
            .acting
            .iter()
            .filter(|(_, acting)| acting.job.is_ready())
            .map(|(key, _)| key.clone())
            .collect();
        for key in ready {
            let Some(mut acting) = self.acting.remove(&key) else {
                continue;
            };
            let Some(done) = acting.job.take() else {
                continue;
            };
            let open_key = self.open_pull_key();
            let is_open = open_key.as_ref() == Some(&key);
            if is_open {
                self.detail.acting = false;
            }
            match done {
                Ok(now) => {
                    self.refused.remove(&key);
                    if is_open {
                        update.states.extend(self.take_page(now));
                    } else if let Ok(now) = now {
                        update.states.insert(now.detail.url, now.detail.state);
                    }
                    update.regroup = true;
                }
                Err(why) => {
                    self.refused.insert(
                        key,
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
        let project_changed = self.shown.environment_id != shown.environment_id
            || self.shown.project.as_ref().map(|(id, _)| id) != shown.project.as_ref().map(|(id, _)| id);
        let pull_changed = self.shown.pull.as_ref().map(|pull| &pull.url) != shown.pull.as_ref().map(|pull| &pull.url)
            || self.shown.pull_target_key() != shown.pull_target_key()
            || self.shown.pull_unavailable != shown.pull_unavailable;
        self.shown = shown;
        if was.is_none() && self.shown.project.is_none() && self.shown.pull_project.is_none() {
            // The person may have added a remote since.
            store.read_projects();
        }
        if project_changed {
            self.list = ProjectPulls::default();
            self.list_asking = None;
        }
        if pull_changed {
            self.detail = PullPage::default();
            self.page_asking = None;
            if let Some(why) = &self.shown.pull_unavailable {
                self.detail.detail.notice = why.clone();
            } else if let Some(key) = self.open_pull_key() {
                self.detail.acting = self.acting.contains_key(&key);
                self.detail.refused = self.refused.get(&key).map(|refused| refused.why.clone());
            }
        }
        if self.shown.project.is_none() {
            self.list_asking = None;
        }
        if self.shown.pull_project.is_none() {
            self.page_asking = None;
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
                if self.shown.project.is_some()
                    && self.shown.wants_list
                    && self.list_asking.is_none()
                    && (was != Some(watch) || target_changed)
                {
                    self.ask_list(store);
                }
            }
            PullsWatch::Live => {
                if self.shown.project.is_some() && self.shown.wants_list && self.list_asking.is_none() {
                    let rest = self.list.list.rest();
                    match rest.is_zero() {
                        true => self.ask_list(store),
                        false => self.list_asking = Some(ListAsking::Resting(wait(store, rest))),
                    }
                }
                if self.shown.wants_pull && self.shown.pull_project.is_some() {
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

    fn open_pull_key(&self) -> Option<(Option<String>, String)> {
        let pull = self.shown.pull.as_ref()?;
        let env_id = self.shown.pull_project.as_ref().map(|(env, _, _)| env.clone());
        Some((env_id, pull.url.clone()))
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
        let (Some((_, _, github)), Some(pull)) = (self.shown.pull_project.clone(), self.shown.pull.clone()) else {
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
            page.follow = now.follow;
            now.detail
        }));
        if let Some((url, next)) = next_answer {
            let key = (self.shown.pull_project.as_ref().map(|(env, _, _)| env.clone()), url);
            let kept = self
                .refused
                .get(&key)
                .filter(|refused| matches!(&next, Some(PullNext::Do(act)) if *act == refused.act))
                .map(|refused| refused.why.clone());
            if kept.is_none() {
                self.refused.remove(&key);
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
        let (Some((_, _, github)), Some(pull)) = (&self.shown.pull_project, &self.shown.pull) else {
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

    /// Whether the opened pull request has a resolved GitHub target or an exact machine error to display.
    pub fn has_pull_target(&self) -> bool {
        self.shown.pull_project.is_some() || self.shown.pull_unavailable.is_some()
    }

    /// The environment id of the opened pull request, when resolved.
    pub fn pull_environment_id(&self) -> Option<&str> {
        self.shown.pull_project.as_ref().map(|(env, _, _)| env.as_str())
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
        let (Some((env_id, _, github)), Some(pull)) = (&self.shown.pull_project, &self.shown.pull) else {
            return;
        };
        let key = (Some(env_id.clone()), pull.url.clone());
        if self.acting.contains_key(&key) {
            return;
        }
        let (github, exec, pull) = (github.clone(), store.exec().clone(), pull.clone());
        let failed = format!("{} #{}", act.failed, pull.tab.number);
        let mutation = act.mutation.clone();
        self.refused.remove(&key);
        self.detail.refused = None;
        self.detail.acting = true;
        let job = store.work().start(async move {
            github.act(&exec, &mutation).await?;
            Ok(github.pull(&exec, &pull.repository, pull.tab.number).await)
        });
        self.acting.insert(key, Acting { act, failed, job });
    }

    /// The hc machine of the shown pull request (or list); None for this computer.
    pub fn on(&self) -> Option<&str> {
        if self.shown.pull.is_some() {
            return self
                .shown
                .pull_project
                .as_ref()
                .and_then(|(_, _, github)| github.on.as_deref());
        }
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
        let env_id = self
            .shown
            .pull_project
            .as_ref()
            .map(|(env, _, _)| env.as_str())
            .or(self.shown.environment_id.as_deref())?;
        store.worker_in(project, env_id, &folders, &tree.path)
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
