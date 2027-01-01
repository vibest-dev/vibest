//! pulls.ts and github-pull.ts: the pull requests of a project's repositories, asked from GitHub with `gh api graphql`.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use jiff::Timestamp;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use vibest_api::types::ProjectRepository;

use crate::model::{HERE_WITHIN, ThemeColor};
use crate::worktrees::{OwnerSession, Worktree, sole_title};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PullState {
    Open,
    Draft,
    Merged,
    Closed,
}

pub const PULL_STATES: [PullState; 4] = [PullState::Open, PullState::Draft, PullState::Merged, PullState::Closed];

impl PullState {
    pub fn label(self) -> &'static str {
        match self {
            PullState::Open => "Open",
            PullState::Draft => "Draft",
            PullState::Merged => "Merged",
            PullState::Closed => "Closed",
        }
    }

    pub fn color(self) -> ThemeColor {
        match self {
            PullState::Open => ThemeColor::Ansi2,
            PullState::Draft => ThemeColor::Muted,
            PullState::Merged => ThemeColor::Ansi5,
            PullState::Closed => ThemeColor::Ansi1,
        }
    }
}

/// A pull request on GitHub.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitHubPull {
    /// `owner/name`, in lowercase.
    pub repository: String,
    pub number: u64,
}

/// The pull request or issue (`kind` = `"pull"` or `"issues"`) a GitHub link names.
pub fn github_item(url: &str, kind: &str) -> Option<GitHubPull> {
    let url = url.trim().to_ascii_lowercase();
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let mut parts = rest.strip_prefix(GITHUB)?.split(['/', '?', '#']);
    let (owner, name, seg) = (parts.next()?, parts.next()?, parts.next()?);
    let number: u64 = parts.next()?.parse().ok()?;
    (!owner.is_empty() && !name.is_empty() && seg == kind && number > 0).then(|| GitHubPull {
        repository: format!("{owner}/{name}"),
        number,
    })
}

/// The pull request a link opens; None for another link.
pub fn github_pull(url: &str) -> Option<GitHubPull> {
    github_item(url, "pull")
}

const GITHUB: &str = "github.com/";

/// `owner/name` of a remote that is on GitHub.
pub fn github_name(remote: &str) -> Option<&str> {
    remote.strip_prefix(GITHUB)
}

/// A repository of the project that is on GitHub.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct GitHubFolder {
    pub path: String,
    /// `owner/name`.
    pub name: String,
}

pub fn github_repositories(repositories: &[ProjectRepository]) -> Vec<GitHubFolder> {
    repositories
        .iter()
        .filter_map(|repository| {
            Some(GitHubFolder {
                path: repository.path.clone(),
                name: github_name(repository.identity.as_ref()?)?.into(),
            })
        })
        .collect()
}

/// What keeps a pull request from being merged.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Blocker {
    Checks,
    Conflicts,
    Changes,
}

pub const BLOCKERS: [Blocker; 3] = [Blocker::Checks, Blocker::Conflicts, Blocker::Changes];

impl Blocker {
    pub fn label(self) -> &'static str {
        match self {
            Blocker::Checks => "Failing checks",
            Blocker::Conflicts => "Merge conflicts",
            Blocker::Changes => "Changes requested",
        }
    }
}

/// How far the checks and the review of an open pull request are when they do not block it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Progress {
    ChecksRunning,
    ChecksPassed,
    NotReviewed,
    Approved,
}

impl Progress {
    pub fn label(self) -> &'static str {
        match self {
            Progress::ChecksRunning => "Checks running",
            Progress::ChecksPassed => "Checks passed",
            Progress::NotReviewed => "Not reviewed",
            Progress::Approved => "Approved",
        }
    }

    pub fn is_done(self) -> bool {
        matches!(self, Progress::ChecksPassed | Progress::Approved)
    }
}

const ROW: &str = "number title url state isDraft additions deletions updatedAt headRefName";
/// Only an open one has steps before it. They are what GitHub takes long for.
const STEPS: &str = " mergeable reviewDecision commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }";

