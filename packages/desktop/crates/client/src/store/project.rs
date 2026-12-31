//! From apps/vibest-desktop/crates/app/src/store/project.rs.
//!
//! What the store derives of the projects: what the panel of the shown one says, the open attention, the tabs' sessions
//! and the favicons.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use vibest_state::identity::RowId;

use vibest_api::types::{AttentionInfo, EnvironmentInfoStatus, IssueInfo};
use vibest_state::agents::session_in;
use vibest_state::focus::{
    AgentCard, Attention, Focus, OpenAsk, agent_cards, focus_of, merge_issues, open_attention, open_issue_count,
};
use vibest_state::groups::{ProjectGroup, ProjectMember, agents_under};
use vibest_state::model::Session;
use vibest_state::panel_data::{ISSUES_NOT_LOADED, steady_agents};
use vibest_state::panel_tabs::{FileMark, PanelFile};
use vibest_state::watch::{List, why_unread};

use super::Store;
use crate::live::Snapshot;

/// An attention item: (environment id, attention id).
pub type AskKey = (String, String);

pub fn ask_key(environment_id: &str, info: &AttentionInfo) -> AskKey {
    (environment_id.to_string(), info.attention_id.to_string())
}

/// What Attention's standalone viewer shows: a local project file or a live web address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StandaloneTarget {
    File {
        ask: AskKey,
        file: PanelFile,
        mark: Option<FileMark>,
    },
    Web {
        ask: AskKey,
        url: String,
    },
}

/// Destination reached by following a link inside that viewer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StandaloneNavigated {
    File { ask: AskKey, file: PanelFile },
    Web { ask: AskKey, url: String },
}

/// The session of a pane; None for a terminal, and until the machine of the pane was read.
pub fn session_of<'g>(group: &'g ProjectGroup, pane: &RowId) -> Option<&'g Session> {
    session_in(group.listed(), pane)
}

/// What the panel of an open project shows. It owns its data, so the window keeps it from one change to the next.
pub struct ProjectData {
    /// The project on the machine of the conversation or the start page: its folder, issues and attention are the ones
    /// shown.
    pub member: ProjectMember,
    /// The folder the open conversation works in.
    pub directory: String,
    /// Its issues are not read yet.
    pub loading: bool,
    /// Why its issues cannot be read now; what was read before stays.
    pub problem: Option<String>,
    pub issues: Vec<IssueInfo>,
    pub open_issues: usize,
    /// The helpers of the last root conversation shown in this project, the newest first.
    pub agents: Vec<AgentCard>,
    /// The ones under that conversation that have ended, the one active last first.
    pub earlier: Vec<Arc<Session>>,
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

/// Why the issues on a machine cannot be read now.
pub(super) fn issues_problem(snapshot: &Snapshot, environment_id: &str) -> Option<String> {
    let away = snapshot.state.environments.iter().any(|e| {
        e.environment_id.as_str() == environment_id
            && !matches!(
                e.status,
                EnvironmentInfoStatus::Connected | EnvironmentInfoStatus::Connecting
            )
    });
    let why = why_unread(&snapshot.state, environment_id, List::Issues);
    let why = why.map(|why| format!("{ISSUES_NOT_LOADED}: {why}"));
    why.or(away.then(|| ISSUES_NOT_LOADED.into()))
}

/// The merged issues of one project member on its machine.
pub(super) fn issues_of(snapshot: &Snapshot, member: &ProjectMember) -> Vec<IssueInfo> {
    let at = key(member);
    let listed = snapshot.issues.get(&at.0).and_then(|all| all.get(&at.1));
    let updates: Vec<IssueInfo> = snapshot
        .state
        .issues
        .iter()
        .filter(|u| u.environment_id == at.0 && u.issue.project_id.as_str() == at.1)
        .map(|u| u.issue.clone())
        .collect();
    merge_issues(listed.map_or(&[][..], Vec::as_slice), &updates)
}

pub fn project_data(
    snapshot: &Snapshot,
    group: &ProjectGroup,
    member: &ProjectMember,
    session: Option<&Session>,
    last_agent: Option<&RowId>,
) -> ProjectData {
    let at = key(member);
    let read = snapshot.issues.get(&at.0);
    let issues = issues_of(snapshot, member);
    let problem = issues_problem(snapshot, &at.0);
    let cards = agent_cards(&group.sessions, &issues);
    let parent = session.or_else(|| session_of(group, last_agent?));
    let (under, earlier) = parent
        .map(|s| agents_under(group, snapshot.state.root_of(s).unwrap_or(s)))
        .unwrap_or_default();
    let here = session.filter(|s| s.environment_id() == at.0);
    ProjectData {
        directory: here
            .map_or(&member.project.project.directory, |s| &s.session.directory)
            .to_string(),
        loading: read.is_none() && problem.is_none(),
        problem,
        open_issues: open_issue_count(&issues),
        focus: focus_of(&cards, &attention_of(snapshot, member)),
        agents: steady_agents(&under, &issues),
        earlier,
        issues,
        member: member.clone(),
    }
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

impl Store {
    /// Open attention in every project, without what was answered here.
    pub fn open_asks(&self) -> Vec<OpenAsk<'_, '_>> {
        let mut asks = open_asks(&self.snapshot, &self.groups);
        asks.retain(|a| !self.answered.contains(&ask_key(a.ask.environment_id, a.ask.info)));
        asks
    }

    /// The active automations of every machine.
    pub fn automation_count(&self) -> usize {
        self.automations
    }

    /// Hides an attention item that was answered here.
    pub fn answered(&mut self, ask: AskKey) {
        self.answered.insert(ask);
        self.derive();
    }
}
