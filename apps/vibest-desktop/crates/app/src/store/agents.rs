//! Going from agent to agent, and where a helper shows: in a tab, in a pane beside others, or only under the session
//! that started it.

use gpui_kit::Context;
use vibest_state::groups::{ProjectGroup, group_agents};
use vibest_state::model::{AgentStatus, Session, environment_down, loudest, shown_status};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::{Side, environment_of, terminal_of};
use vibest_state::watch::pending_environments;

use super::{Store, session_of};
use crate::ui::workspace::terminal::place_of;

pub fn pane_of(session: &Session) -> String {
    session_tab_key(session.environment_id(), session.id())
}

impl Store {
    /// The address of a pane's terminal in the herdr-core of this computer; None when it is in another one.
    pub fn address_of(&self, pane: &str) -> Option<String> {
        let place = place_of(pane, self)?;
        (place == self.cores.at(&place.address)).then_some(place.address)
    }

    /// Whether the person pinned what runs in a pane. None when that cannot be pinned here.
    pub fn pinned(&self, pane: &str) -> Option<bool> {
        self.terminals.as_ref()?.terminal_pinned(&self.address_of(pane)?)
    }

    /// What runs in a pane is doing: a session as vibest says, the program in another terminal as it says itself.
    pub fn status_of(&self, pane: &str) -> Option<AgentStatus> {
        match terminal_of(pane) {
            Some(address) => self.terminals.as_ref()?.status(address),
            None => self.session_in(pane).map(shown_status),
        }
    }

    /// The status of a tab: the loudest of its panes.
    pub fn tab_status(&self, tab: &str) -> AgentStatus {
        loudest(self.splits.of(tab).recent().filter_map(|pane| self.status_of(pane)))
    }

    /// Whether the session in a pane has ended. A machine that is away or still being read may have it.
    pub fn has_ended(&self, pane: &str) -> bool {
        let state = &self.snapshot.state;
        let session = environment_of(pane).filter(|_| terminal_of(pane).is_none() && self.session_in(pane).is_none());
        session.is_some_and(|environment_id| {
            let pending = pending_environments(state);
            environment_down(state, environment_id).is_none()
                && pending.is_some_and(|pending| !pending.contains(environment_id))
        })
    }

    fn session_in(&self, pane: &str) -> Option<&Session> {
        self.groups.iter().find_map(|group| session_of(group, pane))
    }

    /// Whether a session has a tab or a pane.
    pub fn has_place(&self, pane: &str) -> bool {
        let mut lists = self.tabs.by_project.values();
        self.splits.tab_of(pane).is_some() || lists.any(|list| list.entry(pane).is_some())
    }

    /// The main sessions in the order of the sidebar, the pinned ones first. Those that were put away are left out.
    fn agents(&self) -> Vec<&Session> {
        let shown = |group: &ProjectGroup, pane: &str| {
            let tab = self.splits.tab_of(pane).unwrap_or(pane);
            !self.away(&group.key).iter().any(|away| away.key() == tab)
        };
        let tops = self.groups.iter().flat_map(|group| {
            let tops = group.tops.iter();
            tops.filter(move |top| shown(group, &pane_of(top)))
        });
        let (pinned, others): (Vec<_>, Vec<_>) = tops.partition(|top| self.pinned(&pane_of(top)) == Some(true));
        [pinned, others].concat()
    }

    /// Shows the agent `by` places after the one on screen, and goes on at the other end. A helper counts as the main
    /// session it is under.
    pub fn step_agent(&mut self, by: isize, cx: &mut Context<Self>) {
        let agents = self.agents();
        let on_screen = self.group().zip(self.session()).and_then(|(group, session)| {
            let is_it = |other: &Session| other.key() == session.key();
            let mut agents = agents.iter().copied();
            agents.position(|top| is_it(top) || group_agents(group, top).iter().any(is_it))
        });
        let next = match on_screen {
            Some(at) => (at as isize + by).rem_euclid(agents.len() as isize) as usize,
            None if by > 0 => 0,
            None => agents.len().saturating_sub(1),
        };
        self.show_agent(next, cx);
    }

    /// Shows the agent at this place, from 0.
    pub fn show_agent(&mut self, at: usize, cx: &mut Context<Self>) {
        let agent = self.agents().get(at).copied().cloned();
        if let Some(agent) = agent {
            self.open_session(agent.environment_id(), agent.id(), cx);
        }
    }

    /// Whether a helper of the project on screen can be kept beside the pane with the keyboard: it has no place yet.
    pub fn can_keep(&self, pane: &str) -> bool {
        let listed = self.group().is_some_and(|group| session_of(group, pane).is_some());
        listed && self.tab().is_some() && !self.has_place(pane)
    }

    /// Shows a session that has no place yet beside the pane with the keyboard.
    pub fn keep_beside(&mut self, pane: &str, side: Side, cx: &mut Context<Self>) {
        if let Some(to) = self.beside(side) {
            self.show_conversation();
            self.seat(pane, &to, cx);
        }
    }

    /// The session that started the one in a pane.
    pub fn parent_of(&self, pane: &str) -> Option<&Session> {
        let helper = self.session_in(pane)?;
        self.snapshot().state.starter(helper)
    }

    /// Takes the tab or the pane of a helper away and shows the session that started it. The helper runs on.
    pub fn send_back(&mut self, pane: &str, cx: &mut Context<Self>) {
        let Some(parent) = self.parent_of(pane).cloned() else {
            return;
        };
        if let Some(tab) = self.splits.tab_of(pane).map(String::from) {
            self.splits.change(&tab, |layout| {
                layout.close(pane);
            });
        } else {
            for group in &self.groups {
                self.tabs.close(&group.key, pane);
            }
        }
        self.derive();
        self.open_session(parent.environment_id(), parent.id(), cx);
    }
}
