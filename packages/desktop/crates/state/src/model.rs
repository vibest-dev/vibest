//! vibest-model.ts and project-status.ts.

use std::collections::HashMap;
use std::sync::Arc;

use jiff::{Timestamp, tz::TimeZone};
use serde::{Deserialize, Serialize};
use vibest_api::types::{
    EnvironmentInfo, EnvironmentInfoKind, EnvironmentInfoStatus, IssueInfo, ProjectInfo, SessionExecutionOutcome,
    SessionInfo, SessionNeeds, SessionState,
};

pub use vibest_api::types::SessionStatusStatus as AgentStatus;

use crate::harness::HarnessList;
use crate::identity::RowId;
use crate::machine_links::away;
use crate::watch::List;

pub const NOT_CONNECTED: &str = "Not connected to vibest";
pub const MODS_OUTDATED: &str = "The vibest mods need updating to match vibest";
pub const REFUSED: &str = "vibest refused the connection";

/// What this computer is called, at the start of a line and within one.
pub const HERE: &str = if cfg!(target_os = "macos") {
    "This Mac"
} else {
    "This computer"
};
pub const HERE_WITHIN: &str = if cfg!(target_os = "macos") {
    "this Mac"
} else {
    "this computer"
};

pub(crate) fn local_time(at: Timestamp) -> String {
    at.to_zoned_datetime(TimeZone::system())
        .strftime("%Y-%m-%d %H:%M")
        .to_string()
}

pub fn cannot_watch(note: &str) -> bool {
    [NOT_CONNECTED, MODS_OUTDATED, REFUSED].contains(&note)
}