pub(crate) fn repository_query(name: &str, index: usize, fields: &str) -> String {
    let (owner, name) = name.split_once('/').unwrap_or((name, ""));
    let (owner, name) = (Value::from(owner), Value::from(name));
    format!("r{index}: repository(owner: {owner}, name: {name}) {{ {fields} }}")
}

/// What GitHub is asked for on its own: it gives up on a question for all of them in a large repository.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Connection {
    /// With the drafts.
    Open,
    Merged,
    Closed,
}

pub const CONNECTIONS: [Connection; 3] = [Connection::Open, Connection::Merged, Connection::Closed];

fn connection_of(state: PullState) -> Connection {
    match state {
        PullState::Open | PullState::Draft => Connection::Open,
        PullState::Merged => Connection::Merged,
        PullState::Closed => Connection::Closed,
    }
}

/// Asks for the newest pull requests of each repository in one connection.
pub fn list_query(names: &[String], of: Connection) -> String {
    let (state, steps) = match of {
        Connection::Open => ("OPEN", STEPS),
        Connection::Merged => ("MERGED", ""),
        Connection::Closed => ("CLOSED", ""),
    };
    let newest = format!(
        "pullRequests(first: 100, states: {state}, orderBy: {{field: UPDATED_AT, direction: DESC}}) \
         {{ totalCount nodes {{ {ROW}{steps} }} }}"
    );
    let repositories: Vec<String> = (0..)
        .zip(names)
        .map(|(index, name)| repository_query(name, index, &newest))
        .collect();
    format!("query {{ {} }}", repositories.join(" "))
}

/// Asks for the page of one pull request.
pub fn detail_query(repository: &str, number: u64) -> String {
    let fields = format!("pullRequest(number: {number}) {DETAIL}");
    format!("query {{ {} }}", repository_query(repository, 0, &fields))
}

const DETAIL: &str = "{
      number title url state isDraft body author { login } headRefName baseRefName additions deletions
      files(first: 100) { totalCount nodes { path additions deletions } }
      commits(first: 100) { totalCount nodes { commit { abbreviatedOid messageHeadline committedDate author { name user { login } } } } }
      tip: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { totalCount nodes {
        __typename ... on CheckRun { name conclusion } ... on StatusContext { context state }
      } } } } } }
      reviews(first: 100) { totalCount nodes { author { login } state body submittedAt } }
    }";

/// The data of a reply, or the message of its first error.
pub(crate) fn reply<T: DeserializeOwned>(json: &str) -> Result<T, String> {
    let mut reply: Value = serde_json::from_str(json).map_err(|error| error.to_string())?;
    if let Some(message) = reply["errors"][0]["message"].as_str() {
        return Err(message.into());
    }
    serde_json::from_value(reply["data"].take()).map_err(|error| error.to_string())
}

