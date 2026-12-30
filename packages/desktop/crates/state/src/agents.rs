//! Going from agent to agent, what runs in a pane is doing, and what brings a tab back that was put away.

use std::collections::HashMap;

use crate::groups::{ProjectGroup, group_agents};
use crate::identity::RowId;
use crate::model::{AgentStatus, Session, Watched, environment_down, live_status, shown_status};
use crate::project_tabs::{Inventory, TabEntry};
use crate::terminal_tabs::CoreTerminals;
use crate::watch::pending_environments;

/// The session in a pane; None for a terminal, and for a session that is not among these.
pub fn session_in<'a>(sessions: impl IntoIterator<Item = &'a Session>, pane: &RowId) -> Option<&'a Session> {
    let (environment, id) = pane.session_ids()?;
    sessions.into_iter().find(|session| session.is(environment, id))
}

/// Live roots follow the full sidebar order, including the leaves of joined views.
pub fn agent_order<'a>(groups: &'a [ProjectGroup], rows: &[RowId]) -> Vec<&'a Session> {
    let roots: HashMap<_, _> = groups
        .iter()
        .flat_map(|group| &group.tops)
        .map(|top| (top.key(), top))
        .collect();
    rows.iter().filter_map(|key| roots.get(key).copied()).collect()
}

/// Where the agent `by` places after the session on screen stands in that order, which goes on at its other end. A
/// helper counts as the main session it is under.
pub fn agent_after(agents: &[&Session], shown: Option<(&ProjectGroup, &Session)>, by: isize) -> usize {
    let on_screen = shown.and_then(|(group, session)| {
        let is_it = |other: &Session| other.is(session.environment_id(), session.id());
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
pub fn has_ended(state: &Watched, pane: &RowId) -> bool {
    let Some((environment_id, _)) = pane.session_ids() else {
        return false;
    };
    let read = pending_environments(state).is_some_and(|pending| !pending.contains(environment_id));
    let ended = session_in(&state.sessions, pane).is_none();
    read && environment_down(state, environment_id).is_none() && ended
}

/// What every agent does, and the helpers that wait for the person or work by the conversation at their head. Gathered
/// once for each change of the data, since the sidebar asks for all of its rows.
#[derive(Debug, Default)]
pub struct Doing {
    agents: HashMap<RowId, AgentStatus>,
    waiting: HashMap<RowId, Vec<RowId>>,
    working: HashMap<RowId, Vec<RowId>>,
}

impl Doing {
    pub fn of(state: &Watched, groups: &[ProjectGroup]) -> Self {
        let mut doing = Self::default();
        for session in &state.sessions {
            doing.agents.insert(session.key(), shown_status(session));
        }
        for group in groups {
            for session in &group.sessions {
                let status = shown_status(session);
                if !matches!(status, AgentStatus::Blocked | AgentStatus::Working) {
                    continue;
                }
                if let Some(root) = group.root_of(state, session) {
                    match status {
                        AgentStatus::Blocked => doing.waiting.entry(root.key()).or_default().push(session.key()),
                        AgentStatus::Working => doing.working.entry(root.key()).or_default().push(session.key()),
                        _ => {}
                    }
                }
            }
        }
        doing
    }

    pub fn agent(&self, pane: &RowId) -> Option<AgentStatus> {
        self.agents.get(pane).copied()
    }

    pub fn waiting_under(&self, root: &RowId) -> &[RowId] {
        self.waiting.get(root).map_or(&[], Vec::as_slice)
    }

    pub fn working_under(&self, root: &RowId) -> &[RowId] {
        self.working.get(root).map_or(&[], Vec::as_slice)
    }
}

/// What the agent in a pane does, for its conversation, where nothing depends on whether somebody has looked at it. None
/// while its computer is away.
pub fn agent_status(groups: &[ProjectGroup], pane: &RowId) -> Option<AgentStatus> {
    let session = session_in(groups.iter().flat_map(|group| &group.sessions), pane);
    session.filter(|session| !session.away).map(live_status)
}

/// What the panes of all tabs were doing when they were last gone through.
#[derive(Debug, Default)]
pub struct Statuses(HashMap<RowId, AgentStatus>);

impl Statuses {
    /// Puts the tabs back that were put away and in which something calls for the person since the last time. What was
    /// so before the first time is no news, and a helper calls for the session that started it.
    pub fn follow(&mut self, tabs: &mut Inventory, groups: &[ProjectGroup], terminals: Option<&CoreTerminals>) {
        let status = |pane: &RowId| match pane.address() {
            Some(address) => terminals?.status(address),
            // Until vibest has read what a session is doing, it is as before.
            None => session_in(groups.iter().flat_map(|group| &group.tops), pane)
                .map(|session| session.status)
                .filter(|status| *status != AgentStatus::Unknown),
        };
        let (mut seen, mut back) = (HashMap::new(), vec![]);
        for (project, list) in &tabs.by_project {
            for tab in list.rows.iter().map(TabEntry::key) {
                let before = self.0.get(&tab).copied();
                let Some(now) = status(&tab).or(before) else { continue };
                if before.is_some_and(|before| calls(before, now)) {
                    back.push((project.clone(), tab.clone()));
                }
                seen.insert(tab, now);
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
