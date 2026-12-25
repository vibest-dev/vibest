//! panel-state.ts: what the side panel shows for each project.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Deserializer, Serialize};

use crate::panel_tabs::{PanelFile, PanelTab, close_tab, open_tabs, pinned_first};
use crate::pulls::PullState;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IssuesView {
    #[default]
    Board,
    List,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum PanelItem {
    Tab(PanelTab),
    File(PanelFile),
}

/// The numbers on the tabs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PanelBadges {
    pub agents: usize,
    pub issues: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelState {
    pub badges: PanelBadges,
    #[serde(deserialize_with = "saved_tabs")]
    pub open: Vec<PanelTab>,
    pub files: Vec<PanelFile>,
    /// The file the next one replaces, until it is kept.
    pub preview: Option<PanelFile>,
    pub active: PanelItem,
    pub issues_view: IssuesView,
    /// The keys of the groups a click opened or folded.
    pub flipped: Vec<String>,
    pub files_tree_open: bool,
    /// Only the client has the changed files beside the change.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub changes_list_hidden: bool,
    pub md_source: bool,
}

fn saved_tabs<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<PanelTab>, D::Error> {
    Vec::<String>::deserialize(deserializer).map(|saved| open_tabs(&saved))
}

impl Default for PanelState {
    fn default() -> PanelState {
        PanelState {
            badges: PanelBadges::default(),
            open: open_tabs(&[]),
            files: vec![],
            preview: None,
            active: PanelItem::Tab(PanelTab::Overview),
            issues_view: IssuesView::Board,
            flipped: vec![],
            files_tree_open: true,
            changes_list_hidden: false,
            md_source: false,
        }
    }
}

/// The panels by project key.
pub type Panels = BTreeMap<String, PanelState>;

pub fn project_panel(panels: &Panels, key: &str) -> PanelState {
    panels.get(key).cloned().unwrap_or_default()
}

/// The page that shows an item: the pages of a project are one.
pub fn panel_child(active: &PanelItem) -> PanelTab {
    match active {
        PanelItem::Tab(tab @ (PanelTab::Files | PanelTab::Changes | PanelTab::Prs)) => *tab,
        PanelItem::Tab(_) => PanelTab::Agents,
        PanelItem::File(file) if file.pull.is_some() => PanelTab::Prs,
        PanelItem::File(_) => PanelTab::Files,
    }
}

impl PanelState {
    /// The file or pull request that is shown.
    pub fn visible_doc(&self) -> Option<&PanelFile> {
        match &self.active {
            PanelItem::Tab(_) => None,
            PanelItem::File(file) => Some(file),
        }
    }

    pub fn visible_file(&self) -> Option<&PanelFile> {
        self.visible_doc().filter(|file| file.pull.is_none())
    }

    fn previews(&self, file: &PanelFile) -> bool {
        self.preview.as_ref().is_some_and(|preview| preview.same(file))
    }

    /// Shows a tab or a file. A file that is not kept takes the place of the preview.
    pub fn open_item(&mut self, item: PanelItem, keep: bool) {
        self.active = item.clone();
        let file = match item {
            PanelItem::Tab(tab) => {
                if !self.open.contains(&tab) {
                    self.open.push(tab);
                }
                return;
            }
            PanelItem::File(file) => file,
        };
        if let Some(open) = self.files.iter_mut().find(|each| each.same(&file)) {
            if file.project.is_some() {
                open.clone_from(&file);
            }
            if keep && self.previews(&file) {
                self.preview = None;
            }
            return;
        }
        let replaced = self.files.iter().position(|each| !keep && self.previews(each));
        match replaced {
            Some(at) => self.files[at] = file.clone(),
            None => self.files.push(file.clone()),
        }
        if !keep {
            self.preview = Some(file);
        }
    }

    pub fn close_item(&mut self, item: &PanelItem) {
        let file = match item {
            PanelItem::Tab(tab) => {
                let (open, next) = close_tab(&self.open, *tab);
                self.open = open;
                if let Some(next) = next
                    && self.active == *item
                {
                    self.active = PanelItem::Tab(next);
                }
                return;
            }
            PanelItem::File(file) => file,
        };
        let shown = self.visible_doc().is_some_and(|doc| doc.same(file));
        let at = self.files.iter().position(|each| each.same(file)).unwrap_or_default();
        self.files.retain(|each| !each.same(file));
        if self.previews(file) {
            self.preview = None;
        }
        if !shown {
            return;
        }
        let next = match self.files.get(at).or(self.files.last()) {
            Some(next) => PanelItem::File(next.clone()),
            None if file.pull.is_some() => PanelItem::Tab(PanelTab::Prs),
            None if file.project.is_some() => PanelItem::Tab(PanelTab::Library),
            None => PanelItem::Tab(PanelTab::Files),
        };
        self.open_item(next, false);
    }

    /// Closes everything but Overview and this item.
    pub fn keep_only(&mut self, item: PanelItem) {
        self.preview = None;
        (self.open, self.files) = match &item {
            PanelItem::Tab(tab) => (pinned_first([*tab]), vec![]),
            PanelItem::File(file) => (pinned_first([]), vec![file.clone()]),
        };
        self.active = item;
    }

    /// The states GitHub gave, by the link of the pull request.
    pub fn set_pull_states(&mut self, states: &HashMap<String, PullState>) {
        let shown = match &mut self.active {
            PanelItem::Tab(_) => None,
            PanelItem::File(file) => Some(file),
        };
        for file in self.files.iter_mut().chain(&mut self.preview).chain(shown) {
            if let (Some(pull), Some(state)) = (&mut file.pull, states.get(&file.path)) {
                pull.state = *state;
            }
        }
    }
}
