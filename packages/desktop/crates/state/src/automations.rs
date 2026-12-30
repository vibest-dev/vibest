//! automations.ts: when an automation runs, what it sends and how it went, in words.

use jiff::Timestamp;
use serde::Serialize;
use vibest_api::types::{
    AutomationActor, AutomationInfo, AutomationOutcome, AutomationStatus, AutomationStoredAction, AutomationTarget,
    AutomationTrigger,
};

use crate::attention::attention_target;
use crate::cron_text::{capitalized, cron_text};
use crate::groups::ProjectGroup;
use crate::model::{Session, local_time, millis, relative_time_with_next};

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;

fn earlier(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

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

pub fn status_text(status: AutomationStatus) -> &'static str {
    match status {
        AutomationStatus::Active => "Active",
        AutomationStatus::Paused => "Paused",
        AutomationStatus::Done => "Finished",
    }
}

pub fn ago_with_next(at: i64, now: i64) -> (String, Option<i64>) {
    let (text, next) = relative_time_with_next(Some(at), now);
    let words = if text == "now" { text } else { format!("{text} ago") };
    (words, next)
}

pub fn ago(at: i64, now: i64) -> String {
    ago_with_next(at, now).0
}

/// When it is due: a failed run is tried again before the next one.
fn due(automation: &AutomationInfo) -> Option<i64> {
    at(automation.retry_at.as_ref()).or_else(|| at(automation.next_due_at.as_ref()))
}

/// What lies ahead: hours with their minutes, days with their hours, and when that text changes next.
fn time_left_with_next(at: i64, now: i64) -> (String, Option<i64>) {
    let remaining = at.saturating_sub(now);
    let minutes = remaining / MINUTE_MS;
    if minutes < 1 {
        return ("<1m".into(), Some(at));
    }
    let hours = minutes / 60;
    let (parts, next) = match hours {
        0..24 => (
            [format!("{hours}h"), format!("{}m", minutes % 60)],
            minutes
                .checked_mul(MINUTE_MS)
                .and_then(|step| at.checked_sub(step))
                .and_then(|edge| edge.checked_add(1)),
        ),
        _ => (
            [format!("{}d", hours / 24), format!("{}h", hours % 24)],
            hours
                .checked_mul(HOUR_MS)
                .and_then(|step| at.checked_sub(step))
                .and_then(|edge| edge.checked_add(1)),
        ),
    };
    let parts: Vec<_> = parts.into_iter().filter(|part| !part.starts_with('0')).collect();
    (parts.join(" "), next)
}

pub fn next_run_with_next(automation: &AutomationInfo, now: i64) -> (String, Option<i64>) {
    match due(automation).filter(|_| automation.status == AutomationStatus::Active) {
        None => ("—".into(), None),
        Some(at) if at <= now => ("now".into(), None),
        Some(at) => {
            let (left, next) = time_left_with_next(at, now);
            (format!("in {left}"), next)
        }
    }
}

pub fn next_run(automation: &AutomationInfo, now: i64) -> String {
    next_run_with_next(automation, now).0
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
            matches!(automation.trigger, AutomationTrigger::At(_))
                && at(automation.next_due_at.as_ref()).unwrap_or(0) <= now
        }
        AutomationStatus::Done => true,
    }
}

/// When a paused one-time automation's due time passes and moves it to Finished.
fn over_at(automation: &AutomationInfo, now: i64) -> Option<i64> {
    if automation.status == AutomationStatus::Paused && matches!(automation.trigger, AutomationTrigger::At(_)) {
        at(automation.next_due_at.as_ref()).filter(|due| *due > now)
    } else {
        None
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

pub fn automation_sections_with_next<'a>(
    automations: impl IntoIterator<Item = PlacedAutomation<'a>>,
    now: i64,
) -> (Vec<AutomationSection<'a>>, Option<i64>) {
    let mut next = None;
    let (mut over, open): (Vec<_>, Vec<_>) = automations
        .into_iter()
        .inspect(|(_, each)| next = earlier(next, over_at(each, now)))
        .partition(|(_, each)| is_over(each, now));
    let (mut active, mut paused): (Vec<_>, Vec<_>) = open
        .into_iter()
        .partition(|(_, each)| each.status == AutomationStatus::Active);
    let updated = |each: &AutomationInfo| millis(&each.updated_at) as i64;
    active.sort_by_key(|(_, each)| due(each).unwrap_or(i64::MAX));
    paused.sort_by_key(|(_, each)| std::cmp::Reverse(updated(each)));
    over.sort_by_key(|(_, each)| std::cmp::Reverse(at(each.last_run_at.as_ref()).unwrap_or_else(|| updated(each))));
    let sections = [
        ("Active", None, active),
        ("Paused", Some(5), paused),
        ("Finished", Some(0), over),
    ]
    .into_iter()
    .filter(|(_, _, items)| !items.is_empty())
    .map(|(title, shown, items)| AutomationSection { title, shown, items })
    .collect();
    (sections, next)
}

pub fn automation_sections<'a>(
    automations: impl IntoIterator<Item = PlacedAutomation<'a>>,
    now: i64,
) -> Vec<AutomationSection<'a>> {
    automation_sections_with_next(automations, now).0
}

