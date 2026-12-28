//! panel-state.ts: what the side panel shows for each project.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::identity::ProjectKey;
use crate::panel_tabs::{PanelFile, PanelTab, open_tabs};
use crate::pulls::PullState;
use crate::split_layout::SplitLayout;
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

#[derive(Deserialize)]
#[serde(untagged)]
enum SavedLayout {
    Split {
        tree: SplitLayout,
        places: BTreeMap<String, Place>,
    },
    #[serde(rename_all = "camelCase")]
    Single {
        #[serde(default)]
        open: Vec<String>,
        #[serde(default)]
        files: Vec<PanelFile>,
        active: Option<PanelItem>,
        files_tree_open: Option<bool>,
        #[serde(default)]
        md_source: bool,
    },
}

impl From<SavedLayout> for PanelLayout {
    fn from(saved: SavedLayout) -> Self {
        match saved {
            SavedLayout::Split { tree, places } => Self { tree, places },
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
                place.selected = active.and_then(|item| place.position(&item)).unwrap_or_default();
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
    /// Whether it was given the tab Attention. One that was saved before there was that tab gets it once.
    #[serde(default)]
    pub attention_added: bool,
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
            attention_added: true,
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

    /// Puts the tab Attention after Overview, the first time alone: closed, it stays closed.
    pub fn add_attention(&mut self) {
        let tab = PanelItem::Tab(PanelTab::Attention);
        if std::mem::replace(&mut self.attention_added, true) || self.layout.place_of(&tab).is_some() {
            return;
        }
        if let Some(place) = self.layout.places.values_mut().find(|place| place.pinned()) {
            place.tabs.insert(1, tab);
            place.selected += usize::from(place.selected > 0);
        }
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
