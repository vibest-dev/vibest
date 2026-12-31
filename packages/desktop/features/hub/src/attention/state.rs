//! Per-scope state, open-thing resolution, and viewer synchronization for Attention (shared by the Attention page and a
//! project's Overview tab).

use std::collections::HashMap;

use rune::TextEdit;
use rune_kit::headless::TooltipState;
use vibest_api::types::AttentionInfo;
use vibest_client::model::asker;
use vibest_client::prose_files::{FoundFile, find_confined_file, scope_attention};
use vibest_client::pulls_page::Pull;
use vibest_client::store::{AskKey, Page, STORE, Store, ask_key};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::attention_links::{AttentionLink, AttentionLinkKind, canonical_web_url, web_host};
use vibest_state::file_links::meanings;
use vibest_state::focus::{self, OpenAsk, Waiting};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::panel_tabs::{FilePull, IssueRef, PanelFile, PanelTab, file_name};
use vibest_state::pulls::PullState;
use vibest_state::watch::{List, reading};

use super::comments::OpenedSource;
use super::{ATTENTION, agent};
use crate::Viewers;
use crate::form::Form;
use vibest_client::store::{StandaloneNavigated, StandaloneTarget};

pub(crate) const REST: f64 = 0.15;
pub(crate) const GRACE: f64 = 0.30;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Place {
    Page,
    Overview(ProjectKey),
}

impl Place {
    pub fn on_screen(store: &Store) -> Option<Self> {
        if *store.page() == Page::Attention {
            return Some(Self::Page);
        }
        let project = store.group().filter(|_| store.shows(PanelTab::Overview))?;
        Some(Self::Overview(project.key.clone()))
    }

    pub fn has(&self, waiting: &Waiting) -> bool {
        match self {
            Self::Page => true,
            Self::Overview(project) => waiting.group().key == *project,
        }
    }

