//! automations.ts: when an automation runs, what it sends and how it went, in words.

use jiff::Timestamp;
use serde::Serialize;
use vibest_api::types::{
    AutomationActor, AutomationInfo, AutomationOutcome, AutomationRunSession, AutomationStatus, AutomationStoredAction,
    AutomationTarget, AutomationTrigger, SessionInfo, SessionState,
};

use crate::attention::attention_target;
use crate::cron_text::{capitalized, cron_text};
use crate::groups::ProjectGroup;
use crate::model::{Session, Watched, environment_down, local_time, millis, relative_time};
use crate::watch::List;

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
const DAY_MS: i64 = 24 * HOUR_MS;

fn at(value: Option<&impl Serialize>) -> Option<i64> {
    value.map(|value| millis(value) as i64)
}

/// `5 minutes` for `5m`.
pub fn duration_text(every: &str) -> String {
    let every = every.trim();
    let end = every
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(every.len());
    let (count, unit) = every.split_at(end);
    let unit = match unit.trim().to_lowercase().as_str() {
        "ms" => "millisecond",
        "s" => "second",
        "m" => "minute",
        "h" => "hour",
        "d" => "day",
        _ => return every.into(),
    };
    counted(count, unit)
}

fn counted(count: &str, noun: &str) -> String {
    format!("{count} {noun}{}", if count == "1" { "" } else { "s" })
}

fn cron_label(cron: &str) -> String {
    let Some(text) = cron_text(cron) else {
        return format!("Cron {cron}");
    };
    // Only times, so it runs every day.
    let times = text.strip_prefix("At ").is_some_and(|times| {
        times
            .split([' ', ','])
            .all(|word| word == "and" || !word.contains(|c: char| !c.is_ascii_digit() && c != ':'))
    });
    if times { format!("{text}, every day") } else { text }
}

/// The time of a one-time trigger that names its offset; None for one in the time zone of the automation.
fn moment(at: &str) -> Option<Timestamp> {
    at.parse().ok()
}

pub fn trigger_label(trigger: &AutomationTrigger) -> String {
    match trigger {
        AutomationTrigger::Every(trigger) => format!("Every {}", duration_text(&trigger.every)),
        AutomationTrigger::Cron(trigger) => cron_label(&trigger.cron),
        AutomationTrigger::At(trigger) => match moment(&trigger.at) {
            Some(at) => format!("Once, {}", local_time(at)),
            None => format!("Once, {}", trigger.at.replacen('T', " ", 1)),
        },
        AutomationTrigger::Event(trigger) => format!("On {} {}", trigger.server, trigger.event),
    }
}

pub fn trigger_with_zone(automation: &AutomationInfo) -> String {
    let label = trigger_label(&automation.trigger);
    match &automation.trigger {
        AutomationTrigger::At(trigger) if moment(&trigger.at).is_some() => label,
        _ => format!("{label} · {}", automation.time_zone),
    }
}

fn section_of(automation: &AutomationInfo, now: i64, target_archived: impl FnOnce() -> bool) -> &'static str {
    match automation.status {
        _ if is_over(automation, now) => "Finished",
        _ if target_archived() => "Target archived",
        AutomationStatus::Active => "Active",
        AutomationStatus::Paused => "Paused",
        AutomationStatus::Done => "Finished",
    }
}

pub fn status_text(automation: &AutomationInfo, now: i64, target_archived: bool) -> &'static str {
    section_of(automation, now, || target_archived)
}

pub fn ago(at: i64, now: i64) -> String {
    match relative_time(Some(at), now) {
        text if text == "now" => text,
        text => format!("{text} ago"),
    }
}

/// When it is due: a failed run is tried again before the next one.
fn due(automation: &AutomationInfo) -> Option<i64> {
    at(automation.retry_at.as_ref()).or_else(|| at(automation.next_due_at.as_ref()))
}

