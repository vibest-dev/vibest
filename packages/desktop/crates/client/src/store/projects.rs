//! Projects beside each other: which are on screen, and which of them is in use. `Store::group` is the one in use, and
//! what the panel, the commands and the menus are about follows from it.

use vibest_state::split_layout::{Side, SplitLayout};

use super::{Event, Page, PanelMode, Store};

const OPEN_GROUPS: &str = "openProjectGroups";

impl Store {
    pub fn group_expanded(&self, project: &str) -> bool {
        self.kept::<Vec<String>>(OPEN_GROUPS).map_or_else(
            || self.group().is_some_and(|shown| shown.key == project),
            |open| open.iter().any(|key| key == project),
        )
    }

    pub fn expand_group(&mut self, project: &str, expanded: bool) {
        let mut open = self.kept::<Vec<String>>(OPEN_GROUPS).unwrap_or_default();
        open.retain(|key| key != project);
        if expanded {
            open.push(project.to_owned());
        }
        self.keep(OPEN_GROUPS, open);
    }

    pub fn remember_first_group(&mut self, project: &str) {
        if self.kept::<Vec<String>>(OPEN_GROUPS).is_none() {
            self.expand_group(project, true);
        }
    }

    pub(super) fn sort_groups(&mut self) {
        if let Some(order) = self.kept::<Vec<String>>("projectOrder") {
            self.groups
                .sort_by_cached_key(|group| order.iter().position(|key| *key == group.key).unwrap_or(usize::MAX));
        }
    }

    pub fn place_group(&mut self, project: &str, target: &str, after: bool) {
        let mut order: Vec<_> = self
            .groups
            .iter()
            .filter(|g| g.key != project)
            .map(|g| g.key.clone())
            .collect();
        if let Some(at) = order.iter().position(|key| key == target) {
            if self.page == Page::Home
                && let Some(shown) = self.group()
            {
                self.page = Page::Project(shown.key.clone());
            }
            order.insert(at + usize::from(after), project.to_owned());
            self.keep("projectOrder", order);
            self.sort_groups();
        }
    }

    /// The projects that show together with this one.
    fn arrangement(&self, project: &str) -> SplitLayout {
        self.arrangements
            .layout(project, |other| self.group_of(other).is_some())
    }

    /// The project in use and those beside it, the one used last first.
    pub(super) fn together(&self) -> Vec<String> {
        let arrangement = self.group().map(|group| self.arrangement(&group.key));
        let projects = arrangement.iter().flat_map(SplitLayout::recent);
        projects.map(String::from).collect()
    }

    /// The projects on screen, each with its place, and the one in use. Only that one in full screen, and None on a page
    /// about every project.
    pub fn shown_projects(&self) -> Option<SplitLayout> {
        let project = &self.group()?.key;
        Some(match self.panel_mode.is_full() {
            true => SplitLayout::new(project),
            false => self.arrangement(project),
        })
    }

    pub fn shown_terminals(&self) -> Vec<String> {
        let projects = self.shown_projects().filter(|_| self.panel_mode != PanelMode::Panel);
        let mut keys = vec![];
        for (project, _) in projects.iter().flat_map(SplitLayout::shown) {
            if let Some(layout) = self.terminal_layout(project) {
                for (id, _) in layout.tree.shown() {
                    if (id != layout.tree.focused() || self.start_in(project).is_none())
                        && let Some(tab) = layout.places[id].current()
                    {
                        keys.push(tab.key());
                    }
                }
            }
        }
        keys
    }

    /// Makes another project on screen the one in use, as a click into it does. What it and the others show stays.
    pub fn use_project(&mut self, project: &str) {
        if self.group().is_none_or(|group| group.key == project) {
            return;
        }
        self.arrangements.reveal(project);
        self.last_project = Some(project.into());
        self.page = Page::Project(project.into());
        self.opening = false;
        self.in_panel = false;
        self.leave_starts();
        self.offer_start();
        self.derive_project();
        self.events.push(Event::TerminalChosen);
    }

    /// Puts a project on a side of one on screen, or with None in its place, where it is in use.
    pub fn put_project(&mut self, project: &str, target: &str, side: Option<Side>) {
        if project != target {
            // Those that are not listed leave: nobody sees where they stand.
            self.arrange_projects(|_| {});
            self.arrangements.put(project, target, side, self.main_share);
            if side.is_some() && self.panel_mode.is_full() {
                self.panel_mode = PanelMode::Split;
            }
            self.use_project(project);
        }
    }

    /// The sidebar line doubles as the choice of its only session, even when a helper or the start page was showing.
    pub fn put_group(&mut self, project: &str, target: &str, side: Option<Side>) {
        self.put_project(project, target, side);
        if let [tab] = self.group_rows(project).as_slice() {
            self.select_tab(project, &tab.key());
        }
    }

    /// Takes a project out of the view. What runs in it goes on, and the one used before it is in use.
    pub fn take_out_project(&mut self, project: &str) {
        let before = self.arrangement(project);
        let next = before.recent().find(|other| *other != project);
        self.arrangements.take_out(project);
        if let Some(next) = next.filter(|_| self.group().is_some_and(|group| group.key == project)) {
            self.use_project(next);
        }
        self.leave_starts();
    }

    /// Gives the projects on screen other sizes, or lets one of them fill the room.
    pub fn arrange_projects(&mut self, change: impl FnOnce(&mut SplitLayout)) {
        if let Some(project) = self.group().map(|group| group.key.clone()) {
            let groups = &self.groups;
            let is_listed = |other: &str| groups.iter().any(|group| group.key == other);
            self.arrangements.change(&project, is_listed, change);
        }
    }
}
