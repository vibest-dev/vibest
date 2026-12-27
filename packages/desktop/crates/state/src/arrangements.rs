//! Projects side by side and one above the other. An arrangement of them is what the panes of a tab are in
//! `split_layout`, with projects for terminals: the one with the focus is the one in use.

use serde::{Deserialize, Serialize};

use crate::identity::ProjectKey;
use crate::split_layout::{Side, SplitLayout};

/// Each project beside others has at least this much until the person drags the edge of the panel: 400 and a gap.
const LEAST: f32 = 406.;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Arrangement {
    layout: SplitLayout<ProjectKey>,
    /// The projects' part of the room that they and the panel have.
    share: f32,
    /// More came to stand beside each other since the person dragged that edge: they get what they need over the share.
    makes_room: bool,
}

impl Arrangement {
    fn holds(&self, project: &ProjectKey) -> bool {
        self.layout.recent().any(|each| each == project)
    }

    /// Lets the projects behind the one that fills the room show again.
    fn show_all(&mut self) {
        if let Some(project) = self.layout.zoomed().cloned() {
            self.layout.toggle_zoom(&project);
        }
    }
}

/// Every arrangement the person made. A project is in one of them at most, and one that shows alone is in none.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Arrangements(Vec<Arrangement>);

impl Arrangements {
    fn of(&self, project: &ProjectKey) -> Option<&Arrangement> {
        self.0.iter().find(|each| each.holds(project))
    }

    fn at(&mut self, project: &ProjectKey) -> Option<&mut Arrangement> {
        self.0.iter_mut().find(|each| each.holds(project))
    }

    /// The projects that show with this one, which is in use then. One that is not listed now is left out: its machine
    /// may be away.
    pub fn layout(&self, project: &ProjectKey, is_listed: impl Fn(&ProjectKey) -> bool) -> SplitLayout<ProjectKey> {
        let Some(mut layout) = self.of(project).map(|each| each.layout.clone()) else {
            return SplitLayout::new(project);
        };
        let all: Vec<_> = layout.recent().cloned().collect();
        for other in all.iter().filter(|other| *other != project && !is_listed(other)) {
            layout.close(other);
        }
        layout.focus(project);
        layout
    }

    /// Changes the arrangement of a project, as `layout` answers it.
    pub fn change(
        &mut self,
        project: &ProjectKey,
        is_listed: impl Fn(&ProjectKey) -> bool,
        change: impl FnOnce(&mut SplitLayout<ProjectKey>),
    ) {
        let mut layout = self.layout(project, is_listed);
        change(&mut layout);
        if let Some(at) = self.0.iter().position(|each| each.holds(project)) {
            match layout.is_split() {
                true => self.0[at].layout = layout,
                false => drop(self.0.remove(at)),
            }
        }
    }

    /// Shows a project and those beside it, also when another one filled the room.
    pub fn reveal(&mut self, project: &ProjectKey) {
        if let Some(each) = self.at(project) {
            if each.layout.zoomed().is_some_and(|zoomed| zoomed != project) {
                each.show_all();
            }
            each.layout.focus(project);
        }
    }

    /// Puts a project on a side of another one, or with None in its place; two of one arrangement change places then. It
    /// leaves the arrangement it was in. `share` is the edge of the panel beside a project that showed alone.
    pub fn put(&mut self, project: &ProjectKey, target: &ProjectKey, side: Option<Side>, share: f32) {
        if project == target {
            return;
        }
        let are_together = self.of(target).is_some_and(|each| each.holds(project));
        if !are_together {
            self.take_out(project);
        }
        if self.of(target).is_none() && side.is_some() {
            self.0.push(Arrangement {
                layout: SplitLayout::new(target),
                share,
                makes_room: false,
            });
        }
        let Some(each) = self.at(target) else { return };
        each.show_all();
        let before = columns(&each.layout);
        match side {
            Some(side) if are_together => each.layout.move_beside(project, target, side),
            Some(side) => each.layout.split(target, side, project),
            None if are_together => each.layout.swap(project, target),
            None => each.layout.rename(target, project),
        }
        each.makes_room |= columns(&each.layout) > before;
        each.layout.focus(project);
    }

    /// Takes a project from those beside it. The last one that is left shows alone again.
    pub fn take_out(&mut self, project: &ProjectKey) {
        self.change(
            project,
            |_| true,
            |layout| {
                layout.close(project);
            },
        );
    }

    /// A project goes on under another key.
    pub fn rename(&mut self, project: &ProjectKey, to: &ProjectKey) {
        if self.of(to).is_some() {
            self.take_out(project);
        } else if let Some(each) = self.at(project) {
            each.layout.rename(project, to);
        }
    }

    /// The edge of the panel beside these projects: their share of the room, and how wide they are at least while the
    /// room allows it. None for a project that shows alone.
    pub fn edge(&self, project: &ProjectKey) -> Option<(f32, f32)> {
        let each = self.of(project)?;
        let least = if each.makes_room {
            LEAST * columns(&each.layout) as f32
        } else {
            0.
        };
        Some((each.share, least))
    }

    /// Puts that edge where the person drags it. False for a project that shows alone.
    pub fn set_share(&mut self, project: &ProjectKey, share: f32) -> bool {
        let Some(each) = self.at(project) else { return false };
        each.share = share;
        each.makes_room = false;
        true
    }
}

/// How many projects stand beside each other where they are most.
fn columns(layout: &SplitLayout<ProjectKey>) -> usize {
    let areas = layout.panes();
    let beside = |y: f32| {
        areas
            .iter()
            .filter(|(_, area)| (area.y..area.y + area.height).contains(&y))
            .count()
    };
    areas.iter().map(|(_, area)| beside(area.y)).max().unwrap_or(1)
}
