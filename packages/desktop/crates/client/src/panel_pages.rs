//! Each open list or document keeps its own jobs and view state, even when its tab moves.
//!
//! The files of one place of the panel stand in one page, as sheets in a frame: another file takes the place of the one on
//! screen, and what is around it stays.

use std::collections::BTreeMap;
use std::ops::{Index, IndexMut};
use vibest_state::identity::ProjectKey;

use vibest_kernel::{App, Slot};
use vibest_state::panel_state::{PanelItem, Place};
use vibest_state::panel_tabs::PanelTab;

use crate::store::{STORE, Store};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct PageId(usize);

impl PageId {
    pub fn key(self, name: &str) -> String {
        format!("{name}-{}", self.0)
    }
}

/// What a page of files is made of: the open file, and the frame around it.
pub trait Frame: Default {
    /// Exchanges the open file, with all that is kept of it, for the one of another page.
    fn trade(&mut self, other: &mut Self);

    /// Another page with the file on screen.
    fn copy_file(&self) -> Self;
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
type Turn<T> = fn(&mut Pages<T>, &Store, &ProjectKey, &PanelItem);

#[derive(Default)]
pub struct Pages<T> {
    entries: BTreeMap<PageId, Entry<T>>,
    next: usize,
    version: Option<u64>,
}

impl<T> Index<PageId> for Pages<T> {
    type Output = T;

    fn index(&self, id: PageId) -> &T {
        &self.entries[&id].view
    }
}

impl<T> IndexMut<PageId> for Pages<T> {
    fn index_mut(&mut self, id: PageId) -> &mut T {
        match self.entries.get_mut(&id) {
            Some(entry) => &mut entry.view,
            None => panic!("page {} is not open", id.0),
        }
    }
}

impl<T: Frame + 'static> Pages<T> {
    /// Only a visible tab starts work. A hidden one can finish what it started.
    pub fn sync(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab) -> Vec<PageId> {
        Self::sync_with(app, slot, tab, |_, _| false, Self::turn)
    }

    /// Lets the page that is in the place of this item go on with it. The file it had goes to the page of the item, or to
    /// a new one while it has a tab.
    fn turn(&mut self, store: &Store, project: &ProjectKey, item: &PanelItem) {
        let layout = &store.panel().layout;
        let place = layout.place_of(item);
        let in_place = |page: &Entry<T>| page.project == *project && page.place.as_deref() == place;
        let frame = self.entries.iter().find(|(_, page)| in_place(page)).map(|(id, _)| *id);
        let own = self.find(project, item);
        let Some(frame) = frame.filter(|id| place.is_some() && own != Some(*id)) else {
            return;
        };
        let Some(mut page) = self.entries.remove(&frame) else {
            return;
        };
        if let Some(other) = own.and_then(|id| self.entries.get_mut(&id)) {
            page.view.trade(&mut other.view);
            std::mem::swap(&mut page.item, &mut other.item);
        } else {
            let left = std::mem::replace(&mut page.item, item.clone());
            if layout.place_of(&left).is_some() {
                self.insert(Entry {
                    project: project.clone(),
                    item: left,
                    place: None,
                    visible: false,
                    view: page.view.copy_file(),
                });
            }
        }
        self.entries.insert(frame, page);
    }
}

impl<T: Default + 'static> Pages<T> {
    /// `draws` says of the item of another tab that it shows what the tab itself knows, which then works for both.
    pub fn sync_for(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab, draws: Draws) -> Vec<PageId> {
        Self::sync_with(app, slot, tab, draws, |_, _, _, _| {})
    }

    fn sync_with(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab, draws: Draws, turn: Turn<T>) -> Vec<PageId> {
        let version = app.version(&STORE);
        if app[slot].version != Some(version) {
            let mut pages = std::mem::take(&mut app[slot]);
            pages.version = Some(version);
            pages.follow(&app[&STORE], tab, draws, turn);
            app[slot] = pages;
        }
        app[slot].entries.keys().copied().collect()
    }

    fn follow(&mut self, store: &Store, tab: PanelTab, draws: Draws, turn: Turn<T>) {
        for page in self.entries.values_mut() {
            page.visible = false;
        }
        self.show(store, tab, draws, turn);
        let group = store.group().map(|group| &group.key);
        let panel = store.panel();
        let own = PanelItem::Tab(tab);
        let mut open = panel.layout.places.values().flat_map(|place| &place.tabs);
        let is_drawn = open.any(|item| draws(store, item));
        self.entries.retain(|_, page| {
            if group != Some(&page.project) {
                return store.group_of(&page.project).is_some();
            }
            panel.layout.place_of(&page.item).is_some() || (is_drawn && page.item == own)
        });
    }

    fn show(&mut self, store: &Store, tab: PanelTab, draws: Draws, turn: Turn<T>) {
        let group = store.group().map(|group| &group.key);
        let Some(project) = group.filter(|_| store.panel_visible()) else {
            return;
        };
        let panel = store.panel();
        let own = PanelItem::Tab(tab);
        let drawn = panel.layout.visible().any(|item| draws(store, item)).then_some(&own);
        for item in panel.layout.visible().filter(|item| item.page() == tab).chain(drawn) {
            turn(self, store, project, item);
            let place = panel.layout.place_of(item).map(String::from);
            if let Some(page) = self
                .entries
                .values_mut()
                .find(|page| &page.project == project && page.item.same(item))
            {
                page.visible = true;
                page.place = place;
                page.item.clone_from(item);
            } else {
                self.insert(Entry {
                    project: project.clone(),
                    item: item.clone(),
                    place,
                    visible: true,
                    view: T::default(),
                });
            }
        }
    }

    fn insert(&mut self, page: Entry<T>) {
        self.entries.insert(PageId(self.next), page);
        self.next += 1;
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
