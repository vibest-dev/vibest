use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, IssueInfo};
use vibest_state::IssueUpdate;
use vibest_state::attention::{attention_target, issue_update, one_line};
use vibest_state::focus::Attention;

use crate::input::{group, list, read_from, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "attentionTarget" => {
            let group = group(input);
            let (environment_id, ask): (_, AttentionInfo) = read_from(&input["item"]);
            let session_id = ask.session_id.as_ref().map(|id| id.as_str());
            let target = attention_target(&group, &environment_id, &ask.project_id, session_id);
            json!({
                "session": target.session.map(|s| s.widget()),
                "environmentId": target.environment_id,
                "fresh": target.fresh,
            })
        }
        "issueUpdate" => {
            let updates: Vec<IssueUpdate> = list(input, "updates")
                .iter()
                .map(|update| {
                    let (environment_id, issue): (_, IssueInfo) = read_from(update);
                    IssueUpdate { issue, environment_id }
                })
                .collect();
            let (environment_id, info): (_, AttentionInfo) = read_from(&input["item"]);
            let ask = Attention {
                info: &info,
                environment_id: &environment_id,
            };
            json!(issue_update(&updates, &ask).map(|update| update.issue.status))
        }
        "oneLine" => json!(one_line(text(input, "text"))),
        _ => panic!("unknown call {call}"),
    }
}