/// What lies ahead: hours with their minutes, days with their hours.
fn time_left(at: i64, now: i64) -> String {
    let remaining = at.saturating_sub(now);
    let (unit, major_per_unit, major_suffix, minor_suffix) = match remaining {
        ..MINUTE_MS => {
            crate::clock::note_change(Some(at));
            return "<1m".into();
        }
        MINUTE_MS..DAY_MS => (MINUTE_MS, 60, 'h', 'm'),
        _ => (HOUR_MS, 24, 'd', 'h'),
    };
    let units = remaining / unit;
    crate::clock::note_change_minute(now.checked_add(remaining % unit + 1));
    [
        (units / major_per_unit, major_suffix),
        (units % major_per_unit, minor_suffix),
    ]
    .into_iter()
    .filter(|(count, _)| *count > 0)
    .map(|(count, suffix)| format!("{count}{suffix}"))
    .collect::<Vec<_>>()
    .join(" ")
}

pub fn next_run(automation: &AutomationInfo, now: i64) -> String {
    match due(automation).filter(|_| automation.status == AutomationStatus::Active) {
        None => "—".into(),
        Some(at) if at <= now => "now".into(),
        Some(at) => format!("in {}", time_left(at, now)),
    }
}

/// The time after which it no longer runs.
pub fn ends(automation: &AutomationInfo) -> Option<String> {
    let at = Timestamp::from_millisecond(at(automation.expires_at.as_ref())?).ok()?;
    Some(local_time(at))
}

/// Done, or a one-time automation whose time passed while it was paused.
fn is_over(automation: &AutomationInfo, now: i64) -> bool {
    match automation.status {
        AutomationStatus::Active => false,
        AutomationStatus::Paused => {
            if !matches!(automation.trigger, AutomationTrigger::At(_)) {
                return false;
            }
            let due = at(automation.next_due_at.as_ref()).unwrap_or(0);
            if due > now {
                crate::clock::note_change(Some(due));
                false
            } else {
                true
            }
        }
        AutomationStatus::Done => true,
    }
}

/// An automation and the environment it is in.
pub type PlacedAutomation<'a> = (&'a str, &'a AutomationInfo);

#[derive(Clone, Debug, PartialEq)]
pub struct AutomationSection<'a> {
    pub title: &'static str,
    /// How many are shown before a click shows the rest; None shows all.
    pub shown: Option<usize>,
    pub items: Vec<PlacedAutomation<'a>>,
}

pub fn automation_sections<'a>(
    automations: impl IntoIterator<Item = PlacedAutomation<'a>>,
    now: i64,
    target_archived: impl Fn(&PlacedAutomation<'a>) -> bool,
) -> Vec<AutomationSection<'a>> {
    let (mut active, mut archived, mut paused, mut over) = (vec![], vec![], vec![], vec![]);
    for item in automations {
        match section_of(item.1, now, || target_archived(&item)) {
            "Active" => active.push(item),
            "Target archived" => archived.push(item),
            "Paused" => paused.push(item),
            _ => over.push(item),
        }
    }
    let updated = |each: &AutomationInfo| millis(&each.updated_at) as i64;
    let latest = |each: &AutomationInfo| at(each.last_run_at.as_ref()).unwrap_or_else(|| updated(each));
    active.sort_by_key(|(_, each)| due(each).unwrap_or(i64::MAX));
    archived.sort_by_key(|(_, each)| std::cmp::Reverse(latest(each)));
    paused.sort_by_key(|(_, each)| std::cmp::Reverse(updated(each)));
    over.sort_by_key(|(_, each)| std::cmp::Reverse(latest(each)));
    [
        ("Active", None, active),
        ("Target archived", None, archived),
        ("Paused", Some(5), paused),
        ("Finished", Some(0), over),
    ]
    .into_iter()
    .filter(|(_, _, items)| !items.is_empty())
    .map(|(title, shown, items)| AutomationSection { title, shown, items })
    .collect()
}

