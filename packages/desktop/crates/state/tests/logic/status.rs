use serde_json::{Value, json};
use vibest_api::types::SessionRef;
use vibest_state::model::shown_status;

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
            session.status = arg(input, "status");
            json!(shown_status(&session))
        }
        _ => panic!("unknown call {call}"),
    }
}
