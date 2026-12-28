//! Resume reading a page after Rune removes it to show another tab or project.

use std::collections::VecDeque;

use rune::{El, ScrollPos};
use vibest_kernel::{App, Slot};
use vibest_state::identity::ProjectKey;

const RECENT: usize = 256;
type Position = ((Owner, String), [f32; 2]);
pub(crate) static POSITIONS: Slot<VecDeque<Position>> = Slot::new();

#[derive(Clone, PartialEq)]
pub enum Owner {
    Project(Option<ProjectKey>),
    Page(String),
}

impl From<Option<ProjectKey>> for Owner {
    fn from(project: Option<ProjectKey>) -> Self {
        Self::Project(project)
    }
}

impl From<&str> for Owner {
    fn from(page: &str) -> Self {
        Self::Page(page.into())
    }
}

pub fn remember(viewport: El, owner: impl Into<Owner>, key: &str) -> El {
    let name = (owner.into(), key.to_owned());
    let (lookup, target) = (name.clone(), key.to_owned());
    viewport
        .key(key)
        .on_mount(move |app: &mut App, tx| {
            if let Some((_, [x, y])) = app[&POSITIONS].iter().find(|(id, _)| *id == lookup) {
                tx.scroll_to_instant(&target, *x, *y);
            }
        })
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, _| {
            let recent = &mut app[&POSITIONS];
            if let Some(i) = recent.iter().position(|(id, _)| *id == name) {
                recent.remove(i);
            }
            if at.offset != [0., 0.] {
                recent.push_front((name.clone(), at.offset));
                recent.truncate(RECENT);
            }
        })
}