pub fn active_automation_count<'a>(
    automations: impl IntoIterator<Item = PlacedAutomation<'a>>,
    now: i64,
    target_archived: impl Fn(&PlacedAutomation<'a>) -> bool,
) -> usize {
    automations
        .into_iter()
        .filter(|item| section_of(item.1, now, || target_archived(item)) == "Active")
        .count()
}

/// A failure matters until the automation is over.
pub fn has_failed(automation: &AutomationInfo, now: i64) -> bool {
    automation.last_outcome == Some(AutomationOutcome::Failed) && !is_over(automation, now)
}

pub fn automation_now(automation: &AutomationInfo, now: i64, target_archived: bool) -> String {
    if has_failed(automation, now) {
        return "Last run failed".into();
    }
    if section_of(automation, now, || target_archived) == "Active" {
        return match automation.trigger {
            AutomationTrigger::Event(_) => "Waiting for the event".into(),
            _ => format!("Next run {}", next_run(automation, now)),
        };
    }
    match at(automation.last_run_at.as_ref()) {
        None => "Never ran".into(),
        Some(at) => format!("Ran {}", ago(at, now)),
    }
}

pub fn last_run_text(automation: &AutomationInfo, now: i64) -> String {
    let Some(at) = at(automation.last_run_at.as_ref()) else {
        return "Hasn't run yet".into();
    };
    let when = ago(at, now);
    match automation.last_outcome {
        None | Some(AutomationOutcome::Fired) => format!("Ran {when}"),
        Some(AutomationOutcome::Late) => format!("Ran {when} · late"),
        Some(AutomationOutcome::Skipped) => format!("{when} · skipped"),
        Some(AutomationOutcome::Disabled) => format!("{when} · disabled"),
        Some(AutomationOutcome::Failed) => format!("{when} · failed"),
        Some(AutomationOutcome::Expired) => format!("{when} · expired"),
    }
}

pub fn run_counts(automation: &AutomationInfo) -> String {
    let successful = counted(&automation.run_count.to_string(), "successful run");
    match automation.failures {
        0 => successful,
        failures => format!("{successful} · {} in a row", counted(&failures.to_string(), "failure")),
    }
}

pub const ARCHIVED_AGENT: &str = "an archived agent";
pub const ANOTHER_AGENT: &str = "another agent";
pub const ARCHIVED_OUTPUT: &str = "The agent it sends to was archived.";

/// Which buttons the automation page offers, matching `automation_sections` for finished one-time automations.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationActions {
    pub pause: bool,
    pub resume: bool,
    pub run_now: bool,
    pub remove: bool,
}

pub fn automation_actions(automation: &AutomationInfo, now: i64, target_archived: bool) -> AutomationActions {
    let section = section_of(automation, now, || target_archived);
    AutomationActions {
        pause: section == "Active",
        resume: section == "Paused",
        run_now: matches!(section, "Active" | "Paused"),
        remove: true,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrefixMatch<'a, T> {
    One(&'a T),
    None,
    Ambiguous,
}

/// Matches a full session id or unique prefix among `sessions` on `environment_id`.
pub fn match_session<'a>(
    sessions: impl IntoIterator<Item = &'a Session>,
    environment_id: &str,
    selector: &str,
) -> PrefixMatch<'a, Session> {
    let mut matched: Option<&'a Session> = None;
    let mut ambiguous = false;
    for session in sessions {
        if session.environment_id() != environment_id {
            continue;
        }
        if session.id() == selector {
            return PrefixMatch::One(session);
        }
        if !session.id().starts_with(selector) {
            continue;
        }
        match matched {
            None => matched = Some(session),
            Some(first) if first.id() != session.id() => ambiguous = true,
            Some(_) => {}
        }
    }
    if ambiguous {
        PrefixMatch::Ambiguous
    } else {
        matched.map_or(PrefixMatch::None, PrefixMatch::One)
    }
}

