use std::collections::{HashMap, HashSet, VecDeque};

use vibest_api::Target;
use vibest_api::types::{AutomationInfo, SessionState};
use vibest_state::automations::{ResolvedSession, active_automation_count, automation_target_id, resolve_session};
use vibest_state::identity::RowId;
use vibest_state::issues::PastSession;
use vibest_state::model::{is_disconnected, millis};

use super::Store;

const MAX_PAST: usize = 256;

#[derive(Default)]
pub(super) struct PastSessions {
    known: HashMap<RowId, PastSession>,
    order: VecDeque<RowId>,
    asked: HashSet<RowId>,
}

impl PastSessions {
    fn remember(&mut self, key: RowId, session: PastSession) {
        let is_new = self.known.insert(key.clone(), session).is_none();
        if is_new {
            self.order.push_back(key);
            while self.order.len() > MAX_PAST {
                if let Some(oldest) = self.order.pop_front() {
                    self.known.remove(&oldest);
                    self.asked.remove(&oldest);
                }
            }
        }
    }
}

impl Store {
    pub fn past_sessions(&self) -> &HashMap<RowId, PastSession> {
        &self.past.known
    }

    pub fn resolve_session(&self, environment_id: &str, selector: &str) -> ResolvedSession {
        let resolved = resolve_session(&self.snapshot.state, environment_id, selector);
        if resolved.name.is_some() {
            return resolved;
        }
        self.past
            .known
            .get(&RowId::session(environment_id, selector))
            .filter(|past| past.state == SessionState::Archived)
            .map_or(resolved, |past| ResolvedSession {
                id: Some(selector.into()),
                name: Some(if past.title == selector {
                    "Untitled session".into()
                } else {
                    past.title.clone()
                }),
                is_archived: true,
            })
    }

    pub fn automation_target_archived(&self, environment_id: &str, info: &AutomationInfo) -> bool {
        automation_target_id(info).is_some_and(|id| self.resolve_session(environment_id, id).is_archived)
    }

    pub(super) fn recount_automations(&mut self) {
        let count = active_automation_count(
            self.snapshot
                .automations
                .iter()
                .flat_map(|(env, list)| list.iter().map(move |info| (env.as_str(), info))),
            crate::live::now(),
            |&(env, info)| self.automation_target_archived(env, info),
        );
        self.automations = count;
    }

    pub fn session_harness(&self, environment_id: &str, session_id: &str) -> Option<&str> {
        let state = &self.snapshot.state;
        if let Some(session) = state
            .sessions
            .iter()
            .find(|s| s.is(environment_id, session_id) || (environment_id.is_empty() && s.id() == session_id))
        {
            return Some(session.session.harness.as_str());
        }
        if !environment_id.is_empty() {
            let key = RowId::session(environment_id, session_id);
            if let Some(session) = state.earlier.get(&key) {
                return Some(session.session.harness.as_str());
            }
            return self.past.known.get(&key).map(|past| past.harness.as_str());
        }
        if let Some(session) = state.earlier.values().find(|s| s.id() == session_id) {
            return Some(session.session.harness.as_str());
        }
        self.past.known.iter().find_map(|(key, past)| {
            (key.session_ids().map(|(_, id)| id) == Some(session_id)).then_some(past.harness.as_str())
        })
    }

    pub fn needs_past_session(&self, environment_id: &str, session_id: &str, refresh: bool) -> bool {
        if environment_id.is_empty() || session_id.is_empty() {
            return false;
        }
        let state = &self.snapshot.state;
        if is_disconnected(state, environment_id) {
            return false;
        }
        let key = RowId::session(environment_id, session_id);
        let is_live = state.sessions.iter().any(|s| s.is(environment_id, session_id));
        if is_live || state.earlier.contains_key(&key) {
            return false;
        }
        refresh || !self.past.asked.contains(&key)
    }

    pub fn read_past_session(&mut self, environment_id: &str, session_id: &str, refresh: bool) {
        if !self.needs_past_session(environment_id, session_id, refresh) {
            return;
        }
        let key = RowId::session(environment_id, session_id);
        self.past.asked.insert(key.clone());
        let client = self.client.clone();
        let (target, session_id) = (Target::environment(environment_id), session_id.to_string());
        self.after(
            async move {
                let session = client.session_get(&target, &session_id).await.ok()?.session;
                Some(PastSession {
                    title: session.title.to_string(),
                    harness: session.harness.to_string(),
                    state: session.state,
                    active_at: millis(&session.active_at) as i64,
                })
            },
            move |store, found| {
                if let Some(past) = found {
                    store.past.remember(key, past);
                    store.recount_automations();
                }
            },
        )
        .detach();
    }
}
