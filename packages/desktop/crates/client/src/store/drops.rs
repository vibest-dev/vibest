//! Where a row, a project or a pane goes that is dragged. What is shown meanwhile and the drop ask the same question.

use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::split_layout::Side;
use vibest_state::splits::{Item, Split};
use vibest_ui::split::Moved;

use super::Store;
use super::widths::minimum;

/// This close to the upper or lower end of a line in the sidebar a drop changes the order.
const EDGE: f32 = 9.;
/// How narrow a pane may get at the side that the person chose for it.
const NARROW: f32 = 100.;

/// What the pointer is over.
pub enum Spot<'a> {
    /// A line of the sidebar.
    Line {
        /// The project that it belongs to.
        project: &'a ProjectKey,
        /// What it stands for; None on the header of a project with several rows or none.
        item: Option<&'a Item>,
        /// How far the pointer is from its upper and its lower end.
        ends: (f32, f32),
        /// Whether the pointer is in the lower half of all lines of the project.
        below: &'a dyn Fn() -> bool,
    },
    /// A pane in the middle.
    Pane {
        /// None in a project without a session.
        row: Option<&'a RowId>,
        at: (f32, f32),
        size: (f32, f32),
    },
    /// Neither of them.
    Outside,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Landing {
    /// Where it is already.
    Stay,
    Refused,
    /// Another place among the rows of its project.
    Row {
        project: ProjectKey,
        row: RowId,
        beside: RowId,
        after: bool,
    },
    /// Another place among the pinned rows.
    Pin {
        item: Item,
        beside: Item,
        after: bool,
    },
    /// Another place among the projects.
    Project {
        project: ProjectKey,
        beside: ProjectKey,
        after: bool,
    },
    /// Alone in the whole middle, in this part of the window.
    Shown {
        item: Item,
        /// The row whose start page it was dropped on.
        page: Option<RowId>,
        area: [f32; 4],
    },
    /// On a side of a pane, or with None instead of it, in this part of the window.
    Pane {
        item: Item,
        side: Option<Side>,
        next: Split,
        area: [f32; 4],
    },
    TakeOut(RowId),
}

impl Store {
    pub fn landing_of(&self, moved: &Moved, spot: &Spot, window: (f32, f32)) -> Landing {
        let landing = match (moved, spot) {
            (_, &Spot::Pane { row, at, size }) => self.over_pane(moved, row, at, size, window),
            (Moved::Pane(row), _) => self.split_of(row).map(|_| Landing::TakeOut(row.clone())),
            (_, &Spot::Line { item, ends, .. }) => self.over_line(moved, item, ends, self.order(moved, spot), window),
            (_, Spot::Outside) => None,
        };
        landing.unwrap_or(Landing::Refused)
    }

    pub fn land(&mut self, landing: Landing) {
        match landing {
            Landing::Stay | Landing::Refused => {}
            Landing::Row {
                project,
                row,
                beside,
                after,
            } => self.place_group_row(&project, &row, &beside, after),
            Landing::Pin { item, beside, after } => self.place_pin(&item, &beside, after),
            Landing::Project { project, beside, after } => self.place_group(&project, &beside, after),
            Landing::Shown { item, page, .. } => {
                if let Some(row) = page.filter(|row| self.item_rows(&item).contains(&row))
                    && let Some(project) = self.inventory.find(&row).map(|(project, _)| project.clone())
                {
                    self.close_page_in_use(&project, Some(&row));
                }
                self.show_item(item);
            }
            Landing::Pane { item, next, .. } => self.settle(item, next),
            Landing::TakeOut(row) => self.detach(&row),
        }
    }

