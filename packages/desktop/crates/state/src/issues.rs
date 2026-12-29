//! What Issues shows: the groups and their order, what a card says of an issue, the columns of the board that fit and what
//! a search finds. And all that an issue links to, for the page of its own.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::Arc;

use vibest_api::types::{IssueInfo, IssueStatus, SessionState};

use crate::focus::{ISSUE_ORDER, is_closed_issue, rank_of, waits_for_you};
use crate::identity::RowId;
use crate::model::{AgentStatus, Session, millis, shown_status};
use crate::panel_data::artifact_rel_path;
use crate::panel_state::IssuesView;
use crate::panel_tabs::file_name;
use crate::pulls::{PullRow, PullState, github_pull};

/// So many agents a card names.
const NAMED: usize = 3;
/// So many issues that are over show at first, and with each "Show more".
const SOME: usize = 20;

/// A text and where the search found its words in it, in bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IssueText {
    pub value: String,
    pub matches: Vec<Range<usize>>,
}

impl IssueText {
    fn plain(value: impl Into<String>) -> Self {
        Self {
            value: value.into(),
            matches: vec![],
        }
    }
}

/// A session that is over and that no list has, as an archived one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PastSession {
    pub title: String,
    pub harness: String,
    pub state: SessionState,
    /// In milliseconds.
    pub active_at: i64,
}

/// What the links of the issues point at.
#[derive(Clone, Copy, Debug)]
pub struct IssueLinks<'a> {
    /// The ones that run.
    pub sessions: &'a [Session],
    /// The ones that stopped, by session key.
    pub earlier: &'a HashMap<RowId, Arc<Session>>,
    /// By session key. Read for the page of an issue, as the headings are.
    pub past: &'a HashMap<RowId, PastSession>,
    /// The first heading of each artifact, by [`heading_key`].
    pub headings: &'a HashMap<String, String>,
    /// The pull requests of the project that GitHub told of.
    pub pulls: &'a [PullRow],
}

pub fn heading_key(project_id: &str, path: &str) -> String {
    format!("{project_id}/{path}")
}

/// Whether an issue leads to a pull request, whose title and state GitHub knows.
pub fn has_pull(issue: &IssueInfo) -> bool {
    issue.artifacts.iter().any(|reference| github_pull(reference).is_some())
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueFile<'a> {
    /// Below the folder of artifacts.
    pub path: &'a str,
    /// Its first heading, else its name.
    pub title: &'a str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssuePull<'a> {
    pub url: &'a str,
    pub number: u64,
    /// None for one that GitHub did not tell of.
    pub known: Option<&'a PullRow>,
}

impl IssuePull<'_> {
    pub fn state(&self) -> Option<PullState> {
        Some(self.known?.state)
    }

    pub(crate) fn is_open(&self) -> bool {
        matches!(self.state(), Some(PullState::Open | PullState::Draft))
    }
}

/// The pull request a reference points to, with what GitHub told of it.
pub(crate) fn pull_of<'a>(reference: &'a str, pulls: &'a [PullRow]) -> Option<IssuePull<'a>> {
    let pull = github_pull(reference)?;
    let is_it = |row: &&PullRow| row.number == pull.number && row.repository.eq_ignore_ascii_case(&pull.repository);
    Some(IssuePull {
        url: reference,
        number: pull.number,
        known: pulls.iter().find(is_it),
    })
}

/// All pull requests linked on an issue, with what GitHub told of them.
pub fn issue_pulls<'a>(issue: &'a IssueInfo, pulls: &'a [PullRow]) -> Vec<IssuePull<'a>> {
    issue
        .artifacts
        .iter()
        .filter_map(|reference| pull_of(reference, pulls))
        .collect()
}

/// An agent that is over. Its title and the rest are there once they are read.
#[derive(Clone, Debug, PartialEq)]
pub struct EndedAgent<'a> {
    pub environment_id: &'a str,
    pub session_id: &'a str,
    pub title: &'a str,
    pub harness: &'a str,
    pub active_at: Option<i64>,
    pub is_archived: bool,
    /// Its conversation can be opened.
    pub is_listed: bool,
}