    /// What its list has: everything waiting in this scope plus any item closed elsewhere while the person still has
    /// unsent words in it. Newest first within each project; on the Attention page items are grouped by project in the
    /// order projects first appear so visual rows, arrows and auto-advance always agree.
    pub fn listed<'a>(
        &self,
        store: &'a Store,
        waiting: Vec<Waiting<'a, 'a>>,
        known: &'a HashMap<AskKey, Known>,
    ) -> Vec<Waiting<'a, 'a>> {
        let closed = known.iter().filter(|(_, known)| known.is_closed);
        let closed = closed.filter_map(|(key, known)| known.waiting(store, key));
        let mut listed: Vec<Waiting> = waiting.into_iter().chain(closed).collect();
        listed.retain(|each| self.has(each));
        listed.sort_by(|a, b| b.at().total_cmp(&a.at()));
        if matches!(self, Self::Page) {
            let mut projects: Vec<ProjectKey> = vec![];
            for each in &listed {
                let key = &each.group().key;
                if !projects.contains(key) {
                    projects.push(key.clone());
                }
            }
            let mut grouped = Vec::with_capacity(listed.len());
            for project in &projects {
                grouped.extend(listed.iter().copied().filter(|each| each.group().key == *project));
            }
            listed = grouped;
        }
        listed
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Flyout {
    #[default]
    Closed,
    Hover,
    Held,
}

impl Flyout {
    pub fn is_open(self) -> bool {
        self != Self::Closed
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum OpenTarget {
    Link(AttentionLink),
    File(PanelFile),
    Web(String),
    Issue(IssueRef),
}

impl OpenTarget {
    pub fn name(&self) -> String {
        match self {
            Self::Link(link) if link.kind == AttentionLinkKind::Web => {
                web_host(&link.target).unwrap_or_else(|| link.name.clone())
            }
            Self::Link(link) => link.name.clone(),
            Self::File(file) => file_name(&file.path).to_owned(),
            Self::Web(url) => web_host(url).unwrap_or_else(|| url.clone()),
            Self::Issue(at) => format!("I-{}", at.number),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ReturnLink {
    /// Keyed ancestor (`attention-question`, a Markdown block key, etc.) used when no exact `block_path` is stored.
    pub scope: String,
    /// Element key or raw Markdown link href to focus.
    pub key: String,
    /// Exact canonical path of the Markdown text block pressed in the question body, so duplicate links return to the
    /// pressed occurrence rather than the first match.
    pub block_path: Option<String>,
}

impl ReturnLink {
    pub fn key(scope: impl Into<String>, key: impl Into<String>) -> Self {
        Self {
            scope: scope.into(),
            key: key.into(),
            block_path: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct OpenThing {
    pub target: OpenTarget,
    /// Place among the question's in-place links, kept separate from `target` so in-page navigation keeps the
    /// thumbnail strip and Left/Right stepping (taking the destination's place when the question links it too).
    pub among_link: Option<AttentionLink>,
    pub unfolded: bool,
    /// Pressed link or issue chip that opened this view; `None` when switched from thumbnails or arrow keys.
    pub return_to: Option<ReturnLink>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RevealLink {
    pub link: ReturnLink,
    pub ring: bool,
    pub mounted: bool,
}

/// State per scope (`Page::Attention` or one project's `Overview`).
pub(crate) struct ScopeState {
    pub selected: Option<AskKey>,
    /// Inside a project: true when showing the Attention view, false when showing Overview's landing page.
    pub inside: bool,
    pub open: Option<OpenThing>,
    pub comments_list_open: bool,
    /// Link to focus and reveal after an open thing closes and `reading::remember` restores scroll on mount.
    pub reveal_link: Option<RevealLink>,
    pub flyout: Flyout,
    pub flyout_timer: TooltipState,
    pub trigger_hovered: bool,
    pub flyout_hovered: bool,
    /// Last seen ordered list of keys, used to advance to the neighbor when the selected question disappears.
    pub last_order: Vec<AskKey>,
}

impl Default for ScopeState {
    fn default() -> Self {
        Self {
            selected: None,
            inside: false,
            open: None,
            comments_list_open: false,
            reveal_link: None,
            flyout: Flyout::Closed,
            flyout_timer: TooltipState::new(REST, GRACE),
            trigger_hovered: false,
            flyout_hovered: false,
            last_order: vec![],
        }
    }
}

impl ScopeState {
    pub fn close_flyout(&mut self) {
        self.flyout = Flyout::Closed;
        self.flyout_timer = TooltipState::new(REST, GRACE);
        self.trigger_hovered = false;
        self.flyout_hovered = false;
    }
}

/// Text typed in the program's own field for an Attention item without a form.
#[derive(Default)]
pub(crate) struct OwnDraft {
    pub text: TextEdit,
    pub error: Option<&'static str>,
}

impl OwnDraft {
    pub fn is_filled(&self) -> bool {
        !self.text.text.trim().is_empty()
    }
}

/// Async lookup of an open file link in Attention.
pub(crate) struct FileLookup {
    pub key: (AskKey, String),
    pub job: Option<Job<FoundFile>>,
    pub result: Option<FoundFile>,
}

impl FileLookup {
    pub fn is_ready(&self) -> bool {
        self.job.as_ref().is_some_and(Job::is_ready)
    }

    pub fn is_pending(&self) -> bool {
        self.job.is_some()
    }

    pub fn poll(&mut self) -> bool {
        let Some(job) = &mut self.job else { return false };
        let Some(found) = job.take() else { return false };
        self.job = None;
        self.result = Some(found);
        true
    }
}

/// An item or an agent that was shown, as it was when it last waited.
pub(crate) struct Known {
    group: ProjectKey,
    what: What,
    pub is_closed: bool,
    pub lost: Option<String>,
    pub is_told: bool,
}

enum What {
    Item(Box<AttentionInfo>),
    Agent(String),
}

impl Known {
    pub fn new(store: &Store, waiting: &Waiting) -> Self {
        let what = match waiting {
            Waiting::Item(ask) => What::Item(Box::new(ask.ask.info.clone())),
            Waiting::Agent { session, .. } => What::Agent(agent::asked_by_agent_in(store, session).line),
        };
        Self {
            group: waiting.group().key.clone(),
            what,
            is_closed: false,
            lost: None,
            is_told: false,
        }
    }

    pub fn waits(&mut self, store: &Store, waiting: &Waiting) {
        let lost = self.lost.take();
        let is_told = self.is_told && lost.is_some();
        *self = Self {
            lost,
            is_told,
            ..Self::new(store, waiting)
        };
    }

    pub fn stands(&self, store: &Store, key: &AskKey) -> bool {
        self.is_agent() && !store.still_asked(&RowId::session(&key.0, &key.1)).is_empty()
    }

    pub fn has_unsent(&self, form: Option<&Form>, draft: Option<&OwnDraft>, has_comments: bool) -> bool {
        self.lost.is_some()
            || has_comments
            || form.is_some_and(Form::is_filled_in)
            || draft.is_some_and(OwnDraft::is_filled)
    }

    pub fn is_agent(&self) -> bool {
        matches!(self.what, What::Agent(_))
    }

    pub fn asked(&self) -> Option<&str> {
        match &self.what {
            What::Agent(line) if self.is_closed => Some(line),
            _ => None,
        }
    }

    fn waiting<'a>(&'a self, store: &'a Store, key: &'a AskKey) -> Option<Waiting<'a, 'a>> {
        let (group, environment_id) = (store.group_of(&self.group)?, key.0.as_str());
        if let What::Item(info) = &self.what {
            let ask = focus::Attention { info, environment_id };
            return Some(Waiting::Item(OpenAsk { ask, group }));
        }
        let session = group.sessions.iter().find(|s| s.is(environment_id, &key.1))?;
        Some(Waiting::Agent { session, group })
    }
}

pub(crate) fn key_of(ask: &OpenAsk) -> AskKey {
    ask_key(ask.ask.environment_id, ask.ask.info)
}

pub(crate) fn waiting_key(waiting: &Waiting) -> AskKey {
    match waiting {
        Waiting::Item(ask) => key_of(ask),
        Waiting::Agent { session, .. } => (session.environment_id().into(), session.id().into()),
    }
}

pub(crate) fn find<'o, 'g, 's>(listed: &'o [Waiting<'g, 's>], key: Option<&AskKey>) -> Option<&'o Waiting<'g, 's>> {
    listed.iter().find(|each| Some(&waiting_key(each)) == key)
}

pub(crate) fn context_of<'a>(
    waiting: &Waiting<'a, 'a>,
) -> (&'a str, &'a str, Option<&'a vibest_state::model::Session>) {
    match waiting {
        Waiting::Item(ask) => (
            ask.ask.environment_id,
            ask.ask.info.project_id.as_str(),
            asker(ask.group, ask.ask.info, ask.ask.environment_id),
        ),
        Waiting::Agent { session, .. } => (
            session.environment_id(),
            session.session.project_id.as_str(),
            Some(*session),
        ),
    }
}

/// Resolves an Attention issue link (`I-31` or `iss_...`) in the item's environment and project.
pub(crate) fn resolve_issue_ref(
    store: &Store,
    environment_id: &str,
    project_id: &str,
    link: &AttentionLink,
) -> Option<IssueRef> {
    let snapshot = store.snapshot();
    let updates = snapshot
        .state
        .issues
        .iter()
        .filter(|u| u.environment_id == environment_id && u.issue.project_id.as_str() == project_id)
        .map(|u| &u.issue);
    let listed = snapshot
        .issues
        .get(environment_id)
        .and_then(|all| all.get(project_id))
        .into_iter()
        .flatten();
    let mut issues = updates.chain(listed);
    let found = match link.number {
        Some(number) => issues.find(|issue| issue.number.get() == number),
        None => issues.find(|issue| issue.issue_id.as_str() == link.target),
    }?;
    Some(IssueRef::of(environment_id, found))
}

fn clear_viewers(app: &mut App, viewers: Viewers) -> bool {
    let mut changed = false;
    changed |= (viewers.sync_file)(app, None);
    changed |= (viewers.sync_pull)(app, None);
    (viewers.sync_issue)(app, None);
    changed
}

pub(crate) fn clean_link_target(target: &str) -> String {
    let stripped = meanings(target)
        .into_iter()
        .last()
        .map_or_else(|| target.to_owned(), |meaning| meaning.path);
    let without_frag = stripped.split_once('#').map_or(stripped.as_str(), |(before, _)| before);
    without_frag.trim_start_matches("./").to_owned()
}

/// Exact directories known for `ask`: scope roots plus any directory already proven by a link opened from `ask`,
/// ordered longest-first so nested worktrees beat parent folders.
pub(crate) fn known_roots(app: &App, ask: &AskKey, waiting: Option<&Waiting>) -> Vec<String> {
    let mut roots: Vec<String> = Vec::new();
    let mut push = |dir: &str| {
        let clean = dir.trim_end_matches('/');
        if !clean.is_empty() && !roots.iter().any(|existing| existing == clean) {
            roots.push(clean.to_owned());
        }
    };
    if let Some(waiting) = waiting {
        let (env, proj, session) = context_of(waiting);
        let scope = scope_attention(&app[&STORE], env, proj, session);
        for root in &scope.roots {
            push(root);
        }
    }
    if let Some(pages) = app[&ATTENTION].opened_pages.get(ask) {
        for page in pages {
            let OpenedSource::File(file) = &page.source else {
                continue;
            };
            let Some(link) = &page.link else { continue };
            let clean = clean_link_target(&link.target);
            if clean.is_empty() || clean.starts_with('/') {
                continue;
            }
            if let Some(prefix) = file
                .path
                .strip_suffix(clean.as_str())
                .and_then(|before| before.strip_suffix('/'))
            {
                push(prefix);
            }
        }
    }
    roots.sort_by_key(|root| std::cmp::Reverse(root.len()));
    roots
}

pub(crate) fn relative_in_roots<'a>(path: &'a str, roots: &[String]) -> Option<&'a str> {
    roots.iter().find_map(|root| path.strip_prefix(root)?.strip_prefix('/'))
}

fn matching_question_link(links: &[AttentionLink], roots: &[String], file: &PanelFile) -> Option<AttentionLink> {
    let path = file.path.as_str();
    let relative_to_roots: Vec<&str> = roots
        .iter()
        .filter_map(|root| path.strip_prefix(root)?.strip_prefix('/'))
        .collect();
    links
        .iter()
        .filter(|link| {
            matches!(
                link.kind,
                AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document
            )
        })
        .find(|link| {
            let clean = clean_link_target(&link.target);
            if clean.is_empty() {
                return false;
            }
            if clean.starts_with('/') {
                path == clean
            } else {
                relative_to_roots.contains(&clean.as_str())
            }
        })
        .cloned()
}

pub(super) fn matching_question_web_link(links: &[AttentionLink], url: &str) -> Option<AttentionLink> {
    let target = canonical_web_url(url);
    let web = || links.iter().filter(|link| link.kind == AttentionLinkKind::Web);
    web()
        .find(|link| link.target == url)
        .or_else(|| web().find(|link| canonical_web_url(&link.target) == target))
        .cloned()
}

/// Keeps the standalone file, web page, pull request, and issue viewers in step with whatever Attention has open on
/// screen.
pub(crate) fn sync_viewers(app: &mut App) -> bool {
    let Some(viewers) = app[&ATTENTION].viewers else {
        return false;
    };
    let mut changed = false;
    match (viewers.take_navigated_file)(app) {
        Some(StandaloneNavigated::File {
            ask: nav_ask,
            file: nav_file,
        }) => {
            let mut matched_link = super::comments::record_navigated_page(app, &nav_ask, &nav_file);
            let active_place = app[&ATTENTION].active_place(&app[&STORE]);
            if matched_link.is_none()
                && let Some(place) = active_place.as_ref()
                && let (_, Some(waiting)) = app[&ATTENTION].listed(place, &app[&STORE])
                && waiting_key(&waiting) == nav_ask
            {
                let roots = known_roots(app, &nav_ask, Some(&waiting));
                let links = super::links::in_place_links(app, &waiting);
                if let Some(found) = matching_question_link(&links, &roots, &nav_file) {
                    super::comments::record_opened_page(app, &nav_ask, &nav_file, &found);
                    matched_link = Some(found);
                }
            }
            if let Some(place) = active_place
                && app[&ATTENTION]
                    .scopes
                    .get(&place)
                    .is_some_and(|scope| scope.selected.as_ref() == Some(&nav_ask) && scope.open.is_some())
            {
                app[&ATTENTION].file_lookup = None;
                if let Some(open) = app[&ATTENTION]
                    .scopes
                    .get_mut(&place)
                    .and_then(|scope| scope.open.as_mut())
                {
                    open.target = OpenTarget::File(nav_file);
                    if let Some(link) = matched_link {
                        open.among_link = Some(link);
                    }
                }
                changed = true;
            }
        }
        Some(StandaloneNavigated::Web {
            ask: nav_ask,
            url: nav_url,
        }) => {
            let mut matched_link = super::comments::record_navigated_web_page(app, &nav_ask, &nav_url);
            let active_place = app[&ATTENTION].active_place(&app[&STORE]);
            if let Some(place) = active_place.as_ref()
                && let (_, Some(waiting)) = app[&ATTENTION].listed(place, &app[&STORE])
                && waiting_key(&waiting) == nav_ask
            {
                let links = super::links::in_place_links(app, &waiting);
                if let Some(found) = matching_question_web_link(&links, &nav_url)
                    && (matched_link.is_none() || found.target == nav_url)
                {
                    super::comments::record_opened_web_page(app, &nav_ask, &nav_url, &found);
                    matched_link = Some(found);
                }
            }
            if let Some(place) = active_place
                && app[&ATTENTION]
                    .scopes
                    .get(&place)
                    .is_some_and(|scope| scope.selected.as_ref() == Some(&nav_ask) && scope.open.is_some())
            {
                app[&ATTENTION].file_lookup = None;
                if let Some(open) = app[&ATTENTION]
                    .scopes
                    .get_mut(&place)
                    .and_then(|scope| scope.open.as_mut())
                {
                    open.target = OpenTarget::Web(nav_url);
                    if let Some(link) = matched_link {
                        open.among_link = Some(link);
                    }
                }
                changed = true;
            }
        }
        None => {}
    }
    let active = {
        let store = &app[&STORE];
        let Some(place) = Place::on_screen(store) else {
            return changed | clear_viewers(app, viewers);
        };
        if matches!(place, Place::Overview(_)) && !app[&ATTENTION].scopes.get(&place).is_some_and(|s| s.inside) {
            return changed | clear_viewers(app, viewers);
        }
        let (_, shown) = app[&ATTENTION].listed(&place, store);
        let open = app[&ATTENTION]
            .scopes
            .get(&place)
            .and_then(|scope| scope.open.as_ref().map(|open| open.target.clone()));
        shown.zip(open).map(|(waiting, target)| {
            let key = waiting_key(&waiting);
            let (env, proj, session) = context_of(&waiting);
            let group_key = waiting.group().key.clone();
            let scope = scope_attention(store, env, proj, session);
            (key, group_key, env.to_owned(), proj.to_owned(), scope, target)
        })
    };
    let Some((ask, group_key, env_id, proj_id, file_scope, target)) = active else {
        app[&ATTENTION].file_lookup = None;
        return changed | clear_viewers(app, viewers);
    };
    match target {
        OpenTarget::Issue(at) => {
            app[&ATTENTION].file_lookup = None;
            changed |= (viewers.sync_file)(app, None);
            changed |= (viewers.sync_pull)(app, None);
            (viewers.sync_issue)(app, Some(&at));
        }
        OpenTarget::File(file) => {
            app[&ATTENTION].file_lookup = None;
            changed |= (viewers.sync_pull)(app, None);
            (viewers.sync_issue)(app, None);
            super::comments::record_navigated_page(app, &ask, &file);
            changed |= (viewers.sync_file)(app, Some(StandaloneTarget::File { ask, file, mark: None }));
        }
        OpenTarget::Web(url) => {
            app[&ATTENTION].file_lookup = None;
            changed |= (viewers.sync_pull)(app, None);
            (viewers.sync_issue)(app, None);
            super::comments::record_navigated_web_page(app, &ask, &url);
            changed |= (viewers.sync_file)(app, Some(StandaloneTarget::Web { ask, url }));
        }
        OpenTarget::Link(link) => match link.kind {
            AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document => {
                changed |= (viewers.sync_pull)(app, None);
                (viewers.sync_issue)(app, None);
                let lookup_key = (ask.clone(), link.target.clone());
                let needs_start = app[&ATTENTION]
                    .file_lookup
                    .as_ref()
                    .is_none_or(|lookup| lookup.key != lookup_key);
                if needs_start {
                    let job = find_confined_file(&app[&STORE], file_scope, link.target.clone());
                    app[&ATTENTION].file_lookup = Some(FileLookup {
                        key: lookup_key,
                        job: Some(job),
                        result: None,
                    });
                    changed |= (viewers.sync_file)(app, None);
                } else if let Some(FoundFile::Ready(file, mark)) = app[&ATTENTION]
                    .file_lookup
                    .as_ref()
                    .and_then(|lookup| lookup.result.as_ref())
                    .cloned()
                {
                    super::comments::record_opened_page(app, &ask, &file, &link);
                    changed |= (viewers.sync_file)(app, Some(StandaloneTarget::File { ask, file, mark }));
                } else {
                    changed |= (viewers.sync_file)(app, None);
                }
            }
            AttentionLinkKind::Pull => {
                app[&ATTENTION].file_lookup = None;
                changed |= (viewers.sync_file)(app, None);
                (viewers.sync_issue)(app, None);
                let pull_target = link.repository.zip(link.number).and_then(|(repository, number)| {
                    let store = &app[&STORE];
                    let group = store.group_of(&group_key)?;
                    let github = store.github_for(group, &env_id, &proj_id).ok()??;
                    Some((
                        group_key.clone(),
                        env_id.clone(),
                        proj_id.clone(),
                        github,
                        Pull {
                            url: link.target.clone(),
                            repository,
                            tab: FilePull {
                                number,
                                state: PullState::Open,
                                environment_id: Some(env_id.clone()),
                                project_id: Some(proj_id.clone()),
                            },
                        },
                    ))
                });
                changed |= (viewers.sync_pull)(app, pull_target);
            }
            AttentionLinkKind::Issue => {
                app[&ATTENTION].file_lookup = None;
                changed |= (viewers.sync_file)(app, None);
                changed |= (viewers.sync_pull)(app, None);
                let resolved = resolve_issue_ref(&app[&STORE], &env_id, &proj_id, &link);
                (viewers.sync_issue)(app, resolved.as_ref());
            }
            AttentionLinkKind::Web => {
                app[&ATTENTION].file_lookup = None;
                changed |= (viewers.sync_pull)(app, None);
                (viewers.sync_issue)(app, None);
                super::comments::record_opened_web_page(app, &ask, &link.target, &link);
                changed |= (viewers.sync_file)(app, Some(StandaloneTarget::Web { ask, url: link.target }));
            }
        },
    }
    changed
}

/// Picks the next neighbor when the selected question leaves the list (`listed[at+1] || listed[at-1]`).
pub(crate) fn neighbor_after_removal(prev: &[AskKey], current: &[AskKey], removed: &AskKey) -> Option<AskKey> {
    if current.is_empty() {
        return None;
    }
    let Some(at) = prev.iter().position(|k| k == removed) else {
        return current.first().cloned();
    };
    prev[at + 1..]
        .iter()
        .find(|k| current.contains(k))
        .or_else(|| prev[..at].iter().rev().find(|k| current.contains(k)))
        .or_else(|| current.first())
        .cloned()
}

pub(crate) fn still_loading(state: &vibest_state::model::Watched, saved: &AskKey) -> bool {
    if state.local_environment_id.is_none() {
        return true;
    }
    let lists: &[List] = if saved.1.starts_with("att_") {
        &[List::Attention]
    } else {
        &[List::Attention, List::Sessions, List::Statuses]
    };
    lists.iter().any(|list| reading(state, list).any(|id| id == saved.0))
}