    fn over_line(
        &self,
        moved: &Moved,
        onto: Option<&Item>,
        (above, below): (f32, f32),
        order: Option<Landing>,
        window: (f32, f32),
    ) -> Option<Landing> {
        let Moved::Item(item) = moved else { return order };
        let Some(onto) = onto else { return order };
        if item == onto {
            return Some(Landing::Stay);
        }
        if order.is_some() && above.min(below) < EDGE {
            return order;
        }
        let pane = self.splits.focused(onto)?;
        [Side::Right, Side::Down]
            .into_iter()
            .find_map(|side| self.placed(item, pane, Some(side), window, minimum(side)))
    }

    /// What a drop between two lines does. A project with one row moves among the projects, and what is pinned only among
    /// the pinned rows.
    fn order(&self, moved: &Moved, spot: &Spot) -> Option<Landing> {
        let Spot::Line {
            project,
            item,
            ends,
            below,
        } = *spot
        else {
            return None;
        };
        let pin = match moved {
            Moved::Item(item) if self.is_pinned(item) => Some(item),
            _ => None,
        };
        let beside = item.filter(|item| self.is_pinned(item));
        if pin.is_some() || beside.is_some() {
            return pin.zip(beside).map(|(item, beside)| Landing::Pin {
                item: item.clone(),
                beside: beside.clone(),
                after: ends.1 < ends.0,
            });
        }
        let whole = match moved {
            Moved::Project(project) => Some(project),
            Moved::Item(item) => self.alone(item),
            Moved::Pane(_) => None,
        };
        if let Some(whole) = whole {
            return Some(match whole == project {
                true => Landing::Stay,
                false => Landing::Project {
                    project: whole.clone(),
                    beside: project.clone(),
                    after: below(),
                },
            });
        }
        let Moved::Item(moved) = moved else { return None };
        let ((home, row), (other, beside)) = self.at_home(moved).zip(self.at_home(item?))?;
        (home == other && row.address().is_some() == beside.address().is_some()).then(|| Landing::Row {
            project: home.clone(),
            row: row.clone(),
            beside: beside.clone(),
            after: ends.1 < ends.0,
        })
    }

    /// The project of which this is the only row.
    fn alone(&self, item: &Item) -> Option<&ProjectKey> {
        let Item::Row(row) = item else { return None };
        let (project, _) = self.inventory.find(row)?;
        (self.group_rows(project).len() == 1).then_some(project)
    }

    /// The row whose place in its project this has. What is joined from several projects has none.
    fn at_home(&self, item: &Item) -> Option<(&ProjectKey, &RowId)> {
        let (project, entry) = self.item_entry(item)?;
        (self.item_projects(item).len() == 1).then_some((project, &entry.row))
    }

    fn over_pane(
        &self,
        moved: &Moved,
        row: Option<&RowId>,
        at: (f32, f32),
        size: (f32, f32),
        window: (f32, f32),
    ) -> Option<Landing> {
        let item = match moved {
            Moved::Pane(pane) if row == Some(pane) => return Some(Landing::Stay),
            Moved::Pane(pane) => Item::Row(pane.clone()),
            Moved::Project(project) => Item::Row(self.free_row(project)?),
            Moved::Item(item) => item.clone(),
        };
        let has_page = |row: &RowId| {
            let project = self.inventory.find(row).map(|(project, _)| project);
            project.is_some_and(|project| self.start_at(project, Some(row)).is_some())
        };
        let Some(row) = row.filter(|row| !has_page(row)) else {
            return (!matches!(moved, Moved::Pane(_))).then(|| Landing::Shown {
                area: self.middle(self.item_split(&item), window),
                page: row.cloned(),
                item,
            });
        };
        if item == self.item_of(row) {
            return None;
        }
        let side = Side::middle(at, size, self.active_split().is_some());
        self.placed(&item, row, side, window, NARROW)
    }

    fn placed(&self, item: &Item, onto: &RowId, side: Option<Side>, window: (f32, f32), least: f32) -> Option<Landing> {
        let (next, area) = self.landing(item, onto, side, window, least)?;
        Some(Landing::Pane {
            item: item.clone(),
            side,
            next,
            area,
        })
    }
}
