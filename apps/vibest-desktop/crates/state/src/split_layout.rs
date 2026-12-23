//! How the terminals of a tab are arranged: panes in rows and columns, which of them has the keyboard, and which one
//! fills the tab. The rules are herdr-app's (src/layout.rs, src/model.rs). A pane is named by its terminal, which is in
//! one tab only.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Axis {
    Row,
    Column,
}

/// A side of a pane, and the way to the pane beyond it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
    Up,
    Down,
}

impl Side {
    fn axis(self) -> Axis {
        match self {
            Side::Left | Side::Right => Axis::Row,
            Side::Up | Side::Down => Axis::Column,
        }
    }

    fn after(self) -> bool {
        matches!(self, Side::Right | Side::Down)
    }
}

/// Where a pane is, as shares of the tab.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl Area {
    const TAB: Area = Area {
        x: 0.,
        y: 0.,
        width: 1.,
        height: 1.,
    };

    /// Where the area starts and ends along `axis`.
    fn along(self, axis: Axis) -> (f32, f32) {
        match axis {
            Axis::Row => (self.x, self.x + self.width),
            Axis::Column => (self.y, self.y + self.height),
        }
    }

    fn part(self, axis: Axis, from: f32, share: f32) -> Area {
        match axis {
            Axis::Row => Area {
                x: self.x + from * self.width,
                width: share * self.width,
                ..self
            },
            Axis::Column => Area {
                y: self.y + from * self.height,
                height: share * self.height,
                ..self
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Node {
    Pane(String),
    /// Two or more parts, side by side or one above the other.
    Split {
        axis: Axis,
        parts: Vec<Part>,
    },
}

/// The shares of a split add up to 1.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Part {
    pub share: f32,
    pub node: Node,
}

/// A pane keeps at least this share of its split and its neighbour.
const LEAST: f32 = 0.1;
/// Shares that differ by less are the same.
const SAME: f32 = 0.001;

impl Node {
    fn is(&self, pane: &str) -> bool {
        matches!(self, Node::Pane(id) if id == pane)
    }

    fn each<'a>(&'a self, area: Area, placed: &mut Vec<(&'a str, Area)>) {
        match self {
            Node::Pane(id) => placed.push((id, area)),
            Node::Split { axis, parts } => {
                let mut from = 0.;
                for part in parts {
                    part.node.each(area.part(*axis, from, part.share), placed);
                    from += part.share;
                }
            }
        }
    }

    /// Puts `new` on a side of `target`; the two share the room `target` had.
    fn insert(&mut self, target: &str, side: Side, new: &str) -> bool {
        let new_pane = || Node::Pane(new.to_owned());
        match self {
            Node::Pane(id) if id == target => {
                let old = Node::Pane(id.clone());
                let pair = if side.after() {
                    [old, new_pane()]
                } else {
                    [new_pane(), old]
                };
                *self = Node::Split {
                    axis: side.axis(),
                    parts: pair.map(|node| Part { share: 0.5, node }).into(),
                };
                true
            }
            Node::Pane(_) => false,
            Node::Split { axis, parts } => match parts.iter().position(|part| part.node.is(target)) {
                Some(at) if *axis == side.axis() => {
                    parts[at].share /= 2.;
                    let new = Part {
                        share: parts[at].share,
                        node: new_pane(),
                    };
                    parts.insert(at + usize::from(side.after()), new);
                    true
                }
                _ => parts.iter_mut().any(|part| part.node.insert(target, side, new)),
            },
        }
    }

    /// The part before the pane, or the one after the first, gets its share.
    fn remove(&mut self, pane: &str) -> bool {
        let Node::Split { parts, .. } = self else {
            return false;
        };
        if let Some(at) = parts.iter().position(|part| part.node.is(pane)) {
            let gone = parts.remove(at);
            parts[at.saturating_sub(1)].share += gone.share;
        } else if !parts.iter_mut().any(|part| part.node.remove(pane)) {
            return false;
        }
        if parts.len() == 1 {
            *self = parts.remove(0).node;
        }
        true
    }

    fn swap(&mut self, a: &str, b: &str) {
        match self {
            Node::Pane(id) if id == a => *id = b.to_owned(),
            Node::Pane(id) if id == b => *id = a.to_owned(),
            Node::Pane(_) => {}
            Node::Split { parts, .. } => parts.iter_mut().for_each(|part| part.node.swap(a, b)),
        }
    }

    /// The innermost divider that moves the `side` of `pane` or, at the end of its split, the other side; and how much
    /// of the tab its split has.
    fn divider(&self, pane: &str, side: Side, size: f32, path: &mut Vec<usize>) -> Option<(usize, f32)> {
        let Node::Split { axis, parts } = self else {
            return None;
        };
        let at = parts.iter().position(|part| part.node.holds(pane))?;
        let here = path.len();
        path.push(at);
        let inside = if *axis == side.axis() {
            size * parts[at].share
        } else {
            size
        };
        if let Some(found) = parts[at].node.divider(pane, side, inside, path) {
            return Some(found);
        }
        path.truncate(here);
        let before = if side.after() {
            at.min(parts.len() - 2)
        } else {
            at.saturating_sub(1)
        };
        (*axis == side.axis()).then_some((before, size))
    }

    fn holds(&self, pane: &str) -> bool {
        match self {
            Node::Pane(id) => id == pane,
            Node::Split { parts, .. } => parts.iter().any(|part| part.node.holds(pane)),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitLayout {
    root: Node,
    /// Every pane, in the order in which they had the keyboard; the last one has it now.
    used: Vec<String>,
    zoomed: bool,
}

impl SplitLayout {
    pub fn new(pane: &str) -> SplitLayout {
        SplitLayout {
            root: Node::Pane(pane.to_owned()),
            used: vec![pane.to_owned()],
            zoomed: false,
        }
    }

    pub fn root(&self) -> &Node {
        &self.root
    }

    /// The pane with the keyboard.
    pub fn focused(&self) -> &str {
        self.used.last().unwrap()
    }

    /// The pane that fills the tab.
    pub fn zoomed(&self) -> Option<&str> {
        self.zoomed.then(|| self.focused())
    }

    pub fn panes(&self) -> Vec<(&str, Area)> {
        let mut placed = vec![];
        self.root.each(Area::TAB, &mut placed);
        placed
    }

    /// In a zoomed tab the pane that gets the keyboard is the one that fills it.
    pub fn focus(&mut self, pane: &str) {
        if self.root.holds(pane) {
            self.used.retain(|used| used != pane);
            self.used.push(pane.to_owned());
        }
    }

    /// Opens `new` on a side of `target` and gives it the keyboard.
    pub fn split(&mut self, target: &str, side: Side, new: &str) {
        if self.root.insert(target, side, new) {
            self.zoomed = false;
            self.focus(new);
        }
    }

    /// Closes a pane; the pane used before it gets the keyboard. False when it is the last one and the tab closes.
    pub fn close(&mut self, pane: &str) -> bool {
        if self.root.is(pane) {
            return false;
        }
        if self.root.remove(pane) {
            self.zoomed &= self.focused() != pane && matches!(self.root, Node::Split { .. });
            self.used.retain(|used| used != pane);
        }
        true
    }

    pub fn toggle_zoom(&mut self, pane: &str) {
        self.zoomed = self.zoomed() != Some(pane) && matches!(self.root, Node::Split { .. });
        self.focus(pane);
    }

    /// The nearest pane on that side, of several the one used last, else the one with the longest common edge.
    pub fn neighbour(&self, pane: &str, side: Side) -> Option<&str> {
        let panes = self.panes();
        let from = panes.iter().find(|(id, _)| *id == pane)?.1;
        let across = match side.axis() {
            Axis::Row => Axis::Column,
            Axis::Column => Axis::Row,
        };
        let (start, end) = from.along(side.axis());
        let (top, bottom) = from.along(across);
        let beside = panes.iter().filter_map(|(id, area)| {
            let (other_start, other_end) = area.along(side.axis());
            let gap = if side.after() {
                other_start - end
            } else {
                start - other_end
            };
            let (other_top, other_bottom) = area.along(across);
            let common = bottom.min(other_bottom) - top.max(other_top);
            let used = self.used.iter().position(|used| used == id);
            (gap.abs() < SAME && common > SAME).then_some((*id, used, common))
        });
        beside
            .reduce(|best, next| {
                let better = next.1 > best.1 || next.1 == best.1 && next.2 > best.2 + SAME;
                if better { next } else { best }
            })
            .map(|(id, ..)| id)
    }

    /// Two panes change places.
    pub fn swap(&mut self, pane: &str, other: &str) {
        if self.root.holds(pane) && self.root.holds(other) {
            self.root.swap(pane, other);
            self.focus(pane);
        }
    }

    /// Takes a pane from its place and puts it on a side of another one.
    pub fn move_beside(&mut self, pane: &str, target: &str, side: Side) {
        if pane != target && self.root.holds(target) && self.root.remove(pane) {
            self.root.insert(target, side, pane);
            self.focus(pane);
        }
    }

    /// Moves a border of the pane that way, by a share of the tab. Nothing happens when nothing is split that way.
    pub fn resize(&mut self, pane: &str, side: Side, by: f32) {
        let mut path = vec![];
        if let Some((divider, size)) = self.root.divider(pane, side, 1., &mut path) {
            let by = if side.after() { by } else { -by };
            self.move_divider(&path, divider, by / size);
        }
    }

    /// Moves the divider after a part of the split at `path` (the part to take at each level), by a share of that split.
    pub fn move_divider(&mut self, path: &[usize], divider: usize, by: f32) {
        let mut node = &mut self.root;
        for at in path {
            let Node::Split { parts, .. } = node else { return };
            let Some(part) = parts.get_mut(*at) else { return };
            node = &mut part.node;
        }
        let Node::Split { parts, .. } = node else { return };
        let Some([before, after]) = parts.get_mut(divider..divider + 2) else {
            return;
        };
        let both = before.share + after.share;
        let least = LEAST.min(both / 2.);
        before.share = (before.share + by).clamp(least, both - least);
        after.share = both - before.share;
    }
}