impl EndedAgent<'_> {
    /// None until it is read.
    pub fn word(&self) -> Option<&'static str> {
        self.active_at?;
        Some(if self.is_archived { "Archived" } else { "Stopped" })
    }
}

/// All that an issue links to.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct IssueParts<'a> {
    /// The agents that run: what needs the person first, then what is done, then what works, each by its last activity.
    pub agents: Vec<&'a Session>,
    pub ended: Vec<EndedAgent<'a>>,
    pub files: Vec<IssueFile<'a>>,
    pub pulls: Vec<IssuePull<'a>>,
    pub links: Vec<&'a str>,
}

pub fn issue_parts<'a>(issue: &'a IssueInfo, links: &IssueLinks<'a>) -> IssueParts<'a> {
    let mut parts = IssueParts::default();
    for reference in &issue.artifacts {
        let reference = reference.as_str();
        if let Some(path) = artifact_rel_path(reference) {
            let heading = links.headings.get(&heading_key(issue.project_id.as_str(), path));
            let heading = heading.filter(|heading| !heading.is_empty());
            let title = heading.map_or(file_name(path), String::as_str);
            parts.files.push(IssueFile { path, title });
        } else if let Some(pull) = pull_of(reference, links.pulls) {
            parts.pulls.push(pull);
        } else {
            parts.links.push(reference);
        }
    }
    for reference in &issue.sessions {
        let (environment_id, session_id) = (reference.environment_id.as_str(), reference.session_id.as_str());
        if let Some(live) = links.sessions.iter().find(|s| s.is(environment_id, session_id)) {
            parts.agents.push(live);
            continue;
        }
        let key = RowId::session(environment_id, session_id);
        let unread = EndedAgent {
            environment_id,
            session_id,
            title: "",
            harness: "",
            active_at: None,
            is_archived: false,
            is_listed: false,
        };
        parts.ended.push(match (links.earlier.get(&key), links.past.get(&key)) {
            (Some(s), _) => EndedAgent {
                title: &s.session.title,
                harness: &s.session.harness,
                active_at: Some(s.active_at() as i64),
                is_listed: true,
                ..unread
            },
            (None, Some(past)) => EndedAgent {
                title: &past.title,
                harness: &past.harness,
                active_at: Some(past.active_at),
                is_archived: past.state == SessionState::Archived,
                ..unread
            },
            (None, None) => unread,
        });
    }
    parts
        .agents
        .sort_by_key(|s| (rank_of(shown_status(s)), Reverse(s.active_at() as i64)));
    parts.ended.sort_by_key(|agent| Reverse(agent.active_at));
    parts
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FoundIn {
    File,
    Pull,
    Agent,
}

/// Where the search found an issue that has the words neither in its number nor in its title.
#[derive(Clone, Debug, PartialEq)]
pub struct IssueFound {
    pub place: FoundIn,
    pub text: IssueText,
    /// In so many other places too.
    pub more: usize,
}

/// What a card or a row says of an issue.
#[derive(Clone, Debug, PartialEq)]
pub struct IssueRow<'a> {
    pub issue: &'a IssueInfo,
    pub number: IssueText,
    pub title: IssueText,
    /// The agents that need the person or work, three at most.
    pub agents: Vec<&'a Session>,
    pub more_agents: usize,
    pub files: usize,
    pub links: usize,
    /// One that is open, else the newest.
    pub pull: Option<IssuePull<'a>>,
    pub more_pulls: usize,
    pub found: Option<IssueFound>,
    /// It is open and nobody ever worked on it.
    pub wants_agent: bool,
}

/// The best place first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Rank {
    Number,
    NumberStart,
    Title,
    Elsewhere,
}

/// The text in lowercase, and for each byte of it where its character starts in `text`.
fn lowered(text: &str) -> (String, Vec<usize>) {
    let mut lower = String::new();
    let mut starts = vec![];
    for (start, c) in text.char_indices() {
        lower.extend(c.to_lowercase());
        starts.resize(lower.len(), start);
    }
    starts.push(text.len());
    (lower, starts)
}

