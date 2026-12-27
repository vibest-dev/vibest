//! Each joined item owns one tree of rows. Moving to another item never changes that tree.

use crate::identity::RowId;
use crate::split_layout::{Side, SplitLayout, blocks};
use serde::{Deserialize, Serialize};

/// What a click recalls, a pin keeps in place or a drag moves as a whole.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Item {
    Split {
        split_id: u64,
    },
    #[serde(untagged)]
    Row(RowId),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Split {
    pub id: u64,
    /// The original target keeps its position in the sidebar independently of the keyboard.
    pub anchor: RowId,
    #[serde(flatten, with = "blocks")]
    pub layout: SplitLayout<RowId>,
    pub share: f32,
    pub makes_room: bool,
}

impl Split {
    pub fn item(&self) -> Item {
        Item::Split { split_id: self.id }
    }

    pub fn holds(&self, row: &RowId) -> bool {
        self.layout.recent().any(|each| each == row)
    }

    fn follow_anchor(&mut self) {
        if !self.holds(&self.anchor) {
            self.anchor = self.layout.panes()[0].0.clone();
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Splits(Vec<Split>);

impl Splits {
    pub fn iter(&self) -> impl Iterator<Item = &Split> {
        self.0.iter()
    }

    pub fn get(&self, id: u64) -> Option<&Split> {
        self.iter().find(|split| split.id == id)
    }

    pub fn containing(&self, row: &RowId) -> Option<&Split> {
        self.iter().find(|split| split.holds(row))
    }

    pub fn at(&mut self, row: &RowId) -> Option<&mut Split> {
        self.0.iter_mut().find(|split| split.holds(row))
    }

    pub fn item(&self, row: &RowId) -> Item {
        self.containing(row).map_or_else(|| Item::Row(row.clone()), Split::item)
    }

    pub fn focused<'a>(&'a self, item: &'a Item) -> Option<&'a RowId> {
        match item {
            Item::Row(row) => Some(row),
            Item::Split { split_id } => Some(self.get(*split_id)?.layout.focused()),
        }
    }

    fn take(&mut self, id: u64) -> Option<Split> {
        let at = self.0.iter().position(|split| split.id == id)?;
        Some(self.0.remove(at))
    }

    /// Returns the row that stays in view if the person was looking at the split.
    pub fn separate(&mut self, id: u64) -> Option<RowId> {
        Some(self.take(id)?.layout.focused().clone())
    }

    pub fn detach(&mut self, row: &RowId) -> Option<RowId> {
        let split = self.at(row)?;
        split.layout.close(row);
        let next = split.layout.focused().clone();
        if split.layout.is_split() {
            split.follow_anchor();
        } else {
            let id = split.id;
            self.take(id);
        }
        Some(next)
    }

    /// A shell handed to an agent keeps its pane, including focus and size.
    pub fn hand_over(&mut self, row: &RowId, to: &RowId) {
        if self.containing(to).is_some() {
            self.detach(row);
        } else if let Some(split) = self.at(row) {
            split.layout.rename(row, to);
            if &split.anchor == row {
                split.anchor = to.clone();
            }
        }
    }

    /// A pane moves or swaps inside its own tree. An item from elsewhere brings its whole tree,
    /// beside the target or instead of that leaf. The receiving split keeps its id.
    pub fn propose(&self, source: &Item, target: &RowId, side: Option<Side>, share: f32) -> Option<Split> {
        let mut next = match self.containing(target) {
            Some(split) => split.clone(),
            None if side.is_none() => return None,
            None => Split {
                id: self.iter().map(|split| split.id).max().unwrap_or_default() + 1,
                anchor: target.clone(),
                layout: SplitLayout::new(target),
                share,
                makes_room: false,
            },
        };
        let incoming = match source {
            Item::Split { split_id } if *split_id == next.id => return None,
            Item::Split { split_id } => self.get(*split_id)?.layout.clone(),
            Item::Row(row) if row == target => return None,
            Item::Row(row) if next.holds(row) => {
                match side {
                    Some(side) => next.layout.move_beside(row, target, side),
                    None => next.layout.swap(row, target),
                }
                return Some(next);
            }
            Item::Row(row) => SplitLayout::new(row),
        };
        match side {
            Some(side) => next.layout.take_in(target, side, incoming),
            None => {
                next.layout.replace(target, incoming);
                next.follow_anchor();
            }
        }
        Some(next)
    }

    pub fn put(&mut self, source: Item, target: &RowId, side: Option<Side>, share: f32) -> Option<Item> {
        let next = self.propose(&source, target, side, share)?;
        match source {
            Item::Split { split_id } => {
                self.take(split_id);
            }
            Item::Row(row) if self.containing(&row).is_some_and(|split| split.id != next.id) => {
                self.detach(&row);
            }
            _ => {}
        }
        let item = next.item();
        match self.at(target) {
            Some(previous) => *previous = next,
            None => self.0.push(next),
        }
        Some(item)
    }
}
