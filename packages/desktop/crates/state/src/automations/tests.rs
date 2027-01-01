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
