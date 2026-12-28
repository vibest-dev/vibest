//! watch-state.ts and turn-replies.ts: the event.subscribe reducer.

use std::collections::{HashMap, HashSet};

use vibest_api::types::{
    EnvironmentInfo, EnvironmentInfoStatus, Event, IssueInfo, ProjectInfo, SessionContextUsage, SessionGit,
    SessionInfo, SessionState, SessionStatus,
};

use crate::harness::{harness_changed, without_harness_list};
use crate::identity::RowId;
use crate::model::{
    AgentStatus, HERE_WITHIN, IssueUpdate, Project, Session, SessionReply, TurnReply, Watched, is_connected,
};

pub const RECONNECTING: &str = "Reconnecting to vibest…";
pub const RECENT_ISSUES: usize = 100;
pub const RECENT_REPLIES: usize = 200;

/// A list of one machine. Each is read by itself, so that one that fails keeps none of the others back.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum List {
    Projects,
    Sessions,
    /// What the sessions do, and their branches: vibestd asks git for them first.
    Statuses,
    Earlier,
    Harnesses,
    Attention,
    Automations,
    /// Of all its projects.
    Issues,
}

impl List {
    fn word(&self) -> &'static str {
        match self {
            List::Projects => "projects",
            List::Sessions => "sessions",
            List::Statuses => "statuses",
            List::Earlier => "earlier agents",
            List::Harnesses => "harnesses",
            List::Attention => "attention",
            List::Automations => "automations",
            List::Issues => "issues",
        }
    }
}

