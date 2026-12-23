//! issues.ts: what the panel's Issues tab shows, by status, with its links, its folds and the places a search matches.

use std::collections::{HashMap, HashSet};

use vibest_api::types::{IssueInfo, IssueStatus, SessionState};

use crate::focus::{ISSUE_ORDER, is_closed_issue};
use crate::model::{Session, loudest, session_key, shown_status, status_label};
use crate::panel_data::artifact_rel_path;

/// What a chip, or the row itself, opens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum IssueTarget<'i> {
    /// A file, by its path under the project's artifacts.
    File(&'i str),
    /// The address of a GitHub pull request.
    Pull(&'i str),
    Url(&'i str),
    /// None once the session is over.
    Session(Option<&'i Session>),
}

/// A place the search matches: its bytes in the text, and its place among all matches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Match {
    pub start: usize,
    pub end: usize,
    pub index: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IssueText {
    pub value: String,
    pub matches: Vec<Match>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueChip<'i> {
    pub name: String,
    pub label: IssueText,
    pub target: IssueTarget<'i>,
    pub note: Option<&'static str>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueRow<'i> {
    pub issue: &'i IssueInfo,
    pub title: IssueText,
    pub subtitle: &'static str,
    pub chips: Vec<IssueChip<'i>>,
    pub target: Option<IssueTarget<'i>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueGroup<'i> {
    pub status: IssueStatus,
    pub key: String,
    pub folded: bool,
    pub count: usize,
    pub rows: Vec<IssueRow<'i>>,
}

/// A session that is over.
#[derive(Clone, Debug, PartialEq)]
pub struct PastSession {
    pub title: String,
    pub state: SessionState,
}

/// What the links of the issues lead to: sessions by their key, and the first heading of a file by its path.
#[derive(Clone, Debug, Default)]
pub struct IssueLinks<'i> {
    pub live: HashMap<String, &'i Session>,
    pub past: HashMap<String, PastSession>,
    pub headings: HashMap<String, String>,
}

#[derive(Clone, Copy, Debug)]
pub struct IssueFilter<'f> {
    pub query: &'f str,
    /// Empty for every status.
    pub statuses: &'f HashSet<IssueStatus>,
    pub board: bool,
    /// The groups that were clicked, by their key.
    pub flipped: &'f HashSet<String>,
}

impl IssueFilter<'_> {
    fn fold(&self, status: IssueStatus, empty: bool) -> (String, bool) {
        let key = match self.board {
            true => format!("column-{status}"),
            false => status.to_string(),
        };
        let folded = empty || (self.query.trim().is_empty() && is_closed_issue(status));
        let flipped = self.flipped.contains(&key);
        (key, folded != flipped)
    }
}

/// github-pull.ts: the number of the pull request a GitHub address leads to.
fn github_pull(url: &str) -> Option<&str> {
    let (scheme, rest) = url.split_once("://")?;
    let is = |part: &str, name: &str| part.eq_ignore_ascii_case(name);
    let parts: Vec<&str> = rest.split('/').collect();
    let [host, owner, repository, pull, number, ..] = parts[..] else {
        return None;
    };
    let number = number.split(['?', '#']).next()?;
    let ours = (is(scheme, "https") || is(scheme, "http")) && is(host, "github.com") && is(pull, "pull");
    let named = !owner.is_empty() && !repository.is_empty() && !number.is_empty();
    (ours && named && number.bytes().all(|b| b.is_ascii_digit())).then_some(number)
}

fn issue_row<'i>(
    issue: &'i IssueInfo,
    links: &IssueLinks<'i>,
    mut mark: impl FnMut(&str) -> IssueText,
) -> IssueRow<'i> {
    let title = mark(issue.title.as_str());
    let mut chips = vec![];
    for artifact in &issue.artifacts {
        let link = artifact.as_str();
        chips.push(match (artifact_rel_path(link), github_pull(link)) {
            (Some(rel), _) => {
                let heading = links.headings.get(rel).filter(|heading| !heading.is_empty());
                let file = rel.rsplit('/').next().filter(|file| !file.is_empty()).unwrap_or(rel);
                IssueChip {
                    name: format!("Open artifact {rel}"),
                    label: mark(heading.map_or(file, String::as_str)),
                    target: IssueTarget::File(rel),
                    note: None,
                }
            }
            (None, Some(number)) => IssueChip {
                name: format!("Open pull request #{number}"),
                label: mark(&format!("#{number}")),
                target: IssueTarget::Pull(link),
                note: None,
            },
            (None, None) => IssueChip {
                name: format!("Open link {link}"),
                label: mark(link),
                target: IssueTarget::Url(link),
                note: None,
            },
        });
    }
    let mut statuses = vec![];
    let mut subtitle = match issue.status {
        IssueStatus::Todo => "Not started",
        _ => "",
    };
    for session in &issue.sessions {
        let key = session_key(&session.environment_id, &session.session_id);
        let live = links.live.get(&key).copied();
        let past = links.past.get(&key).filter(|_| live.is_none());
        let archived = past.is_some_and(|past| past.state == SessionState::Archived);
        let state = match live {
            Some(live) => status_label(shown_status(live)),
            None if archived => "Archived",
            None => "Stopped",
        };
        if let Some(live) = live {
            statuses.push(shown_status(live));
        } else if past.is_some() {
            subtitle = state;
        }
        let name = live.map(|live| live.session.title.as_str());
        let name = name
            .or(past.map(|past| past.title.as_str()))
            .filter(|name| !name.is_empty());
        let subject = name
            .filter(|name| *name != session.session_id.as_str())
            .unwrap_or("Untitled session");
        let note = past.map(|_| match archived {
            true => "This session is archived.",
            false => "This session is stopped. Send it a message with vibest send to resume it.",
        });
        let does = if note.is_some() {
            "Session details"
        } else {
            "Open session"
        };
        chips.push(IssueChip {
            name: format!("{does} {subject}"),
            label: mark(&name.map_or("Session".into(), |name| format!("{state} · {name}"))),
            target: IssueTarget::Session(live),
            note,
        });
    }
    if !statuses.is_empty() {
        subtitle = status_label(loudest(statuses));
    }
    let first = |of: fn(&IssueTarget) -> bool| chips.iter().map(|chip| chip.target).find(|target| of(target));
    let target = first(|target| matches!(target, IssueTarget::File(_)))
        .or_else(|| first(|target| matches!(target, IssueTarget::Pull(_))))
        .or_else(|| first(|target| matches!(target, IssueTarget::Session(Some(s)) if s.address.is_some())));
    IssueRow {
        issue,
        title,
        subtitle,
        chips,
        target,
    }
}

