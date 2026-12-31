//! Each open list or document keeps its own jobs and view state, even when its tab moves.
//!
//! The files of one place of the panel stand in one page, as sheets in a frame: another file takes the place of the one on
//! screen, and what is around it stays. A sheet that leaves is kept under the name of the file it shows, whatever was
//! opened after it.

use std::collections::BTreeMap;
use std::ops::{Index, IndexMut};
use vibest_state::identity::ProjectKey;

use vibest_kernel::{App, Slot};
use vibest_state::panel_state::{PanelItem, Place};
use vibest_state::panel_tabs::{PanelFile, PanelTab};

use crate::store::{STORE, Store};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct PageId(usize);

impl PageId {
    pub fn key(self, name: &str) -> String {
        format!("{name}-{}", self.0)
    }
}

/// A page of files, which goes on from one to another. `S` is a file on screen, and all that is known of it.
pub trait Frame<S> {
    /// The file on screen; None while nothing was read.
    fn file(&self) -> Option<&PanelFile>;

    fn sheet(&self) -> S;

    /// Shows a sheet that was kept.
    fn put(&mut self, sheet: S);
}

struct Entry<T> {
    project: ProjectKey,
    item: PanelItem,
    /// Where it was shown last.
    place: Option<String>,
    visible: bool,
    view: T,
}

type Draws = fn(&Store, &PanelItem) -> bool;
/// The page that shows the item from now on.
type Turn<T, S> = fn(&mut Pages<T, S>, &Store, &ProjectKey, &PanelItem) -> PageId;

struct Kept<S> {
    project: ProjectKey,
    file: PanelItem,
    sheet: S,
}

#[derive(Default)]
pub struct Pages<T, S = ()> {
    entries: BTreeMap<PageId, Entry<T>>,
    kept: Vec<Kept<S>>,
    next: usize,
    version: Option<u64>,
}

impl<T, S> Index<PageId> for Pages<T, S> {
    type Output = T;

    fn index(&self, id: PageId) -> &T {
        &self.entries[&id].view
    }
}

impl<T, S> IndexMut<PageId> for Pages<T, S> {
    fn index_mut(&mut self, id: PageId) -> &mut T {
        match self.entries.get_mut(&id) {
            Some(entry) => &mut entry.view,
            None => panic!("page {} is not open", id.0),
        }
    }
}

impl<T: Frame<S> + Default + 'static, S: Default + 'static> Pages<T, S> {
    /// Only a visible tab starts work. A hidden one can finish what it started.
    pub fn sync(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab) -> Vec<PageId> {
        Self::sync_tabs(app, slot, &[tab])
    }

    pub fn sync_tabs(app: &mut App, slot: &'static Slot<Self>, tabs: &[PanelTab]) -> Vec<PageId> {
        Self::sync_with(app, slot, tabs, |_, _| false, Self::turn)
    }

    /// The page in the place of the item goes on with it. What is on screen there stays, unless the item was kept.
    fn turn(&mut self, store: &Store, project: &ProjectKey, item: &PanelItem) -> PageId {
        let id = match self.frame(store, project, item) {
            Some(id) if self.entries[&id].item.same(item) => return id,
            Some(id) => {
                self.keep(store, id);
                id
            }
            None => self.insert(project, item),
        };
        if let Some(sheet) = self.kept_sheet(project, item)
            && let Some(page) = self.entries.get_mut(&id)
        {
            page.view.put(sheet);
        }
        id
    }

    /// The page in the place of the item, or the one it had in a place that shows no file any more.
    fn frame(&self, store: &Store, project: &ProjectKey, item: &PanelItem) -> Option<PageId> {
        let layout = &store.panel().layout;
        let here = layout.place_of(item);
        let is_left = |place: Option<&str>| {
            let mut files = layout.visible().filter(|other| other.page() == item.page());
            files.all(|other| layout.place_of(other) != place)
        };
        let find = |fits: &dyn Fn(&Entry<T>) -> bool| {
            let mut pages = self.entries.iter().filter(|(_, page)| page.project == *project);
            pages.find(|(_, page)| fits(page)).map(|(id, _)| *id)
        };
        find(&|page| page.place.as_deref() == here && page.item.page() == item.page())
            .or_else(|| find(&|page| page.item.same(item) && is_left(page.place.as_deref())))
    }

    /// Keeps what this page has on screen while that file has a tab.
    fn keep(&mut self, store: &Store, id: PageId) {
        let page = &self.entries[&id];
        let Some(file) = page.view.file().cloned().map(PanelItem::File) else {
            return;
        };
        if store.panel().layout.place_of(&file).is_none() {
            return;
        }
        let kept = Kept {
            project: page.project.clone(),
            file,
            sheet: page.view.sheet(),
        };
        self.kept
            .retain(|other| other.project != kept.project || !other.file.same(&kept.file));
        self.kept.push(kept);
    }

    /// What was kept of the file, or what another page still has on screen of it.
    fn kept_sheet(&mut self, project: &ProjectKey, item: &PanelItem) -> Option<S> {
        let mut kept = self.kept.iter();
        if let Some(at) = kept.position(|kept| kept.project == *project && kept.file.same(item)) {
            return Some(self.kept.swap_remove(at).sheet);
        }
        let file = item.file()?;
        let mut pages = self.entries.values().filter(|page| page.project == *project);
        let page = pages.find(|page| page.view.file().is_some_and(|shown| shown.same(file)))?;
        Some(page.view.sheet())
    }
}

