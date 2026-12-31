use serde_json::{Value, json};
use vibest_api::types::AutomationInfo;
use vibest_state::automations::{
    automation_target_id, resolve_automation_sessions, resolve_session, resolved_session, target_text,
};
use vibest_state::groups::project_groups;
use vibest_state::model::{Session, Watched};
use vibest_state::watch::{List, empty_state, projects_read, read_ended, sessions_read, with_inventory};

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const PROJECT: &str = "prj_000000000001FixtureFixture";
const CREATOR: &str = "ses_000000000001FixtureFixture";
const OWN: &str = "ses_000000000002FixtureFixture";

fn session_json(id: &str, title: &str, state: &str) -> Value {
    json!({
        "sessionId": id, "environmentId": HERE, "projectId": PROJECT, "parentSessionId": null,
        "title": title, "agent": "general", "harness": "pi", "provider": null,
        "model": null, "runtime": "hc", "directory": "/work", "to": [], "task": null, "execution": null,
        "terminal": (state == "running").then(|| json!({ "runtime": "hc", "target": { "address": "t1" } })),
        "state": state, "needs": null, "createdAt": 1, "activeAt": 1,
    })
}

fn state_with(live_ids: &[(&str, &str)]) -> Watched {
    let mut state = empty_state("");
    with_inventory(&mut state, HERE, &[]);
    let project = json!({ "projectId": PROJECT, "directory": "/work", "archivedAt": null, "repositories": [] });
    projects_read(&mut state, HERE, &[serde_json::from_value(project).unwrap()], 0);
    let live: Vec<_> = live_ids
        .iter()
        .map(|(id, title)| serde_json::from_value(session_json(id, title, "running")).unwrap())
        .collect();
    sessions_read(&mut state, HERE, &live);
    for (index, session) in state.sessions.iter_mut().enumerate() {
        session.address = Some(format!("t{index}"));
    }
    read_ended(&mut state, HERE, List::Sessions, Ok(()));
    read_ended(&mut state, HERE, List::Earlier, Ok(()));
    state
}

fn same_automation(agent_session_id: Option<&str>) -> AutomationInfo {
    let mut value = json!({
        "automationId": "aut_000000000001FixtureFixture",
        "name": "Nightly",
        "projectId": PROJECT,
        "actor": { "type": "session", "environmentId": HERE, "sessionId": CREATOR },
        "trigger": { "type": "every", "every": "5m" },
        "timeZone": "UTC",
        "action": { "type": "prompt", "prompt": "Check." },
        "target": { "type": "run", "agent": "general", "session": "same" },
        "status": "active",
        "runCount": 1,
        "failures": 0,
        "createdAt": 1,
        "updatedAt": 1,
    });
    if let Some(id) = agent_session_id {
        value["agentSessionId"] = json!(id);
    }
    serde_json::from_value(value).unwrap()
}

#[test]
fn same_automation_opens_its_own_session_and_is_not_archived_when_restarting_under_live_creator() {
    let state = state_with(&[(CREATOR, "Creator"), (OWN, "Nightly")]);
    let groups = project_groups(&state);
    let item = same_automation(Some(OWN));

    assert_eq!(automation_target_id(&item), Some(OWN));
    assert_eq!(
        target_text(&item, None, Some("Creator")).as_deref(),
        Some("Keeps one general session")
    );

    let sessions = resolve_automation_sessions(&item, |id| resolve_session(&state, HERE, id));
    assert!(!sessions.target_archived());
    assert_eq!(sessions.open(&item, HERE, Some(&groups[0])).map(Session::id), Some(OWN));

    let archived_own = resolved_session(&serde_json::from_value(session_json(OWN, "Nightly", "archived")).unwrap());
    let live_creator = resolved_session(&serde_json::from_value(session_json(CREATOR, "Creator", "running")).unwrap());
    let replaced = resolve_automation_sessions(&item, |id| {
        if id == OWN {
            archived_own.clone()
        } else {
            live_creator.clone()
        }
    });
    assert!(!replaced.target_archived());
}