pub fn empty_state(note: &str) -> Watched {
    Watched {
        projects: vec![],
        sessions: vec![],
        earlier: HashMap::new(),
        local_environment_id: None,
        environments: vec![],
        local_kind: None,
        note: note.into(),
        harnesses: vec![],
        issues: vec![],
        replies: vec![],
        lists: HashMap::new(),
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
        limit: before.and_then(|s| s.limit),
        local: Some(s.environment_id.as_str()) == local_environment_id,
        parent: s.parent_session_id.as_ref().map(|id| id.to_string()),
        address: None,
        status: before.map_or(AgentStatus::Unknown, |b| b.status),
        branch: before.map_or_else(String::new, |b| b.branch.clone()),
        away: false,
        is_starting: false,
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

fn put_session(state: &mut Watched, s: &SessionInfo, before: Option<&[Session]>) {
    let same = |each: &Session| each.is(&s.environment_id, &s.session_id);
    let prev = before.unwrap_or(&state.sessions).iter().find(|each| same(each));
    let mut next = session(s, state.local_environment_id.as_deref(), prev);
    // The list has only sessions that have not ended.
    next.is_starting = !next.is_live() && (before.is_some() || prev.is_some_and(|prev| prev.still_starts(s)));
    if next.is_live() {
        state.earlier.remove(&next.key());
        upsert(&mut state.sessions, next, same);
    } else {
        state.sessions.retain(|each| !same(each));
        state.earlier.insert(next.key(), next.into());
    }
}

fn remove_session(state: &mut Watched, at: &str, id: &str) {
    state.sessions.retain(|s| !s.is(at, id));
    state.earlier.remove(&RowId::session(at, id));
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

/// The lists of a machine that went away are read again when it is back.
fn unread(state: &mut Watched, environment_id: &str) {
    without_harness_list(state, environment_id);
    state.lists.retain(|(at, _), _| at != environment_id);
}

fn without_environment(state: &mut Watched, environment_id: &str) {
    unread(state, environment_id);
    state.projects.retain(|p| p.environment_id != environment_id);
    state.keep_sessions(|s| s.environment_id() != environment_id);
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

/// Why a list could not be read; None when it could, and while the first read is under way.
pub fn why_unread<'a>(state: &'a Watched, environment_id: &str, list: List) -> Option<&'a str> {
    let ended = state.lists.get(&(environment_id.to_string(), list))?;
    ended.as_ref().err().map(String::as_str)
}

/// This computer and the machines that answer: the id and the name of each.
fn answering(state: &Watched) -> impl Iterator<Item = (&str, &str)> {
    let local = state.local_environment_id.as_deref();
    let others = state.environments.iter().filter(|machine| is_connected(machine));
    let others = others.map(|machine| (machine.environment_id.as_str(), machine.name.as_str()));
    let others = others.filter(move |(id, _)| Some(*id) != local);
    local.map(|id| (id, HERE_WITHIN)).into_iter().chain(others)
}

/// A line for each machine that could not say this list, with why.
pub fn unread_lines(state: &Watched, list: &List) -> Vec<String> {
    let lines = answering(state).filter_map(|(id, name)| {
        let why = why_unread(state, id, list.clone())?;
        Some(format!("Couldn't load {} from {name}: {why}", list.word()))
    });
    lines.collect()
}

/// The machines that answer and have not said this list yet.
pub fn reading<'a>(state: &'a Watched, list: &'a List) -> impl Iterator<Item = &'a str> {
    let ids = answering(state).map(|(id, _)| id);
    ids.filter(move |id| !state.lists.contains_key(&(id.to_string(), list.clone())))
}

pub fn is_reading(state: &Watched, list: &List) -> bool {
    reading(state, list).next().is_some()
}

/// The machines whose projects and sessions were not read yet; None before the first answer and while vibest does not
/// answer.
pub fn pending_environments(state: &Watched) -> Option<HashSet<&str>> {
    let local = state
        .local_environment_id
        .as_deref()
        .filter(|_| state.note.is_empty())?;
    let environments = state.environments.iter().map(|e| e.environment_id.as_str());
    let mut pending: HashSet<&str> = std::iter::once(local).chain(environments).collect();
    let read = |id: &str, list: List| matches!(state.lists.get(&(id.to_string(), list)), Some(Ok(())));
    pending.retain(|id| !read(id, List::Projects) || !read(id, List::Sessions));
    Some(pending)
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
    state.lists.clear();
    state.keep_sessions(|s| known.contains(s.environment_id()));
    state.projects.retain(|p| known.contains(p.environment_id.as_str()));
    state.replies.retain(|r| known.contains(r.environment_id.as_str()));
    state.issues.retain(|i| known.contains(i.environment_id.as_str()));
}

pub fn projects_read(state: &mut Watched, environment_id: &str, projects: &[ProjectInfo], now: i64) {
    state.projects.retain(|p| p.environment_id != environment_id);
    for project in projects {
        upsert_project(&mut state.projects, project, environment_id, now);
    }
}

/// What one that has changed does is not known before its status comes; its branch stays until then.
pub fn sessions_read(state: &mut Watched, environment_id: &str, sessions: &[SessionInfo]) {
    let mut before = state.sessions.clone();
    for changed in before.iter_mut().filter(|s| !sessions.contains(&s.session)) {
        changed.status = AgentStatus::Unknown;
    }
    state.sessions.retain(|s| s.environment_id() != environment_id);
    let ended = |s: &SessionInfo| matches!(s.state, SessionState::Stopped | SessionState::Archived);
    for s in sessions.iter().filter(|s| !ended(s)) {
        put_session(state, s, Some(&before));
    }
}

pub fn statuses_read(state: &mut Watched, statuses: &[SessionStatus]) {
    for status in statuses {
        let mut sessions = state.sessions.iter_mut();
        if let Some(s) = sessions.find(|s| s.is(&status.environment_id, &status.session_id)) {
            s.status = status.status;
            s.branch = branch_of(status.git.as_ref());
        }
    }
}

/// History is a separate, slower read. Its copy of the running sessions must not replace the live list.
pub fn earlier_read(state: &mut Watched, environment_id: &str, sessions: &[SessionInfo]) {
    state.earlier.retain(|_, s| s.environment_id() != environment_id);
    let running: HashSet<_> = state
        .sessions
        .iter()
        .filter(|s| s.environment_id() == environment_id)
        .map(Session::id)
        .collect();
    for info in sessions {
        if info.state == SessionState::Archived || running.contains(info.session_id.as_str()) {
            continue;
        }
        let earlier = session(info, state.local_environment_id.as_deref(), None);
        if !earlier.is_live() {
            state.earlier.insert(earlier.key(), earlier.into());
        }
    }
}

/// Keeps how a read ended. The word on the connection goes once this computer has answered for its projects and its
/// sessions, also when it could not say them: then that is said.
pub fn read_ended(state: &mut Watched, environment_id: &str, list: List, how: Result<(), String>) {
    state.lists.insert((environment_id.into(), list), how);
    let answered = |list| state.lists.contains_key(&(environment_id.to_string(), list));
    if state.local_environment_id.as_deref() == Some(environment_id)
        && answered(List::Projects)
        && answered(List::Sessions)
    {
        state.note.clear();
    }
}

/// Applies one event; false when the state has no part for it, so the event changed nothing.
pub fn apply_event(state: &mut Watched, event: &Event, now: i64) -> bool {
    if let Some((id, limit)) = crate::handoff::reported_limit(event)
        && let Some(session) = state.sessions.iter_mut().find(|s| s.is(environment_of(event), id))
    {
        session.limit = Some(limit);
    }
    match event {
        Event::SessionHandoffDone(e) => {
            if let Some(session) = state
                .sessions
                .iter_mut()
                .find(|s| s.is(&e.environment_id, &e.durable.aggregate_id))
            {
                session.limit = None;
            }
        }
        Event::ProjectUpdated(e) => upsert_project(&mut state.projects, &e.data.project, &e.environment_id, now),
        Event::SessionUpdated(e) => {
            let s = &e.data.session;
            if s.state == SessionState::Archived {
                remove_session(state, &s.environment_id, &s.session_id);
            } else {
                put_session(state, s, None);
            }
        }
        Event::SessionStatus(e) => statuses_read(state, std::slice::from_ref(&e.data.status)),
        Event::SessionModelSelected(e) => {
            let mut sessions = state.sessions.iter_mut();
            let Some(session) = sessions.find(|s| s.is(&e.environment_id, &e.data.session_id)) else {
                return false;
            };
            let (session, model) = (&mut session.session, &e.data.model);
            session.model = Some(model.id.clone());
            session.provider = model.provider_id.clone().or(session.provider.take());
            session.variant.clone_from(&model.variant);
        }
        Event::SessionRemoved(e) => {
            remove_session(state, &e.environment_id, &e.data.session_id);
        }
        Event::ProjectRemoved(e) => {
            let (project_id, environment_id) = (e.data.project_id.as_str(), e.environment_id.as_str());
            state
                .projects
                .retain(|p| !(p.id() == project_id && p.environment_id == environment_id));
            state.keep_sessions(|s| {
                !(s.session.project_id.as_str() == project_id && s.environment_id() == environment_id)
            });
        }
        Event::EnvironmentUpdated(e) => {
            let mut next = e.data.environment.clone();
            if next.status != EnvironmentInfoStatus::Connected {
                unread(state, &next.environment_id);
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
        SessionMessageUpdated,
        SessionTextStarted,
        SessionTextDelta,
        SessionTextEnded,
        SessionReasoningStarted,
        SessionReasoningEnded,
        SessionModelSelected,
        SessionUsageUpdated,
        PermissionAsked,
        PermissionReplied,
        FormCreated,
        FormReplied,
        FormCancelled,
        CommandUpdated,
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
        SessionInboxDeliveryChanged,
        SessionInboxDelivered,
        SessionInboxFailed,
        SessionInboxDropped,
        EnvironmentAdded,
        EnvironmentRemoved
    )
}

/// What is to be read again of the conversations.
#[derive(Clone, Debug, PartialEq)]
pub enum News {
    /// What waits for the session with this pane.
    Waits(RowId),
    /// The same: a message waits that was sent with this request, and has this number.
    Queued(RowId, String, i64),
    /// The same, if something waits: a message went to its agent, or a turn of it ended.
    Taken(RowId),
    /// What the agent in this pane asks.
    Asked(RowId),
    /// How full its context is, as the event has it.
    Context(RowId, Option<SessionContextUsage>),
    /// The commands of its program.
    Commands(RowId),
    /// All of this machine: it connected, and what happened before is not known.
    Connected(String),
    /// What can change the workflow runs a session started: an agent it started changed, or a message for it came.
    Runs {
        environment_id: String,
        creator_session_id: String,
        /// The agent that changed; None for a message.
        session_id: Option<String>,
    },
}

/// What an event says of workflow runs, which vibestd does not announce.
pub fn runs_news_of(event: &Event) -> Option<News> {
    match event {
        Event::SessionUpdated(e) => Some(News::Runs {
            environment_id: e.data.session.environment_id.to_string(),
            creator_session_id: e.data.session.parent_session_id.as_deref()?.to_string(),
            session_id: Some(e.data.session.session_id.to_string()),
        }),
        Event::SessionInboxEnqueued(e) => Some(News::Runs {
            environment_id: environment_of(event).to_string(),
            creator_session_id: e.data.session_id.to_string(),
            session_id: None,
        }),
        _ => None,
    }
}

/// What an event says of the conversations. That one has more messages is told on the stream of its session only.
pub fn news_of(event: &Event) -> Option<News> {
    let pane = |session_id: &str| RowId::session(environment_of(event), session_id);
    let (news, session_id): (fn(RowId) -> News, &str) = match event {
        Event::ServerConnected(e) => return Some(News::Connected(e.environment_id.to_string())),
        Event::PermissionAsked(e) => (News::Asked, &e.data.session_id),
        Event::PermissionReplied(e) => (News::Asked, &e.data.session_id),
        Event::FormCreated(e) => (News::Asked, &e.data.session_id),
        Event::FormReplied(e) => (News::Asked, &e.data.session_id),
        Event::FormCancelled(e) => (News::Asked, &e.data.session_id),
        Event::SessionUsageUpdated(e) => {
            return Some(News::Context(pane(&e.data.session_id), e.data.usage));
        }
        Event::CommandUpdated(e) => (News::Commands, &e.data.session_id),
        Event::SessionInboxEnqueued(e) => {
            let Some(request) = &e.data.request_id else {
                return Some(News::Waits(pane(&e.data.session_id)));
            };
            let number = e.data.message_id.get() as i64;
            return Some(News::Queued(pane(&e.data.session_id), request.to_string(), number));
        }
        Event::SessionInboxDeliveryChanged(e) => (News::Waits, &e.data.session_id),
        Event::SessionInboxFailed(e) => (News::Waits, &e.data.session_id),
        Event::SessionInboxDropped(e) => (News::Waits, &e.data.session_id),
        Event::SessionInboxDelivered(e) => (News::Taken, &e.data.session_id),
        Event::SessionExecutionCompleted(e) => (News::Taken, &e.data.session_id),
        Event::SessionExecutionFailed(e) => (News::Taken, &e.data.session_id),
        Event::SessionExecutionInterrupted(e) => (News::Taken, &e.data.session_id),
        Event::SessionExecutionUnresolved(e) => (News::Taken, &e.data.session_id),
        _ => return None,
    };
    Some(news(pane(session_id)))
}

/// Whether an event changes this list.
fn changes(event: &Event, list: &List) -> bool {
    match list {
        List::Projects => matches!(event, Event::ProjectUpdated(_) | Event::ProjectRemoved(_)),
        List::Sessions | List::Earlier => matches!(
            event,
            Event::SessionUpdated(_)
                | Event::SessionStatus(_)
                | Event::SessionModelSelected(_)
                | Event::SessionRemoved(_)
                | Event::ProjectRemoved(_)
                | Event::SessionExecutionFailed(_)
                | Event::SessionExecutionUnresolved(_)
                | Event::SessionHandoffDone(_)
        ),
        List::Statuses => matches!(event, Event::SessionStatus(_)),
        List::Harnesses => matches!(event, Event::HarnessUpdated(_)),
        List::Attention => matches!(event, Event::AttentionUpdated(_)),
        List::Automations => matches!(event, Event::AutomationUpdated(_) | Event::AutomationRemoved(_)),
        // Its events are kept beside it, in `Watched::issues`.
        List::Issues => false,
    }
}

/// The lists that are being read. An event is applied when it comes, and once more over each list that was being read
/// then, so that a read never undoes a newer event.
#[derive(Debug, Default)]
pub struct Reads {
    under_way: HashMap<(String, List), (u64, Vec<Event>)>,
    count: u64,
}

impl Reads {
    /// Starts to read a list, and gives the read its number. An earlier read of the list counts no more.
    pub fn start(&mut self, environment_id: &str, list: List) -> u64 {
        self.count += 1;
        let read = (self.count, vec![]);
        self.under_way.insert((environment_id.into(), list), read);
        self.count
    }

    pub fn arrive(&mut self, event: &Event) {
        let gone = match event {
            Event::EnvironmentRemoved(e) => Some(e.data.environment_id.as_str()),
            Event::EnvironmentUpdated(e) if e.data.environment.status != EnvironmentInfoStatus::Connected => {
                Some(e.data.environment.environment_id.as_str())
            }
            _ => None,
        };
        if let Some(gone) = gone {
            self.under_way.retain(|(at, _), _| at != gone);
        }
        let environment_id = environment_of(event);
        for ((at, list), (_, events)) in &mut self.under_way {
            if at == environment_id && changes(event, list) {
                events.push(event.clone());
            }
        }
    }

    pub fn is_under_way(&self, environment_id: &str, list: List) -> bool {
        self.under_way.contains_key(&(environment_id.into(), list))
    }

    pub fn is_current(&self, environment_id: &str, list: List, read: u64) -> bool {
        let under_way = self.under_way.get(&(environment_id.into(), list));
        under_way.is_some_and(|(id, _)| *id == read)
    }

    /// Ends a read: what happened since it began, or None when it counts no more.
    pub fn settle(&mut self, environment_id: &str, list: List, read: u64) -> Option<Vec<Event>> {
        if !self.is_current(environment_id, list.clone(), read) {
            return None;
        }
        let (_, events) = self.under_way.remove(&(environment_id.into(), list))?;
        Some(events)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::agents::has_ended;

    fn event(kind: &str, data: Value) -> Event {
        serde_json::from_value(json!({
            "type": kind, "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": "00000000-0000-4000-8000-000000000001", "data": data,
        }))
        .unwrap()
    }

    #[test]
    fn a_message_that_waits_is_told_by_its_request_and_its_number() {
        let queued = json!({
            "type": "session.inbox.enqueued", "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": "00000000-0000-4000-8000-000000000001",
            "durable": { "aggregateId": "ses_1", "seq": 1, "version": 4 },
            "data": { "sessionId": "ses_1", "messageId": 10, "requestId": "desktop-9-1", "sender": { "type": "user" },
                "text": "Go on", "delivery": "queue", "sourceEnvironmentId": "00000000-0000-4000-8000-000000000001" },
        });
        let pane = RowId::session("00000000-0000-4000-8000-000000000001", "ses_1");
        let news = news_of(&serde_json::from_value(queued).unwrap());
        assert_eq!(news, Some(News::Queued(pane, "desktop-9-1".into(), 10)));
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

    #[test]
    fn earlier_agents_are_found_by_project_until_resumed_or_archived() {
        use crate::groups::{earlier_agents, project_groups};
        let here = "00000000-0000-4000-8000-000000000001";
        let mut state = empty_state("");
        let project = |n| format!("prj_{n:012}FixtureFixture");
        let projects = [1, 2].map(|n| {
            serde_json::from_value(json!({
                "projectId": project(n), "directory": format!("/work/p{n}"), "archivedAt": null, "repositories": []
            }))
            .unwrap()
        });
        projects_read(&mut state, here, &projects, 0);
        let info = |n, in_project, status, at| {
            serde_json::from_value::<SessionInfo>(json!({
                "sessionId": format!("ses_{n:012}FixtureFixture"), "environmentId": here, "projectId": project(in_project),
                "parentSessionId": null, "title": format!("Agent {n}"), "agent": "general", "harness": "pi",
                "provider": null, "model": null, "runtime": "hc", "directory": "/work", "terminal": null,
                "to": [], "task": null, "execution": null, "state": status, "createdAt": 1, "activeAt": at,
            })).unwrap()
        };
        let sessions = [
            info(1, 1, "open", 1),
            info(2, 2, "stopped", 3),
            info(3, 1, "stopped", 4),
            info(4, 1, "archived", 5),
        ];
        earlier_read(&mut state, here, &sessions);
        let groups = project_groups(&state);
        assert!(
            groups
                .iter()
                .all(|group| group.tops.is_empty() && group.sessions.is_empty())
        );
        let earlier = earlier_agents(&groups);
        let titles: Vec<_> = earlier.iter().map(|(_, s)| s.session.title.as_str()).collect();
        assert_eq!(titles, ["Agent 3", "Agent 2", "Agent 1"]);
        let shop = earlier[0].0;
        assert_eq!(shop.earlier.len(), 2);
        assert_eq!(shop.earlier[1].session.title, "Agent 1");
        let mut list = crate::agent_tree::Earlier::default();
        list.toggle(shop.key.clone());
        let (rows, more) = list.rows(shop);
        assert!(!more);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].card.session.session.title, "Agent 3");
        assert_eq!(rows[1].card.session.session.title, "Agent 1");
        for changed in [info(3, 1, "running", 6), info(2, 2, "archived", 7)] {
            apply_event(&mut state, &event("session.updated", json!({ "session": changed })), 0);
        }
        assert_eq!(state.sessions.len(), 1);
        assert_eq!(state.sessions[0].session.title, "Agent 3");
        assert_eq!(state.earlier.len(), 1);
        assert!(
            state
                .earlier
                .contains_key(&RowId::session(here, &sessions[0].session_id))
        );
    }

    #[test]
    fn a_session_its_agent_left_has_ended_and_stays_listed() {
        let here = "00000000-0000-4000-8000-000000000001";
        let id = "ses_000000000001FixtureFixture";
        let mut state = empty_state("");
        with_inventory(&mut state, here, &[]);
        read_ended(&mut state, here, List::Projects, Ok(()));
        read_ended(&mut state, here, List::Sessions, Ok(()));
        let mut ended_after = |task: Value, terminal: Value, execution: Value| {
            let session = json!({
                "sessionId": id, "environmentId": here, "projectId": "prj_000000000001FixtureFixture",
                "parentSessionId": null, "title": "Plan the release", "agent": "general", "harness": "pi",
                "provider": null, "model": null, "runtime": "hc", "directory": "/work", "terminal": terminal,
                "to": [], "task": task, "execution": execution, "state": "open", "createdAt": 1, "activeAt": 1,
            });
            apply_event(&mut state, &event("session.updated", json!({ "session": session })), 0);
            assert_eq!(state.sessions.len() + state.earlier.len(), 1);
            has_ended(&state, &RowId::session(here, id))
        };
        let execution =
            |outcome: Value| json!({ "executionId": 1, "outcome": outcome, "summary": "", "endedAt": null });
        let none = || Value::Null;
        assert!(
            !ended_after(json!("Fix it"), none(), none()),
            "its folder is still being set up"
        );
        assert!(
            !ended_after(json!("Fix it"), none(), execution(none())),
            "it starts with a task"
        );
        let terminal = json!({ "runtime": "hc", "target": { "address": "t1" } });
        assert!(
            !ended_after(none(), terminal.clone(), none()),
            "it waits for its first task"
        );
        assert!(!ended_after(none(), terminal, execution(json!("completed"))));
        assert!(ended_after(none(), none(), execution(json!("completed"))));
        assert!(ended_after(none(), none(), none()), "it was left before it had a task");
    }
}