/// What the client knows about a session an automation names.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ResolvedSession {
    pub id: Option<String>,
    pub name: Option<String>,
    pub is_archived: bool,
}

impl ResolvedSession {
    pub fn label(&self) -> &str {
        self.name.as_deref().unwrap_or(if self.is_archived {
            ARCHIVED_AGENT
        } else {
            ANOTHER_AGENT
        })
    }
}

fn title_for(title: &str, session_id: &str) -> String {
    match title == session_id {
        true => "Untitled session".into(),
        false => title.into(),
    }
}

fn session_title(session: &Session) -> String {
    title_for(&session.session.title, session.id())
}

fn lists_known_complete(state: &Watched, environment_id: &str) -> bool {
    let loaded = |list| matches!(state.lists.get(&(environment_id.to_string(), list)), Some(Ok(())));
    loaded(List::Sessions) && loaded(List::Earlier) && environment_down(state, environment_id).is_none()
}

pub fn resolved_session(session: &SessionInfo) -> ResolvedSession {
    ResolvedSession {
        id: Some(session.session_id.to_string()),
        name: Some(title_for(&session.title, session.session_id.as_str())),
        is_archived: session.state == SessionState::Archived,
    }
}

/// Resolves a session id or unique prefix across all live and earlier sessions on `environment_id`.
pub fn resolve_session(state: &Watched, environment_id: &str, selector: &str) -> ResolvedSession {
    let all = state.sessions.iter().chain(state.earlier.values().map(AsRef::as_ref));
    match match_session(all, environment_id, selector) {
        PrefixMatch::One(session) => resolved_session(&session.session),
        PrefixMatch::Ambiguous => ResolvedSession::default(),
        PrefixMatch::None => ResolvedSession {
            id: None,
            name: None,
            is_archived: lists_known_complete(state, environment_id),
        },
    }
}

/// The session id this automation sends to: its send target, lasting agent session, or creator.
pub fn automation_target_id(automation: &AutomationInfo) -> Option<&str> {
    match (&automation.target, &automation.actor) {
        (Some(AutomationTarget::Send(send)), _) => Some(send.session_id.as_str()),
        (Some(AutomationTarget::Run(_)), _) if automation.agent_session_id.is_some() => {
            automation.agent_session_id.as_ref().map(|id| id.as_str())
        }
        (_, AutomationActor::Session(actor)) => Some(actor.session_id.as_str()),
        _ => None,
    }
}

/// The creator, send recipient, and effective target session of an automation, resolved once.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AutomationSessions {
    pub creator: Option<ResolvedSession>,
    pub recipient: Option<ResolvedSession>,
}

impl AutomationSessions {
    /// The session this automation depends on: its send target when set, otherwise its creator.
    pub fn target(&self) -> Option<&ResolvedSession> {
        self.recipient.as_ref().or(self.creator.as_ref())
    }

    pub fn target_archived(&self) -> bool {
        self.target().is_some_and(|resolved| resolved.is_archived)
    }

    pub fn open<'a>(
        &self,
        automation: &AutomationInfo,
        environment_id: &'a str,
        group: Option<&'a ProjectGroup>,
    ) -> Option<&'a Session> {
        let session_id = self.target()?.id.as_deref()?;
        attention_target(group?, environment_id, &automation.project_id, Some(session_id)).session
    }
}

