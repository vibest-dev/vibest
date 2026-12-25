//! Going from agent to agent, what runs in a pane is doing, and what brings a tab back that was put away.

use std::collections::HashMap;

use vibest_api::types::SessionState;

use crate::groups::{ProjectGroup, group_agents};
use crate::model::{AgentStatus, Session, Watched, environment_down, live_status, shown_status};
use crate::project_tabs::{ProjectTabs, TabEntry, session_tab_key};
use crate::split_layout::{Splits, environment_of, terminal_of};
use crate::terminal_tabs::CoreTerminals;
use crate::watch::pending_environments;

/// The key of the pane that shows a session.
pub fn pane_of(session: &Session) -> String {
    session_tab_key(session.environment_id(), session.id())
}

/// The session in a pane; None for a terminal, and for a session that is not among these.
pub fn session_in<'a>(sessions: impl IntoIterator<Item = &'a Session>, pane: &str) -> Option<&'a Session> {
    sessions.into_iter().find(|session| pane_of(session) == pane)
}

/// The main sessions in the order of the projects, the pinned ones first. Those that were put away are left out.
pub fn agent_order<'a>(
    groups: &'a [ProjectGroup],
    tabs: &ProjectTabs,
    splits: &Splits,
    pinned: impl Fn(&str) -> bool,
) -> Vec<&'a Session> {
    let is_away = |group: &ProjectGroup, session: &Session| {
        let pane = pane_of(session);
        let tab = splits.tab_of(&pane).unwrap_or(&pane);
        let list = tabs.by_project.get(&group.key);
        list.is_some_and(|list| list.away.iter().any(|away| away.key() == tab))
    };
    let is_pinned = |session: &Session| pinned(&pane_of(session));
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

/// Whether the agent of a session was left. It stays listed until its machine is read again, and can go on later. One
/// that has not begun its first task is not left: its folder is still being set up, and its terminal comes after that.
fn is_left(session: &Session) -> bool {
    let session = &session.session;
    let last = session.execution.as_ref();
    let works = last.map_or(session.task.is_some(), |last| last.outcome.is_none());
    matches!(session.state, SessionState::Open) && session.terminal.is_none() && !works
}

/// Whether the session in a pane has ended. A machine that is away or still being read may have it.
pub fn has_ended(state: &Watched, pane: &str) -> bool {
    let (None, Some(environment_id)) = (terminal_of(pane), environment_of(pane)) else {
        return false;
    };
    let read = pending_environments(state).is_some_and(|pending| !pending.contains(environment_id));
    let ended = session_in(&state.sessions, pane).is_none_or(is_left);
    read && environment_down(state, environment_id).is_none() && ended
}

/// What runs in a pane is doing: a session as vibest says, the program in another terminal as it says itself.
pub fn pane_status(groups: &[ProjectGroup], terminals: Option<&CoreTerminals>, pane: &str) -> Option<AgentStatus> {
    match terminal_of(pane) {
        Some(address) => terminals?.status(address),
        None => agent_in(groups, pane).map(shown_status),
    }
}

/// What the agent in a pane does, for its conversation. An attention item it has opened changes nothing there: it rests
/// or works on, and waits only for what it asks in its terminal.
pub fn agent_status(groups: &[ProjectGroup], pane: &str) -> Option<AgentStatus> {
    agent_in(groups, pane).map(live_status)
}

/// The session in a pane whose agent was not left.
fn agent_in<'a>(groups: &'a [ProjectGroup], pane: &str) -> Option<&'a Session> {
    let session = session_in(groups.iter().flat_map(|group| &group.sessions), pane);
    session.filter(|session| !is_left(session))
}

/// What the panes of all tabs were doing when they were last gone through.
#[derive(Debug, Default)]
pub struct Statuses(HashMap<String, AgentStatus>);

impl Statuses {
    /// Puts the tabs back that were put away and in which something calls for the person since the last time. What was
    /// so before the first time is no news, and a helper calls for the session that started it.
    pub fn follow(
        &mut self,
        tabs: &mut ProjectTabs,
        splits: &Splits,
        groups: &[ProjectGroup],
        terminals: Option<&CoreTerminals>,
    ) {
        let status = |pane: &str| match terminal_of(pane) {
            Some(address) => terminals?.status(address),
            // Until vibest has read what a session is doing, it is as before.
            None => session_in(groups.iter().flat_map(|group| &group.tops), pane)
                .map(|session| session.status)
                .filter(|status| *status != AgentStatus::Unknown),
        };
        let (mut seen, mut back) = (HashMap::new(), vec![]);
        for (project, list) in &tabs.by_project {
            for tab in list.entries.iter().chain(&list.away).map(TabEntry::key) {
                for pane in splits.of(&tab).recent() {
                    let before = self.0.get(pane).copied();
                    let Some(now) = status(pane).or(before) else { continue };
                    if before.is_some_and(|before| calls(before, now)) {
                        back.push((project.clone(), tab.clone()));
                    }
                    seen.insert(pane.to_string(), now);
                }
            }
        }
        for (project, tab) in back {
            tabs.bring_back(&project, &tab);
        }
        self.0 = seen;
    }
}

/// Whether a change calls for the person: something begins to need them, or it is through with its work.
fn calls(before: AgentStatus, now: AgentStatus) -> bool {
    let needs = |status| matches!(status, AgentStatus::Blocked | AgentStatus::Error);
    let busy = |status| needs(status) || status == AgentStatus::Working;
    (needs(now) && !needs(before)) || (busy(before) && !busy(now) && now != AgentStatus::Unknown)
}