/// A timestamp in milliseconds; Effect encodes a non-finite number as "Infinity", "-Infinity" or "NaN".
pub fn millis(value: &impl Serialize) -> f64 {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Ok(serde_json::Value::String(s)) if s == "Infinity" => f64::INFINITY,
        Ok(serde_json::Value::String(s)) if s == "-Infinity" => f64::NEG_INFINITY,
        Ok(serde_json::Value::String(_)) => f64::NAN,
        _ => 0.0,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Project {
    pub project: ProjectInfo,
    pub environment_id: String,
    pub changed_at: i64,
}

impl Project {
    pub fn id(&self) -> &str {
        &self.project.project_id
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Session {
    pub session: SessionInfo,
    pub limit: Option<crate::handoff::UsageLimit>,
    pub local: bool,
    pub parent: Option<String>,
    pub address: Option<String>,
    pub status: AgentStatus,
    pub branch: String,
    pub away: bool,
    /// Nothing of it runs, yet it has not ended: vibestd starts it.
    pub is_starting: bool,
}

impl Session {
    pub fn environment_id(&self) -> &str {
        &self.session.environment_id
    }

    pub fn id(&self) -> &str {
        &self.session.session_id
    }

    pub fn key(&self) -> RowId {
        RowId::session(self.environment_id(), self.id())
    }

    pub fn widget(&self) -> String {
        format!("{}:{}", self.environment_id(), self.id())
    }

    pub fn is(&self, environment_id: &str, session_id: &str) -> bool {
        self.environment_id() == environment_id && self.id() == session_id
    }

    pub fn is_live(&self) -> bool {
        let s = &self.session;
        // A session setting up its folder for a first task has no terminal yet.
        let works = s
            .execution
            .as_ref()
            .map_or(s.task.is_some(), |last| last.outcome.is_none());
        match s.state {
            SessionState::Stopped | SessionState::Archived => false,
            SessionState::Open => s.terminal.is_some() || works || self.is_starting,
            _ => true,
        }
    }

    /// Whether it still starts after this change. vibestd takes an agent that a message starts again out of its queue and
    /// opens its terminal afterwards. In between it says the same of it as of one that has ended. A start that failed is
    /// a last turn of its own.
    pub fn still_starts(&self, now: &SessionInfo) -> bool {
        let is_waiting = self.is_starting || self.session.state == SessionState::Queued;
        let (last, last_now) = (self.session.execution.as_ref(), now.execution.as_ref());
        is_waiting && last.map(|turn| &turn.execution_id) == last_now.map(|turn| &turn.execution_id)
    }

    pub fn active_at(&self) -> f64 {
        millis(&self.session.active_at)
    }

    /// The machine and the id of the session that started this one; None when the person did.
    pub fn started_by(&self) -> Option<(&str, &str)> {
        let here = self.parent.as_deref().map(|id| (self.environment_id(), id));
        let elsewhere = self.session.remote_parent.as_ref();
        here.or_else(|| elsewhere.map(|by| (by.environment_id.as_str(), by.session_id.as_str())))
    }

    pub fn is_helper(&self) -> bool {
        self.started_by().is_some()
    }

    /// Whether agents can stand under it. One that another session started has no row of its own once it has ended.
    pub fn is_head(&self) -> bool {
        self.is_live() || !self.is_helper()
    }

    pub fn started(&self, other: &Session) -> bool {
        other.started_by() == Some((self.environment_id(), self.id()))
    }
}

/// What the agent of a session does, as its terminal says.
pub fn live_status(s: &Session) -> AgentStatus {
    match s.status {
        AgentStatus::Unknown if s.session.state == SessionState::Running => AgentStatus::Working,
        status => status,
    }
}

/// What its terminal says, and at rest whether somebody has looked at how it ended: an error is no "Done". It waits for
/// the person only in its terminal, an open attention item is counted at Attention alone. A vibestd that does not keep
/// what a session needs leaves the terminal's status.
pub fn shown_status(s: &Session) -> AgentStatus {
    if s.away {
        return AgentStatus::Unknown;
    }
    let live = live_status(s);
    match s.session.needs {
        None => live,
        Some(_) if matches!(live, AgentStatus::Working | AgentStatus::Blocked | AgentStatus::Error) => live,
        Some(Some(_)) if has_failed(s) => AgentStatus::Error,
        Some(Some(SessionNeeds::Look)) => AgentStatus::Done,
        Some(_) if live == AgentStatus::Done => AgentStatus::Idle,
        Some(_) => live,
    }
}

/// Its last execution failed, or never started.
pub(crate) fn has_failed(s: &Session) -> bool {
    let last = s.session.execution.as_ref().and_then(|last| last.outcome.as_ref());
    matches!(
        last,
        Some(SessionExecutionOutcome::Failed | SessionExecutionOutcome::NotStarted)
    )
}

/// Why a session that failed reads "Error", in a line; None when vibestd does not know.
pub fn failure(s: &Session) -> Option<&str> {
    let failed = shown_status(s) == AgentStatus::Error && has_failed(s);
    let last = s.session.execution.as_ref().filter(|_| failed)?;
    last.summary.lines().map(str::trim).find(|line| !line.is_empty())
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TurnReply {
    pub id: String,
    pub created: i64,
    pub reply: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionReply {
    pub environment_id: String,
    pub session_id: String,
    pub reply: TurnReply,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IssueUpdate {
    pub issue: IssueInfo,
    pub environment_id: String,
}

/// `WatchedState`: what the event stream and list reads build.
#[derive(Clone, Debug, PartialEq)]
pub struct Watched {
    pub projects: Vec<Project>,
    pub sessions: Vec<Session>,
    pub earlier: HashMap<RowId, Arc<Session>>,
    pub local_environment_id: Option<String>,
    pub environments: Vec<EnvironmentInfo>,
    pub local_kind: Option<EnvironmentInfoKind>,
    pub note: String,
    pub harnesses: Vec<HarnessList>,
    pub issues: Vec<IssueUpdate>,
    pub replies: Vec<SessionReply>,
    /// How the last read of each list of a machine ended, with why it failed. The one of a machine that is being read
    /// for the first time, or is away, is not here.
    pub lists: HashMap<(String, List), Result<(), String>>,
}

impl Watched {
    pub(crate) fn keep_sessions(&mut self, keep: impl Fn(&Session) -> bool) {
        self.sessions.retain(&keep);
        self.earlier.retain(|_, s| keep(s));
    }

    /// The session that started this one, which may have ended; None once it is archived.
    pub fn starter(&self, session: &Session) -> Option<&Session> {
        let (environment_id, id) = session.started_by()?;
        let live = self.sessions.iter().find(|each| each.is(environment_id, id));
        live.or_else(|| Some(self.earlier.get(&RowId::session(environment_id, id))?.as_ref()))
    }

    /// The conversation at the head of this helper's Agents list, if one is still there.
    pub fn root_of(&self, session: &Session) -> Option<&Session> {
        let above = std::iter::successors(self.starter(session), |by| self.starter(by));
        above.filter(|by| by.is_head()).last()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EnvironmentPlace {
    pub environment_id: String,
    /// None for this machine.
    pub label: Option<String>,
    /// The hc machine name, when the environment shows one.
    pub machine: Option<String>,
}

pub fn hc_machine(environment: &EnvironmentInfo) -> Option<String> {
    environment
        .here
        .as_ref()?
        .iter()
        .find(|item| item.runtime == "hc")?
        .as_
        .clone()
}

/// Whether another machine has the same name.
fn shares_name(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> bool {
    environments
        .iter()
        .any(|each| each.environment_id != environment.environment_id && each.name == environment.name)
}

/// The command that signs in on a machine.
pub fn login_command(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> String {
    let name = if shares_name(environments, environment) {
        environment.environment_id.as_str()
    } else {
        environment.name.as_str()
    };
    format!("vibest environment login {name}")
}

pub fn environment_place(state: &Watched, environment_id: &str) -> EnvironmentPlace {
    if state.local_environment_id.as_deref() == Some(environment_id) {
        return EnvironmentPlace {
            environment_id: environment_id.into(),
            label: None,
            machine: None,
        };
    }
    let Some(environment) = state
        .environments
        .iter()
        .find(|e| e.environment_id.as_str() == environment_id)
    else {
        return EnvironmentPlace {
            environment_id: environment_id.into(),
            label: Some(environment_id.into()),
            machine: None,
        };
    };
    let name = environment.name.as_str();
    EnvironmentPlace {
        environment_id: environment_id.into(),
        label: Some(if shares_name(&state.environments, environment) {
            format!("{name} ({environment_id})")
        } else {
            name.into()
        }),
        machine: hc_machine(environment),
    }
}

/// machine-icons.ts detectedKind: what kind of machine an environment is, for its icon.
pub fn machine_kind(state: &Watched, environment_id: &str) -> EnvironmentInfoKind {
    if state.local_environment_id.as_deref() == Some(environment_id) {
        return match state.local_kind {
            Some(EnvironmentInfoKind::Cloud | EnvironmentInfoKind::Server) | None => EnvironmentInfoKind::Desktop,
            Some(kind) => kind,
        };
    }
    state
        .environments
        .iter()
        .find(|e| e.environment_id.as_str() == environment_id)
        .and_then(|e| e.kind)
        .unwrap_or(EnvironmentInfoKind::Server)
}

pub fn is_connected(environment: &EnvironmentInfo) -> bool {
    environment.status == EnvironmentInfoStatus::Connected
}

/// That another machine is not connected now, in words for a person; None while it is.
pub fn environment_down(state: &Watched, environment_id: &str) -> Option<String> {
    let mut environments = state.environments.iter();
    let environment = environments.find(|e| e.environment_id.as_str() == environment_id)?;
    away(&state.environments, environment)
}

/// Why herdr-core of this computer reaches nothing on the machine of a project; None while it does.
pub fn out_of_core(state: &Watched, place: &EnvironmentPlace) -> Option<String> {
    let label = place.label.as_ref().filter(|_| place.machine.is_none())?;
    let unknown = || Some(format!("herdr-core on {HERE_WITHIN} does not know {label}."));
    environment_down(state, &place.environment_id).or_else(unknown)
}

/// Why herdr-core does not show a session's terminal on this machine.
pub fn hidden_terminal_note(state: &Watched, session: &SessionInfo) -> Option<String> {
    let terminal = session.terminal.as_ref()?;
    let environment_id: &str = terminal.environment_id.as_deref().unwrap_or(&session.environment_id);
    environment_down(state, environment_id).or_else(|| {
        let mut environments = state.environments.iter();
        let environment = environments.find(|e| e.environment_id.as_str() == environment_id)?;
        let item = environment
            .here
            .as_ref()?
            .iter()
            .find(|item| item.runtime == terminal.runtime.as_str())?;
        let is_hc_connecting = terminal.runtime.as_str() == "hc" && !item.visible;
        let note = item
            .note
            .as_deref()
            .filter(|note| !(is_hc_connecting && note.ends_with(": connecting")));
        match note {
            Some(note) => Some(note.to_owned()),
            None if is_hc_connecting && terminal.environment_id.is_some() => {
                Some(format!("Connecting to {}…", environment.name.as_str()))
            }
            None => None,
        }
    })
}

/// Another machine that is not connected now: its rows stay, marked, and cannot be answered.
pub fn is_disconnected(state: &Watched, environment_id: &str) -> bool {
    environment_down(state, environment_id).is_some()
}

/// An agent of a machine that is away has no live state: nobody knows what it does now.
pub fn mark_away(state: &mut Watched) {
    let environments = &state.environments;
    for session in &mut state.sessions {
        let mut down = environments.iter().filter(|e| !is_connected(e));
        session.away = down.any(|e| e.environment_id.as_str() == session.session.environment_id.as_str());
    }
}

/// The agents a session started on its own machine that run in herdr-core, those further down first.
pub fn running_agents<'a>(sessions: &'a [Session], parent: &Session) -> Vec<&'a Session> {
    let runs = |s: &Session| {
        s.session
            .terminal
            .as_ref()
            .is_some_and(|terminal| terminal.runtime.as_str() == "hc")
    };
    let here = |s: &&Session| s.environment_id() == parent.environment_id();
    let own = sessions.iter().filter(here).filter(|s| parent.started(s));
    own.flat_map(|s| {
        let further = running_agents(sessions, s).into_iter();
        further.chain(Some(s).filter(|s| runs(s)))
    })
    .collect()
}

fn rank(status: AgentStatus) -> u8 {
    match status {
        AgentStatus::Blocked => 5,
        AgentStatus::Error => 4,
        AgentStatus::Working => 3,
        AgentStatus::Done => 2,
        AgentStatus::Idle => 1,
        AgentStatus::Unknown => 0,
    }
}

/// The loudest status, never `Unknown`: `Idle` for none.
pub fn loudest(statuses: impl IntoIterator<Item = AgentStatus>) -> AgentStatus {
    statuses.into_iter().fold(AgentStatus::Idle, |best, status| {
        if status != AgentStatus::Unknown && rank(status) > rank(best) {
            status
        } else {
            best
        }
    })
}

pub fn project_status<'a>(sessions: impl IntoIterator<Item = &'a Session>, open_attention: usize) -> AgentStatus {
    if open_attention > 0 {
        AgentStatus::Blocked
    } else {
        loudest(sessions.into_iter().map(shown_status))
    }
}

/// `STATUS_LABEL`: None where nothing is shown.
pub fn status_label_of(status: AgentStatus) -> Option<&'static str> {
    match status {
        AgentStatus::Working => Some("Working"),
        AgentStatus::Blocked => Some("Needs you"),
        AgentStatus::Done => Some("Done"),
        AgentStatus::Error => Some("Error"),
        AgentStatus::Idle | AgentStatus::Unknown => None,
    }
}

pub fn status_label(status: AgentStatus) -> &'static str {
    status_label_of(status).unwrap_or("Idle")
}

/// What a session is called to be doing, where it always says something.
pub fn agent_label(s: &Session) -> &'static str {
    match s.away {
        true => "Disconnected",
        false => status_label(shown_status(s)),
    }
}

pub fn is_busy(status: AgentStatus) -> bool {
    matches!(status, AgentStatus::Working | AgentStatus::Blocked)
}

/// A colour of the terminal theme.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeColor {
    Ansi1,
    Ansi2,
    Ansi3,
    Ansi4,
    Ansi5,
    Ansi6,
    Muted,
}

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
pub(crate) const DAY_MS: i64 = 24 * HOUR_MS;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Elapsed {
    Now,
    Minutes(i64),
    Hours(i64),
    Days(i64),
}

pub fn elapsed_since(at_ms: i64, now_ms: i64) -> Elapsed {
    let elapsed = now_ms.saturating_sub(at_ms).max(0);
    let (unit, bucket): (i64, fn(i64) -> Elapsed) = match elapsed {
        ..MINUTE_MS => {
            crate::clock::note_change_step(at_ms.checked_add(MINUTE_MS), MINUTE_MS);
            return Elapsed::Now;
        }
        MINUTE_MS..HOUR_MS => (MINUTE_MS, Elapsed::Minutes),
        HOUR_MS..DAY_MS => (HOUR_MS, Elapsed::Hours),
        _ => (DAY_MS, Elapsed::Days),
    };
    let count = elapsed / unit;
    let next = (count + 1).checked_mul(unit).and_then(|step| at_ms.checked_add(step));
    crate::clock::note_change_step(next, unit);
    bucket(count)
}

pub fn relative_time(at: Option<i64>, now: i64) -> String {
    let Some(at) = at else {
        return String::new();
    };
    match elapsed_since(at, now) {
        Elapsed::Now => "now".into(),
        Elapsed::Minutes(count) => format!("{count}m"),
        Elapsed::Hours(count) => format!("{count}h"),
        Elapsed::Days(count) => format!("{count}d"),
    }
}

/// JavaScript's `localeCompare` for the names and ids it orders here: case-insensitive first, lowercase before
/// uppercase on a tie.
// ponytail: approximates ICU collation (no accents, punctuation weights); swap for icu_collator if titles need it.
pub fn locale_compare(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| b.cmp(a))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_and_labels() {
        assert_eq!(loudest([AgentStatus::Idle, AgentStatus::Working]), AgentStatus::Working);
        assert_eq!(
            loudest([AgentStatus::Working, AgentStatus::Blocked]),
            AgentStatus::Blocked
        );
        assert_eq!(loudest([AgentStatus::Working, AgentStatus::Done]), AgentStatus::Working);
        assert_eq!(loudest([AgentStatus::Idle, AgentStatus::Done]), AgentStatus::Done);
        assert_eq!(loudest([AgentStatus::Done, AgentStatus::Error]), AgentStatus::Error);
        assert_eq!(loudest([]), AgentStatus::Idle);
        assert_eq!(status_label(AgentStatus::Unknown), "Idle");
        assert_eq!(relative_time(Some(0), 59_999), "now");
        assert_eq!(relative_time(Some(0), 3 * 3_600_000), "3h");
        assert_eq!(relative_time(Some(0), 50 * 3_600_000), "2d");
    }

    #[test]
    fn relative_time_next_change_matches_each_text_boundary() {
        assert_eq!(
            crate::clock::measure(0, || relative_time(None, 0)),
            (String::new(), None)
        );
        for &(now, expected_text, expected_next) in &[
            (0, "now", MINUTE_MS),
            (59_000, "now", MINUTE_MS),
            (59_999, "now", MINUTE_MS),
            (MINUTE_MS, "1m", 2 * MINUTE_MS),
            (59 * MINUTE_MS, "59m", HOUR_MS),
            (HOUR_MS, "1h", 2 * HOUR_MS),
            (23 * HOUR_MS, "23h", DAY_MS),
            (DAY_MS, "1d", 2 * DAY_MS),
        ] {
            let (words, next) = crate::clock::measure(now, || relative_time(Some(0), now));
            assert_eq!(words, expected_text, "at now={now}");
            assert_eq!(next, Some(expected_next), "at now={now}");
            assert_eq!(relative_time(Some(0), expected_next - 1), expected_text);
            assert_ne!(relative_time(Some(0), expected_next), expected_text);
        }
        let (words, next) = crate::clock::measure(90_000, || relative_time(Some(100_000), 90_000));
        assert_eq!((words.as_str(), next), ("now", Some(3 * MINUTE_MS)));
        assert_eq!(relative_time(Some(100_000), 3 * MINUTE_MS), "1m");
    }

    #[test]
    fn ages_in_the_same_unit_share_one_wake_and_advance_within_two_minutes() {
        let now_min = 60 * MINUTE_MS;
        for i in 0_i64..98 {
            let at = now_min - (i * 36_000 + i * 613 + 7);
            let (words, next) = crate::clock::measure(now_min, || relative_time(Some(at), now_min));
            assert_eq!(next, Some(now_min + MINUTE_MS), "minute row {i}");
            assert_ne!(relative_time(Some(at), now_min + MINUTE_MS), words);
        }

        let now_hour = 24 * HOUR_MS;
        for i in 1_i64..=23 {
            let at = now_hour - i * HOUR_MS - (i * 137_111) % HOUR_MS;
            let (words, next) = crate::clock::measure(now_hour, || relative_time(Some(at), now_hour));
            assert_eq!(next, Some(now_hour + HOUR_MS), "hour row {i}");
            assert_ne!(relative_time(Some(at), now_hour + HOUR_MS), words);
        }

        let now_day = 10 * DAY_MS;
        for i in 1_i64..=7 {
            let at = now_day - i * DAY_MS - (i * 11_111_111) % DAY_MS;
            let (words, next) = crate::clock::measure(now_day, || relative_time(Some(at), now_day));
            assert_eq!(next, Some(now_day + DAY_MS), "day row {i}");
            assert_ne!(relative_time(Some(at), now_day + DAY_MS), words);
        }

        for at in [0, 1, 15_000, 30_000, 59_999, MINUTE_MS] {
            let (words, next) = crate::clock::measure(at, || relative_time(Some(at), at));
            assert_eq!(words, "now");
            let next = next.unwrap();
            assert!(next > at && next - at <= 2 * MINUTE_MS, "at={at} next={next}");
            assert_eq!(next % MINUTE_MS, 0);
            assert_eq!(relative_time(Some(at), next), "1m");
        }
    }

    #[test]
    fn this_computer_shows_a_computer_even_when_probed_as_cloud_or_server() {
        const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
        const REMOTE: &str = "00000000-0000-4000-8000-000000000002";
        let mut state = crate::watch::empty_state("");
        state.local_environment_id = Some(LOCAL.into());
        for probed in [
            None,
            Some(EnvironmentInfoKind::Cloud),
            Some(EnvironmentInfoKind::Server),
            Some(EnvironmentInfoKind::Desktop),
        ] {
            state.local_kind = probed;
            assert_eq!(machine_kind(&state, LOCAL), EnvironmentInfoKind::Desktop);
        }
        for specific in [
            EnvironmentInfoKind::Laptop,
            EnvironmentInfoKind::MacMini,
            EnvironmentInfoKind::MacStudio,
            EnvironmentInfoKind::Linux,
        ] {
            state.local_kind = Some(specific);
            assert_eq!(machine_kind(&state, LOCAL), specific);
        }
        let remote: EnvironmentInfo = serde_json::from_value(serde_json::json!({
            "environmentId": REMOTE,
            "name": "devbox",
            "status": "connected",
            "kind": "cloud",
            "target": { "type": "ssh", "destination": "devbox" }
        }))
        .unwrap();
        state.environments.push(remote);
        assert_eq!(machine_kind(&state, REMOTE), EnvironmentInfoKind::Cloud);
    }

    #[test]
    fn hidden_terminal_note_says_connecting_until_hc_has_a_note() {
        const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
        const REMOTE: &str = "00000000-0000-4000-8000-000000000002";
        let env_with = |status: &str, here: serde_json::Value| -> EnvironmentInfo {
            let mut value = serde_json::json!({
                "environmentId": REMOTE,
                "name": "mac-mini",
                "status": status,
                "target": { "type": "ssh", "destination": "mac-mini" },
            });
            if !here.is_null() {
                value["here"] = here;
            }
            serde_json::from_value(value).unwrap()
        };
        let session_with = |runtime: &str, terminal_env: Option<&str>| -> SessionInfo {
            let mut terminal = serde_json::json!({ "runtime": runtime, "target": { "address": "t4" } });
            if let Some(id) = terminal_env {
                terminal["environmentId"] = id.into();
            }
            serde_json::from_value(serde_json::json!({
                "sessionId": "ses_000000000004FixtureFixture",
                "environmentId": REMOTE,
                "projectId": "prj_000000000002FixtureFixture",
                "parentSessionId": null,
                "title": "Plan the release",
                "agent": "coordinator",
                "harness": "pi",
                "provider": null,
                "model": null,
                "runtime": runtime,
                "directory": "/work",
                "terminal": terminal,
                "to": [],
                "task": null,
                "execution": null,
                "state": "running",
                "createdAt": 1,
                "activeAt": 1,
            }))
            .unwrap()
        };
        let mut state = crate::watch::empty_state("");
        state.local_environment_id = Some(LOCAL.into());
        let remote_hc = session_with("hc", Some(REMOTE));

        for here in [
            serde_json::json!([{ "runtime": "hc", "visible": false }]),
            serde_json::json!([{
                "runtime": "hc",
                "visible": false,
                "as": "mac-mini",
                "note": "hc here reaches mac-mini as mac-mini: connecting"
            }]),
        ] {
            state.environments = vec![env_with("connected", here)];
            assert_eq!(
                hidden_terminal_note(&state, &remote_hc).as_deref(),
                Some("Connecting to mac-mini…")
            );
        }

        for here in [
            serde_json::Value::Null,
            serde_json::json!([]),
            serde_json::json!([{ "runtime": "herdr", "visible": false }]),
            serde_json::json!([{ "runtime": "hc", "visible": true, "as": "mini-hc" }]),
        ] {
            state.environments = vec![env_with("connected", here)];
            assert_eq!(hidden_terminal_note(&state, &remote_hc), None);
        }

        for reason in [
            "mac-mini is not a machine of this herdr-core",
            "hc here reaches mac-mini as mac-mini: connecting (ssh handshake failed)",
        ] {
            state.environments = vec![env_with(
                "connected",
                serde_json::json!([{ "runtime": "hc", "visible": false, "note": reason }]),
            )];
            assert_eq!(hidden_terminal_note(&state, &remote_hc).as_deref(), Some(reason));
        }

        state.environments = vec![env_with(
            "connected",
            serde_json::json!([{ "runtime": "hc", "visible": false }]),
        )];
        assert_eq!(hidden_terminal_note(&state, &session_with("herdr", Some(REMOTE))), None);
        assert_eq!(hidden_terminal_note(&state, &session_with("hc", None)), None);

        state.environments = vec![env_with("unreachable", serde_json::Value::Null)];
        assert_eq!(
            hidden_terminal_note(&state, &remote_hc).as_deref(),
            Some("mac-mini cannot be reached")
        );
    }
}
