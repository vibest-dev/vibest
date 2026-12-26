//! From apps/vibest-desktop/crates/app/src/store/agents.rs; changed: with the place of a pane, from ui/workspace/terminal.rs.
//!
//! Going from agent to agent, and where a helper shows: in a tab, in a pane beside others, or only under the session
//! that started it.

use vibest_state::agents::{agent_after, agent_order, has_ended, pane_status};
use vibest_state::model::{AgentStatus, Session, loudest};
use vibest_state::project_tabs::{LiveSessions, TabEntry, session_tab_key};
use vibest_state::session_archive::{is_archived, session_of_pane};
use vibest_state::split_layout::{Side, terminal_of};
use vibest_terminal::place::Place;

use super::{Event, Store, session_of};

impl Store {
    /// Where the terminal of a pane is; None when it is out of this window's reach.
    pub fn place_of(&self, pane: &str) -> Option<Place> {
        if let Some(address) = terminal_of(pane) {
            return Some(self.cores.at(address));
        }
        self.cores.place(&self.session_at(pane)?.session)?.ok()
    }

    /// What the program of a terminal wrote, when a fixture is played: nothing if that says nothing of it. None when no
    /// fixture is played.
    pub fn recorded(&self, place: &Place) -> Option<String> {
        let wrote = self.recorded.as_ref()?.get(&place.address);
        Some(wrote.cloned().unwrap_or_default())
    }

    /// The address of a pane's terminal in the herdr-core of this computer; None when it is in another one.
    pub fn address_of(&self, pane: &str) -> Option<String> {
        let place = self.place_of(pane)?;
        (place == self.cores.at(&place.address)).then_some(place.address)
    }

    /// The terminals in the core of this one, of the sessions and of the projects, each with its address there and the
    /// key of its pane.
    pub fn neighbours(&self, place: &Place) -> Vec<(String, String)> {
        let sessions = self.groups.iter().flat_map(|group| &group.sessions);
        let sessions = sessions.filter_map(|session| {
            let there = self.cores.place(&session.session)?.ok()?;
            let pane = session_tab_key(session.environment_id(), session.id());
            (there.socket == place.socket).then_some((there.address, pane))
        });
        let is_here = self.cores.at(&place.address) == *place;
        let own = self.terminals.iter().filter(|_| is_here);
        let own = own.flat_map(|terminals| terminals.without_session(&self.groups));
        sessions
            .chain(own)
            .filter(|(address, _)| *address != place.address)
            .collect()
    }

    /// Whether the person pinned what runs in a pane. None when that cannot be pinned here.
    pub fn pinned(&self, pane: &str) -> Option<bool> {
        self.terminals.as_ref()?.terminal_pinned(&self.address_of(pane)?)
    }

    /// What runs in a pane is doing: a session as vibest says, the program in another terminal as it says itself.
    pub fn status_of(&self, pane: &str) -> Option<AgentStatus> {
        pane_status(&self.groups, self.terminals.as_ref(), pane)
    }

    /// The status of a tab: the loudest of its panes.
    pub fn tab_status(&self, tab: &str) -> AgentStatus {
        loudest(self.splits.of(tab).recent().filter_map(|pane| self.status_of(pane)))
    }

    /// Whether the session in a pane has ended.
    pub fn has_ended(&self, pane: &str) -> bool {
        has_ended(&self.snapshot.state, pane)
    }

    /// Whether a session is known to be archived on its machine.
    pub fn is_archived(&self, environment_id: &str, session_id: &str) -> bool {
        is_archived(&self.snapshot.state, environment_id, session_id)
    }

