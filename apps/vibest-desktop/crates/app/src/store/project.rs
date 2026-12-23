//! What the store derives of the projects: what the panel of the shown one says, the open attention, the tabs' sessions
//! and the favicons.

use std::path::{Path, PathBuf};

use vibest_api::types::{AttentionInfo, EnvironmentInfoStatus, IssueInfo};
use vibest_state::focus::{
    AgentCard, Attention, Focus, OpenAsk, agent_cards, focus_of, merge_issues, open_attention, open_issue_count,
};
use vibest_state::groups::{ProjectGroup, ProjectMember, active_project_member, group_agents};
use vibest_state::model::Session;
use vibest_state::panel_data::steady_agents;
use vibest_state::project_tabs::TabEntry;

use crate::live::Snapshot;

/// An attention item: (environment id, attention id).
pub type AskKey = (String, String);

pub fn ask_key(environment_id: &str, info: &AttentionInfo) -> AskKey {
    (environment_id.to_string(), info.attention_id.to_string())
}

/// The session of a tab; None for a terminal, and until the tab's machine was read.
pub fn session_of<'g>(group: &'g ProjectGroup, tab: &TabEntry) -> Option<&'g Session> {
    let TabEntry::Session {
        environment_id,
        session_id,
        ..
    } = tab
    else {
        return None;
    };
    group.sessions.iter().find(|s| s.is(environment_id, session_id))
}

/// What the panel of an open project shows. It owns its data, so the window keeps it from one change to the next.
pub struct ProjectData {
    /// The project on the machine of the open conversation: its folder, issues and attention are the ones shown.
    pub member: ProjectMember,
    /// The folder the open conversation works in.
    pub directory: String,
    /// Its issues are not read yet.
    pub loading: bool,
    /// Its machine does not answer; what was read before stays.
    pub load_failed: bool,
    pub issues: Vec<IssueInfo>,
    pub open_issues: usize,
    /// The agents under the open conversation, the newest first.
    pub agents: Vec<AgentCard>,
    pub focus: Focus,
}

fn key(member: &ProjectMember) -> (String, String) {
    (member.place.environment_id.clone(), member.project.id().to_string())
}

fn attention_of<'s>(snapshot: &'s Snapshot, member: &ProjectMember) -> Vec<Attention<'s>> {
    snapshot
        .attention
        .get_key_value(&member.place.environment_id)
        .into_iter()
        .flat_map(|(environment_id, list)| list.iter().map(move |info| Attention { info, environment_id }))
        .filter(|ask| ask.info.project_id.as_str() == member.project.id())
        .collect()
}

pub fn project_data(snapshot: &Snapshot, group: &ProjectGroup, session: Option<&Session>) -> Option<ProjectData> {
    let member = active_project_member(group, session)?;
    let at = key(member);
    let listed = snapshot.issues.get(&at);
    let updates: Vec<IssueInfo> = snapshot
        .state
        .issues
        .iter()
        .filter(|u| u.environment_id == at.0 && u.issue.project_id.as_str() == at.1)
        .map(|u| u.issue.clone())
        .collect();
    let issues = merge_issues(listed.map_or(&[][..], Vec::as_slice), &updates);
    let load_failed = snapshot.state.environments.iter().any(|e| {
        e.environment_id.as_str() == at.0
            && !matches!(
                e.status,
                EnvironmentInfoStatus::Connected | EnvironmentInfoStatus::Connecting
            )
    });
    let cards = agent_cards(&group.sessions, &issues);
    let under = session.map(|s| group_agents(group, s)).unwrap_or_default();
    let here = session.filter(|s| s.environment_id() == at.0);
    Some(ProjectData {
        directory: here
            .map_or(&member.project.project.directory, |s| &s.session.directory)
            .to_string(),
        loading: listed.is_none() && !load_failed,
        load_failed,
        open_issues: open_issue_count(&issues),
        focus: focus_of(&cards, &issues, &attention_of(snapshot, member)),
        agents: steady_agents(&under, &issues),
        issues,
        member: member.clone(),
    })
}

/// Open attention across every project, in sidebar order.
pub fn open_asks<'g, 's>(snapshot: &'s Snapshot, groups: &'g [ProjectGroup]) -> Vec<OpenAsk<'g, 's>> {
    open_attention(groups, |member| attention_of(snapshot, member))
}

/// Where a project's favicon is in its folder on this machine (project-mark.ts FAVICONS), if it has one.
pub fn favicon_of(group: &ProjectGroup) -> Option<PathBuf> {
    let folder = group.members.iter().find(|m| m.place.label.is_none())?;
    let folder = Path::new(&folder.project.project.directory);
    FAVICONS
        .iter()
        .map(|file| folder.join(file))
        .find(|path| path.is_file())
}

const FAVICONS: [&str; 22] = [
    "favicon.svg",
    "favicon.ico",
    "favicon.png",
    "public/favicon.svg",
    "public/favicon.ico",
    "public/favicon.png",
    "app/favicon.ico",
    "app/favicon.png",
    "app/icon.svg",
    "app/icon.png",
    "app/icon.ico",
    "src/favicon.ico",
    "src/favicon.svg",
    "src/app/favicon.ico",
    "src/app/icon.svg",
    "src/app/icon.png",
    "assets/icon.svg",
    "assets/icon.png",
    "assets/logo.svg",
    "assets/logo.png",
    ".idea/icon.svg",
    "web/favicon.png",
];