pub fn resolve_automation_sessions(
    automation: &AutomationInfo,
    mut resolve: impl FnMut(&str) -> ResolvedSession,
) -> AutomationSessions {
    let creator_id = match &automation.actor {
        AutomationActor::Session(actor) => Some(actor.session_id.as_str()),
        _ => None,
    };
    let creator = creator_id.map(&mut resolve);
    let recipient_id = match &automation.target {
        Some(AutomationTarget::Send(send)) => Some(send.session_id.as_str()),
        Some(AutomationTarget::Run(_)) => automation.agent_session_id.as_ref().map(|id| id.as_str()),
        None => None,
    };
    let recipient = recipient_id.map(|id| {
        if creator_id == Some(id) {
            creator.clone().unwrap_or_else(|| resolve(id))
        } else {
            resolve(id)
        }
    });
    let own_archived = matches!(automation.target, Some(AutomationTarget::Run(_)))
        && recipient.as_ref().is_some_and(|r| r.is_archived);
    AutomationSessions {
        creator,
        recipient: if own_archived { None } else { recipient },
    }
}

/// The session that created an automation.
#[derive(Clone, Debug, PartialEq)]
pub struct Creator<'a> {
    pub name: String,
    /// None when it cannot be opened.
    pub opens: Option<&'a Session>,
}

/// None for an automation that a person created.
pub fn creator_of<'a>(
    automation: &AutomationInfo,
    environment_id: &'a str,
    group: Option<&'a ProjectGroup>,
    resolved: Option<&ResolvedSession>,
) -> Option<Creator<'a>> {
    let AutomationActor::Session(actor) = &automation.actor else {
        return None;
    };
    let session_id = actor.session_id.as_str();
    let live = group.filter(|_| resolved.is_none()).and_then(|group| {
        match match_session(group.listed(), environment_id, session_id) {
            PrefixMatch::One(known) => Some(known),
            _ => None,
        }
    });
    let known = resolved
        .and_then(|r| r.name.clone())
        .or_else(|| live.map(session_title))
        .or_else(|| {
            actor
                .title
                .as_deref()
                .filter(|title| !title.is_empty() && *title != session_id)
                .map(str::to_owned)
        });
    let is_archived = resolved.is_some_and(|r| r.is_archived);
    let open_id = resolved
        .and_then(|r| r.id.as_deref())
        .or_else(|| live.map(Session::id))
        .unwrap_or(session_id);
    Some(Creator {
        name: known.unwrap_or_else(|| if is_archived { ARCHIVED_AGENT } else { ANOTHER_AGENT }.into()),
        opens: group
            .and_then(|group| attention_target(group, environment_id, &automation.project_id, Some(open_id)).session),
    })
}

fn is_session_token(word: &str) -> bool {
    word.strip_prefix("ses_")
        .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric()))
}

fn is_archived_line(line: &str) -> bool {
    let bare = line.strip_prefix("Paused: ").unwrap_or(line);
    if let Some(id) = bare
        .strip_suffix(" was archived; run a new session")
        .or_else(|| bare.strip_suffix(" was archived"))
    {
        return is_session_token(id);
    }
    bare.strip_prefix("The session that created this automation (")
        .and_then(|rest| rest.strip_suffix(") no longer exists; an agent target starts each run as its child"))
        .is_some_and(is_session_token)
}

fn receipt_label(line: &str) -> Option<&'static str> {
    if let Some(id) = line.strip_prefix("Sent prompt to ") {
        return is_session_token(id).then_some("Sent");
    }
    line.strip_prefix("Ran agent session ")
        .and_then(|id| is_session_token(id).then_some("Started an agent"))
}

/// What the last run said; None when that only repeats which session the prompt went to.
pub fn output_of(automation: &AutomationInfo) -> Option<String> {
    let output = automation.last_output.as_deref().filter(|words| !words.is_empty())?;
    let (first, rest) = output.split_once('\n').unwrap_or((output, ""));
    let sent_to = match (&automation.action, &automation.target, &automation.actor) {
        (AutomationStoredAction::StoredActionCode(_), _, _) => None,
        (_, Some(AutomationTarget::Send(send)), _) => Some(send.session_id.as_str()),
        (_, None, AutomationActor::Session(actor)) => Some(actor.session_id.as_str()),
        _ => None,
    };
    if rest.is_empty()
        && let Some(receipt) = first.strip_prefix("Sent prompt to ")
        && sent_to.is_some_and(|id| receipt == id || receipt.starts_with(id))
    {
        return None;
    }
    if is_archived_line(first) {
        return Some(if rest.is_empty() {
            ARCHIVED_OUTPUT.into()
        } else {
            format!("{ARCHIVED_OUTPUT}\n{rest}")
        });
    }
    if let Some(label) = receipt_label(first) {
        return Some(if rest.is_empty() { label.into() } else { rest.into() });
    }
    Some(output.into())
}