impl<T: Default + 'static, S: Default + 'static> Pages<T, S> {
    /// `draws` says of the item of another tab that it shows what the tab itself knows, which then works for both.
    pub fn sync_for(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab, draws: Draws) -> Vec<PageId> {
        Self::sync_with(app, slot, &[tab], draws, |pages, _, project, item| {
            let own = pages.find(project, item);
            own.unwrap_or_else(|| pages.insert(project, item))
        })
    }

    fn sync_with(
        app: &mut App,
        slot: &'static Slot<Self>,
        tabs: &[PanelTab],
        draws: Draws,
        turn: Turn<T, S>,
    ) -> Vec<PageId> {
        let version = app.version(&STORE);
        if app[slot].version != Some(version) {
            let mut pages = std::mem::take(&mut app[slot]);
            pages.version = Some(version);
            pages.follow(&app[&STORE], tabs, draws, turn);
            app[slot] = pages;
        }
        app[slot].entries.keys().copied().collect()
    }

    fn follow(&mut self, store: &Store, tabs: &[PanelTab], draws: Draws, turn: Turn<T, S>) {
        for page in self.entries.values_mut() {
            page.visible = false;
        }
        self.show(store, tabs, draws, turn);
        let group = store.group().map(|group| &group.key);
        let panel = store.panel();
        let own = tabs.first().copied().map(PanelItem::Tab);
        let mut open = panel.layout.places.values().flat_map(|place| &place.tabs);
        let is_drawn = open.any(|item| draws(store, item));
        self.entries.retain(|_, page| {
            if group != Some(&page.project) {
                return store.group_of(&page.project).is_some();
            }
            panel.layout.place_of(&page.item).is_some() || (is_drawn && own.as_ref() == Some(&page.item))
        });
        self.kept.retain(|kept| match group == Some(&kept.project) {
            true => panel.layout.place_of(&kept.file).is_some(),
            false => store.group_of(&kept.project).is_some(),
        });
    }

    fn show(&mut self, store: &Store, tabs: &[PanelTab], draws: Draws, turn: Turn<T, S>) {
        let group = store.group().map(|group| &group.key);
        let Some(project) = group.filter(|_| store.panel_visible()) else {
            return;
        };
        let panel = store.panel();
        let own = tabs.first().copied().map(PanelItem::Tab);
        let drawn = panel
            .layout
            .visible()
            .any(|item| draws(store, item))
            .then_some(own.as_ref())
            .flatten();
        for item in panel
            .layout
            .visible()
            .filter(|item| tabs.contains(&item.page()))
            .chain(drawn)
        {
            let id = turn(self, store, project, item);
            if let Some(page) = self.entries.get_mut(&id) {
                page.visible = true;
                page.place = panel.layout.place_of(item).map(String::from);
                page.item.clone_from(item);
            }
        }
    }

    fn insert(&mut self, project: &ProjectKey, item: &PanelItem) -> PageId {
        let id = PageId(self.next);
        self.next += 1;
        let page = Entry {
            project: project.clone(),
            item: item.clone(),
            place: None,
            visible: false,
            view: T::default(),
        };
        self.entries.insert(id, page);
        id
    }

    pub fn contains(&self, id: PageId) -> bool {
        self.entries.contains_key(&id)
    }

    /// Page ids whose tabs are no longer open in `store` and will be dropped on the next sync.
    pub fn closing(&self, store: &Store, store_version: u64) -> Vec<PageId> {
        if self.version == Some(store_version) {
            return vec![];
        }
        let group = store.group().map(|group| &group.key);
        let panel = store.panel();
        self.entries
            .iter()
            .filter_map(|(&id, page)| {
                let kept = if group != Some(&page.project) {
                    store.group_of(&page.project).is_some()
                } else {
                    panel.layout.place_of(&page.item).is_some()
                };
                (!kept).then_some(id)
            })
            .collect()
    }

    pub fn ids(&self) -> impl Iterator<Item = PageId> + '_ {
        self.entries.keys().copied()
    }

    pub fn id(&self, item: &PanelItem) -> Option<PageId> {
        self.entries
            .iter()
            .find(|(_, page)| page.visible && page.item.same(item))
            .map(|(id, _)| *id)
    }

    pub fn visible(&self) -> impl Iterator<Item = PageId> {
        self.entries.iter().filter(|(_, page)| page.visible).map(|(id, _)| *id)
    }

    pub fn find(&self, project: &ProjectKey, item: &PanelItem) -> Option<PageId> {
        self.entries
            .iter()
            .find(|(_, page)| &page.project == project && page.item.same(item))
            .map(|(id, _)| *id)
    }

    pub fn shown(&self, id: PageId) -> Option<&PanelItem> {
        let page = &self.entries[&id];
        page.visible.then_some(&page.item)
    }

    pub fn project(&self, id: PageId) -> &ProjectKey {
        &self.entries[&id].project
    }

    pub fn place<'a>(&self, store: &'a Store, id: PageId) -> &'a Place {
        let panel = store.panel();
        let item = &self.entries[&id].item;
        match panel.layout.place_of(item) {
            Some(key) => &panel.layout.places[key],
            None => panic!("page {} has no place in this project", id.0),
        }
    }
}