    /// Closes archived session panes in split tabs and removes archived tabs (including those put away) that have no
    /// surviving live pane to hand over to.
    pub(super) fn drop_archived(&mut self, live: &LiveSessions) {
        let shown = self
            .group()
            .map(|group| group.key.clone())
            .zip(self.tab().map(TabEntry::key));
        let focused = self.shown_layout().map(|layout| layout.focused().to_string());
        let is_archived_pane = |pane: &str| {
            session_of_pane(pane)
                .is_some_and(|(environment_id, session_id)| self.is_archived(environment_id, session_id))
        };
        let can_hand_over = |pane: &str| {
            live.sessions.iter().any(|s| s.key() == pane)
                || match &live.terminals {
                    Some(terminals) => terminals.iter().any(|t| t.key() == pane),
                    None => session_of_pane(pane).is_none(),
                }
        };
        let mut close_panes = vec![];
        let mut remove_tabs = vec![];
        for (project, list) in &self.tabs.by_project {
            for entry in list.entries.iter().chain(&list.away) {
                let key = entry.key();
                let tab_archived = is_archived_pane(&key);
                let layout = self.splits.of(&key);
                if layout.is_split() {
                    let panes = layout.panes();
                    let hand_over = panes
                        .iter()
                        .any(|&(pane, _)| !is_archived_pane(pane) && (pane == key || can_hand_over(pane)));
                    if tab_archived && !hand_over {
                        remove_tabs.push((project.clone(), key));
                        continue;
                    }
                    for (pane, _) in panes {
                        if is_archived_pane(pane) {
                            close_panes.push((key.clone(), pane.to_string()));
                        }
                    }
                } else if tab_archived {
                    remove_tabs.push((project.clone(), key));
                }
            }
        }
        let mut refocused = false;
        for (tab, pane) in close_panes {
            refocused |= focused.as_deref() == Some(pane.as_str());
            self.splits.change(&tab, |layout| {
                layout.close(&pane);
            });
        }
        for (project, key) in remove_tabs {
            refocused |= shown.as_ref().is_some_and(|(p, t)| *p == project && *t == key);
            self.tabs.remove(&project, &key);
        }
        if refocused {
            self.events.push(Event::TerminalChosen);
        }
    }

    /// The session of a pane, in whichever project it is.
    pub fn session_at(&self, pane: &str) -> Option<&Session> {
        self.groups.iter().find_map(|group| session_of(group, pane))
    }

    /// Whether a session has a tab or a pane.
    pub fn has_place(&self, pane: &str) -> bool {
        let mut lists = self.tabs.by_project.values();
        self.splits.tab_of(pane).is_some() || lists.any(|list| list.entry(pane).is_some())
    }

    fn agents(&self) -> Vec<&Session> {
        let pinned = |pane: &str| self.pinned(pane) == Some(true);
        agent_order(&self.groups, &self.tabs, &self.splits, pinned)
    }

    /// Shows the agent `by` places after the one on screen.
    pub fn step_agent(&mut self, by: isize) {
        let next = agent_after(&self.agents(), self.group().zip(self.session()), by);
        let agent = self.agents().get(next).copied().cloned();
        if let Some(agent) = agent {
            self.open_session(agent.environment_id(), agent.id());
        }
    }

    /// Whether a helper of the project on screen can be kept beside the pane with the keyboard: it has no place yet.
    pub fn can_keep(&self, pane: &str) -> bool {
        let listed = self.group().is_some_and(|group| session_of(group, pane).is_some());
        listed && self.tab().is_some() && !self.has_place(pane)
    }

    /// Shows a session that has no place yet beside the pane with the keyboard.
    pub fn keep_beside(&mut self, pane: &str, side: Side) {
        if let Some(to) = self.beside(side) {
            self.show_conversation();
            self.seat(pane, &to);
        }
    }

    /// The session that started the one in a pane.
    pub fn parent_of(&self, pane: &str) -> Option<&Session> {
        let helper = self.session_at(pane)?;
        self.snapshot().state.starter(helper)
    }

    /// Takes the tab or the pane of a helper away and shows the session that started it. The helper runs on.
    pub fn send_back(&mut self, pane: &str) {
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
        self.open_session(parent.environment_id(), parent.id());
    }
}
