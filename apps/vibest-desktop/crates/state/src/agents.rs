//! Going from agent to agent, and whether a session is over.

use crate::groups::{ProjectGroup, group_agents};
use crate::model::{Session, Watched, environment_down};
use crate::project_tabs::{ProjectTabs, session_tab_key};
use crate::split_layout::{Splits, environment_of, terminal_of};
use crate::watch::pending_environments;

/// The main sessions in the order of the projects, the pinned ones first. Those that were put away are left out.
pub fn agent_order<'a>(
    groups: &'a [ProjectGroup],
    tabs: &ProjectTabs,
    splits: &Splits,
    pinned: impl Fn(&str) -> bool,
) -> Vec<&'a Session> {
    let is_away = |group: &ProjectGroup, session: &Session| {
        let pane = session_tab_key(session.environment_id(), session.id());
        let tab = splits.tab_of(&pane).unwrap_or(&pane);
        let list = tabs.by_project.get(&group.key);
        list.is_some_and(|list| list.away.iter().any(|away| away.key() == tab))
    };
    let is_pinned = |session: &Session| pinned(&session_tab_key(session.environment_id(), session.id()));
    let mut agents: Vec<&Session> = groups
        .iter()
        .flat_map(|group| group.tops.iter().map(move |top| (group, top)))
        .filter(|(group, top)| !is_away(group, top))
        .map(|(_, top)| top)
        .collect();
    agents.sort_by_key(|top| !is_pinned(top));
    agents
}

/// Where the agent `by` places after the session on screen stands in that order, which goes on at its other end. A
/// helper counts as the main session it is under.
pub fn agent_after(agents: &[&Session], shown: Option<(&ProjectGroup, &Session)>, by: isize) -> usize {
    let on_screen = shown.and_then(|(group, session)| {
        let is_it = |other: &Session| other.key() == session.key();
        let mut agents = agents.iter();
        agents.position(|top| is_it(top) || group_agents(group, top).iter().any(is_it))
    });
    match on_screen {
        Some(at) => (at as isize + by).rem_euclid(agents.len() as isize) as usize,
        None if by > 0 => 0,
        None => agents.len().saturating_sub(1),
    }
}

/// Whether the session in a pane has ended. A machine that is away or still being read may have it.
pub fn has_ended(state: &Watched, pane: &str) -> bool {
    let (None, Some(environment_id)) = (terminal_of(pane), environment_of(pane)) else {
        return false;
    };
    let is_it = |session: &Session| session_tab_key(session.environment_id(), session.id()) == pane;
    let read = pending_environments(state).is_some_and(|pending| !pending.contains(environment_id));
    read && environment_down(state, environment_id).is_none() && !state.sessions.iter().any(is_it)
}
