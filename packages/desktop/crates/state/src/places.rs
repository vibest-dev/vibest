//! A tree of independently selected tab rows, for terminals and for the project pages.

use crate::split_layout::{Side, SplitLayout};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const FIRST: &str = "0";

pub trait Tab {
    fn matches(&self, other: &Self) -> bool;
    fn fixed(&self) -> bool {
        false
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Row<T, O> {
    pub tabs: Vec<T>,
    pub(crate) selected: usize,
    #[serde(flatten)]
    pub options: O,
}

impl<T: Tab, O> Row<T, O> {
    pub fn active(&self) -> &T {
        &self.tabs[self.selected]
    }
    pub fn pinned(&self) -> bool {
        self.tabs.first().is_some_and(Tab::fixed)
    }
    pub(crate) fn position(&self, item: &T) -> Option<usize> {
        self.tabs.iter().position(|tab| tab.matches(item))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Places<T, O> {
    pub tree: SplitLayout,
    pub places: BTreeMap<String, Row<T, O>>,
}

#[derive(Clone)]
pub enum Moved<T> {
    Tab(T),
    Place(String),
}

#[derive(Clone, Copy, Debug)]
pub enum TabDrop {
    Edge(Side),
    Row(usize),
}

impl<T: Tab, O: Clone> Places<T, O> {
    pub fn single(place: Row<T, O>) -> Self {
        Self {
            tree: SplitLayout::new(FIRST),
            places: BTreeMap::from([(FIRST.into(), place)]),
        }
    }

    pub fn focused(&self) -> &Row<T, O> {
        &self.places[self.tree.focused()]
    }

    pub fn focused_mut(&mut self) -> &mut Row<T, O> {
        self.places.get_mut(self.tree.focused()).unwrap()
    }

    pub fn place_of(&self, item: &T) -> Option<&str> {
        self.places
            .iter()
            .find(|(_, row)| row.position(item).is_some())
            .map(|(id, _)| id.as_str())
    }

    pub fn visible(&self) -> impl Iterator<Item = &T> {
        let zoom = self.tree.zoomed();
        self.places
            .iter()
            .filter(move |(id, _)| zoom.is_none_or(|z| z == id.as_str()))
            .filter(|(_, row)| !row.tabs.is_empty())
            .map(|(_, row)| row.active())
    }

    pub fn take(&mut self, id: &str, at: usize) -> T {
        let row = self.places.get_mut(id).unwrap();
        let item = row.tabs.remove(at);
        if row.tabs.is_empty() && self.tree.is_split() {
            self.places.remove(id);
            self.tree.close(id);
        } else if row.selected > 0 && (at < row.selected || row.selected == row.tabs.len()) {
            row.selected -= 1;
        }
        item
    }

    /// Keep the expanded row's selection and append the other tabs in order. Overview always comes first.
    pub fn join(&mut self, id: &str) {
        let Some(beside) = self.tree.close(id) else { return };
        let mut from = self.places.remove(id).unwrap();
        self.tree.focus(&beside);
        let row = self.focused_mut();
        if from.pinned() {
            row.tabs.insert(0, from.tabs.remove(0));
            row.selected += 1;
        }
        row.tabs.extend(from.tabs);
    }

    pub fn accepts(&self, moved: &Moved<T>, target: &str, side: Option<Side>) -> bool {
        match moved {
            Moved::Place(id) => id != target,
            Moved::Tab(item) => {
                self.place_of(item) != Some(target) || (side.is_some() && self.places[target].tabs.len() > 1)
            }
        }
    }

    pub fn drop_on(&mut self, moved: &Moved<T>, target: &str, side: Option<Side>) {
        match (moved, side) {
            (Moved::Place(id), Some(side)) => self.tree.move_beside(id, target, side),
            (Moved::Place(id), None) => self.tree.swap(id, target),
            (Moved::Tab(item), Some(side)) => self.move_tab(item, target, TabDrop::Edge(side)),
            (Moved::Tab(item), None) => self.move_tab(item, target, TabDrop::Row(self.places[target].tabs.len())),
        }
    }

    pub fn move_tab(&mut self, item: &T, target: &str, drop: TabDrop) {
        if item.fixed() {
            return;
        }
        let Some(from) = self.place_of(item).map(str::to_owned) else {
            return;
        };
        let source = &self.places[&from];
        let index = source.position(item).unwrap();
        if from == target && source.tabs.len() == 1 {
            return;
        }
        let options = source.options.clone();
        let tab = self.take(&from, index);
        match drop {
            TabDrop::Edge(side) => {
                let id = (1..)
                    .map(|n| n.to_string())
                    .find(|id| !self.places.contains_key(id))
                    .unwrap();
                self.tree.split(target, side, &id);
                self.places.insert(
                    id,
                    Row {
                        tabs: vec![tab],
                        selected: 0,
                        options,
                    },
                );
            }
            TabDrop::Row(at) => {
                let at = at - usize::from(from == target && index < at);
                self.tree.focus(target);
                let row = self.focused_mut();
                row.selected = at.clamp(usize::from(row.pinned()), row.tabs.len());
                row.tabs.insert(row.selected, tab);
            }
        }
    }
}
