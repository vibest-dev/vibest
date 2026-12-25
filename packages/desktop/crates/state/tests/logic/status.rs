use serde_json::{Value, json};
use vibest_api::types::{SessionNeeds, SessionRef};
use vibest_state::handoff::{Handoff, handoff_reply, interrupts_turn, usage_limit};
use vibest_state::model::{AgentStatus, failure, shown_status};
use vibest_state::watch::apply_event;

use crate::input::{arg, watched};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "shownStatus" => {
            let at: SessionRef = arg(input, "session");
            let mut sessions = watched(input).sessions.into_iter();
            let mut session = sessions.find(|s| s.is(&at.environment_id, &at.session_id)).unwrap();
            // A field that is not there says something else than null.
            if let Some(needs) = input.get("needs") {
                let mut info = json!(session.session);
                info["needs"] = needs.clone();
                session.session = serde_json::from_value(info).unwrap();
            }
            if let Some(outcome) = input.get("outcome") {
                let last = json!({ "executionId": 1, "outcome": outcome, "summary": "", "endedAt": 1 });
                session.session.execution = serde_json::from_value(last).unwrap();
            }
            session.status = arg(input, "status");
            json!(shown_status(&session))
        }
        _ => panic!("unknown call {call}"),
    }
}

#[test]
fn an_agent_that_failed_reads_error_until_somebody_has_looked() {
    let mut session = watched(&json!({ "scenario": "machines" })).sessions.remove(0);
    let summary = "usage limit reached\nIt resets at 3 pm.";
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": summary, "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    session.status = AgentStatus::Done;
    session.session.needs = Some(Some(SessionNeeds::Look));
    assert_eq!(shown_status(&session), AgentStatus::Error);
    assert_eq!(failure(&session), Some("usage limit reached"));
    assert_eq!(usage_limit(&session), None);
    session.session.needs = Some(None);
    assert_eq!(shown_status(&session), AgentStatus::Idle);
    assert_eq!(failure(&session), None);
}

#[test]
fn a_root_moves_in_its_project_and_a_helper_hands_off_in_place() {
    let mut session = watched(&json!({ "scenario": "machines" })).sessions.remove(0);
    session.session.parent_session_id = None;
    let choice = json!({"harness":"pi","provider":"demo","model":"small"});
    let request = |s: &vibest_state::model::Session| Handoff::new(s, serde_json::from_value(choice.clone()).unwrap());
    let Handoff::Move(to, input) = request(&session) else {
        panic!()
    };
    assert_eq!(
        to,
        vibest_api::Target::project(session.environment_id(), &session.session.project_id)
    );
    assert_eq!(
        json!(input),
        json!({
            "sessionId":session.id(), "harnessSession":"move", "runtime":"hc", "focus":false,
            "harness":"pi", "provider":"demo", "model":"small"
        })
    );
    session.session.parent_session_id = Some("ses_000000000016FixtureFixture".try_into().unwrap());
    let Handoff::Helper(to, id, input) = request(&session) else {
        panic!()
    };
    assert_eq!(to, vibest_api::Target::environment(session.environment_id()));
    assert_eq!(id, session.id());
    assert_eq!(json!(input), choice);
    let ack =
        json!({"sessionId":session.id(),"message":"Switched", "notes":[{"message":"Set up here", "fix":"Try this"}]});
    assert_eq!(
        handoff_reply(serde_json::from_value(ack).unwrap()),
        "Switched\nSet up here\nTry this"
    );
    session.session.execution =
        serde_json::from_value(json!({"executionId":1,"outcome":null,"summary":"","endedAt":null})).unwrap();
    assert!(interrupts_turn(&session));
    session.session.execution =
        serde_json::from_value(json!({"executionId":1,"outcome":"failed","summary":"","endedAt":1})).unwrap();
    assert!(!interrupts_turn(&session));
}

#[test]
fn a_reported_limit_belongs_only_to_the_failed_turn_on_its_machine() {
    let mut state = watched(&json!({ "scenario": "machines" }));
    let session = &state.sessions[0];
    let mut info = json!(session.session);
    let mut event = json!({
        "type": "session.execution.failed", "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
        "environmentId": session.environment_id(), "durable": {"aggregateId":session.id(),"seq":1,"version":1},
        "data": {"sessionId":session.id(), "executionId": 42, "failure": {"kind":"limit", "message":"API error", "resetAt": 1800000000000_i64}}
    });
    let mut apply = |event| apply_event(&mut state, &serde_json::from_value(event).unwrap(), 1);
    apply(event.clone());
    info["execution"] = json!({"executionId":42,"outcome":"failed","summary":"API error","endedAt":1});
    let update = json!({"type":"session.updated","eventId":"evt_000000000002FixtureFixture","createdAt":2,
        "environmentId":event["environmentId"],"data":{"session":info}});
    apply(update);
    assert!(usage_limit(&state.sessions[0]).unwrap().reset_time().is_some());
    event["data"]["failure"].as_object_mut().unwrap().remove("resetAt");
    apply_event(&mut state, &serde_json::from_value(event).unwrap(), 1);
    assert_eq!(usage_limit(&state.sessions[0]).unwrap().reset_time(), None);
    info["execution"]["executionId"] = json!(43);
    state.sessions[0].session = serde_json::from_value(info).unwrap();
    assert_eq!(usage_limit(&state.sessions[0]), None);
}
