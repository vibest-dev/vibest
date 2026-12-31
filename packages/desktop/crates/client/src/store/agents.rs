//! From apps/vibest-desktop/crates/app/src/store/agents.rs; changed: with the place of a pane, from ui/workspace/terminal.rs.
//!
//! Going from agent to agent, and where a helper shows: in a tab, in a pane beside others, or only under the session
//! that started it.

use vibest_api::Target;
use vibest_state::agents::{agent_after, agent_order, has_ended};
use vibest_state::chat::{last_assistant_text, page_last_assistant_text};
use vibest_state::identity::RowId;
use vibest_state::model::{AgentStatus, Session, environment_down};
use vibest_state::session_archive::is_archived;
use vibest_state::split_layout::Side;
use vibest_terminal::place::Place;

use super::{Store, projects::Leave, session_of};
use crate::work::Job;

impl Store {
    /// Where the terminal of a pane is; None when it is out of this window's reach.
    pub fn place_of(&self, pane: &RowId) -> Option<Place> {
        if let Some(address) = pane.address() {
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
    pub fn address_of(&self, pane: &RowId) -> Option<String> {
        let place = self.place_of(pane)?;
        (place == self.cores.at(&place.address)).then_some(place.address)
    }

    /// The terminals in the core of this one, of the sessions and of the projects, each with its address there and the
    /// key of its pane.
    pub fn neighbours(&self, place: &Place) -> Vec<(String, RowId)> {
        let sessions = self.groups.iter().flat_map(|group| &group.sessions);
        let sessions = sessions.filter_map(|session| {
            let there = self.cores.place(&session.session)?.ok()?;
            let pane = session.key();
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
    pub fn pinned(&self, pane: &RowId) -> Option<bool> {
        self.terminals.as_ref()?.terminal_pinned(&self.address_of(pane)?)
    }

    /// What runs in a pane is doing: a session as vibest says, the program in another terminal as it says itself.
    pub fn status_of(&self, pane: &RowId) -> Option<AgentStatus> {
        match pane.address() {
            Some(address) => self.terminals.as_ref()?.status(address),
            None => self.doing.agent(pane),
        }
    }

    /// Why what runs in a pane does not go on: its machine is away.
    pub fn why_still(&self, pane: &RowId) -> Option<String> {
        environment_down(&self.snapshot.state, pane.environment_id())
    }

    /// Whether the session in a pane has ended.
    pub fn has_ended(&self, pane: &RowId) -> bool {
        has_ended(&self.snapshot.state, pane)
    }

    /// Whether a session is known to be archived on its machine.
    pub fn is_archived(&self, environment_id: &str, session_id: &str) -> bool {
        is_archived(&self.snapshot.state, environment_id, session_id)
    }

    /// Each pane owns a row, so removing an archived tab leaves its neighbours in place.
    pub(super) fn drop_archived(&mut self) {
        let mut removed = vec![];
        for (project, list) in &self.inventory.by_project {
            for entry in &list.rows {
                let key = entry.key();
                if key
                    .session_ids()
                    .is_some_and(|(machine, id)| self.is_archived(machine, id))
                {
                    removed.push((project.clone(), key));
                }
            }
        }
        let rows: Vec<RowId> = removed.iter().map(|(_, key)| key.clone()).collect();
        self.leave(removed, Leave::Remove);
        self.drop_archived_drafts(&rows);
        self.drop_archived_reviews(&rows);
    }

    /// The session of a pane, in whichever project it is.
    pub fn session_at(&self, pane: &RowId) -> Option<&Session> {
        self.groups.iter().find_map(|group| session_of(group, pane))
    }

    /// The session a link (`ses_...`) leads to, preferring `environment_id` when given.
    /// Only sessions listed in a project group can be opened by [`Store::open_session`].
    pub fn linked_session(&self, environment_id: Option<&str>, session_id: &str) -> Option<&Session> {
        if let Some(env_id) = environment_id
            && let Some(found) = self
                .groups
                .iter()
                .flat_map(|group| group.listed())
                .find(|session| session.is(env_id, session_id))
        {
            return Some(found);
        }
        self.groups
            .iter()
            .flat_map(|group| group.listed())
            .find(|session| session.id() == session_id)
    }

    /// Opens the conversation of the session named by a `ses_...` link, if it is known here.
    pub fn open_linked_session(&mut self, environment_id: Option<&str>, session_id: &str) -> bool {
        let Some((env_id, sid)) = self
            .linked_session(environment_id, session_id)
            .map(|session| (session.environment_id().to_owned(), session.id().to_owned()))
        else {
            return false;
        };
        self.open_session(&env_id, &sid);
        true
    }

    /// Map of every known session id to its harness id, preferring sessions on `environment_id`.
    pub fn known_session_harnesses(&self, environment_id: Option<&str>) -> std::collections::HashMap<String, String> {
        let mut out = std::collections::HashMap::new();
        for session in self.groups.iter().flat_map(|group| group.listed()) {
            out.entry(session.id().to_owned())
                .or_insert_with(|| session.session.harness.clone());
        }
        if let Some(env_id) = environment_id {
            for session in self.groups.iter().flat_map(|group| group.listed()) {
                if session.environment_id() == env_id {
                    out.insert(session.id().to_owned(), session.session.harness.clone());
                }
            }
        }
        out
    }

    /// The agent's last known words from live replies or its loaded conversation.
    pub fn session_last_words(&self, session: &Session) -> Option<String> {
        let reply = self
            .snapshot
            .state
            .replies
            .iter()
            .rev()
            .find(|each| session.is(&each.environment_id, &each.session_id))
            .map(|each| each.reply.reply.trim())
            .filter(|text| !text.is_empty())
            .map(str::to_owned);
        reply.or_else(|| {
            self.chat(&session.key())
                .and_then(|chat| last_assistant_text(&chat.messages))
        })
    }

    /// Reads the newest message page for a session to find its last assistant words when not cached locally.
    pub fn read_session_last_words(&self, environment_id: &str, session_id: &str) -> Job<Option<String>> {
        let client = self.client.clone();
        let target = Target::environment(environment_id);
        let session_id = session_id.to_owned();
        self.work.start(async move {
            let page = client.session_message_list(&target, &session_id, None).await.ok()?;
            page_last_assistant_text(&page)
        })
    }

    /// Whether a session has a tab or a pane.
    pub fn has_place(&self, pane: &RowId) -> bool {
        let mut lists = self.inventory.by_project.values();
        lists.any(|list| list.entry(pane).is_some())
    }

    fn agents(&self) -> Vec<&Session> {
        agent_order(&self.groups, &self.navigation_rows())
    }

    /// Shows the agent `by` places after the one on screen.
    pub fn step_agent(&mut self, by: isize) {
        let agents = self.agents();
        let next = agent_after(&agents, self.group().zip(self.session()), by);
        let agent = agents.get(next).copied().cloned();
        if let Some(agent) = agent {
            self.open_session(agent.environment_id(), agent.id());
        }
    }

    /// Whether a helper of the project on screen can be kept beside the pane with the keyboard: it has no place yet.
    pub fn can_keep(&self, pane: &RowId, side: Side, window: (f32, f32)) -> bool {
        let listed = self.group().is_some_and(|group| session_of(group, pane).is_some());
        listed
            && self.split_of(pane).is_none()
            && self.shown_key().as_ref() != Some(pane)
            && self
                .focused_row()
                .is_some_and(|target| target != pane && self.offers_side(&self.item_of(pane), target, side, window))
    }

    /// Shows a session that has no place yet beside the pane with the keyboard.
    pub fn keep_beside(&mut self, pane: &RowId, side: Side) {
        if let Some(to) = self.beside(side) {
            self.show_conversation();
            self.seat(pane, &to);
        }
    }

    /// The session that started the one in a pane.
    pub fn parent_of(&self, pane: &RowId) -> Option<&Session> {
        let helper = self.session_at(pane)?;
        self.snapshot().state.starter(helper)
    }

    /// Takes the tab or the pane of a helper away and shows the session that started it. The helper runs on.
    pub fn send_back(&mut self, pane: &RowId) {
        let Some(parent) = self.parent_of(pane).cloned() else {
            return;
        };
        if let Some((project, _)) = self.inventory.find(pane) {
            self.leave([(project.clone(), pane.clone())], Leave::Remove);
        }
        self.open_session(parent.environment_id(), parent.id());
    }
}
