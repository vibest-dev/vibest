//! panel-state.ts: what the side panel shows for each project.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::panel_tabs::{PanelFile, PanelTab, open_tabs};
use crate::pulls::PullState;
use crate::split_layout::{Side, SplitLayout};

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
pub const FIRST: &str = "0";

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
pub struct Place {
    pub tabs: Vec<PanelItem>,
    selected: usize,
    pub files_tree_open: bool,
    pub md_source: bool,
}

impl Place {
    pub fn active(&self) -> &PanelItem {
        &self.tabs[self.selected]
    }

    pub fn pinned(&self) -> bool {
        self.tabs.first() == Some(&OVERVIEW)
    }

    fn position(&self, item: &PanelItem) -> Option<usize> {
        self.tabs.iter().position(|tab| tab.same(item))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(from = "SavedLayout")]
pub struct PanelLayout {
    pub tree: SplitLayout,
    pub places: BTreeMap<String, Place>,
}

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
                    files_tree_open: files_tree_open.unwrap_or(true),
                    md_source,
                };
                place.selected = active.and_then(|item| place.position(&item)).unwrap_or_default();
                Self::single(place)
            }
        }
    }
}

impl PanelLayout {
    fn single(place: Place) -> Self {
        Self {
            tree: SplitLayout::new(FIRST),
            places: BTreeMap::from([(FIRST.into(), place)]),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelState {
    pub badges: PanelBadges,
    #[serde(flatten)]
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
                files_tree_open: true,
                md_source: false,
            }),
            preview: None,
            issues_view: IssuesView::Board,
            flipped: vec![],
            changes_list_hidden: false,
        }
    }
}

pub type Panels = BTreeMap<String, PanelState>;

pub fn panel_child(active: &PanelItem) -> PanelTab {
    match active {
        PanelItem::Tab(tab @ (PanelTab::Files | PanelTab::Changes | PanelTab::Prs)) => *tab,
        PanelItem::Tab(_) => PanelTab::Agents,
        PanelItem::File(file) if file.pull.is_some() => PanelTab::Prs,
        PanelItem::File(_) => PanelTab::Files,
    }
}

pub fn project_panel<'a>(panels: &'a Panels, key: &str, has_repositories: bool) -> &'a PanelState {
    use std::sync::LazyLock;
    static PLAIN: LazyLock<PanelState> = LazyLock::new(PanelState::default);
    static REPO: LazyLock<PanelState> = LazyLock::new(|| {
        let mut panel = PanelState::default();
        panel.focused_mut().tabs.push(PanelItem::Tab(PanelTab::Prs));
        panel
    });
    panels
        .get(key)
        .unwrap_or_else(|| if has_repositories { &REPO } else { &PLAIN })
}

pub enum Moved {
    Tab(PanelItem),
    Place(String),
}

#[derive(Clone, Copy, Debug)]
pub enum TabDrop {
    Edge(Side),
    Row(usize),
}

impl PanelState {
    pub fn focused(&self) -> &Place {
        &self.layout.places[self.layout.tree.focused()]
    }

    pub fn focused_mut(&mut self) -> &mut Place {
        self.layout.places.get_mut(self.layout.tree.focused()).unwrap()
    }

    pub fn place_of(&self, item: &PanelItem) -> Option<&str> {
        self.layout
            .places
            .iter()
            .find(|(_, row)| row.position(item).is_some())
            .map(|(id, _)| id.as_str())
    }

    pub fn visible(&self) -> impl Iterator<Item = &PanelItem> {
        let zoom = self.layout.tree.zoomed();
        self.layout
            .places
            .iter()
            .filter(move |(id, _)| zoom.is_none_or(|z| z == id.as_str()))
            .map(|(_, row)| row.active())
    }

    fn previews(&self, item: &PanelItem) -> bool {
        self.preview.as_ref().zip(item.file()).is_some_and(|(a, b)| a.same(b))
    }

    pub fn open_item(&mut self, item: PanelItem, keep: bool) {
        if let Some(id) = self.place_of(&item).map(str::to_owned) {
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
                && let Some(id) = self.place_of(&old).map(str::to_owned)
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

    fn take(&mut self, id: &str, at: usize) -> PanelItem {
        let row = self.layout.places.get_mut(id).unwrap();
        let item = row.tabs.remove(at);
        if row.tabs.is_empty() {
            self.layout.places.remove(id);
            self.layout.tree.close(id);
        } else if at < row.selected || row.selected == row.tabs.len() {
            row.selected -= 1;
        }
        item
    }

    pub fn close_item(&mut self, item: &PanelItem) {
        if item == &OVERVIEW {
            return;
        }
        let Some(id) = self.place_of(item).map(str::to_owned) else {
            return;
        };
        if self.previews(item) {
            self.preview = None;
        }
        let row = &self.layout.places[&id];
        let at = row.position(item).unwrap();
        let shown = at == row.selected;
        self.take(&id, at);
        if shown
            && let Some(file) = item.file()
            && let Some(row) = self.layout.places.get_mut(&id)
        {
            let origin = match (&file.pull, &file.project) {
                (Some(_), _) => PanelTab::Prs,
                (_, Some(_)) => PanelTab::Library,
                _ => PanelTab::Files,
            };
            if !row.tabs.iter().any(|tab| tab.file().is_some())
                && let Some(at) = row.position(&PanelItem::Tab(origin))
            {
                row.selected = at;
            }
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

    pub fn accepts(&self, moved: &Moved, target: &str, side: Option<Side>) -> bool {
        match moved {
            Moved::Place(id) => id != target,
            Moved::Tab(item) => {
                self.place_of(item) != Some(target) || (side.is_some() && self.layout.places[target].tabs.len() > 1)
            }
        }
    }

    pub fn drop_on(&mut self, moved: &Moved, target: &str, side: Option<Side>) {
        match (moved, side) {
            (Moved::Place(id), Some(side)) => self.layout.tree.move_beside(id, target, side),
            (Moved::Place(id), None) => self.layout.tree.swap(id, target),
            (Moved::Tab(item), Some(side)) => self.move_tab(item, target, TabDrop::Edge(side)),
            (Moved::Tab(item), None) => {
                self.move_tab(item, target, TabDrop::Row(self.layout.places[target].tabs.len()))
            }
        }
    }

    pub fn move_tab(&mut self, item: &PanelItem, target: &str, drop: TabDrop) {
        if item == &OVERVIEW {
            return;
        }
        let Some(from) = self.place_of(item).map(str::to_owned) else {
            return;
        };
        let source = &self.layout.places[&from];
        let index = source.position(item).unwrap();
        if from == target && source.tabs.len() == 1 {
            return;
        }
        let (files_tree_open, md_source) = (source.files_tree_open, source.md_source);
        let tab = self.take(&from, index);
        match drop {
            TabDrop::Edge(side) => {
                let id = (1..)
                    .map(|n| n.to_string())
                    .find(|id| !self.layout.places.contains_key(id))
                    .unwrap();
                self.layout.tree.split(target, side, &id);
                self.layout.places.insert(
                    id,
                    Place {
                        tabs: vec![tab],
                        selected: 0,
                        files_tree_open,
                        md_source,
                    },
                );
            }
            TabDrop::Row(at) => {
                let at = at - usize::from(from == target && index < at);
                self.layout.tree.focus(target);
                let row = self.focused_mut();
                row.selected = at.clamp(usize::from(row.pinned()), row.tabs.len());
                row.tabs.insert(row.selected, tab);
            }
        }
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
