//! From apps/vibest-desktop/crates/app/src/store/mod.rs; changed: this part in a file of its own.
//!
//! The panel of each project, the folders it is about, and the sizes of the window's parts.

use serde_json::json;
use vibest_state::changes::{Target, target_of};
use vibest_state::groups::{ProjectGroup, ProjectMember, active_project_member};
use vibest_state::identity::ProjectKey;
use vibest_state::machine_links::is_away;
use vibest_state::model::{Session, out_of_core};
use vibest_state::panel_state::{PanelItem, PanelState, project_panel};
use vibest_state::panel_tabs::{FileMark, FilePull, IssueRef, PanelFile, PanelTab};
use vibest_state::project_page::StartPlace;
use vibest_state::pulls::{PullState, github_pull};
use vibest_state::worktrees::{Place, ProjectPlace, holding, place_in};

use super::{Page, PanelMode, Store, launch};
use crate::github::GitHub;

/// The width of the sidebar until the person drags it, and between which it stays.
pub const SIDEBAR_WIDTH: f32 = 256.;
pub const SIDEBAR_MIN: f32 = 208.;
pub const SIDEBAR_MAX: f32 = 400.;
/// The conversation's part of the room it has with the panel, until the person drags it.
pub const MAIN_SHARE: f32 = 0.5;

/// Outcome of resolving a pull request URL for a specific environment and project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PullFile {
    Ready(PanelFile),
    NoRemote,
    Failed,
}

/// Outcome of opening a pull request in a project's panel for a specific environment and project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PullOpen {
    Opened { file: PanelFile, was_kept: bool },
    NoRemote,
    Failed,
}

/// A folder of a project on one of its machines. None on a machine whose files cannot be read.
fn folder_in(group: &ProjectGroup, page: &StartPlace, folder: &str) -> Option<Place> {
    let place = place_in(group, None, None, Some(page))?.place;
    Some(Place {
        key: json!([place.project, folder]).to_string(),
        wanted: folder.into(),
        ..place
    })
}