/// The groups in board order, and the issue of each match in the order they are shown.
pub fn issue_results<'i>(
    issues: &'i [IssueInfo],
    links: &IssueLinks<'i>,
    filter: &IssueFilter,
) -> (Vec<IssueGroup<'i>>, Vec<&'i IssueInfo>) {
    // ponytail: ASCII case only, so that a match has the same bytes in the text; use a case folding crate for others.
    let needle = filter.query.trim().to_ascii_lowercase();
    let mut hits: Vec<&IssueInfo> = vec![];
    let mut groups = vec![];
    for status in ISSUE_ORDER {
        if !filter.statuses.is_empty() && !filter.statuses.contains(&status) {
            continue;
        }
        let mut listed: Vec<&IssueInfo> = issues.iter().filter(|issue| issue.status == status).collect();
        listed.sort_by_key(|issue| issue.number);
        let (key, folded) = filter.fold(status, listed.is_empty());
        if needle.is_empty() && !listed.is_empty() && folded {
            groups.push(IssueGroup {
                status,
                key,
                folded,
                count: listed.len(),
                rows: vec![],
            });
            continue;
        }
        let before = hits.len();
        let mut rows = vec![];
        for issue in listed {
            let found = hits.len();
            let row = issue_row(issue, links, |value| {
                let mut matches = vec![];
                if !needle.is_empty() {
                    for (start, _) in value.to_ascii_lowercase().match_indices(&needle) {
                        matches.push(Match {
                            start,
                            end: start + needle.len(),
                            index: hits.len(),
                        });
                        hits.push(issue);
                    }
                }
                IssueText {
                    value: value.into(),
                    matches,
                }
            });
            if needle.is_empty() || hits.len() > found {
                rows.push(row);
            }
        }
        if rows.is_empty() && !filter.board {
            continue;
        }
        let (key, folded) = filter.fold(status, rows.is_empty());
        if folded {
            hits.truncate(before);
        }
        groups.push(IssueGroup {
            status,
            key,
            folded,
            count: rows.len(),
            rows,
        });
    }
    (groups, hits)
}
