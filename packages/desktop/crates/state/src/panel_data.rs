//! panel-data.ts: what the side panel reads of a project, and what it says while it cannot.

use serde_json::json;
use vibest_api::types::{EnvironmentInfo, IssueInfo, ProjectFolder};

use crate::focus::{AgentCard, AgentCards, FocusItem, FocusKind, agent_cards};
use crate::groups::ProjectGroup;
use crate::model::{EnvironmentPlace, Session, Watched, environment_down, is_connected, locale_compare, millis};
use crate::panel_tabs::{FileProject, PanelFile};

/// The agents, the newest first whatever they are doing, so a row stays in its place.
pub fn steady_agents(sessions: &[Session], issues: &[IssueInfo]) -> Vec<AgentCard> {
    let AgentCards { mut active, finished } = agent_cards(sessions, issues);
    active.extend(finished);
    let created = |card: &AgentCard| millis(&card.session.session.created_at);
    active.sort_by(|a, b| {
        created(b)
            .total_cmp(&created(a))
            .then_with(|| locale_compare(a.session.id(), b.session.id()))
    });
    active
}

/// A shorter piece of a branch's name cannot be read.
const BRANCH_MIN: f32 = 80.0;

/// What of an agent's issues and its branch stands in the line under its name.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AgentLine {
    /// How many of the issues.
    pub issues: usize,
    /// Whether the branch does, cut where it has to be.
    pub branch: bool,
}

/// As many issues as fit into the room, with place for the number of the others, and then the branch. `issues`, `more`
/// and `branch` are how wide each is.
pub fn agent_line(room: f32, gap: f32, issues: &[f32], more: f32, branch: f32) -> AgentLine {
    let taken = |shown: usize| {
        let more = if shown < issues.len() { more + gap } else { 0.0 };
        issues[..shown].iter().map(|width| width + gap).sum::<f32>() + more
    };
    let shown = (1..=issues.len()).rev().find(|shown| taken(*shown) - gap <= room);
    let shown = shown.unwrap_or(0);
    AgentLine {
        issues: shown,
        branch: branch > 0.0 && taken(shown) + branch.min(BRANCH_MIN) <= room,
    }
}

/// An artifact as a file of the panel: on the machine of its project, named after the project.
pub fn artifact_file(folder: &ProjectFolder, path: &str, machine: Option<&str>, label: &str) -> PanelFile {
    PanelFile {
        path: format!("{}/{path}", folder.artifacts),
        on: machine.map(String::from),
        project: Some(FileProject {
            directory: folder.directory.clone(),
            label: label.into(),
        }),
        ..PanelFile::default()
    }
}

pub const NO_PROJECT: &str = "No vibest project selected.";
pub const LOADING: &str = "Loading…";
pub const ISSUES_NOT_LOADED: &str = "Couldn't load issues";

/// Why the folder of a project cannot be read.
pub fn folder_unavailable(state: &Watched, place: &EnvironmentPlace) -> String {
    let invited = |each: &&EnvironmentInfo| {
        each.environment_id.as_str() == place.environment_id && json!(each.target)["type"] == "iroh"
    };
    environment_down(state, &place.environment_id).unwrap_or_else(|| match state.environments.iter().find(invited) {
        Some(machine) => format!("Files are read over SSH; {} has none", machine.name.as_str()),
        None => "Folder unavailable".into(),
    })
}

/// The path of an artifact below the folder of artifacts; None for a link or another file.
pub fn artifact_rel_path(reference: &str) -> Option<&str> {
    let path = reference.trim();
    path.strip_prefix("./")
        .unwrap_or(path)
        .strip_prefix("artifacts/")
        .filter(|path| !path.is_empty())
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FocusTarget<'a> {
    Session(&'a Session),
    Issues,
}

/// What a click on a card of the overview opens.
pub fn focus_card_target(item: &FocusItem) -> Option<FocusTarget<'_>> {
    match item.session.as_ref().filter(|session| session.address.is_some()) {
        Some(session) => Some(FocusTarget::Session(session)),
        None => (item.kind == FocusKind::Issue).then_some(FocusTarget::Issues),
    }
}

/// The machines of the project that are not connected.
pub fn project_offline_environments<'a>(
    group: &ProjectGroup,
    environments: &'a [EnvironmentInfo],
) -> Vec<&'a EnvironmentInfo> {
    environments
        .iter()
        .filter(|environment| !is_connected(environment))
        .filter(|environment| {
            group
                .members
                .iter()
                .any(|member| member.place.environment_id == environment.environment_id.as_str())
        })
        .collect()
}
