//! panel-data.ts: what the side panel reads of a project, and what it says while it cannot.

use serde::Deserialize;
use serde_json::json;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoStatus, IssueInfo, ProjectFolder};

use crate::focus::{AgentCard, AgentCards, FocusItem, FocusKind, agent_cards, merge_issues};
use crate::groups::{ProjectGroup, ProjectMember};
use crate::model::{
    EnvironmentPlace, IssueUpdate, Session, Watched, environment_down, is_connected, locale_compare, login_command,
    millis,
};
use crate::panel_tabs::{FileProject, PanelFile};
use crate::watch::pending_environments;

/// What was read of one project on one machine.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBundle {
    pub environment_id: String,
    pub loading: bool,
    pub load_failed: bool,
    /// 0 until it was read once.
    pub loaded_at: i64,
    pub issues: Vec<IssueInfo>,
    pub info: Option<ProjectFolder>,
    pub notes: Option<String>,
}

/// Takes the issues of the project that changed after they were read.
pub fn with_feed_issues(bundle: &mut ProjectBundle, project_id: &str, updates: &[IssueUpdate]) {
    let own: Vec<IssueInfo> = updates
        .iter()
        .filter(|update| {
            update.issue.project_id.as_str() == project_id && update.environment_id == bundle.environment_id
        })
        .map(|update| update.issue.clone())
        .collect();
    bundle.issues = merge_issues(&bundle.issues, &own);
}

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

/// Whether the project can be read: its machine answered or is known to be away, and the project is still there.
pub fn may_read(state: &Watched, member: &ProjectMember) -> bool {
    let environment_id = &member.place.environment_id;
    let Some(pending) = pending_environments(state) else {
        return false;
    };
    let away = state.environments.iter().any(|environment| {
        environment.environment_id.as_str() == environment_id
            && !is_connected(environment)
            && environment.status != EnvironmentInfoStatus::Connecting
    });
    (away || !pending.contains(environment_id.as_str()))
        && state
            .projects
            .iter()
            .any(|project| project.id() == member.project.id() && project.environment_id == *environment_id)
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

/// What the overview says instead of the project; None once there is something to show.
pub fn overview_unknown(member: Option<&ProjectMember>, bundle: Option<&ProjectBundle>) -> Option<&'static str> {
    if member.is_none() {
        return Some(NO_PROJECT);
    }
    let shown = bundle.is_some_and(|bundle| bundle.loaded_at != 0 || bundle.load_failed);
    (!shown).then_some(LOADING)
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

/// The state of a machine that is not connected and why, or the command that signs in.
pub fn environment_note(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> String {
    let name = environment.name.as_str();
    if environment.status == EnvironmentInfoStatus::NeedsLogin {
        return format!("{name} needs a login: run {}", login_command(environments, environment));
    }
    let status = environment.status.to_string().replace('_', " ");
    match environment.why.as_deref() {
        None | Some("") => format!("{name} · {status}"),
        Some(why) => format!("{name} · {status} · {why}"),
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