/// A time of GitHub in milliseconds.
fn time(text: &str) -> i64 {
    text.parse::<Timestamp>().map_or(0, |at| at.as_millisecond())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Nodes<T> {
    #[serde(default)]
    total_count: usize,
    pub nodes: Vec<T>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub(crate) enum GitHubState {
    Open,
    Merged,
    Closed,
}

pub(crate) fn pull_state(state: GitHubState, draft: bool) -> PullState {
    match state {
        GitHubState::Merged => PullState::Merged,
        GitHubState::Closed => PullState::Closed,
        GitHubState::Open if draft => PullState::Draft,
        GitHubState::Open => PullState::Open,
    }
}

#[derive(Deserialize)]
struct CommitNode<T> {
    commit: T,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Checked<T> {
    status_check_rollup: Option<T>,
}

#[derive(Deserialize)]
struct RollupState {
    state: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListedPull {
    number: u64,
    title: String,
    url: String,
    state: GitHubState,
    is_draft: bool,
    additions: u64,
    deletions: u64,
    updated_at: String,
    head_ref_name: String,
    mergeable: Option<String>,
    review_decision: Option<String>,
    commits: Option<Nodes<CommitNode<Checked<RollupState>>>>,
}

/// What the checks of the last commit say together; None without any.
fn checks(pull: &ListedPull) -> Option<&str> {
    let last = pull.commits.as_ref()?.nodes.first()?;
    Some(&last.commit.status_check_rollup.as_ref()?.state)
}

fn progress(pull: &ListedPull) -> Vec<Progress> {
    if !matches!(pull.state, GitHubState::Open) {
        return vec![];
    }
    let checks = match checks(pull) {
        Some("SUCCESS") => Some(Progress::ChecksPassed),
        Some("PENDING" | "EXPECTED") => Some(Progress::ChecksRunning),
        _ => None,
    };
    let review = match pull.review_decision.as_deref() {
        Some("APPROVED") => Some(Progress::Approved),
        Some("REVIEW_REQUIRED") => Some(Progress::NotReviewed),
        _ => None,
    };
    checks.into_iter().chain(review).collect()
}

fn blockers(pull: &ListedPull) -> Vec<Blocker> {
    if !matches!(pull.state, GitHubState::Open) {
        return vec![];
    }
    let failed = checks(pull).is_some_and(|state| ["FAILURE", "ERROR"].contains(&state));
    let conflicts = pull.mergeable.as_deref() == Some("CONFLICTING");
    let changes = pull.review_decision.as_deref() == Some("CHANGES_REQUESTED");
    [
        (Blocker::Checks, failed),
        (Blocker::Conflicts, conflicts),
        (Blocker::Changes, changes),
    ]
    .into_iter()
    .filter_map(|(blocker, blocks)| blocks.then_some(blocker))
    .collect()
}

/// A repository whose pull requests were asked for.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct GitHubRepository {
    pub name: String,
    pub worktrees: Vec<Worktree>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRow {
    pub url: String,
    pub repository: String,
    pub number: u64,
    pub title: String,
    pub state: PullState,
    pub additions: u64,
    pub deletions: u64,
    /// In milliseconds.
    pub updated_at: i64,
    pub blockers: Vec<Blocker>,
    #[serde(skip)]
    pub progress: Vec<Progress>,
    #[serde(skip)]
    pub branch: String,
    /// The session that works on its branch.
    pub agent: Option<String>,
}

/// How many pull requests GitHub returned of how many there are.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Loaded {
    pub loaded: usize,
    pub total: usize,
}

impl Loaded {
    fn cut(self) -> bool {
        self.loaded < self.total
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PullTotals {
    pub open: Loaded,
    pub merged: Loaded,
    pub closed: Loaded,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PullList {
    pub rows: Vec<PullRow>,
    pub totals: PullTotals,
}

impl PullList {
    /// Takes what GitHub has now in one connection. A pull request that was just merged is there once.
    pub fn renew(&mut self, of: Connection, rows: Vec<PullRow>, total: Loaded) {
        let urls: HashSet<&str> = rows.iter().map(|row| row.url.as_str()).collect();
        self.rows
            .retain(|row| connection_of(row.state) != of && !urls.contains(row.url.as_str()));
        self.rows.extend(rows);
        match of {
            Connection::Open => self.totals.open = total,
            Connection::Merged => self.totals.merged = total,
            Connection::Closed => self.totals.closed = total,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepositoryPulls {
    pull_requests: Nodes<ListedPull>,
}

/// The reply to `list_query` for the same repositories in the same order.
pub fn pull_rows(
    json: &str,
    repositories: &[GitHubRepository],
    owners: &[OwnerSession],
) -> Result<(Vec<PullRow>, Loaded), String> {
    let mut data: BTreeMap<String, RepositoryPulls> = reply(json)?;
    let (mut rows, mut total) = (vec![], Loaded::default());
    for (index, repository) in repositories.iter().enumerate() {
        let agent = |branch: &str| {
            let tree = repository
                .worktrees
                .iter()
                .find(|worktree| worktree.branch.as_deref() == Some(branch))?;
            sole_title(owners, &tree.path).map(String::from)
        };
        let Some(pulls) = data.remove(&format!("r{index}")) else {
            return Err(format!("GitHub did not answer for {}", repository.name));
        };
        let page = pulls.pull_requests;
        total.loaded += page.nodes.len();
        total.total += page.total_count;
        rows.extend(page.nodes.into_iter().map(|pull| PullRow {
            repository: repository.name.clone(),
            state: pull_state(pull.state, pull.is_draft),
            updated_at: time(&pull.updated_at),
            blockers: blockers(&pull),
            progress: progress(&pull),
            agent: agent(&pull.head_ref_name),
            branch: pull.head_ref_name,
            url: pull.url,
            number: pull.number,
            title: pull.title,
            additions: pull.additions,
            deletions: pull.deletions,
        }));
    }
    Ok((rows, total))
}

/// An empty set filters nothing.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PullFilter {
    pub query: String,
    pub states: HashSet<PullState>,
    pub blockers: HashSet<Blocker>,
    pub agents: HashSet<String>,
}

impl PullFilter {
    fn searching(&self) -> bool {
        !self.query.trim().is_empty()
    }

    pub fn filtering(&self) -> bool {
        self.searching() || !self.states.is_empty() || !self.blockers.is_empty() || !self.agents.is_empty()
    }

    fn keeps(&self, row: &PullRow) -> bool {
        let query = self.query.trim().to_lowercase();
        let query = query.strip_prefix('#').unwrap_or(&query);
        (query.is_empty() || row.title.to_lowercase().contains(query) || row.number.to_string().starts_with(query))
            && (self.states.is_empty() || self.states.contains(&row.state))
            && (self.blockers.is_empty() || row.blockers.iter().any(|blocker| self.blockers.contains(blocker)))
            && (self.agents.is_empty() || row.agent.as_ref().is_some_and(|agent| self.agents.contains(agent)))
    }
}

/// The expanded groups, and those folded in a search, which opens all of them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Folds {
    pub expanded: HashSet<PullState>,
    pub search: HashSet<PullState>,
}

impl Default for Folds {
    fn default() -> Self {
        Self {
            expanded: HashSet::from([PullState::Open]),
            search: HashSet::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PullGroup<'a> {
    pub state: PullState,
    pub rows: Vec<&'a PullRow>,
    pub count: String,
    pub folded: bool,
}

pub fn pull_groups<'a>(list: &'a PullList, filter: &PullFilter, folds: &Folds) -> Vec<PullGroup<'a>> {
    let mut shown: Vec<&PullRow> = list.rows.iter().filter(|row| filter.keeps(row)).collect();
    shown.sort_by_key(|row| std::cmp::Reverse(row.updated_at));
    let count = |state: PullState, shown: usize| {
        let page = match state {
            PullState::Open | PullState::Draft => list.totals.open,
            PullState::Merged => list.totals.merged,
            PullState::Closed => list.totals.closed,
        };
        if filter.filtering() || !page.cut() {
            shown.to_string()
        } else if matches!(state, PullState::Open | PullState::Draft) {
            // GitHub counts drafts as open.
            format!("{shown}+")
        } else {
            format!("{shown} of {}", page.total)
        }
    };
    let group = |state: PullState| {
        let rows: Vec<&PullRow> = shown.iter().copied().filter(|row| row.state == state).collect();
        (!rows.is_empty()).then(|| PullGroup {
            state,
            count: count(state, rows.len()),
            rows,
            folded: if filter.searching() {
                folds.search.contains(&state)
            } else {
                !folds.expanded.contains(&state)
            },
        })
    };
    PULL_STATES.into_iter().filter_map(group).collect()
}

/// What a search does not say otherwise: GitHub returned only the newest. None when it returned all.
pub fn searched_note(totals: &PullTotals) -> Option<String> {
    let cut: Vec<String> = [
        ("open", totals.open),
        ("merged", totals.merged),
        ("closed", totals.closed),
    ]
    .into_iter()
    .filter(|(_, page)| page.cut())
    .map(|(name, page)| format!("{} {name}", page.loaded))
    .collect();
    (!cut.is_empty()).then(|| format!("Only the newest {} pull requests were searched.", cut.join(", ")))
}

/// Says that a list was cut; None for a whole one.
pub fn shown_of(shown: usize, total: usize, noun: &str) -> Option<String> {
    (shown < total).then(|| format!("Showing the first {shown} of {total} {noun}."))
}

/// The agents that have a pull request.
pub fn pull_agents(rows: &[PullRow]) -> BTreeSet<&str> {
    rows.iter().filter_map(|row| row.agent.as_deref()).collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckState {
    Pass,
    Fail,
    Pending,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PullCheck {
    pub name: String,
    pub state: CheckState,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PullFile {
    pub path: String,
    pub additions: u64,
    pub deletions: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PullCommit {
    pub oid: String,
    pub headline: String,
    pub at: i64,
    pub author: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PullReview {
    pub author: Option<String>,
    /// In words.
    pub state: String,
    pub body: String,
    pub at: Option<i64>,
}

/// The page of a pull request. A count can be larger than its list, which GitHub cuts at 100.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullDetail {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: PullState,
    pub body: String,
    pub author: Option<String>,
    pub head: String,
    pub base: String,
    pub additions: u64,
    pub deletions: u64,
    pub files: Vec<PullFile>,
    pub file_count: usize,
    pub commits: Vec<PullCommit>,
    pub commit_count: usize,
    pub checks: Vec<PullCheck>,
    pub check_count: usize,
    pub passed: usize,
    pub reviews: Vec<PullReview>,
    pub review_count: usize,
}

#[derive(Deserialize)]
struct User {
    login: String,
}

#[derive(Deserialize)]
struct CommitAuthor {
    name: Option<String>,
    user: Option<User>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    abbreviated_oid: String,
    message_headline: String,
    committed_date: String,
    author: Option<CommitAuthor>,
}

#[derive(Deserialize)]
struct Contexts {
    contexts: Nodes<CheckNode>,
}

/// A check run has a name and a conclusion, a status a context and a state.
#[derive(Deserialize)]
struct CheckNode {
    #[serde(alias = "context")]
    name: Option<String>,
    #[serde(alias = "conclusion")]
    state: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Review {
    author: Option<User>,
    state: String,
    body: String,
    submitted_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DetailReply {
    number: u64,
    title: String,
    url: String,
    state: GitHubState,
    is_draft: bool,
    body: String,
    author: Option<User>,
    head_ref_name: String,
    base_ref_name: String,
    additions: u64,
    deletions: u64,
    files: Nodes<PullFile>,
    commits: Nodes<CommitNode<Commit>>,
    tip: Nodes<CommitNode<Checked<Contexts>>>,
    reviews: Nodes<Review>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DetailRepository {
    pull_request: Option<DetailReply>,
}

fn check_state(state: Option<&str>) -> CheckState {
    match state {
        Some("SUCCESS" | "NEUTRAL" | "SKIPPED") => CheckState::Pass,
        None | Some("" | "PENDING" | "EXPECTED") => CheckState::Pending,
        _ => CheckState::Fail,
    }
}

fn review_label(state: String) -> String {
    match state.as_str() {
        "APPROVED" => "Approved",
        "CHANGES_REQUESTED" => "Requested changes",
        "COMMENTED" => "Commented",
        "DISMISSED" => "Dismissed",
        "PENDING" => "Pending",
        _ => return state,
    }
    .into()
}

/// The reply to `detail_query`.
pub fn pull_detail(json: &str) -> Result<PullDetail, String> {
    let mut data: BTreeMap<String, DetailRepository> = reply(json)?;
    let pull = data.remove("r0").and_then(|repository| repository.pull_request);
    let pull = pull.ok_or("Pull request not found")?;
    let tip = pull.tip.nodes.into_iter().next();
    let contexts = tip.and_then(|node| node.commit.status_check_rollup);
    let (check_count, checks) = contexts.map_or((0, vec![]), |rollup| {
        (rollup.contexts.total_count, rollup.contexts.nodes)
    });
    let checks: Vec<PullCheck> = checks
        .into_iter()
        .map(|check| PullCheck {
            state: check_state(check.state.as_deref()),
            name: check.name.unwrap_or_default(),
        })
        .collect();
    let commit = |CommitNode { commit }: CommitNode<Commit>| PullCommit {
        oid: commit.abbreviated_oid,
        headline: commit.message_headline,
        at: time(&commit.committed_date),
        author: commit
            .author
            .and_then(|author| author.user.map(|user| user.login).or(author.name)),
    };
    let review = |review: Review| PullReview {
        author: review.author.map(|author| author.login),
        state: review_label(review.state),
        body: review.body,
        at: review.submitted_at.as_deref().map(time),
    };
    Ok(PullDetail {
        number: pull.number,
        title: pull.title,
        url: pull.url,
        state: pull_state(pull.state, pull.is_draft),
        body: pull.body,
        author: pull.author.map(|author| author.login),
        head: pull.head_ref_name,
        base: pull.base_ref_name,
        additions: pull.additions,
        deletions: pull.deletions,
        file_count: pull.files.total_count,
        files: pull.files.nodes,
        commit_count: pull.commits.total_count,
        commits: pull.commits.nodes.into_iter().map(commit).collect(),
        passed: checks.iter().filter(|check| check.state == CheckState::Pass).count(),
        checks,
        check_count,
        review_count: pull.reviews.total_count,
        reviews: pull.reviews.nodes.into_iter().map(review).collect(),
    })
}

/// What is said when there is no line to GitHub.
const OFFLINE: &str = "Offline";
/// What is said when GitHub took too long, or gave up.
pub(crate) const NO_ANSWER: &str = "GitHub did not answer";

/// What herdr-core says of a machine it cannot reach, and what is said when the core of this computer went away.
const AWAY: &str = "is unreachable|still connecting to|lost the line to|didn't answer within|needs a login";
const CORE_GONE: &str = "lost the core|no reply from core|the core stopped|the core restarted";

fn install(machine: Option<&str>) -> String {
    format!("Install the GitHub CLI on {}", machine.unwrap_or(HERE_WITHIN))
}

fn sign_in(machine: Option<&str>) -> String {
    format!("Run gh auth login on {}", machine.unwrap_or(HERE_WITHIN))
}

/// The notice says what to do first, or that GitHub cannot be reached or did not answer: nothing has failed here.
pub fn is_no_failure(notice: &str, machine: Option<&str>) -> bool {
    [install(machine), sign_in(machine), OFFLINE.into(), NO_ANSWER.into()].contains(&notice.into())
}

fn says(text: &str, any: &str) -> bool {
    let text = text.to_lowercase();
    any.split('|').any(|each| text.contains(each))
}

/// What to do about `gh` that could not be started. `machine` is None for this one.
pub fn gh_not_started(error: &str, machine: Option<&str>) -> String {
    if says(error, AWAY) || says(error, CORE_GONE) {
        OFFLINE.into()
    } else if says(error, "no such file|not found|not installed|enoent") {
        install(machine)
    } else {
        NO_ANSWER.into()
    }
}

/// What to do about `gh` that ended with an error.
pub fn gh_failed(code: i32, stderr: &str, machine: Option<&str>) -> String {
    if code == 127 {
        install(machine)
    } else if code == 4 || says(stderr, "gh auth login|http 401|bad credentials") {
        sign_in(machine)
    } else if says(stderr, "error connecting|dial tcp|no such host|network is unreachable") {
        OFFLINE.into()
    } else {
        NO_ANSWER.into()
    }
}