/// Where an automation sends its prompt; None when nothing is known of it. `recipient` is what is known of the session
/// it is set to send to, `creator` the name of the session that made it.
pub fn target_text(
    automation: &AutomationInfo,
    recipient: Option<&ResolvedSession>,
    creator: Option<&str>,
) -> Option<String> {
    if let Some(why) = &automation.invalid_target {
        return Some(format!("Can't send: {why}"));
    }
    let target = match &automation.target {
        Some(AutomationTarget::Run(run)) => Some(match run.session {
            Some(AutomationRunSession::Same) => format!("keeps one {} session", run.agent),
            _ => format!("starts a new {} session each time", run.agent),
        }),
        Some(AutomationTarget::Send(_)) => Some(format!(
            "sends to {}",
            recipient.map_or(ANOTHER_AGENT, ResolvedSession::label)
        )),
        None => creator.map(|name| format!("sends to {name}, the session that created it")),
    };
    if matches!(automation.action, AutomationStoredAction::StoredActionCode(_)) {
        return Some(match target {
            None => "Only when the code returns send, to the target the code names".into(),
            Some(target) => {
                format!("Only when the code returns send: {target}. The code may name another target.")
            }
        });
    }
    target.map(capitalized)
}

/// The text as a Markdown code block.
pub fn fenced(text: &str, language: &str) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest.max(2) + 1);
    format!("{fence}{language}\n{text}\n{fence}")
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test fixture JSON")]
mod tests {
    use serde_json::{Value, json};
    use vibest_api::types::AutomationInfo;

    use super::{resolve_automation_sessions, resolve_session};
    use crate::groups::project_groups;
    use crate::model::{Session, Watched};
    use crate::watch::{earlier_read, empty_state, projects_read, sessions_read, with_inventory};

    const HERE: &str = "00000000-0000-4000-8000-000000000001";
    const PROJECT: &str = "prj_000000000001FixtureFixture";
    const CREATOR: &str = "ses_000000000001FixtureFixture";
    const TARGET: &str = "ses_000000000002FixtureFixture";
    const ENDED: &str = "ses_000000000003FixtureFixture";

    fn session_json(id: &str, title: &str, state: &str) -> Value {
        json!({
            "sessionId": id, "environmentId": HERE, "projectId": PROJECT, "parentSessionId": null,
            "title": title, "agent": "general", "harness": "pi", "provider": null,
            "model": null, "runtime": "hc", "directory": "/work", "to": [], "task": null, "execution": null,
            "terminal": (state == "running").then(|| json!({ "runtime": "hc", "target": { "address": "t1" } })),
            "state": state, "needs": null, "createdAt": 1, "activeAt": 1,
        })
    }

    fn state_with_sessions() -> Watched {
        let mut state = empty_state("");
        with_inventory(&mut state, HERE, &[]);
        let project = json!({ "projectId": PROJECT, "directory": "/work", "archivedAt": null, "repositories": [] });
        projects_read(&mut state, HERE, &[serde_json::from_value(project).unwrap()], 0);
        let live = [
            serde_json::from_value(session_json(CREATOR, "Creator", "running")).unwrap(),
            serde_json::from_value(session_json(TARGET, "Target", "running")).unwrap(),
        ];
        sessions_read(&mut state, HERE, &live);
        for (index, session) in state.sessions.iter_mut().enumerate() {
            session.address = Some(format!("t{index}"));
        }
        let ended = [serde_json::from_value(session_json(ENDED, "Ended", "stopped")).unwrap()];
        earlier_read(&mut state, HERE, &ended);
        state
    }

