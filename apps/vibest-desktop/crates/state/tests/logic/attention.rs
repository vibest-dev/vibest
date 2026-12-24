use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, IssueInfo, SessionRef};
use vibest_state::attention::{
    attention_target, chosen_attention, group_by_project, issue_update, last_reply_id, one_line,
};
use vibest_state::focus::Attention;
use vibest_state::{IssueUpdate, SessionReply};

use crate::input::{arg, group, groups, list, maybe, read_from, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "groupByProject" => {
            let asks: Vec<(String, AttentionInfo)> = list(input, "items").iter().map(read_from).collect();
            let groups = groups(input);
            group_by_project(&asks, &groups, |(environment_id, ask)| {
                (environment_id, &ask.project_id)
            })
            .iter()
            .map(|section| {
                let asks: Vec<&str> = section.items.iter().map(|(_, ask)| ask.attention_id.as_str()).collect();
                json!({ "project": section.group.map(|group| &group.label), "items": asks })
            })
            .collect()
        }
        "attentionTarget" => {
            let group = group(input);
            let (environment_id, ask): (_, AttentionInfo) = read_from(&input["item"]);
            let session_id = ask.session_id.as_ref().map(|id| id.as_str());
            let target = attention_target(&group, &environment_id, &ask.project_id, session_id);
            json!({
                "session": target.session.map(|s| s.key()),
                "environmentId": target.environment_id,
                "fresh": target.fresh,
            })
        }
        "chosenAttention" => json!(chosen_attention(
            &arg::<Vec<String>>(input, "keys"),
            maybe(input, "selected")
        )),
        "lastReplyId" => {
            let session: SessionRef = arg(input, "session");
            let replies: Vec<SessionReply> = arg(input, "replies");
            json!(last_reply_id(&replies, &session.environment_id, &session.session_id))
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
