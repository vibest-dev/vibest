//! issues.ts: the groups, rows, links and search matches of the Issues page.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use vibest_api::types::{IssueInfo, IssueStatus, SessionState};

use crate::focus::{ISSUE_ORDER, is_closed_issue};
use crate::model::{Session, loudest, session_key, shown_status, status_label};
use crate::panel_data::artifact_rel_path;
use crate::panel_state::IssuesView;
use crate::panel_tabs::file_name;
use crate::pulls::github_pull;

/// A place the search found: bytes of the text, and its number among all the matches.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct IssueMatch {
    pub start: usize,
    pub end: usize,
    pub index: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct IssueText {
    pub value: String,
    pub matches: Vec<IssueMatch>,
}

/// What a click opens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum IssueTarget<'a> {
    /// The path below the folder of artifacts.
    File(&'a str),
    Pull(&'a str),
    Url(&'a str),
    /// None when the session is over.
    Session(Option<&'a Session>),
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueChip<'a> {
    pub name: String,
    pub label: IssueText,
    pub target: IssueTarget<'a>,
    /// Why the session cannot be opened.
    pub note: Option<&'static str>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueRow<'a> {
    pub issue: &'a IssueInfo,
    pub title: IssueText,
    pub subtitle: &'static str,
    pub chips: Vec<IssueChip<'a>>,
    pub target: Option<IssueTarget<'a>>,
}

impl<'a> IssueRow<'a> {
    /// What a click on the card opens: an issue without a file, a pull request or a session leads to its first link.
    pub fn opens(&self) -> Option<IssueTarget<'a>> {
        let mut targets = self.chips.iter().map(|chip| chip.target);
        self.target
            .or_else(|| targets.find(|target| matches!(target, IssueTarget::Url(_))))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueGroup<'a> {
    pub status: IssueStatus,
    pub key: String,
    pub folded: bool,
    pub count: usize,
    pub rows: Vec<IssueRow<'a>>,
}

/// A session that is over.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct PastSession {
    pub title: String,
    pub state: SessionState,
}

/// What the links of the issues point at.
#[derive(Clone, Copy, Debug)]
pub struct IssueLinks<'a> {
    pub sessions: &'a [Session],
    /// By session key.
    pub past: &'a HashMap<String, PastSession>,
    /// The first heading of each artifact that was read, by its path.
    pub headings: &'a HashMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IssueFilter {
    pub query: String,
    /// Empty shows every status.
    pub statuses: HashSet<IssueStatus>,
    pub view: IssuesView,
    /// The keys of the groups a click opened or folded.
    pub flipped: HashSet<String>,
}

impl IssueFilter {
    /// The key of a status's group, and whether the group is folded: one that is over is, except in a search, and an
    /// empty one is.
    pub fn fold(&self, status: IssueStatus, empty: bool) -> (String, bool) {
        let key = match self.view {
            IssuesView::Board => format!("column-{status}"),
            IssuesView::List => status.to_string(),
        };
        let folded = empty || (self.query.trim().is_empty() && is_closed_issue(status));
        let folded = folded != self.flipped.contains(&key);
        (key, folded)
    }
}

struct Search<'a> {
    needle: String,
    /// The issue of each match.
    hits: Vec<&'a IssueInfo>,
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

impl<'a> Search<'a> {
    fn mark(&mut self, issue: &'a IssueInfo, value: &str) -> IssueText {
        let mut matches = vec![];
        if !self.needle.is_empty() {
            let (lower, starts) = lowered(value);
            for (at, _) in lower.match_indices(&self.needle) {
                matches.push(IssueMatch {
                    start: starts[at],
                    end: starts[at + self.needle.len()],
                    index: self.hits.len(),
                });
                self.hits.push(issue);
            }
        }
        IssueText {
            value: value.into(),
            matches,
        }
    }
}

const ARCHIVED: &str = "This session is archived.";
const STOPPED: &str = "This session is stopped. Send it a message with vibest send to resume it.";

fn issue_row<'a>(issue: &'a IssueInfo, links: &IssueLinks<'a>, search: &mut Search<'a>) -> IssueRow<'a> {
    let title = search.mark(issue, &issue.title);
    let mut chips = vec![];
    for reference in &issue.artifacts {
        let reference = reference.as_str();
        chips.push(if let Some(path) = artifact_rel_path(reference) {
            let heading = links.headings.get(path).filter(|heading| !heading.is_empty());
            IssueChip {
                name: format!("Open artifact {path}"),
                label: search.mark(issue, heading.map_or(file_name(path), String::as_str)),
                target: IssueTarget::File(path),
                note: None,
            }
        } else if let Some(pull) = github_pull(reference) {
            let label = format!("#{}", pull.number);
            IssueChip {
                name: format!("Open pull request {label}"),
                label: search.mark(issue, &label),
                target: IssueTarget::Pull(reference),
                note: None,
            }
        } else {
            IssueChip {
                name: format!("Open link {reference}"),
                label: search.mark(issue, reference),
                target: IssueTarget::Url(reference),
                note: None,
            }
        });
    }
    let mut statuses = vec![];
    let mut subtitle = if issue.status == IssueStatus::Todo {
        "Not started"
    } else {
        ""
    };
    for reference in &issue.sessions {
        let live = links
            .sessions
            .iter()
            .find(|s| s.is(&reference.environment_id, &reference.session_id));
        let past = links
            .past
            .get(&session_key(&reference.environment_id, &reference.session_id));
        let (state, note) = match (live, past) {
            (Some(live), _) => {
                statuses.push(shown_status(live));
                (status_label(shown_status(live)), None)
            }
            (None, None) => ("Stopped", None),
            (None, Some(past)) => {
                let over = match past.state {
                    SessionState::Archived => ("Archived", Some(ARCHIVED)),
                    _ => ("Stopped", Some(STOPPED)),
                };
                subtitle = over.0;
                over
            }
        };
        let name = [live.map(|s| &s.session.title), past.map(|past| &past.title)]
            .into_iter()
            .flatten()
            .find(|title| !title.is_empty());
        let subject = name.filter(|name| **name != *reference.session_id);
        let label = name.map_or("Session".into(), |name| format!("{state} · {name}"));
        chips.push(IssueChip {
            name: format!(
                "{} {}",
                if note.is_some() {
                    "Session details"
                } else {
                    "Open session"
                },
                subject.map_or("Untitled session", String::as_str)
            ),
            label: search.mark(issue, &label),
            target: IssueTarget::Session(live),
            note,
        });
    }
    if !statuses.is_empty() {
        subtitle = status_label(loudest(statuses));
    }
    let find = |opens: fn(&IssueTarget) -> bool| chips.iter().map(|chip| chip.target).find(opens);
    let target = find(|target| matches!(target, IssueTarget::File(_)))
        .or_else(|| find(|target| matches!(target, IssueTarget::Pull(_))))
        .or_else(|| find(|target| matches!(target, IssueTarget::Session(Some(s)) if s.address.is_some())));
    IssueRow {
        issue,
        title,
        subtitle,
        chips,
        target,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueResults<'a> {
    pub groups: Vec<IssueGroup<'a>>,
    /// The issue of each match, in the order they are shown.
    pub hits: Vec<&'a IssueInfo>,
}

/// The issues from what waits for the person to what is over, each group by number. What is over is folded, except in
/// a search; the board keeps an empty column, folded.
pub fn issue_results<'a>(
    issues: impl IntoIterator<Item = &'a IssueInfo>,
    links: &IssueLinks<'a>,
    filter: &IssueFilter,
) -> IssueResults<'a> {
    let issues: Vec<&IssueInfo> = issues.into_iter().collect();
    let mut search = Search {
        needle: filter.query.trim().to_lowercase(),
        hits: vec![],
    };
    let searching = !search.needle.is_empty();
    let mut groups = vec![];
    for status in ISSUE_ORDER {
        if !filter.statuses.is_empty() && !filter.statuses.contains(&status) {
            continue;
        }
        let mut own: Vec<&IssueInfo> = issues.iter().copied().filter(|issue| issue.status == status).collect();
        own.sort_by_key(|issue| issue.number);
        let (key, folded) = filter.fold(status, own.is_empty());
        if folded && !searching && !own.is_empty() {
            groups.push(IssueGroup {
                status,
                key,
                folded,
                count: own.len(),
                rows: vec![],
            });
            continue;
        }
        let first_hit = search.hits.len();
        let mut rows = vec![];
        for issue in own {
            let before = search.hits.len();
            let row = issue_row(issue, links, &mut search);
            if !searching || search.hits.len() > before {
                rows.push(row);
            }
        }
        if rows.is_empty() && filter.view == IssuesView::List {
            continue;
        }
        let (key, folded) = filter.fold(status, rows.is_empty());
        if folded {
            search.hits.truncate(first_hit);
        }
        groups.push(IssueGroup {
            status,
            key,
            folded,
            count: rows.len(),
            rows,
        });
    }
    IssueResults {
        groups,
        hits: search.hits,
    }
}