    fn automation(actor: Value, target: Option<Value>) -> AutomationInfo {
        let mut value = json!({
            "automationId": "aut_000000000001FixtureFixture",
            "name": "Check",
            "projectId": PROJECT,
            "actor": actor,
            "trigger": { "type": "every", "every": "5m" },
            "timeZone": "UTC",
            "action": { "type": "prompt", "prompt": "Check." },
            "status": "active",
            "runCount": 0,
            "failures": 0,
            "createdAt": 1,
            "updatedAt": 1,
        });
        if let Some(target) = target {
            value["target"] = target;
        }
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn open_session_prefers_send_target_and_falls_back_to_creator() {
        let state = state_with_sessions();
        let groups = project_groups(&state);
        let open = |actor, target| {
            let item = automation(actor, target);
            resolve_automation_sessions(&item, |id| resolve_session(&state, HERE, id))
                .open(&item, HERE, Some(&groups[0]))
                .map(Session::id)
        };

        let by_session = json!({ "type": "session", "environmentId": HERE, "sessionId": CREATOR });
        let by_user = json!({ "type": "user" });
        let to_target = Some(json!({ "type": "send", "sessionId": TARGET }));
        let to_ended = Some(json!({ "type": "send", "sessionId": ENDED }));
        let to_run = Some(json!({ "type": "run", "agent": "general" }));

        assert_eq!(open(by_session.clone(), to_target.clone()), Some(TARGET));
        assert_eq!(open(by_user.clone(), to_target), Some(TARGET));
        assert_eq!(open(by_session.clone(), to_ended), None);
        assert_eq!(open(by_session.clone(), None), Some(CREATOR));
        assert_eq!(open(by_user, to_run.clone()), None);
        assert_eq!(open(by_session, to_run), Some(CREATOR));
    }

    #[test]
    fn sections_and_last_run_use_consistent_plain_words() {
        use super::{automation_sections, last_run_text, status_text};
        use vibest_api::types::{AutomationOutcome, AutomationStatus};

        let mut pending = automation(json!({ "type": "user" }), None);
        assert_eq!(last_run_text(&pending, 1000), "Hasn't run yet");

        pending.last_run_at = Some(serde_json::from_value(json!(1000)).unwrap());
        pending.last_outcome = Some(AutomationOutcome::Fired);
        assert_eq!(last_run_text(&pending, 1000), "Ran now");

        pending.last_outcome = Some(AutomationOutcome::Failed);
        assert_eq!(last_run_text(&pending, 1000), "now · failed");

        pending.status = AutomationStatus::Done;
        assert_eq!(status_text(&pending, 1000, false), "Finished");
        let sections = automation_sections([(HERE, &pending)], 1000, |_| false);
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].title, "Finished");
    }

    #[test]
    fn next_run_coalesces_to_full_minutes_and_keeps_exact_due_times() {
        use super::{HOUR_MS, MINUTE_MS, next_run};

        let due_at = 25 * HOUR_MS + 35 * MINUTE_MS + 23_456;
        let mut item = automation(json!({ "type": "user" }), None);
        item.next_due_at = Some(serde_json::from_value(json!(due_at)).unwrap());

        for &(now, expected_next) in &[
            (0, 36 * MINUTE_MS),
            (36 * MINUTE_MS, HOUR_MS + 36 * MINUTE_MS),
            (HOUR_MS + 36 * MINUTE_MS, HOUR_MS + 37 * MINUTE_MS),
            (due_at - 90_000, 25 * HOUR_MS + 35 * MINUTE_MS),
            (due_at - 30_000, due_at),
        ] {
            let (words, next) = crate::clock::measure(now, || next_run(&item, now));
            assert_eq!(next, Some(expected_next), "at now={now}");
            assert_ne!(next_run(&item, expected_next), words, "changes at {expected_next}");
        }
        assert_eq!(
            crate::clock::measure(due_at, || next_run(&item, due_at)),
            ("now".into(), None)
        );
        for offset in [1_000, 17_500, 59_999] {
            item.next_due_at = Some(serde_json::from_value(json!(15 * MINUTE_MS + offset)).unwrap());
            assert_eq!(
                crate::clock::measure(10 * MINUTE_MS, || next_run(&item, 10 * MINUTE_MS)).1,
                Some(11 * MINUTE_MS)
            );
        }
    }

    #[test]
    fn resolve_session_matches_unique_prefix_and_keeps_ambiguous_or_unloaded_unknown() {
        use super::{ANOTHER_AGENT, ARCHIVED_AGENT, ResolvedSession};
        use crate::watch::{List, read_ended};

        let mut state = state_with_sessions();
        read_ended(&mut state, HERE, List::Sessions, Ok(()));

        for (prefix, id, name) in [
            ("ses_000000000002", TARGET, "Target"),
            ("ses_000000000003", ENDED, "Ended"),
        ] {
            assert_eq!(
                resolve_session(&state, HERE, prefix),
                ResolvedSession {
                    id: Some(id.into()),
                    name: Some(name.into()),
                    is_archived: false,
                }
            );
        }
        let ambiguous = resolve_session(&state, HERE, "ses_00000000000");
        assert!(!ambiguous.is_archived);
        assert_eq!(ambiguous.label(), ANOTHER_AGENT);

        let groups = project_groups(&state);
        let item = automation(
            json!({ "type": "user" }),
            Some(json!({ "type": "send", "sessionId": "ses_000000000002" })),
        );
        assert_eq!(
            resolve_automation_sessions(&item, |id| resolve_session(&state, HERE, id))
                .open(&item, HERE, Some(&groups[0]))
                .map(Session::id),
            Some(TARGET)
        );

        let before_earlier = resolve_session(&state, HERE, "ses_000000000099");
        assert!(!before_earlier.is_archived);
        assert_eq!(before_earlier.label(), ANOTHER_AGENT);

        read_ended(&mut state, HERE, List::Earlier, Ok(()));
        let after_earlier = resolve_session(&state, HERE, "ses_000000000099");
        assert!(after_earlier.is_archived);
        assert_eq!(after_earlier.label(), ARCHIVED_AGENT);
    }

    #[test]
    fn archived_target_uses_target_archived_status_and_hides_pause_and_next_run() {
        use super::{automation_actions, automation_now, automation_sections, resolved_session, status_text};
        use vibest_api::types::SessionInfo;

        let archived: SessionInfo = serde_json::from_value(session_json(TARGET, "Target", "archived")).unwrap();
        let resolved = resolved_session(&archived);
        assert!(resolved.is_archived);
        assert_eq!(resolved.name.as_deref(), Some("Target"));

        let mut item = automation(
            json!({ "type": "user" }),
            Some(json!({ "type": "send", "sessionId": TARGET })),
        );
        item.next_due_at = Some(serde_json::from_value(json!(600_000)).unwrap());
        let sessions = resolve_automation_sessions(&item, |_| resolved.clone());
        assert!(sessions.target_archived());
        assert_eq!(status_text(&item, 0, true), "Target archived");

        let sections = automation_sections([(HERE, &item)], 0, |_| true);
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].title, "Target archived");

        let actions = automation_actions(&item, 0, true);
        assert!(!actions.pause && !actions.resume && !actions.run_now && actions.remove);
        assert_eq!(automation_now(&item, 0, true), "Never ran");

        let active_actions = automation_actions(&item, 0, false);
        assert!(active_actions.pause && !active_actions.resume && active_actions.run_now && active_actions.remove);
    }
}
