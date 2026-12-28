//! Each open list or document keeps its own jobs and view state, even when its tab moves.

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

struct Entry<T> {
    project: ProjectKey,
    item: PanelItem,
    visible: bool,
    view: T,
}

type Draws = fn(&Store, &PanelItem) -> bool;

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

impl<T: Default + 'static> Pages<T> {
    /// Only a visible tab starts work. A hidden one can finish what it started.
    pub fn sync(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab) -> Vec<PageId> {
        Self::sync_for(app, slot, tab, |_, _| false)
    }

    /// `draws` says of the item of another tab that it shows what the tab itself knows, which then works for both.
    pub fn sync_for(app: &mut App, slot: &'static Slot<Self>, tab: PanelTab, draws: Draws) -> Vec<PageId> {
        let version = app.version(&STORE);
        if app[slot].version != Some(version) {
            let mut pages = std::mem::take(&mut app[slot]);
            pages.version = Some(version);
            pages.follow(&app[&STORE], tab, draws);
            app[slot] = pages;
        }
        app[slot].entries.keys().copied().collect()
    }

    fn follow(&mut self, store: &Store, tab: PanelTab, draws: Draws) {
        let group = store.group().map(|group| &group.key);
        let panel = store.panel();
        let own = PanelItem::Tab(tab);
        let mut open = panel.layout.places.values().flat_map(|place| &place.tabs);
        let is_drawn = open.any(|item| draws(store, item));
        self.entries.retain(|_, page| {
            page.visible = false;
            if group != Some(&page.project) {
                return store.group_of(&page.project).is_some();
            }
            panel.layout.place_of(&page.item).is_some() || (is_drawn && page.item == own)
        });
        let Some(project) = group.filter(|_| store.panel_visible()) else {
            return;
        };
        let drawn = panel.layout.visible().any(|item| draws(store, item)).then_some(&own);
        for item in panel.layout.visible().filter(|item| item.page() == tab).chain(drawn) {
            if let Some(page) = self
                .entries
                .values_mut()
                .find(|page| &page.project == project && page.item.same(item))
            {
                page.visible = true;
                page.item.clone_from(item);
            } else {
                let page = Entry {
                    project: project.clone(),
                    item: item.clone(),
                    visible: true,
                    view: T::default(),
                };
                self.entries.insert(PageId(self.next), page);
                self.next += 1;
            }
        }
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