/// A failure matters until the automation is over.
pub fn has_failed(automation: &AutomationInfo, now: i64) -> bool {
    automation.last_outcome == Some(AutomationOutcome::Failed) && !is_over(automation, now)
}

pub fn automation_now_with_next(automation: &AutomationInfo, now: i64) -> (String, Option<i64>) {
    let expiry = over_at(automation, now);
    if has_failed(automation, now) {
        return ("Last run failed".into(), expiry);
    }
    if automation.status == AutomationStatus::Active {
        return match automation.trigger {
            AutomationTrigger::Event(_) => ("Waiting for the event".into(), None),
            _ => {
                let (words, next) = next_run_with_next(automation, now);
                (format!("Next run {words}"), next)
            }
        };
    }
    match at(automation.last_run_at.as_ref()) {
        None => ("Never ran".into(), expiry),
        Some(at) => {
            let (words, next) = ago_with_next(at, now);
            (format!("Ran {words}"), earlier(next, expiry))
        }
    }
}

pub fn automation_now(automation: &AutomationInfo, now: i64) -> String {
    automation_now_with_next(automation, now).0
}

pub fn last_run_text_with_next(automation: &AutomationInfo, now: i64) -> (String, Option<i64>) {
    let Some(at) = at(automation.last_run_at.as_ref()) else {
        return ("Hasn't run yet".into(), None);
    };
    let (when, next) = ago_with_next(at, now);
    let words = match automation.last_outcome {
        None | Some(AutomationOutcome::Fired) => format!("Ran {when}"),
        Some(AutomationOutcome::Late) => format!("Ran {when} · late"),
        Some(AutomationOutcome::Skipped) => format!("{when} · skipped"),
        Some(AutomationOutcome::Disabled) => format!("{when} · disabled"),
        Some(AutomationOutcome::Failed) => format!("{when} · failed"),
        Some(AutomationOutcome::Expired) => format!("{when} · expired"),
    };
    (words, next)
}

pub fn last_run_text(automation: &AutomationInfo, now: i64) -> String {
    last_run_text_with_next(automation, now).0
}

pub fn run_counts(automation: &AutomationInfo) -> String {
    let successful = counted(&automation.run_count.to_string(), "successful run");
    match automation.failures {
        0 => successful,
        failures => format!("{successful} · {} in a row", counted(&failures.to_string(), "failure")),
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
) -> Option<Creator<'a>> {
    let AutomationActor::Session(actor) = &automation.actor else {
        return None;
    };
    let session_id = actor.session_id.as_str();
    let known = group.and_then(|group| session_name(group, environment_id, session_id));
    Some(Creator {
        name: known.unwrap_or_else(|| session_id.into()),
        opens: group.and_then(|group| {
            attention_target(group, environment_id, &automation.project_id, Some(session_id)).session
        }),
    })
}

/// The session that "Open session" opens: the send target when set, otherwise the creator session.
pub fn session_to_open<'a>(
    automation: &AutomationInfo,
    environment_id: &'a str,
    group: Option<&'a ProjectGroup>,
) -> Option<&'a Session> {
    let session_id = match (&automation.target, &automation.actor) {
        (Some(AutomationTarget::Send(send)), _) => send.session_id.as_str(),
        (_, AutomationActor::Session(actor)) => actor.session_id.as_str(),
        _ => return None,
    };
    attention_target(group?, environment_id, &automation.project_id, Some(session_id)).session
}