/// None where the text does not have the words.
fn marked(value: &str, needle: &str) -> Option<IssueText> {
    let (lower, starts) = lowered(value);
    let found = lower.match_indices(needle);
    let matches: Vec<_> = found.map(|(at, _)| starts[at]..starts[at + needle.len()]).collect();
    (!matches.is_empty()).then(|| IssueText {
        value: value.into(),
        matches,
    })
}

struct Found {
    rank: Rank,
    number: IssueText,
    title: IssueText,
    place: Option<IssueFound>,
}

/// Looks for the words in the number, else in the title, else in the paths of the files, the numbers of the pull requests
/// and the names of the agents. What is read only for the page of an issue does not count: the answer is the same whatever
/// was opened before.
fn find(issue: &IssueInfo, parts: &IssueParts, needle: &str) -> Option<Found> {
    let digits = issue.number.to_string();
    let mut found = Found {
        rank: Rank::Number,
        number: IssueText::plain(format!("I-{digits}")),
        title: IssueText::plain(&*issue.title),
        place: None,
    };
    let number = needle.strip_prefix("i-").unwrap_or(needle);
    if needle.is_empty() || digits == number {
        let end = found.number.value.len();
        found
            .number
            .matches
            .extend((!needle.is_empty()).then(|| end - number.len()..end));
        return Some(found);
    }
    if !number.is_empty() && digits.starts_with(number) {
        let start = found.number.value.len() - digits.len();
        found.number.matches.push(start..start + number.len());
        found.rank = Rank::NumberStart;
        return Some(found);
    }
    if let Some(title) = marked(&issue.title, needle) {
        found.title = title;
        found.rank = Rank::Title;
        return Some(found);
    }
    let files = parts.files.iter().map(|file| format!("artifacts/{}", file.path));
    let pulls = parts.pulls.iter().map(|pull| format!("#{}", pull.number));
    let running = parts.agents.iter().map(|s| s.session.title.to_string());
    let stopped = parts.ended.iter().filter(|agent| agent.is_listed);
    let agents = running.chain(stopped.map(|agent| agent.title.to_string()));
    let places = files.map(|path| (FoundIn::File, path));
    let places = places.chain(pulls.map(|number| (FoundIn::Pull, number)));
    let places = places.chain(agents.map(|name| (FoundIn::Agent, name)));
    let mut places = places.filter_map(|(place, words)| Some((place, marked(&words, needle)?)));
    let (place, text) = places.next()?;
    found.place = Some(IssueFound {
        place,
        text,
        more: places.count(),
    });
    found.rank = Rank::Elsewhere;
    Some(found)
}

/// The place of an issue in its group: what needs the person or failed, then how well it was found, then the last change.
type Order = (bool, Rank, Reverse<i64>);

