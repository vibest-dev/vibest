//! panel-tabs.ts and panel-file.ts: the pages and files of the side panel, and their tab strip.

use std::ops::RangeInclusive;

use serde::{Deserialize, Serialize};
use vibest_api::types::IssueInfo;

use crate::content_search::Hit;
use crate::pulls::PullState;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PanelTab {
    Overview,
    Agents,
    Issues,
    Notes,
    Library,
    Files,
    Changes,
    Prs,
    Attention,
}

pub const ALL_TABS: [PanelTab; 9] = [
    PanelTab::Overview,
    PanelTab::Agents,
    PanelTab::Issues,
    PanelTab::Notes,
    PanelTab::Library,
    PanelTab::Files,
    PanelTab::Changes,
    PanelTab::Prs,
    PanelTab::Attention,
];

const PINNED: PanelTab = PanelTab::Overview;
const DEFAULT_OPEN: [PanelTab; 3] = [PanelTab::Overview, PanelTab::Agents, PanelTab::Issues];

impl PanelTab {
    pub fn label(self) -> &'static str {
        match self {
            PanelTab::Overview => "Overview",
            PanelTab::Agents => "Agents",
            PanelTab::Issues => "Issues",
            PanelTab::Notes => "Notes",
            PanelTab::Library => "Library",
            PanelTab::Files => "Files",
            PanelTab::Changes => "Changes",
            PanelTab::Prs => "PRs",
            PanelTab::Attention => "Attention",
        }
    }

    /// Whether all that the page shows is of a repository.
    pub fn needs_repository(self) -> bool {
        matches!(self, PanelTab::Changes | PanelTab::Prs)
    }

    fn name(self) -> String {
        self.label().to_lowercase()
    }
}

pub fn pinned_first(open: impl IntoIterator<Item = PanelTab>) -> Vec<PanelTab> {
    std::iter::once(PINNED)
        .chain(open.into_iter().filter(|tab| *tab != PINNED))
        .collect()
}

/// The open tabs of the saved names; a name that is no tab, or is there twice, is left out.
pub fn open_tabs(saved: &[String]) -> Vec<PanelTab> {
    let mut open: Vec<PanelTab> = vec![];
    for name in saved {
        let tab = ALL_TABS.into_iter().find(|tab| tab.name() == *name);
        open.extend(tab.filter(|tab| !open.contains(tab)));
    }
    if open.is_empty() {
        DEFAULT_OPEN.into()
    } else {
        pinned_first(open)
    }
}

/// The dragged tab takes the place of the tab it is dropped on.
pub fn move_tab(open: &[PanelTab], tab: PanelTab, onto: PanelTab) -> Vec<PanelTab> {
    let mut moved = open.to_vec();
    let place = |tab: PanelTab| open.iter().position(|each| *each == tab && tab != PINNED);
    if let (Some(from), Some(to)) = (place(tab), place(onto)) {
        moved.remove(from);
        moved.insert(to, tab);
    }
    moved
}

pub fn tab_closable(tab: PanelTab, open: &[PanelTab]) -> bool {
    open.len() > 1 && tab != PINNED
}

/// The tabs left after `tab` closed, and the tab that takes its place.
pub fn close_tab(open: &[PanelTab], tab: PanelTab) -> (Vec<PanelTab>, Option<PanelTab>) {
    let mut left = open.to_vec();
    let Some(at) = open.iter().position(|each| *each == tab && tab_closable(tab, open)) else {
        return (left, None);
    };
    left.remove(at);
    let next = left.get(at).or(left.last()).copied();
    (left, next)
}

/// The project a file belongs to, when it is one of its documents.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct FileProject {
    pub directory: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePull {
    pub number: u64,
    pub state: PullState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

impl FilePull {
    pub fn new(number: u64, state: PullState) -> Self {
        Self {
            number,
            state,
            environment_id: None,
            project_id: None,
        }
    }
}

/// An issue, and the project on the machine that has it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueRef {
    pub environment_id: String,
    pub project_id: String,
    pub issue_id: String,
    pub number: u64,
}

impl IssueRef {
    pub fn of(environment_id: &str, issue: &IssueInfo) -> Self {
        Self {
            environment_id: environment_id.into(),
            project_id: issue.project_id.to_string(),
            issue_id: issue.issue_id.to_string(),
            number: issue.number.get(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FileMark {
    Lines(RangeInclusive<usize>),
    Hit(Hit),
    PagePart { selector: String, line: Option<usize> },
}

impl FileMark {
    pub fn lines(&self) -> RangeInclusive<usize> {
        match self {
            Self::Lines(lines) => lines.clone(),
            Self::Hit(hit) => hit.line..=hit.line,
            Self::PagePart { line, .. } => {
                let n = line.unwrap_or(1);
                n..=n
            }
        }
    }
}

/// A run of a workflow, and the session that started it on its machine.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRef {
    pub environment_id: String,
    pub run_id: String,
    pub creator_session_id: String,
    pub title: String,
}

/// A file, a pull request, an issue or a workflow run that is open in the panel. For a pull request `path` is its link,
/// for an issue and a run its id.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelFile {
    pub path: String,
    /// An image opened at a source line, only for this visit.
    #[serde(skip)]
    pub as_text: bool,
    /// The hc machine the file is on; None for this one.
    pub on: Option<String>,
    /// A file of a message, which Vibest put in a folder of its own.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_attachment: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<FileProject>,
    /// When the document was opened last, in milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shown_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pull: Option<Box<FilePull>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<Box<IssueRef>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow: Option<Box<WorkflowRef>>,
}

impl PanelFile {
    pub fn same(&self, other: &PanelFile) -> bool {
        self.path == other.path && self.on == other.on
    }

    /// Whether `path` is one of a folder that somebody works in, and no document of a project and no page of something else.
    pub fn is_on_disk(&self) -> bool {
        self.project.is_none() && self.pull.is_none() && self.issue.is_none() && self.workflow.is_none()
    }

    /// The list page that shows this item beside its list; None for disk files and workflow runs.
    pub fn list_tab(&self) -> Option<PanelTab> {
        if self.issue.is_some() {
            Some(PanelTab::Issues)
        } else if self.pull.is_some() {
            Some(PanelTab::Prs)
        } else if self.project.is_some() {
            Some(PanelTab::Library)
        } else {
            None
        }
    }
}

pub fn file_name(path: &str) -> &str {
    match path.rsplit_once('/') {
        Some((_, name)) if !name.is_empty() => name,
        _ => path,
    }
}
