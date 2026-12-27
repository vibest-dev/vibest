use serde::{Deserialize, Serialize};

use crate::identity::RowId;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Pins(Vec<RowId>);

impl Pins {
    pub fn iter(&self) -> impl Iterator<Item = &RowId> {
        self.0.iter()
    }

    pub fn holds(&self, row: &RowId) -> bool {
        self.0.contains(row)
    }

    pub fn add(&mut self, row: &RowId) {
        if !self.holds(row) {
            self.0.push(row.clone());
        }
    }

    pub fn remove(&mut self, row: &RowId) {
        self.0.retain(|pin| pin != row);
    }

    pub fn retain(&mut self, stays: impl Fn(&RowId) -> bool) {
        self.0.retain(stays);
    }

    pub fn place(&mut self, row: &RowId, target: &RowId, after: bool) {
        let at = |row: &RowId| self.0.iter().position(|pin| pin == row);
        if let Some((from, to)) = at(row).zip(at(target))
            && from != to
        {
            let pin = self.0.remove(from);
            self.0.insert(to - usize::from(from < to) + usize::from(after), pin);
        }
    }

    pub fn hand_over(&mut self, row: &RowId, to: &RowId) {
        if self.holds(to) {
            self.remove(row);
        } else if let Some(pin) = self.0.iter_mut().find(|pin| *pin == row) {
            pin.clone_from(to);
        }
    }
}
