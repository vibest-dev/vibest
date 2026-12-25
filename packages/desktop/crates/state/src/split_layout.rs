//! How the terminals of a tab are arranged: panes in rows and columns, which of them has the keyboard, and which one
//! fills the tab. The rules are herdr-app's (src/layout.rs, src/model.rs, src/window/pane_drag.rs). A pane is named by the
//! key its tab would have if it were alone, and is in one tab only.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::project_tabs::{LiveSession, LiveSessions, LiveTerminal, ProjectTabs, TabEntry, session_tab_key};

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
    pub const TAB: Area = Area {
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

    fn holds(self, x: f32, y: f32) -> bool {
        let inside = |(start, end): (f32, f32), at: f32| (start..end).contains(&at);
        inside(self.along(Axis::Row), x) && inside(self.along(Axis::Column), y)
    }

    /// The half on that side.
    pub fn half(self, side: Side) -> Area {
        self.part(side.axis(), if side.after() { 0.5 } else { 0. }, 0.5)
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

/// What stands between two parts of a split. A drag moves it.
#[derive(Clone, Debug, PartialEq)]
pub struct Divider {
    /// The way to the split: the part to take at each level.
    pub path: Vec<usize>,
    /// The part it comes after.
    pub after: usize,
    pub axis: Axis,
    /// Where the split is.
    pub split: Area,
    /// Where it is in the split, as a share of it.
    pub at: f32,
}

/// A pane keeps at least this share of its split and its neighbour.
const LEAST: f32 = 0.1;
/// A pane that is dropped this close to a side of another one goes there; further in, the two change places.
const NEAR: f32 = 0.25;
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

    fn dividers(&self, split: Area, path: &mut Vec<usize>, found: &mut Vec<Divider>) {
        let Node::Split { axis, parts } = self else { return };
        let mut at = 0.;
        for (index, part) in parts.iter().enumerate() {
            if index > 0 {
                found.push(Divider {
                    path: path.clone(),
                    after: index - 1,
                    axis: *axis,
                    split,
                    at,
                });
            }
            path.push(index);
            part.node.dividers(split.part(*axis, at, part.share), path, found);
            path.pop();
            at += part.share;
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

    fn holds(&self, pane: &str) -> bool {
        match self {
            Node::Pane(id) => id == pane,
            Node::Split { parts, .. } => parts.iter().any(|part| part.node.holds(pane)),
        }
    }

    /// The way to a pane: the part to take at each level.
    fn way(&self, pane: &str) -> Option<Vec<usize>> {
        match self {
            Node::Pane(id) => (id == pane).then(Vec::new),
            Node::Split { parts, .. } => parts.iter().enumerate().find_map(|(at, part)| {
                let mut way = part.node.way(pane)?;
                way.insert(0, at);
                Some(way)
            }),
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
    /// What the person calls a pane.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    names: BTreeMap<String, String>,
}

impl SplitLayout {
    pub fn new(pane: &str) -> SplitLayout {
        SplitLayout {
            root: Node::Pane(pane.to_owned()),
            used: vec![pane.to_owned()],
            zoomed: false,
            names: BTreeMap::new(),
        }
    }

    pub fn root(&self) -> &Node {
        &self.root
    }

    /// The pane with the keyboard.
    pub fn focused(&self) -> &str {
        self.used.last().unwrap()
    }

    /// The panes in the order in which they had the keyboard, the last one first.
    pub fn recent(&self) -> impl Iterator<Item = &str> {
        self.used.iter().rev().map(String::as_str)
    }

    /// What the person calls a pane.
    pub fn name(&self, pane: &str) -> Option<&str> {
        self.names.get(pane).map(String::as_str)
    }

    /// Gives a pane the person's name for it; None takes it back.
    pub fn give_name(&mut self, pane: &str, name: Option<String>) {
        self.names.remove(pane);
        if let Some(name) = name.filter(|_| self.root.holds(pane)) {
            self.names.insert(pane.to_owned(), name);
        }
    }

    pub fn is_split(&self) -> bool {
        matches!(self.root, Node::Split { .. })
    }

    /// The pane that fills the tab.
    pub fn zoomed(&self) -> Option<&str> {
        self.zoomed.then(|| self.focused())
    }

    /// The panes on screen, each with its place.
    pub fn shown(&self) -> Vec<(&str, Area)> {
        match self.zoomed() {
            Some(pane) => vec![(pane, Area::TAB)],
            None => self.panes(),
        }
    }

    pub fn panes(&self) -> Vec<(&str, Area)> {
        let mut placed = vec![];
        self.root.each(Area::TAB, &mut placed);
        placed
    }

    pub fn dividers(&self) -> Vec<Divider> {
        let mut found = vec![];
        self.root.dividers(Area::TAB, &mut vec![], &mut found);
        found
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
            self.zoomed &= self.focused() != pane && self.is_split();
            self.used.retain(|used| used != pane);
            self.names.remove(pane);
        }
        true
    }

    pub fn toggle_zoom(&mut self, pane: &str) {
        self.zoomed = self.zoomed() != Some(pane) && self.is_split();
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

    /// Where a pane goes that is dropped at a point of the tab: to a side of another pane, or with None in its place.
    pub fn target(&self, pane: &str, x: f32, y: f32) -> Option<(&str, Option<Side>)> {
        let panes = self.panes();
        let (id, area) = panes.iter().find(|(id, area)| *id != pane && area.holds(x, y))?;
        let (x, y) = ((x - area.x) / area.width, (y - area.y) / area.height);
        let sides = [
            (x, Side::Left),
            (1. - x, Side::Right),
            (y, Side::Up),
            (1. - y, Side::Down),
        ];
        let (away, side) = sides.into_iter().min_by(|a, b| a.0.total_cmp(&b.0))?;
        Some((id, (away < NEAR).then_some(side)))
    }

    /// A pane goes on under another name.
    pub fn rename(&mut self, pane: &str, to: &str) {
        if self.root.holds(pane) {
            self.root.swap(pane, to);
            let used = self.used.iter_mut().filter(|used| *used == pane);
            used.for_each(|used| *used = to.to_owned());
            if let Some(name) = self.names.remove(pane) {
                self.names.insert(to.to_owned(), name);
            }
        }
    }

    /// Takes a pane from its place and puts it on a side of another one.
    pub fn move_beside(&mut self, pane: &str, target: &str, side: Side) {
        if pane != target && self.root.holds(target) && self.root.remove(pane) {
            self.root.insert(target, side, pane);
            self.focus(pane);
        }
    }

    /// Moves the divider nearest a pane to that side by a share of the tab, whichever side of the pane it is on. Nothing
    /// moves while one pane fills the tab, nor when the pane has no other beside it that way.
    pub fn resize(&mut self, pane: &str, side: Side, by: f32) {
        let Some(way) = self.root.way(pane).filter(|_| !self.zoomed) else {
            return;
        };
        let dividers = self.dividers();
        let nearest = (0..way.len()).rev().find_map(|level| {
            let part = way[level];
            let after = |after: Option<usize>| {
                let mut there = dividers
                    .iter()
                    .filter(|d| d.axis == side.axis() && d.path == way[..level]);
                there.find(|divider| Some(divider.after) == after)
            };
            let (before, behind) = (part.checked_sub(1), Some(part));
            let [first, second] = if side.after() {
                [behind, before]
            } else {
                [before, behind]
            };
            after(first).or_else(|| after(second))
        });
        let Some(divider) = nearest else { return };
        let (start, end) = divider.split.along(divider.axis);
        let to = start + divider.at * (end - start) + if side.after() { by } else { -by };
        self.place_divider(&divider.path, divider.after, to, to);
    }

    /// Puts the divider after a part of the split at `path` to a point of the tab.
    pub fn place_divider(&mut self, path: &[usize], after: usize, x: f32, y: f32) {
        let dividers = self.dividers();
        let Some(divider) = dividers.iter().find(|d| d.path == path && d.after == after) else {
            return;
        };
        let (start, end) = divider.split.along(divider.axis);
        let to = match divider.axis {
            Axis::Row => x,
            Axis::Column => y,
        };
        let by = (to - start) / (end - start) - divider.at;
        let mut node = &mut self.root;
        for at in path {
            let Node::Split { parts, .. } = node else { return };
            node = &mut parts[*at].node;
        }
        let Node::Split { parts, .. } = node else { return };
        let both = parts[after].share + parts[after + 1].share;
        let least = LEAST.min(both / 2.);
        parts[after].share = (parts[after].share + by).clamp(least, both - least);
        parts[after + 1].share = both - parts[after].share;
    }
}

/// The address of the terminal in a pane; None for a session's.
pub fn terminal_of(pane: &str) -> Option<&str> {
    Some(pane.strip_prefix("terminal:")?.split_once('/')?.1)
}

/// The arrangement of every tab with more than one terminal. A tab has the name of its first pane.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Splits(BTreeMap<String, SplitLayout>);

impl Splits {
    /// How a tab is arranged: one pane until it is split.
    pub fn of(&self, tab: &str) -> SplitLayout {
        self.0.get(tab).cloned().unwrap_or_else(|| SplitLayout::new(tab))
    }

    pub fn change(&mut self, tab: &str, change: impl FnOnce(&mut SplitLayout)) {
        let mut layout = self.of(tab);
        change(&mut layout);
        self.0.remove(tab);
        if !layout.root.is(tab) {
            self.0.insert(tab.into(), layout);
        }
    }

    /// The tab a pane is in, when that is split.
    pub fn tab_of(&self, pane: &str) -> Option<&str> {
        let (tab, _) = self.0.iter().find(|(_, layout)| layout.root.holds(pane))?;
        Some(tab)
    }

    /// Gives a pane the keyboard; another one that fills the tab gives way. The tab it is in, when that is split.
    pub fn reveal(&mut self, pane: &str) -> Option<&str> {
        let (tab, layout) = self.0.iter_mut().find(|(_, layout)| layout.root.holds(pane))?;
        layout.zoomed &= layout.focused() == pane;
        layout.focus(pane);
        Some(tab)
    }

    /// Follows what runs. A pane goes with its terminal, and a tab whose first pane is gone goes on as the one used last.
    /// The pane of a session that ended stays until the person closes it.
    /// The other panes of a tab leave `live`, so that none gets a tab of its own.
    pub fn settle(&mut self, tabs: &mut ProjectTabs, live: &mut LiveSessions) {
        let Some(terminals) = live.terminals.take() else { return };
        live.terminals = Some(self.follow_sessions(terminals, tabs, live));
        for (tab, mut layout) in std::mem::take(&mut self.0) {
            if !tabs.by_project.values().any(|list| list.entry(&tab).is_some()) {
                continue;
            }
            for pane in layout.used.clone() {
                if has_ended(&pane, live) {
                    layout.close(&pane);
                }
            }
            let mut name = tab;
            if !layout.root.holds(&name) {
                let Some(next) = layout.recent().find_map(|pane| entry_of(pane, live)) else {
                    continue;
                };
                let gone = std::mem::replace(&mut name, next.key());
                hand_over(tabs, &gone, next);
            }
            if layout.is_split() {
                self.0.insert(name, layout);
            }
        }
        let others = |(tab, layout): (&String, &SplitLayout)| {
            let panes = layout.used.iter().filter(|pane| *pane != tab);
            panes.cloned().collect::<Vec<_>>()
        };
        let beside: HashSet<String> = self.0.iter().flat_map(others).collect();
        for list in tabs.by_project.values_mut() {
            list.entries.retain(|entry| !beside.contains(&entry.key()));
        }
        live.sessions.retain(|session| !beside.contains(&session.key()));
        if let Some(terminals) = &mut live.terminals {
            terminals.retain(|terminal| !beside.contains(&terminal.key()));
        }
    }

    /// Puts a session in the place of the terminal it was started in: in the row of tabs, the choice and the split. The
    /// terminals that are left have none. herdr-core may name a session before vibestd lists it: its terminal stays then.
    fn follow_sessions(
        &mut self,
        terminals: Vec<LiveTerminal>,
        tabs: &mut ProjectTabs,
        live: &LiveSessions,
    ) -> Vec<LiveTerminal> {
        let mut left = vec![];
        for terminal in terminals {
            let key = terminal.key();
            let Some(session_id) = &terminal.session_id else {
                left.push(terminal);
                continue;
            };
            let shown = tabs.by_project.values().any(|list| list.entry(&key).is_some())
                || self.0.values().any(|layout| layout.root.holds(&key));
            if !shown {
                continue;
            }
            let session = session_tab_key(&terminal.environment_id, session_id);
            let Some(listed) = live
                .sessions
                .iter()
                .find(|listed| listed.running && listed.key() == session)
            else {
                left.push(terminal);
                continue;
            };
            for layout in self.0.values_mut() {
                layout.rename(&key, &session);
            }
            if let Some(layout) = self.0.remove(&key) {
                self.0.insert(session, layout);
            }
            hand_over(tabs, &key, listed.entry());
        }
        left
    }
}

/// The machine a pane is on.
pub fn environment_of(pane: &str) -> Option<&str> {
    let (_, place) = pane.split_once(':')?;
    Some(place.split_once([':', '/'])?.0)
}

/// Whether the terminal in a pane is gone. A machine that is away or still being read may have it.
fn has_ended(pane: &str, live: &LiveSessions) -> bool {
    let (Some(_), Some(environment_id)) = (terminal_of(pane), environment_of(pane)) else {
        return false;
    };
    let mut listed = live.terminals.iter().flatten().map(LiveTerminal::key);
    let unread = live.down_environments.contains(environment_id) || live.is_pending(environment_id);
    !unread && !listed.any(|key| key == pane)
}

/// The tab that what runs in a pane would have if it were alone.
fn entry_of(pane: &str, live: &LiveSessions) -> Option<TabEntry> {
    let session = live.sessions.iter().find(|session| session.key() == pane);
    let mut terminals = live.terminals.iter().flatten();
    session
        .map(LiveSession::entry)
        .or_else(|| Some(terminals.find(|terminal| terminal.key() == pane)?.entry()))
}

/// Gives a tab, its place in the row and its name to another terminal or to a session.
fn hand_over(tabs: &mut ProjectTabs, tab: &str, to: TabEntry) {
    let new = to.key();
    for list in tabs.by_project.values_mut().filter(|list| list.entry(tab).is_some()) {
        // A session that was listed before herdr-core named it has a tab already.
        list.entries.retain(|entry| entry.key() != new);
        list.away.retain(|entry| entry.key() != new);
        list.mru.retain(|key| *key != new);
        let entries = list.entries.iter_mut().chain(&mut list.away);
        for entry in entries.filter(|entry| entry.key() == tab) {
            let mut to = to.clone();
            *to.names().1 = entry.names().1.take();
            *entry = to;
        }
        let keys = list.mru.iter_mut().chain(&mut list.active_key);
        keys.filter(|key| *key == tab).for_each(|key| key.clone_from(&new));
    }
}