/// None when the search does not find the issue.
fn issue_row<'a>(issue: &'a IssueInfo, links: &IssueLinks<'a>, needle: &str) -> Option<(Order, IssueRow<'a>)> {
    let parts = issue_parts(issue, links);
    let found = find(issue, &parts, needle)?;
    let is_calm = !parts.agents.iter().any(|s| waits_for_you(shown_status(s)));
    let stands = |s: &&Session| {
        let status = shown_status(s);
        waits_for_you(status) || status == AgentStatus::Working
    };
    let mut agents: Vec<&Session> = parts.agents.iter().copied().filter(stands).collect();
    let more_agents = agents.len().saturating_sub(NAMED);
    agents.truncate(NAMED);
    let more_pulls = parts.pulls.len().saturating_sub(1);
    let newest = |pull: &IssuePull| (pull.is_open(), pull.number);
    let row = IssueRow {
        issue,
        number: found.number,
        title: found.title,
        agents,
        more_agents,
        files: parts.files.len(),
        links: parts.links.len(),
        pull: parts.pulls.into_iter().max_by_key(newest),
        more_pulls,
        found: found.place,
        wants_agent: issue.sessions.is_empty() && !is_closed_issue(issue.status),
    };
    let changed = Reverse(millis(&issue.updated_at) as i64);
    Some(((is_calm, found.rank, changed), row))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IssueFilter {
    pub query: String,
    /// Empty shows every status.
    pub statuses: HashSet<IssueStatus>,
    pub view: IssuesView,
    /// The keys of the groups a click opened or folded.
    pub flipped: HashSet<String>,
    /// How many times more of a group was asked for.
    pub more: HashMap<IssueStatus, usize>,
}

impl IssueFilter {
    /// The key of a status's group.
    pub fn key(&self, status: IssueStatus) -> String {
        match self.view {
            IssuesView::Board => format!("column-{status}"),
            IssuesView::List => status.to_string(),
        }
    }

    /// Whether the person looks for something, with words or with statuses: what is found is shown, and what a click folds
    /// then does not stay with the project.
    pub fn is_narrowed(&self) -> bool {
        !self.query.is_empty() || !self.statuses.is_empty()
    }

    /// Whether a status's group is folded: one that is over is, unless the list is narrowed, and a click turns it round.
    fn folds(&self, status: IssueStatus) -> bool {
        (!self.is_narrowed() && is_closed_issue(status)) != self.flipped.contains(&self.key(status))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueGroup<'a> {
    pub status: IssueStatus,
    pub key: String,
    pub folded: bool,
    pub count: usize,
    /// None of a folded group.
    pub rows: Vec<IssueRow<'a>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct IssueResults<'a> {
    pub groups: Vec<IssueGroup<'a>>,
    /// The issues a search found, in the order they are shown.
    pub hits: Vec<&'a IssueInfo>,
}

impl<'a> IssueResults<'a> {
    /// The place of a status among the groups that are open.
    pub fn open_at(&self, status: IssueStatus) -> Option<usize> {
        let mut open = self.groups.iter().filter(|group| !group.folded);
        open.position(|group| group.status == status)
    }

    /// The columns of the board in sight, of which so many fit from the `first` on, and the groups out of sight.
    pub fn columns(&self, first: usize, fit: usize) -> (Vec<&IssueGroup<'a>>, Vec<&IssueGroup<'a>>) {
        let open = self.groups.iter().filter(|group| !group.folded).count();
        let first = first.min(open.saturating_sub(fit));
        let mut at = 0;
        self.groups.iter().partition(|group| {
            let in_sight = !group.folded && (first..first + fit).contains(&at);
            at += usize::from(!group.folded);
            in_sight
        })
    }
}

/// How many columns of at least this width fit whole.
pub fn whole_columns(room: f32, least: f32, gap: f32) -> usize {
    (((room + gap) / (least + gap)) as usize).max(1)
}

/// The issues from what waits for the person to what is over. A group that has none is left out.
pub fn issue_results<'a>(
    issues: impl IntoIterator<Item = &'a IssueInfo>,
    links: &IssueLinks<'a>,
    filter: &IssueFilter,
) -> IssueResults<'a> {
    let needle = filter.query.to_lowercase();
    let mut by_status: HashMap<IssueStatus, Vec<&IssueInfo>> = HashMap::new();
    for issue in issues {
        by_status.entry(issue.status).or_default().push(issue);
    }
    let mut results = IssueResults::default();
    for status in ISSUE_ORDER {
        let is_chosen = filter.statuses.is_empty() || filter.statuses.contains(&status);
        let Some(own) = by_status.remove(&status).filter(|_| is_chosen) else {
            continue;
        };
        let folded = filter.folds(status);
        let (mut count, mut rows) = (own.len(), vec![]);
        if !folded || !needle.is_empty() {
            let mut found: Vec<_> = own
                .into_iter()
                .filter_map(|issue| issue_row(issue, links, &needle))
                .collect();
            found.sort_by_key(|(order, _)| *order);
            count = found.len();
            rows.extend(found.into_iter().map(|(_, row)| row));
        }
        if count == 0 {
            continue;
        }
        if folded {
            rows.clear();
        } else if !needle.is_empty() {
            results.hits.extend(rows.iter().map(|row| row.issue));
        } else if is_closed_issue(status) {
            rows.truncate(SOME * (1 + filter.more.get(&status).copied().unwrap_or_default()));
        }
        results.groups.push(IssueGroup {
            status,
            key: filter.key(status),
            folded,
            count,
            rows,
        });
    }
    results
}
