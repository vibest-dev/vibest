//! Resume reading a page after Rune removes it to show another tab or project.

use std::collections::VecDeque;

use rune::{El, ScrollAnchor, ScrollPos, el};
use vibest_kernel::{App, Slot};
use vibest_state::identity::ProjectKey;

const RECENT: usize = 256;
type Name = (Owner, String);
pub(crate) static POSITIONS: Slot<VecDeque<(Name, Position)>> = Slot::new();

#[derive(Clone, PartialEq)]
pub enum Owner {
    Project(Option<ProjectKey>),
    Page(String),
}

#[derive(Clone)]
pub(crate) enum Position {
    Offset([f32; 2]),
    /// A line and how far into it the view begins.
    Line(ScrollAnchor),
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

fn kept(app: &App, name: &Name) -> Option<Position> {
    let mut recent = app[&POSITIONS].iter();
    recent.find(|(id, _)| id == name).map(|(_, position)| position.clone())
}

fn keep(app: &mut App, name: &Name, position: Option<Position>) {
    let recent = &mut app[&POSITIONS];
    recent.retain(|(id, _)| id != name);
    if let Some(position) = position {
        recent.push_front((name.clone(), position));
        recent.truncate(RECENT);
    }
}

/// Clears a remembered scroll position before jumping the viewport to a specific element.
pub fn forget(app: &mut App, owner: impl Into<Owner>, key: &str) {
    keep(app, &(owner.into(), key.to_owned()), None);
}

/// Whether the viewport was last scrolled past its top edge.
pub fn is_scrolled(app: &App, owner: impl Into<Owner>, key: &str) -> bool {
    matches!(kept(app, &(owner.into(), key.to_owned())), Some(Position::Offset([_, y])) if y > 0.5)
}

pub fn remember(viewport: El, owner: impl Into<Owner>, key: &str) -> El {
    let name = (owner.into(), key.to_owned());
    let (lookup, target) = (name.clone(), key.to_owned());
    viewport
        .key(key)
        .on_mount(move |app: &mut App, tx| {
            if let Some(Position::Offset([x, y])) = kept(app, &lookup) {
                tx.scroll_to_instant(&target, x, y);
            }
        })
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, _| {
            let position = (at.offset != [0., 0.]).then_some(Position::Offset(at.offset));
            keep(app, &name, position);
        })
}

/// As [`remember`], for a diff of Rune's kit. How high its lines are is known only once they were drawn, so it is the line
/// that is kept: an offset would lead to another one.
pub fn remember_lines(mut diff: El, owner: impl Into<Owner>) -> El {
    let key = diff.key.as_deref().unwrap_or_default().to_owned();
    let lines = format!("{key}/scroll-scroll-area/scroll/rows");
    let (name, seen) = ((owner.into(), key), lines.clone());
    let lookup = name.clone();
    let area = part(&mut diff, "scroll-scroll-area");
    if let Some(viewport) = area.and_then(|area| part(area, "scroll")) {
        *viewport = std::mem::replace(viewport, el())
            .on_mount(move |app: &mut App, tx| {
                if let Some(Position::Line(line)) = kept(app, &lookup) {
                    let key = format!("{lines}/{}", line.key);
                    tx.scroll_to_anchor(ScrollAnchor::new(key, line.local_offset));
                }
            })
            .on_scroll_offset_state(move |_: &mut App, _, tx| {
                let name = name.clone();
                tx.read_anchors(seen.clone(), 1, move |app: &mut App, lines, tx| {
                    if let Some(line) = lines.into_iter().next() {
                        keep(app, &name, Some(Position::Line(line)));
                    }
                    tx.live_only();
                });
                tx.live_only();
            });
    }
    diff
}

fn part<'a>(of: &'a mut El, key: &str) -> Option<&'a mut El> {
    of.children.iter_mut().find(|part| part.key.as_deref() == Some(key))
}
