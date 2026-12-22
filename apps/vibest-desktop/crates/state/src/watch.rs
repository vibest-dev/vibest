//! watch-state.ts and turn-replies.ts: the event.subscribe reducer.

use std::collections::{HashMap, HashSet};

use serde::Deserialize;
use vibest_api::types::{
    EnvironmentInfo, EnvironmentInfoKind, EnvironmentInfoStatus, Event, HarnessInfo, IssueInfo, ProjectInfo,
    SessionGit, SessionInfo, SessionState, SessionStatus,
};

use crate::harness::{harness_changed, harnesses_connected, without_harness_list};
use crate::model::{
    AgentStatus, IssueUpdate, Project, Session, SessionReply, TurnReply, Watched, running_in_hc, session_key,
};

pub const RECONNECTING: &str = "Reconnecting to vibest…";
pub const RECENT_ISSUES: usize = 100;
pub const RECENT_REPLIES: usize = 200;

/// What one environment's list read returns.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lists {
    pub projects: Vec<ProjectInfo>,
    pub sessions: Vec<SessionInfo>,
    pub statuses: Vec<SessionStatus>,
    pub harnesses: Vec<HarnessInfo>,
    #[serde(default)]
    pub local_kind: Option<EnvironmentInfoKind>,
    #[serde(default)]
    pub peer: Option<EnvironmentInfo>,
}

pub fn empty_state(note: &str) -> Watched {
    Watched {
        projects: vec![],
        sessions: vec![],
        local_environment_id: None,
        environments: vec![],
        local_kind: None,
        note: note.into(),
        harnesses: vec![],
        issues: vec![],
        replies: vec![],
    }
}

