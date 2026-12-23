//! panel-data.ts: what the panel's Overview and Agents say about a project.

use vibest_api::types::{EnvironmentInfo, EnvironmentInfoStatus, IssueInfo};

use crate::focus::{AgentCard, FocusItem, FocusKind, agent_cards};
use crate::groups::ProjectGroup;
use crate::machine_links::login_command;
use crate::model::{Session, is_connected, locale_compare, millis};

/// What a card of the Overview opens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FocusTarget<'i> {
    /// The session's terminal.
    Session(&'i Session),
    Issues,
}

pub fn focus_card_target(item: &FocusItem) -> Option<FocusTarget<'_>> {
    match &item.session {
        Some(session) if session.address.is_some() => Some(FocusTarget::Session(session)),
        _ => (item.kind == FocusKind::Issue).then_some(FocusTarget::Issues),
    }
}

/// The path of a project's artifact under its artifacts folder; None for a link and any other file.
pub fn artifact_rel_path(reference: &str) -> Option<&str> {
    let path = reference.trim();
    let path = path.strip_prefix("./").unwrap_or(path);
    path.strip_prefix("artifacts/").filter(|rel| !rel.is_empty())
}

/// One card per session, the newest first, so that a card stays where it is.
pub fn steady_agents(sessions: &[Session], issues: &[IssueInfo]) -> Vec<AgentCard> {
    let cards = agent_cards(sessions, issues);
    let mut all: Vec<AgentCard> = cards.active.into_iter().chain(cards.finished).collect();
    let created = |card: &AgentCard| millis(&card.session.session.created_at);
    all.sort_by(|a, b| {
        created(b)
            .total_cmp(&created(a))
            .then_with(|| locale_compare(a.session.id(), b.session.id()))
    });
    all
}

/// What a machine that does not answer says about itself.
pub fn environment_note(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> String {
    let name = environment.name.as_str();
    if environment.status == EnvironmentInfoStatus::NeedsLogin {
        return format!("{name} needs a login: run {}", login_command(environments, environment));
    }
    let status = environment.status.to_string().replace('_', " ");
    let why = environment.why.as_deref().unwrap_or_default();
    [name, &status, why]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" · ")
}

/// The machines of a project that are not connected.
pub fn offline_environments<'e>(group: &ProjectGroup, environments: &'e [EnvironmentInfo]) -> Vec<&'e EnvironmentInfo> {
    let has = |id: &str| group.members.iter().any(|member| member.place.environment_id == id);
    environments
        .iter()
        .filter(|e| !is_connected(e) && has(e.environment_id.as_str()))
        .collect()
}
