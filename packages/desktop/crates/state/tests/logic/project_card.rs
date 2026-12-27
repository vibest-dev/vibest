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

#[test]
fn open_agents_stand_idle_when_none_works_or_waits() {
    use vibest_state::model::{AgentStatus, shown_status};
    let mut done_only = group(&json!({"scenario": "focus", "project": "h/quiet"}));
    done_only.sessions.retain(|s| shown_status(s) == AgentStatus::Done);
    assert_eq!(project_card(&done_only, "/Users/me").agents, "1 agent idle");

    let mut mixed = group(&json!({"scenario": "focus", "project": "h/idle"}));
    mixed.sessions.extend(done_only.sessions);
    assert_eq!(project_card(&mixed, "/Users/me").agents, "2 agents idle");
}

#[test]
fn no_agent_running_only_when_no_agent_is_open() {
    let mut project = group(&json!({"scenario": "focus", "project": "h/idle"}));
    assert_eq!(project_card(&project, "/Users/me").agents, "1 agent idle");
    project.sessions.clear();
    let card = project_card(&project, "/Users/me");
    assert_eq!(card.agents, "No agent running");
    assert_eq!(card.last_active, None);
}