fn branch_of(git: Option<&SessionGit>) -> String {
    let Some(SessionGit::Known(known)) = git else {
        return String::new();
    };
    known
        .branch
        .split('\n')
        .map(|line| line.rsplit('=').next().unwrap_or(""))
        .filter(|branch| !branch.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

fn session(s: &SessionInfo, local_environment_id: Option<&str>, before: Option<&Session>) -> Session {
    Session {
        session: s.clone(),
        local: Some(s.environment_id.as_str()) == local_environment_id,
        parent: s.parent_session_id.as_ref().map(|id| id.to_string()),
        address: None,
        status: before.map_or(AgentStatus::Unknown, |b| b.status),
        branch: before.map_or_else(String::new, |b| b.branch.clone()),
    }
}

fn gone(s: &SessionInfo) -> bool {
    matches!(s.state, SessionState::Stopped | SessionState::Archived)
}

fn with_status(sessions: &mut [Session], status: &SessionStatus) {
    for s in sessions
        .iter_mut()
        .filter(|s| s.is(&status.environment_id, &status.session_id))
    {
        s.status = status.status;
        s.branch = branch_of(status.git.as_ref());
    }
}

fn upsert<T>(list: &mut Vec<T>, next: T, same: impl Fn(&T) -> bool) {
    let mut next = Some(next);
    for item in list.iter_mut().filter(|item| same(item)) {
        *item = next.take().unwrap_or_else(|| unreachable!("one match per key"));
    }
    if let Some(next) = next {
        list.push(next);
    }
}

fn upsert_session(list: &mut Vec<Session>, next: Session) {
    let (environment_id, session_id) = (next.environment_id().to_string(), next.id().to_string());
    upsert(list, next, |s| s.is(&environment_id, &session_id));
}

fn upsert_project(list: &mut Vec<Project>, project: &ProjectInfo, environment_id: &str, now: i64) {
    let next = Project {
        project: project.clone(),
        environment_id: environment_id.into(),
        changed_at: now,
    };
    upsert(list, next, |p| {
        p.id() == project.project_id.as_str() && p.environment_id == environment_id
    });
}

fn touch(state: &mut Watched, project_id: &str, environment_id: &str, now: i64) {
    for p in state
        .projects
        .iter_mut()
        .filter(|p| p.id() == project_id && p.environment_id == environment_id)
    {
        p.changed_at = now;
    }
}

fn without_environment(state: &mut Watched, environment_id: &str) {
    without_harness_list(state, environment_id);
    state.projects.retain(|p| p.environment_id != environment_id);
    state.sessions.retain(|s| s.environment_id() != environment_id);
}

fn turn_ended(
    state: &mut Watched,
    environment_id: &str,
    session_id: &str,
    id: &str,
    created: i64,
    reply: Option<&str>,
) {
    let reply = reply.unwrap_or("");
    if reply.trim().is_empty() {
        return;
    }
    state
        .replies
        .retain(|r| r.environment_id != environment_id || r.session_id != session_id);
    state.replies.push(SessionReply {
        environment_id: environment_id.into(),
        session_id: session_id.into(),
        reply: TurnReply {
            id: id.into(),
            created,
            reply: reply.into(),
        },
    });
    let extra = state.replies.len().saturating_sub(RECENT_REPLIES);
    state.replies.drain(..extra);
}

pub fn with_inventory(state: &mut Watched, local_environment_id: &str, environments: &[EnvironmentInfo]) {
    if state
        .local_environment_id
        .as_deref()
        .is_some_and(|known| known != local_environment_id)
    {
        let note = std::mem::take(&mut state.note);
        *state = empty_state(&note);
    }
    let known: HashSet<&str> = std::iter::once(local_environment_id)
        .chain(environments.iter().map(|e| e.environment_id.as_str()))
        .collect();
    state.local_environment_id = Some(local_environment_id.into());
    state.environments = environments.to_vec();
    state.harnesses.clear();
    state.sessions.retain(|s| known.contains(s.environment_id()));
    state.projects.retain(|p| known.contains(p.environment_id.as_str()));
    state.replies.retain(|r| known.contains(r.environment_id.as_str()));
    state.issues.retain(|i| known.contains(i.environment_id.as_str()));
}

pub fn apply_lists(state: &mut Watched, environment_id: &str, lists: &Lists, now: i64) {
    let before = state.sessions.clone();
    without_environment(state, environment_id);
    let local = state.local_environment_id.clone();
    for s in lists.sessions.iter().filter(|s| !gone(s)) {
        let prev = before.iter().find(|b| b.is(&s.environment_id, &s.session_id));
        upsert_session(&mut state.sessions, session(s, local.as_deref(), prev));
    }
    harnesses_connected(state, environment_id, &lists.harnesses);
    for p in &lists.projects {
        upsert_project(&mut state.projects, p, environment_id, now);
    }
    for status in &lists.statuses {
        with_status(&mut state.sessions, status);
    }
    if let Some(peer) = &lists.peer {
        for e in state
            .environments
            .iter_mut()
            .filter(|e| e.environment_id.as_str() == environment_id)
        {
            e.here = peer.here.clone();
        }
    }
    if local.as_deref() == Some(environment_id) {
        state.local_kind = lists.local_kind;
        state.note.clear();
    }
}

/// Applies one event; false when the state has no part for it, so the event changed nothing.
pub fn apply_event(state: &mut Watched, event: &Event, now: i64) -> bool {
    match event {
        Event::ProjectUpdated(e) => upsert_project(&mut state.projects, &e.data.project, &e.environment_id, now),
        Event::SessionUpdated(e) => {
            let s = &e.data.session;
            touch(state, &s.project_id, &s.environment_id, now);
            if gone(s) {
                state.sessions.retain(|each| !each.is(&s.environment_id, &s.session_id));
            } else {
                let prev = state
                    .sessions
                    .iter()
                    .find(|each| each.is(&s.environment_id, &s.session_id));
                let next = session(s, state.local_environment_id.as_deref(), prev);
                upsert_session(&mut state.sessions, next);
            }
        }
        Event::SessionStatus(e) => with_status(&mut state.sessions, &e.data.status),
        Event::SessionRemoved(e) => {
            touch(state, &e.data.project_id, &e.environment_id, now);
            state.sessions.retain(|s| !s.is(&e.environment_id, &e.data.session_id));
        }
        Event::ProjectRemoved(e) => {
            let (project_id, environment_id) = (e.data.project_id.as_str(), e.environment_id.as_str());
            state
                .projects
                .retain(|p| !(p.id() == project_id && p.environment_id == environment_id));
            state
                .sessions
                .retain(|s| !(s.session.project_id.as_str() == project_id && s.environment_id() == environment_id));
        }
        Event::EnvironmentUpdated(e) => {
            let mut next = e.data.environment.clone();
            if next.status != EnvironmentInfoStatus::Connected {
                without_harness_list(state, &next.environment_id);
            }
            let before = state
                .environments
                .iter()
                .find(|b| b.environment_id == next.environment_id);
            if next.here.is_none() {
                next.here = before.filter(|b| b.status == next.status).and_then(|b| b.here.clone());
            }
            let id = next.environment_id.clone();
            upsert(&mut state.environments, next, |e| e.environment_id == id);
        }
        Event::EnvironmentRemoved(e) => {
            let id = e.data.environment_id.as_str();
            without_environment(state, id);
            state.environments.retain(|e| e.environment_id.as_str() != id);
            state.issues.retain(|i| i.environment_id != id);
            state.replies.retain(|r| r.environment_id != id);
        }
        Event::HarnessUpdated(e) => harness_changed(state, &e.environment_id, &e.data.harness),
        Event::IssueUpdated(e) => upsert_issue(&mut state.issues, &e.data.issue, &e.environment_id),
        Event::SessionExecutionCompleted(e) => turn_ended(
            state,
            &e.environment_id,
            &e.durable.aggregate_id,
            &e.event_id,
            e.created_at,
            e.data.reply.as_deref(),
        ),
        Event::SessionExecutionFailed(e) => turn_ended(
            state,
            &e.environment_id,
            &e.durable.aggregate_id,
            &e.event_id,
            e.created_at,
            e.data.reply.as_deref(),
        ),
        Event::SessionExecutionInterrupted(e) => turn_ended(
            state,
            &e.environment_id,
            &e.durable.aggregate_id,
            &e.event_id,
            e.created_at,
            e.data.reply.as_deref(),
        ),
        Event::SessionExecutionUnresolved(e) => turn_ended(
            state,
            &e.environment_id,
            &e.durable.aggregate_id,
            &e.event_id,
            e.created_at,
            e.data.reply.as_deref(),
        ),
        _ => return false,
    }
    true
}

fn upsert_issue(issues: &mut Vec<IssueUpdate>, issue: &IssueInfo, environment_id: &str) {
    issues.retain(|each| each.environment_id != environment_id || each.issue.issue_id != issue.issue_id);
    issues.push(IssueUpdate {
        issue: issue.clone(),
        environment_id: environment_id.into(),
    });
    let extra = issues.len().saturating_sub(RECENT_ISSUES);
    issues.drain(..extra);
}

macro_rules! environment_of {
    ($event:expr, $($variant:ident),+) => {
        match $event { $(Event::$variant(e) => e.environment_id.as_str(),)+ }
    };
}

/// The environment an event came from.
pub fn environment_of(event: &Event) -> &str {
    environment_of!(
        event,
        ServerConnected,
        ProjectUpdated,
        ProjectRemoved,
        SessionUpdated,
        SessionRemoved,
        SessionStatus,
        SessionTranscriptChanged,
        EnvironmentUpdated,
        RuntimeStatus,
        HarnessUpdated,
        IssueUpdated,
        AttentionUpdated,
        AutomationUpdated,
        AutomationRemoved,
        ProjectCreated,
        ProjectMoved,
        ProjectRepositoriesChanged,
        ProjectArchived,
        ProjectUnarchived,
        SessionCreated,
        SessionHandoffDone,
        SessionRenamed,
        SessionDirectoryChanged,
        SessionArchived,
        SessionLinked,
        SessionUnlinked,
        SessionExecutionStarted,
        SessionExecutionCompleted,
        SessionExecutionFailed,
        SessionExecutionInterrupted,
        SessionExecutionUnresolved,
        SessionInboxEnqueued,
        SessionInboxDelivered,
        SessionInboxFailed,
        SessionInboxDropped,
        EnvironmentAdded,
        EnvironmentRemoved
    )
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ListRead {
    pub environment_id: String,
    pub id: u64,
}

pub struct Arrival {
    pub apply: Vec<Event>,
    pub read: Option<ListRead>,
}

/// Holds an environment's events from its `server.connected` until its list read is applied, so the read never
/// overwrites a newer event.
#[derive(Debug, Default)]
pub struct ListOrder {
    held: HashMap<String, (u64, Vec<Event>)>,
    count: u64,
}

impl ListOrder {
    pub fn arrive(&mut self, event: Event) -> Arrival {
        let environment_id = environment_of(&event).to_string();
        match &event {
            Event::ServerConnected(_) => {
                self.count += 1;
                self.held.insert(environment_id.clone(), (self.count, vec![]));
                return Arrival {
                    apply: vec![],
                    read: Some(ListRead {
                        environment_id,
                        id: self.count,
                    }),
                };
            }
            Event::EnvironmentRemoved(e) => {
                self.held.remove(e.data.environment_id.as_str());
                return Arrival {
                    apply: vec![event],
                    read: None,
                };
            }
            Event::EnvironmentUpdated(e) => {
                if e.data.environment.status != EnvironmentInfoStatus::Connected {
                    self.held.remove(e.data.environment.environment_id.as_str());
                }
                return Arrival {
                    apply: vec![event],
                    read: None,
                };
            }
            _ => {}
        }
        match self.held.get_mut(&environment_id) {
            Some((_, events)) => {
                events.push(event);
                Arrival {
                    apply: vec![],
                    read: None,
                }
            }
            None => Arrival {
                apply: vec![event],
                read: None,
            },
        }
    }

    pub fn current(&self, read: &ListRead) -> bool {
        self.held
            .get(&read.environment_id)
            .is_some_and(|(id, _)| *id == read.id)
    }

    /// The events held for a read that is still current.
    pub fn settle(&mut self, read: &ListRead) -> Option<Vec<Event>> {
        if !self.current(read) {
            return None;
        }
        self.held.remove(&read.environment_id).map(|(_, events)| events)
    }
}

pub fn lists_read(state: &mut Watched, read: &ListRead, lists: &Lists, held: &[Event], now: i64) {
    apply_lists(state, &read.environment_id, lists, now);
    for event in held {
        apply_event(state, event, now);
    }
}

/// Sessions whose parent is not running in hc lead their own tree.
pub fn leading(sessions: &[Session]) -> Vec<Session> {
    let holding: HashSet<String> = sessions.iter().filter(|s| running_in_hc(s)).map(Session::key).collect();
    sessions
        .iter()
        .map(|s| {
            let mut s = s.clone();
            if s.parent
                .as_ref()
                .is_some_and(|parent| !holding.contains(&session_key(s.environment_id(), parent)))
            {
                s.parent = None;
            }
            s
        })
        .collect()
}

pub fn watch_state(state: &Watched) -> Watched {
    Watched {
        sessions: leading(&state.sessions),
        ..state.clone()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn event(kind: &str, data: Value) -> Event {
        serde_json::from_value(json!({
            "type": kind, "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": "00000000-0000-4000-8000-000000000001", "data": data,
        }))
        .unwrap()
    }

    #[test]
    fn says_whether_an_event_changed_the_state() {
        let mut state = empty_state("");
        assert!(!apply_event(
            &mut state,
            &event("server.connected", json!({ "stream": "s1" })),
            0
        ));
        assert_eq!(state, empty_state(""));
        let project = json!({
            "projectId": "prj_000000000001FixtureFixture",
            "directory": "/work/p1",
            "archivedAt": null,
            "repositories": [{ "path": "/work/p1", "identity": null }],
        });
        assert!(apply_event(
            &mut state,
            &event("project.updated", json!({ "project": project })),
            0
        ));
        assert_eq!(state.projects.len(), 1);
    }
}