impl Store {
    /// The folders the project on screen works in: those of its conversation, else of its start page.
    pub fn project_place(&self) -> Option<ProjectPlace<'_>> {
        let place = launch::place_of(self.member()?);
        place_in(self.group()?, self.followed(), None, Some(&place))
    }

    /// The GitHub configuration of an exact project member, or why that machine cannot be read.
    pub fn github_for(
        &self,
        group: &ProjectGroup,
        environment_id: &str,
        project_id: &str,
    ) -> Result<Option<GitHub>, String> {
        let Some(member) = group
            .members
            .iter()
            .find(|m| m.place.environment_id == environment_id && m.project.id() == project_id)
        else {
            return Ok(None);
        };
        if let Some(why) = out_of_core(&self.snapshot.state, &member.place) {
            return Err(why);
        }
        let Some(place) = place_in(group, None, None, Some(&launch::place_of(member))) else {
            return Ok(None);
        };
        Ok((!place.github.is_empty()).then_some(GitHub {
            on: place.place.on,
            root: place.root,
            repositories: place.github,
            owners: place.place.owners,
        }))
    }

    /// Nothing on this hc machine can be read now. None is this computer.
    pub fn is_away(&self, on: Option<&str>) -> bool {
        is_away(&self.snapshot.state.environments, on)
    }

    /// The folder whose files and changes the panel shows: the one a terminal without a session is in while it has the
    /// keyboard, else the one of the project on screen.
    pub fn work_place(&self) -> Option<Place> {
        self.terminal_place().or_else(|| Some(self.project_place()?.place))
    }

    /// What the Changes page is about: that folder or the one of a session, or the branch that was picked for its project.
    pub fn changes_target(&self) -> Option<Target> {
        let group = self.group()?;
        if let Some((page, folder)) = self.changes_of.get(&group.key) {
            return Some(target_of(folder_in(group, page, folder)?, &self.picks));
        }
        let target = target_of(self.work_place()?, &self.picks);
        let terminal = self.terminal_place().is_some();
        Some(Target { terminal, ..target })
    }

    /// Has the panel follow the person to another folder of the project on screen.
    pub(super) fn follow_work_place(&mut self) {
        let Some((project, place)) = self.group().map(|group| group.key.clone()).zip(self.work_place()) else {
            return;
        };
        let member = self.member_at(&place.environment_id, &place.project_id);
        let root = member.map(|member| member.project.project.directory.clone());
        let folders = place.owners.iter().map(|owner| &owner.directory).chain(&root);
        let folders: Vec<&str> = folders.map(String::as_str).collect();
        let folder = holding(folders.iter().copied(), &place.wanted);
        let now = (place.on.clone(), folder.map(String::from));
        let before = self.worked_in.insert(project.clone(), now.clone());
        if before.is_some_and(|before| before != now) {
            self.update_panel(&project, |panel| panel.work_in(place.on.as_deref(), folder, &folders));
        }
    }

    fn terminal_place(&self) -> Option<Place> {
        let group = self.group()?;
        let pane = self.tab()?.key();
        let folder = self.terminals.as_ref()?.folder(pane.address()?)?;
        let there = |member: &&ProjectMember| pane.environment_id() == member.place.environment_id;
        folder_in(group, &launch::place_of(group.members.iter().find(there)?), folder)
    }

    /// The remote of a repository of a place, such as `github.com/owner/name`; None without one.
    pub fn remote_of(&self, place: &Place, repository: &str) -> Option<&str> {
        let member = self.member_at(&place.environment_id, &place.project_id)?;
        let mut repositories = member.project.project.repositories.iter();
        repositories.find(|each| *each.path == *repository)?.identity.as_deref()
    }

    /// Has the projects on `environment_id` read once more.
    pub fn read_projects_on(&self, environment_id: &str) {
        self.asks.try_send(environment_id.into()).ok();
    }

    /// Has the projects on the machine of the shown one read once more.
    pub fn read_projects(&self) {
        if let Some(machine) = self.project_place().map(|place| place.place.environment_id) {
            self.read_projects_on(&machine);
        }
    }

    /// The part of the project on screen that is on a machine.
    pub(super) fn member_at(&self, environment_id: &str, project_id: &str) -> Option<&ProjectMember> {
        let mut members = self.group()?.members.iter();
        members.find(|member| member.place.environment_id == environment_id && member.project.id() == project_id)
    }

    /// The panel of the project on screen.
    pub fn panel(&self) -> &PanelState {
        let project = self.group().map(|group| &group.key);
        project_panel(&self.panels, project, self.has_repositories())
    }

    /// Whether the project on screen has a repository. One that is not listed yet may have one.
    pub fn has_repositories(&self) -> bool {
        self.member().is_none_or(ProjectMember::has_repositories)
    }

    /// Whether the panel has this page for the project on screen.
    pub fn offers(&self, tab: PanelTab) -> bool {
        !tab.needs_repository() || self.has_repositories()
    }

    pub fn panel_mode(&self) -> PanelMode {
        self.panel_mode
    }

    /// Whether this page of the panel is on screen: a page reads files, git or a machine only then.
    pub fn shows(&self, tab: PanelTab) -> bool {
        self.panel_visible() && self.panel().layout.visible().any(|item| *item == PanelItem::Tab(tab))
    }

    pub fn panel_visible(&self) -> bool {
        self.visible && self.group().is_some() && matches!(self.panel_mode, PanelMode::Split | PanelMode::Panel)
    }

    /// The conversation's share of the room that it and the panel have beside the open sidebar, and how wide it is at least
    /// while the panel keeps its own. Projects beside each other have an edge of the panel of their own.
    pub fn main_share(&self) -> (f32, f32) {
        let Some(split) = self.active_split() else {
            return (self.main_share, 0.);
        };
        (split.share, self.least(split))
    }

    pub fn sidebar_open(&self) -> bool {
        self.sidebar.open
    }

    pub fn sidebar_width(&self) -> f32 {
        self.sidebar.width
    }

    /// Shows a page or a file in the panel of the project on screen. A file that is not kept gives way to the next one.
    pub fn open_item(&mut self, item: PanelItem, keep: bool) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        self.update_panel(&project, |panel| panel.open_item(item, keep));
        self.reveal_panel();
    }

    /// Keeps an item that is open inside `tab` as a tab of its own. False when that item is no longer open there.
    pub fn keep_list_item(&mut self, tab: PanelTab, file: PanelFile) -> bool {
        if !self.panel().lists.open(tab).is_some_and(|open| open.same(&file)) {
            return false;
        }
        self.open_item(PanelItem::File(file), true);
        true
    }

    /// Clicks a tab in the strip: selects it, or goes back to the whole list when that list tab is already on screen.
    pub fn click_panel_tab(&mut self, item: PanelItem) {
        let visible = self.panel_mode != PanelMode::Chat;
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        self.update_panel(&project, |panel| panel.click_tab(&item, visible));
        self.reveal_panel();
    }

    fn reveal_panel(&mut self) {
        self.panel_mode = match self.panel_mode {
            PanelMode::Chat => PanelMode::Panel,
            PanelMode::Hidden => PanelMode::Split,
            mode => mode,
        };
    }

    /// Opens a file at these lines.
    pub fn open_file(&mut self, mut file: PanelFile, lines: Option<FileMark>) {
        file.as_text = lines.is_some() && crate::preview::is_image(&file.path);
        let has_page = crate::preview::is_markdown(&file.path) || crate::preview::is_html(&file.path);
        let as_source = lines.is_some() && has_page;
        self.lines = lines.map(|lines| (file.clone(), lines));
        self.open_item(PanelItem::File(file), false);
        if as_source {
            self.change_panel(|panel| panel.focused_mut().options.md_source = true);
        }
    }

    /// Opens an item from a question as an ordinary tab without creating a split: in another visible pane when split,
    /// otherwise beside Overview.
    pub fn open_evidence(&mut self, item: PanelItem) {
        if let Some(project) = self.group().map(|group| group.key.clone()) {
            self.update_panel(&project, |panel| panel.open_evidence(item));
            self.reveal_panel();
        }
    }

    /// Opens an item in the panel's right-hand split pane, optionally replacing an earlier preview from the same
    /// question in place.
    pub fn open_item_right(&mut self, item: PanelItem, replacing: Option<&PanelItem>) {
        if let Some(project) = self.group().map(|group| group.key.clone()) {
            self.update_panel(&project, |panel| panel.open_item_right(item, replacing));
            self.reveal_panel();
        }
    }

    /// Opens the page of the pull request that a link leads to. False when the project is not on GitHub: it has no such
    /// page then.
    pub fn open_pull(&mut self, url: &str) -> bool {
        let place = self.project_place().filter(|place| !place.github.is_empty());
        let Some((place, pull)) = place.zip(github_pull(url)) else {
            return false;
        };
        let file = PanelFile {
            path: url.into(),
            on: place.place.on,
            // Its page asks GitHub for the state.
            pull: Some(Box::new(FilePull {
                number: pull.number,
                state: PullState::Open,
                environment_id: Some(place.place.environment_id),
                project_id: Some(place.place.project_id),
            })),
            ..PanelFile::default()
        };
        self.open_item(PanelItem::File(file), false);
        true
    }

    /// Resolves a pull request URL to a `PanelFile` pinned to the exact `(environment_id, project_id)` member.
    pub fn pull_file_for(&mut self, environment_id: &str, project_id: &str, url: &str) -> PullFile {
        let Some(pull) = github_pull(url) else {
            return PullFile::NoRemote;
        };
        let Some(group) = self.group() else {
            return PullFile::NoRemote;
        };
        let github = match self.github_for(group, environment_id, project_id) {
            Ok(Some(github)) => github,
            Ok(None) => return PullFile::NoRemote,
            Err(why) => {
                self.fail(format!("Couldn't open {url}"), why);
                return PullFile::Failed;
            }
        };
        PullFile::Ready(PanelFile {
            path: url.into(),
            on: github.on,
            pull: Some(Box::new(FilePull {
                number: pull.number,
                state: PullState::Open,
                environment_id: Some(environment_id.to_owned()),
                project_id: Some(project_id.to_owned()),
            })),
            ..PanelFile::default()
        })
    }

    /// Opens a pull request for an exact project member in preview or kept mode, optionally into the right split pane.
    pub fn open_pull_for(
        &mut self,
        environment_id: &str,
        project_id: &str,
        url: &str,
        keep: bool,
        right: bool,
        replacing: Option<&PanelItem>,
    ) -> PullOpen {
        let file = match self.pull_file_for(environment_id, project_id, url) {
            PullFile::Ready(file) => file,
            PullFile::NoRemote => return PullOpen::NoRemote,
            PullFile::Failed => return PullOpen::Failed,
        };
        let item = PanelItem::File(file.clone());
        let was_kept = self.panel().is_kept_tab(&item);
        if right {
            self.open_item_right(item, replacing);
        } else {
            self.open_item(item, keep);
        }
        PullOpen::Opened { file, was_kept }
    }

    pub fn has_lines(&self, file: &PanelFile) -> bool {
        self.lines.as_ref().is_some_and(|(asked, _)| asked.same(file))
    }

    /// The lines this file was opened at, told once.
    pub fn take_lines(&mut self, file: &PanelFile) -> Option<FileMark> {
        let lines = self.lines.take_if(|(asked, _)| asked.same(file))?;
        Some(lines.1)
    }

    pub fn show_tab(&mut self, tab: PanelTab) {
        self.open_item(PanelItem::Tab(tab), true);
    }

    /// Shows the changes of the folder the panel works in, also when a branch was picked before.
    pub fn show_changes(&mut self) {
        if let Some(group) = self.group().map(|group| group.key.clone()) {
            self.changes_of.remove(&group);
        }
        if let Some(place) = self.work_place() {
            self.picks.remove(&place.project);
        }
        self.show_tab(PanelTab::Changes);
    }

    /// Whether git can be asked about the folder of a session: not in a project without a repository, and not on a machine
    /// that herdr-core does not know.
    pub fn has_changes_of(&self, session: &Session) -> bool {
        self.works_in(session).is_some()
    }

    /// Shows the changes of the folder a session works in, until others are shown.
    pub fn show_changes_of(&mut self, session: &Session) {
        let Some((project, page, place)) = self.works_in(session) else {
            return;
        };
        self.picks.remove(&place.project);
        self.changes_of.insert(project.clone(), (page, place.wanted));
        if self.group().is_none_or(|group| group.key != project) {
            self.open(Page::Project(project));
        }
        self.show_tab(PanelTab::Changes);
    }

    /// The folder and machine git can read for a session; None without a repository or while away.
    pub(crate) fn session_folder(&self, session: &Session) -> Option<(String, Option<String>)> {
        let (_, _, place) = self.works_in(session)?;
        (!self.is_away(place.on.as_deref())).then_some((place.wanted, place.on))
    }

    /// The project of a session, its part of it, and the folder it works in, where there is a repository.
    fn works_in(&self, session: &Session) -> Option<(ProjectKey, StartPlace, Place)> {
        let mut groups = self.groups.iter();
        let group = groups.find(|group| group.listed().any(|each| each.key() == session.key()))?;
        let member = active_project_member(group, Some(session)).filter(|member| member.has_repositories())?;
        let page = launch::place_of(member);
        let place = folder_in(group, &page, &session.session.directory)?;
        Some((group.key.clone(), page, place))
    }

    pub fn pick_branch(&mut self, project: String, key: String) {
        self.picks.insert(project, key);
    }

    /// Opens the page of an issue of the project on screen inside Issues.
    pub fn show_issue(&mut self, at: &IssueRef) {
        let page = PanelFile {
            path: at.issue_id.clone(),
            issue: Some(at.clone().into()),
            ..PanelFile::default()
        };
        self.open_item(PanelItem::File(page), false);
    }

    /// Changes the panel of a project; the views hear of it only when something is different.
    pub fn update_panel(&mut self, project: &ProjectKey, change: impl FnOnce(&mut PanelState)) {
        let before = project_panel(&self.panels, Some(project), self.has_repositories());
        let mut panel = before.clone();
        change(&mut panel);
        if panel != *before {
            self.panels.insert(project.clone(), panel);
        }
    }

    /// Changes the panel of the project on screen.
    pub fn change_panel(&mut self, change: impl FnOnce(&mut PanelState)) {
        if let Some(project) = self.group().map(|group| group.key.clone()) {
            self.update_panel(&project, change);
        }
    }

    pub fn set_panel_mode(&mut self, mode: PanelMode) {
        self.panel_mode = mode;
        self.in_panel &= matches!(mode, PanelMode::Split | PanelMode::Panel);
    }

    /// Whether the person's last click was in the panel. It is over when the conversation takes the keyboard.
    pub fn in_panel(&self) -> bool {
        self.in_panel
    }

    pub fn set_in_panel(&mut self, is_inside: bool) {
        self.in_panel = is_inside;
    }

    /// Closes the panel's tab when the last click was there. Overview stays open. False when it was elsewhere.
    pub fn close_panel_tab(&mut self) -> bool {
        let project = self.group().map(|group| group.key.clone());
        let Some(project) = project.filter(|_| self.in_panel) else {
            return false;
        };
        self.update_panel(&project, |panel| panel.close_item(&panel.focused().active().clone()));
        true
    }

    pub fn set_main_share(&mut self, share: f32) {
        if let Some(row) = self.focused_row().cloned()
            && let Some(split) = self.splits.at(&row)
        {
            split.share = share;
            split.makes_room = false;
        } else {
            self.main_share = share;
        }
    }

    pub fn toggle_sidebar(&mut self) {
        self.sidebar.open = !self.sidebar.open;
    }

    pub fn set_sidebar_width(&mut self, width: f32) {
        self.sidebar.width = width.round().clamp(SIDEBAR_MIN, SIDEBAR_MAX);
    }
}
