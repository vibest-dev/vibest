//! panel-tabs.ts and panel-file.ts: the pages and files of the side panel, and their tab strip.

use std::ops::RangeInclusive;

use serde::{Deserialize, Serialize};
use vibest_api::types::IssueInfo;

use crate::content_search::Hit;
use crate::pulls::PullState;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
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
}

pub const ALL_TABS: [PanelTab; 8] = [
    PanelTab::Overview,
    PanelTab::Agents,
    PanelTab::Issues,
    PanelTab::Notes,
    PanelTab::Library,
    PanelTab::Files,
    PanelTab::Changes,
    PanelTab::Prs,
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
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileProject {
    pub directory: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilePull {
    pub number: u64,
    pub state: PullState,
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

#[derive(Debug, PartialEq, Eq)]
pub enum FileMark {
    Lines(RangeInclusive<usize>),
    Hit(Hit),
}

impl FileMark {
    pub fn lines(&self) -> RangeInclusive<usize> {
        match self {
            Self::Lines(lines) => lines.clone(),
            Self::Hit(hit) => hit.line..=hit.line,
        }
    }
}

/// A file, a pull request or an issue that is open in the panel. For a pull request `path` is its link, for an issue its id.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelFile {
    pub path: String,
    /// An image opened at a source line, only for this visit.
    #[serde(skip)]
    pub as_text: bool,
    /// The hc machine the file is on; None for this one.
    pub on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<FileProject>,
    /// When the document was opened last, in milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shown_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pull: Option<FilePull>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<Box<IssueRef>>,
}

impl PanelFile {
    pub fn same(&self, other: &PanelFile) -> bool {
        self.path == other.path && self.on == other.on
    }
}

pub fn file_name(path: &str) -> &str {
    match path.rsplit_once('/') {
        Some((_, name)) if !name.is_empty() => name,
        _ => path,
    }
}

/// The place in the strip of what is shown, tabs first and files after them, and its key.
pub fn active_panel_tab(
    open: &[PanelTab],
    files: &[PanelFile],
    shown: Option<PanelTab>,
    file: Option<&PanelFile>,
) -> Option<(usize, String)> {
    if let Some(file) = file {
        let at = files.iter().position(|each| each.same(file))?;
        let on = file.on.as_deref().unwrap_or_default();
        return Some((open.len() + at, format!("file:{on}:{}", file.path)));
    }
    let shown = shown?;
    let at = open.iter().position(|tab| *tab == shown)?;
    Some((at, format!("tab:{}", shown.name())))
}

const TAB_WIDTH: f32 = 140.;
pub const PANEL_TAB_GAP: f32 = 4.;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PanelTabSize {
    pub width: f32,
    /// Only the icon fits.
    pub compact: bool,
}

pub fn panel_tab_size(room: f32) -> PanelTabSize {
    PanelTabSize {
        width: room.min(TAB_WIDTH),
        compact: room < TAB_WIDTH,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct PanelTabControls {
    pub close: bool,
    /// 0 shows no number.
    pub badge: usize,
}

/// Under the pointer the close button takes the place of the number.
pub fn panel_tab_controls(badge: usize, hovered: bool) -> PanelTabControls {
    PanelTabControls {
        close: hovered,
        badge: if hovered { 0 } else { badge },
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelTabStrip {
    /// How far the strip is scrolled.
    pub left: f32,
    pub fade_left: bool,
    pub fade_right: bool,
    pub hovered: Option<usize>,
}

/// The strip of `count` tabs in `room`: scrolled to `offset`, or just far enough to show the tab `reveal`.
pub fn panel_tab_strip(
    room: f32,
    count: usize,
    offset: f32,
    reveal: Option<usize>,
    pointer: Option<f32>,
) -> PanelTabStrip {
    let width = panel_tab_size(room).width;
    let stride = width + PANEL_TAB_GAP;
    let overflow = (count as f32 * stride - PANEL_TAB_GAP - room).max(0.);
    let mut left = offset.min(overflow).max(0.);
    if let Some(reveal) = reveal {
        let start = reveal as f32 * stride;
        left = left.max(start + width - room).min(start);
    }
    let hovered = pointer.filter(|x| (0. ..room).contains(x)).and_then(|x| {
        let x = x + left;
        let at = (x / stride) as usize;
        (at < count && x % stride < width).then_some(at)
    });
    PanelTabStrip {
        left,
        fade_left: left > 1.,
        fade_right: left < overflow - 1.,
        hovered,
    }
}
