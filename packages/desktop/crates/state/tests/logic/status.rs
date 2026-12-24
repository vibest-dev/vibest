use serde_json::{Value, json};
use vibest_api::types::{SessionNeeds, SessionRef};
use vibest_state::model::{AgentStatus, failure, shown_status};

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
    session.session.needs = Some(None);
    assert_eq!(shown_status(&session), AgentStatus::Idle);
    assert_eq!(failure(&session), None);
}