/// Also of one that has ended.
fn session_name(group: &ProjectGroup, environment_id: &str, session_id: &str) -> Option<String> {
    let known = group.listed().find(|s| s.is(environment_id, session_id))?;
    Some(match known.session.title == known.id() {
        true => "Untitled session".into(),
        false => known.session.title.clone(),
    })
}

/// The name of the session that an automation is set to send to; None when it is set to none or that one is not known.
pub fn recipient_of(automation: &AutomationInfo, environment_id: &str, group: Option<&ProjectGroup>) -> Option<String> {
    let Some(AutomationTarget::Send(send)) = &automation.target else {
        return None;
    };
    session_name(group?, environment_id, send.session_id.as_str())
}

/// What the last run said; None when that only repeats which session the prompt went to.
pub fn output_of(automation: &AutomationInfo) -> Option<&str> {
    let output = automation.last_output.as_deref().filter(|words| !words.is_empty())?;
    let sent_to = match (&automation.action, &automation.target, &automation.actor) {
        (AutomationStoredAction::StoredActionCode(_), _, _) => None,
        (_, Some(AutomationTarget::Send(send)), _) => Some(send.session_id.as_str()),
        (_, None, AutomationActor::Session(actor)) => Some(actor.session_id.as_str()),
        _ => None,
    };
    let receipt = output.strip_prefix("Sent prompt to ");
    (receipt.is_none() || receipt != sent_to).then_some(output)
}

/// Where an automation sends its prompt; None when nothing is known of it. `recipient` is the name of the session it is
/// set to send to, `creator` that of the session that made it.
pub fn target_text(automation: &AutomationInfo, recipient: Option<&str>, creator: Option<&str>) -> Option<String> {
    if let Some(why) = &automation.invalid_target {
        return Some(format!("Can't send: {why}"));
    }
    let target = match &automation.target {
        Some(AutomationTarget::Run(run)) => Some(format!("starts a new {} session each time", run.agent)),
        Some(AutomationTarget::Send(send)) => Some(match recipient {
            Some(name) => format!("sends to {name}"),
            None => format!("sends to session {}", send.session_id),
        }),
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

    use super::session_to_open;
    use crate::groups::project_groups;
    use crate::model::Session;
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
        let groups = project_groups(&state);
        let group = Some(&groups[0]);

        let by_session = json!({ "type": "session", "environmentId": HERE, "sessionId": CREATOR });
        let by_user = json!({ "type": "user" });
        let to_target = Some(json!({ "type": "send", "sessionId": TARGET }));
        let to_ended = Some(json!({ "type": "send", "sessionId": ENDED }));
        let to_run = Some(json!({ "type": "run", "agent": "general" }));

        assert_eq!(
            session_to_open(&automation(by_session.clone(), to_target.clone()), HERE, group).map(Session::id),
            Some(TARGET)
        );
        assert_eq!(
            session_to_open(&automation(by_user.clone(), to_target), HERE, group).map(Session::id),
            Some(TARGET)
        );
        assert_eq!(
            session_to_open(&automation(by_session.clone(), to_ended), HERE, group).map(Session::id),
            None
        );
        assert_eq!(
            session_to_open(&automation(by_session.clone(), None), HERE, group).map(Session::id),
            Some(CREATOR)
        );
        assert_eq!(
            session_to_open(&automation(by_user, to_run.clone()), HERE, group).map(Session::id),
            None
        );
        assert_eq!(
            session_to_open(&automation(by_session, to_run), HERE, group).map(Session::id),
            Some(CREATOR)
        );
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
        assert_eq!(status_text(pending.status), "Finished");
        let sections = automation_sections([(HERE, &pending)], 1000);
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].title, "Finished");
    }

    #[test]
    fn next_run_with_next_matches_countdown_transitions() {
        use super::{HOUR_MS, next_run, next_run_with_next};

        let due_at = 25 * HOUR_MS;
        let mut item = automation(json!({ "type": "user" }), None);
        item.next_due_at = Some(serde_json::from_value(json!(due_at)).unwrap());

        for &now in &[0, 1, HOUR_MS + 1, due_at - 90_000, due_at - 30_000] {
            let (words, next) = next_run_with_next(&item, now);
            let next = next.expect("active future run has a next change");
            assert!(next > now, "next={next} must follow now={now}");
            assert_eq!(next_run(&item, next - 1), words, "unchanged just before {next}");
            assert_ne!(next_run(&item, next), words, "changes at {next}");
        }
        assert_eq!(next_run_with_next(&item, due_at), ("now".into(), None));
    }
}
