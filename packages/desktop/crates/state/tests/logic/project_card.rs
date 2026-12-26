use serde_json::{Value, json};
use vibest_state::project_card::{archive_asks, archive_failure, project_card, tail_folder};

use crate::input::{arg, group, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "projectCard" => json!(project_card(&group(input), text(input, "home"))),
        "tailFolder" => json!(tail_folder(text(input, "folder"))),
        "archiveFailure" => json!(archive_failure(maybe(input, "machine"))),
        "archiveOffer" => {
            let refused = &input["refused"];
            let asks = archive_asks(
                arg(input, "force"),
                text(refused, "tag"),
                maybe(&refused["reason"], "type"),
            );
            json!(if asks { "confirm" } else { "failure" })
        }
        _ => panic!("unknown call {call}"),
    }
}

#[test]
fn waiting_without_work_in_progress() {
    use vibest_state::model::{AgentStatus, shown_status};
    let mut project = group(&json!({"scenario": "focus", "project": "h/focus"}));
    project.sessions.retain(|s| shown_status(s) != AgentStatus::Working);
    assert_eq!(project_card(&project, "/Users/me").agents, "1 needs you");
}
