use serde_json::{Value, json};
use vibest_state::project_page::{
    ClosedStart, ShownConversation, StartRequest, close_start_page, followed_top, project_after_last_tab,
};

use crate::input::{arg, group, groups};

pub fn answer(call: &str, input: &Value) -> Value {
    let start = || arg::<Option<StartRequest>>(input, "start");
    match call {
        "followedTop" => json!(followed_top(&group(input), start().as_ref()).map(|s| s.key())),
        "closeStartPage" => match close_start_page(&groups(input), start().as_ref()) {
            None => json!([]),
            Some(ClosedStart::Sessions(group)) => json!([{ "action": "show the sessions", "project": group.key }]),
            Some(ClosedStart::EmptyProject(group)) => json!([
                { "action": "leave the start page", "project": null },
                { "action": "show the empty project", "project": group.key },
            ]),
        },
        "projectAfterLastTab" => {
            let shown: Option<ShownConversation> = arg(input, "shown");
            json!(project_after_last_tab(shown.as_ref(), &groups(input)).map(|group| &group.key))
        }
        _ => panic!("unknown call {call}"),
    }
}
