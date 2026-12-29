//! panel-state.ts: what the side panel shows for each project.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::identity::ProjectKey;
use crate::panel_tabs::{PanelFile, PanelTab, open_tabs};
use crate::pulls::PullState;
use crate::split_layout::{Side, SplitLayout};
use crate::worktrees::holding;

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

const OVERVIEW: PanelItem = PanelItem::Tab(PanelTab::Overview);
pub use crate::places::{FIRST, TabDrop};
use crate::places::{Places, Row, Tab};

impl PanelItem {
    pub fn same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::File(a), Self::File(b)) => a.same(b),
            _ => self == other,
        }
    }

    pub fn page(&self) -> PanelTab {
        match self {
            Self::Tab(tab) => *tab,
            Self::File(_) => panel_child(self),
        }
    }

    pub fn file(&self) -> Option<&PanelFile> {
        match self {
            Self::File(file) => Some(file),
            Self::Tab(_) => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileView {
    pub files_tree_open: bool,
    pub md_source: bool,
}

impl Tab for PanelItem {
    fn matches(&self, other: &Self) -> bool {
        self.same(other)
    }
    fn fixed(&self) -> bool {
        *self == OVERVIEW
    }
}

pub type Place = Row<PanelItem, FileView>;
pub type PanelLayout = Places<PanelItem, FileView>;
pub type Moved = crate::places::Moved<PanelItem>;

enum SavedItem {
    Item(PanelItem),
    Gone,
}

impl<'de> Deserialize<'de> for SavedItem {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        Ok(serde_json::from_value(value).map_or(Self::Gone, Self::Item))
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SavedLayout {
    Split {
        tree: SplitLayout,
        places: BTreeMap<String, Row<SavedItem, FileView>>,
    },
    #[serde(rename_all = "camelCase")]
    Single {
        #[serde(default)]
        open: Vec<String>,
        #[serde(default)]
        files: Vec<PanelFile>,
        active: Option<SavedItem>,
        files_tree_open: Option<bool>,
        #[serde(default)]
        md_source: bool,
    },
}

impl From<SavedLayout> for PanelLayout {
    fn from(saved: SavedLayout) -> Self {
        match saved {
            SavedLayout::Split { mut tree, places: rows } => {
                let focused = tree.focused().to_owned();
                let mut focused_gone = false;
                let mut places = BTreeMap::new();
                let mut empty = vec![];
                for (id, row) in rows {
                    let was_gone = matches!(row.tabs.get(row.selected), Some(SavedItem::Gone));
                    if id == focused && was_gone {
                        focused_gone = true;
                    }
                    let before = row
                        .tabs
                        .iter()
                        .take(row.selected)
                        .filter(|item| matches!(item, SavedItem::Item(_)))
                        .count();
                    let tabs: Vec<PanelItem> = row
                        .tabs
                        .into_iter()
                        .filter_map(|item| match item {
                            SavedItem::Item(item) => Some(item),
                            SavedItem::Gone => None,
                        })
                        .collect();
                    if tabs.is_empty() {
                        empty.push((id, row.options));
                    } else {
                        let selected = if was_gone { 0 } else { before.min(tabs.len() - 1) };
                        places.insert(
                            id,
                            Place {
                                tabs,
                                selected,
                                options: row.options,
                            },
                        );
                    }
                }
                for (id, options) in empty {
                    if !places.is_empty() && tree.is_split() {
                        tree.close(&id);
                    } else {
                        places.insert(
                            id,
                            Place {
                                tabs: vec![OVERVIEW],
                                selected: 0,
                                options,
                            },
                        );
                    }
                }
                let mut layout = Self { tree, places };
                if focused_gone && let Some(id) = layout.place_of(&OVERVIEW).map(str::to_owned) {
                    layout.tree.focus(&id);
                    layout.focused_mut().selected = layout.focused().position(&OVERVIEW).unwrap_or_default();
                }
                layout
            }
            SavedLayout::Single {
                open,
                files,
                active,
                files_tree_open,
                md_source,
            } => {
                let tabs = open_tabs(&open)
                    .into_iter()
                    .map(PanelItem::Tab)
                    .chain(files.into_iter().map(PanelItem::File))
                    .collect();
                let mut place = Place {
                    tabs,
                    selected: 0,
                    options: FileView {
                        files_tree_open: files_tree_open.unwrap_or(true),
                        md_source,
                    },
                };
                place.selected = match active {
                    Some(SavedItem::Item(item)) => place.position(&item).unwrap_or_default(),
                    Some(SavedItem::Gone) | None => 0,
                };
                Self::single(place)
            }
        }
    }
}

fn read_layout<'de, D: serde::Deserializer<'de>>(d: D) -> Result<PanelLayout, D::Error> {
    SavedLayout::deserialize(d).map(Into::into)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelState {
    pub badges: PanelBadges,
    #[serde(flatten, deserialize_with = "read_layout")]
    pub layout: PanelLayout,
    pub preview: Option<PanelFile>,
    pub issues_view: IssuesView,
    pub flipped: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub changes_list_hidden: bool,
}

impl Default for PanelState {
    fn default() -> Self {
        let tabs = open_tabs(&[]);
        Self {
            badges: PanelBadges::default(),
            layout: PanelLayout::single(Place {
                tabs: tabs.into_iter().map(PanelItem::Tab).collect(),
                selected: 0,
                options: FileView {
                    files_tree_open: true,
                    md_source: false,
                },
            }),
            preview: None,
            issues_view: IssuesView::Board,
            flipped: vec![],
            changes_list_hidden: false,
        }
    }
}

pub type Panels = BTreeMap<ProjectKey, PanelState>;

pub fn panel_child(active: &PanelItem) -> PanelTab {
    match active {
        PanelItem::Tab(tab @ (PanelTab::Files | PanelTab::Changes | PanelTab::Prs)) => *tab,
        PanelItem::Tab(_) => PanelTab::Agents,
        PanelItem::File(file) if file.pull.is_some() => PanelTab::Prs,
        PanelItem::File(file) if file.issue.is_some() => PanelTab::Issues,
        // No tab's page works for the page of a run.
        PanelItem::File(file) if file.workflow.is_some() => PanelTab::Overview,
        PanelItem::File(_) => PanelTab::Files,
    }
}

pub fn project_panel<'a>(panels: &'a Panels, key: Option<&ProjectKey>, has_repositories: bool) -> &'a PanelState {
    use std::sync::LazyLock;
    static PLAIN: LazyLock<PanelState> = LazyLock::new(PanelState::default);
    static REPO: LazyLock<PanelState> = LazyLock::new(|| {
        let mut panel = PanelState::default();
        panel.focused_mut().tabs.push(PanelItem::Tab(PanelTab::Prs));
        panel
    });
    key.and_then(|key| panels.get(key))
        .unwrap_or_else(|| if has_repositories { &REPO } else { &PLAIN })
}

impl PanelState {
    pub fn focused(&self) -> &Place {
        self.layout.focused()
    }
    pub fn focused_mut(&mut self) -> &mut Place {
        self.layout.focused_mut()
    }

    fn previews(&self, item: &PanelItem) -> bool {
        self.preview.as_ref().zip(item.file()).is_some_and(|(a, b)| a.same(b))
    }

    pub fn open_item(&mut self, item: PanelItem, keep: bool) {
        if let Some(id) = self.layout.place_of(&item).map(str::to_owned) {
            self.layout.tree.focus(&id);
            if keep && self.previews(&item) {
                self.preview = None;
            }
            let place = self.focused_mut();
            place.selected = place.position(&item).unwrap();
            if item.file().is_some_and(|file| file.project.is_some()) {
                place.tabs[place.selected] = item;
            }
            return;
        }
        if !keep && let PanelItem::File(file) = &item {
            let old = self.preview.replace(file.clone()).map(PanelItem::File);
            if let Some(old) = old
                && let Some(id) = self.layout.place_of(&old).map(str::to_owned)
            {
                self.layout.tree.focus(&id);
                let place = self.focused_mut();
                place.selected = place.position(&old).unwrap();
                place.tabs[place.selected] = item;
                return;
            }
        }
        let place = self.focused_mut();
        place.selected = place.tabs.len();
        place.tabs.push(item);
    }

    pub fn close_item(&mut self, item: &PanelItem) {
        if item == &OVERVIEW {
            return;
        }
        let Some(id) = self.layout.place_of(item).map(str::to_owned) else {
            return;
        };
        if self.previews(item) {
            self.preview = None;
        }
        let row = &self.layout.places[&id];
        let at = row.position(item).unwrap();
        let shown = at == row.selected;
        self.layout.take(&id, at);
        if shown
            && let Some(file) = item.file()
            && let Some(row) = self.layout.places.get_mut(&id)
        {
            let origin = match (panel_child(item), &file.project) {
                (PanelTab::Files, Some(_)) => PanelTab::Library,
                (page, _) => page,
            };
            if !row.tabs.iter().any(|tab| tab.file().is_some())
                && let Some(at) = row.position(&PanelItem::Tab(origin))
            {
                row.selected = at;
            }
        }
    }

    /// The person works in another folder now, by its machine: the file that is not kept goes when it is in another one of
    /// `folders`, which are those that the project and its agents have there.
    pub fn work_in(&mut self, on: Option<&str>, folder: Option<&str>, folders: &[&str]) {
        let goes = |file: &&PanelFile| {
            file.is_on_disk() && (file.on.as_deref(), holding(folders.iter().copied(), &file.path)) != (on, folder)
        };
        if let Some(file) = self.preview.as_ref().filter(goes).cloned() {
            self.close_item(&PanelItem::File(file));
        }
    }

    pub fn keep_only(&mut self, item: PanelItem) {
        self.preview = None;
        let others: Vec<_> = self
            .layout
            .places
            .values()
            .flat_map(|place| &place.tabs)
            .filter(|tab| !tab.same(&item) && **tab != OVERVIEW)
            .cloned()
            .collect();
        for tab in others {
            self.close_item(&tab);
        }
        self.open_item(item, true);
    }

    /// Opens `item` in a right-hand split pane, leaving the left pane on what it shows.
    pub fn open_item_right(&mut self, item: PanelItem) {
        if let Some(id) = self.layout.place_of(&item).map(str::to_owned) {
            if id != FIRST {
                self.layout.tree.focus(&id);
                if let Some(place) = self.layout.places.get_mut(&id)
                    && let Some(at) = place.position(&item)
                {
                    place.selected = at;
                }
                return;
            }
            if self.previews(&item) {
                self.preview = None;
            }
            if self.layout.places[FIRST].tabs.len() > 1 {
                if let Some(other) = self.other_place() {
                    let at = self.layout.places[&other].tabs.len();
                    self.layout.move_tab(&item, &other, TabDrop::Row(at));
                } else {
                    self.layout.move_tab(&item, FIRST, TabDrop::Edge(Side::Right));
                }
            }
            return;
        }
        if let Some(other) = self.other_place() {
            if let Some(place) = self.layout.places.get_mut(&other) {
                if place.tabs.len() == 1 && !place.tabs[0].fixed() {
                    place.tabs[0] = item;
                    place.selected = 0;
                } else {
                    place.selected = place.tabs.len();
                    place.tabs.push(item);
                }
            }
            self.layout.tree.focus(&other);
            return;
        }
        if let Some(first) = self.layout.places.get_mut(FIRST) {
            first.tabs.push(item.clone());
        }
        self.layout.move_tab(&item, FIRST, TabDrop::Edge(Side::Right));
    }

    fn other_place(&self) -> Option<String> {
        self.layout.places.keys().find(|id| id.as_str() != FIRST).cloned()
    }

    /// Closes an evidence item opened from a question; if it stood in the main pane, returns that pane to Overview.
    pub fn close_evidence(&mut self, item: &PanelItem) {
        let Some(id) = self.layout.place_of(item).map(str::to_owned) else {
            return;
        };
        if id == FIRST {
            if self.previews(item) {
                self.close_item(item);
            }
            if let Some(first) = self.layout.places.get_mut(FIRST)
                && let Some(at) = first.position(&OVERVIEW)
            {
                first.selected = at;
            }
            self.layout.tree.focus(FIRST);
            return;
        }
        self.close_item(item);
    }

    pub fn set_pull_states(&mut self, states: &HashMap<String, PullState>) {
        let tabs = self.layout.places.values_mut().flat_map(|place| &mut place.tabs);
        let files = tabs.filter_map(|tab| match tab {
            PanelItem::File(file) => Some(file),
            PanelItem::Tab(_) => None,
        });
        for file in files.chain(&mut self.preview) {
            if let (Some(pull), Some(state)) = (&mut file.pull, states.get(&file.path)) {
                pull.state = *state;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str) -> PanelItem {
        PanelItem::File(PanelFile {
            path: path.into(),
            ..PanelFile::default()
        })
    }

    #[test]
    fn open_item_right_splits_and_close_evidence_returns_to_overview() {
        let mut panel = PanelState::default();
        let doc = file("/a/prices.md");
        let pic = file("/a/after.png");
        panel.open_item(doc.clone(), false);
        assert_eq!(panel.focused().active(), &doc);
        panel.open_item_right(pic.clone());
        assert!(panel.layout.tree.is_split());
        assert_eq!(panel.layout.places[FIRST].active(), &doc);
        let right = panel.other_place().unwrap();
        assert_eq!(panel.layout.places[&right].active(), &pic);

        panel.close_evidence(&pic);
        assert!(!panel.layout.tree.is_split());
        assert_eq!(panel.layout.places[FIRST].active(), &doc);

        panel.close_evidence(&doc);
        assert_eq!(panel.layout.places[FIRST].active(), &OVERVIEW);
    }
}
