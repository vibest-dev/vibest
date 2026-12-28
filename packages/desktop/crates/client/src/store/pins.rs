use vibest_state::identity::RowId;
use vibest_state::splits::Item;

use super::Store;

impl Store {
    pub(super) fn anchor<'a>(&'a self, item: &'a Item) -> Option<&'a RowId> {
        match item {
            Item::Row(row) => Some(row),
            Item::Split { .. } => Some(&self.item_split(item)?.anchor),
        }
    }

    pub fn is_pinned(&self, item: &Item) -> bool {
        self.anchor(item).is_some_and(|row| self.sidebar.pinned.holds(row))
    }

    /// Whether a row is pinned or beside another one, and comes back to its place from there.
    pub(super) fn keeps_place(&self, row: &RowId) -> bool {
        self.sidebar.pinned.holds(row) || self.anchor(&self.item_of(row)) != Some(row)
    }

    pub fn pin_item(&mut self, item: &Item, pin: bool) {
        let Some(row) = self.anchor(item).cloned() else { return };
        if pin {
            self.sidebar.pinned.add(&row);
        } else {
            self.sidebar.pinned.remove(&row);
        }
    }

    pub fn place_pin(&mut self, item: &Item, target: &Item, after: bool) {
        if let Some((row, target)) = self.anchor(item).cloned().zip(self.anchor(target).cloned()) {
            self.sidebar.pinned.place(&row, &target, after);
        }
    }

    pub(super) fn drop_departed_pins(&mut self) {
        let inventory = &self.inventory;
        self.sidebar
            .pinned
            .retain(|row| inventory.find(row).is_some_and(|(_, entry)| !entry.away));
    }
}
