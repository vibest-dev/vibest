//! Projects beside each other: which are on screen, and which of them is in use. `Store::group` is the one in use, and
//! what the panel, the commands and the menus are about follows from it.

use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::split_layout::{Side, SplitLayout};

use super::{Event, Page, PanelMode, Store};

impl Store {
    pub(super) fn sort_groups(&mut self) {
        self.groups.sort_by_cached_key(|group| {
            self.sidebar
                .projects
                .iter()
                .position(|home| home.project == group.key)
                .unwrap_or(usize::MAX)
        });
    }

    pub fn place_group(&mut self, project: &ProjectKey, target: &ProjectKey, after: bool) {
        let mut order: Vec<_> = self
            .groups
            .iter()
            .filter(|g| &g.key != project)
            .map(|g| g.key.clone())
            .collect();
        if let Some(at) = order.iter().position(|key| key == target) {
            if self.page == Page::Home
                && let Some(shown) = self.group()
            {
                self.page = Page::Project(shown.key.clone());
            }
            order.insert(at + usize::from(after), project.to_owned());
            self.sidebar
                .projects
                .sort_by_cached_key(|home| order.iter().position(|key| key == &home.project).unwrap_or(usize::MAX));
            self.sort_groups();
        }
    }

    /// The projects that show together with this one.
    fn arrangement(&self, project: &ProjectKey) -> SplitLayout<ProjectKey> {
        self.arrangements
            .layout(project, |other| self.group_of(other).is_some())
    }

    /// The project in use and those beside it, the one used last first.
    pub(super) fn together(&self) -> Vec<ProjectKey> {
        let arrangement = self.group().map(|group| self.arrangement(&group.key));
        let projects = arrangement.iter().flat_map(SplitLayout::recent);
        projects.cloned().collect()
    }

    /// The projects on screen, each with its place, and the one in use. Only that one in full screen, and None on a page
    /// about every project.
    pub fn shown_projects(&self) -> Option<SplitLayout<ProjectKey>> {
        let project = &self.group()?.key;
        Some(match self.panel_mode.is_full() {
            true => SplitLayout::new(project),
            false => self.arrangement(project),
        })
    }

    pub fn shown_terminals(&self) -> Vec<RowId> {
        let projects = self.shown_projects().filter(|_| self.panel_mode != PanelMode::Panel);
        let mut keys = vec![];
        for (project, _) in projects.iter().flat_map(SplitLayout::shown) {
            if let Some(layout) = self.terminal_layout(project) {
                for (id, _) in layout.tree.shown() {
                    if self.start_at(project, id).is_none()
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
    pub fn use_project(&mut self, project: &ProjectKey) {
        if self.group().is_none_or(|group| &group.key == project) {
            return;
        }
        self.arrangements.reveal(project);
        self.last_project = Some(project.clone());
        self.page = Page::Project(project.clone());
        self.opening = false;
        self.in_panel = false;
        self.leave_starts();
        self.offer_start();
        self.derive_project();
        self.events.push(Event::TerminalChosen);
    }

    /// Puts a project on a side of one on screen, or with None in its place, where it is in use.
    pub fn put_project(&mut self, project: &ProjectKey, target: &ProjectKey, side: Option<Side>) {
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

    /// Takes a project out of the view. What runs in it goes on, and the one used before it is in use.
    pub fn take_out_project(&mut self, project: &ProjectKey) {
        let before = self.arrangement(project);
        let next = before.recent().find(|other| *other != project);
        self.arrangements.take_out(project);
        if let Some(next) = next.filter(|_| self.group().is_some_and(|group| &group.key == project)) {
            self.use_project(next);
        }
        self.leave_starts();
    }

    /// Gives the projects on screen other sizes, or lets one of them fill the room.
    pub fn arrange_projects(&mut self, change: impl FnOnce(&mut SplitLayout<ProjectKey>)) {
        if let Some(project) = self.group().map(|group| group.key.clone()) {
            let groups = &self.groups;
            let is_listed = |other: &ProjectKey| groups.iter().any(|group| &group.key == other);
            self.arrangements.change(&project, is_listed, change);
        }
    }
}
