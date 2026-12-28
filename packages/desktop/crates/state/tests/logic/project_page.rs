use serde_json::{Value, json};
use vibest_state::project_page::{StartRequest, followed_top};

use crate::input::{arg, group, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let group = group(input);
    let start = input["start"].as_object().map(|_| {
        let start = &input["start"];
        let key = text(start, "key");
        StartRequest {
            key: if key == crate::scenario::project_label(&group.key) {
                group.key.clone()
            } else {
                vibest_state::identity::ProjectKey::repository(key)
            },
            fresh: arg(start, "fresh"),
            launched: serde_json::from_value(start["launched"].clone()).unwrap(),
        }
    });
    match call {
        "followedTop" => json!(followed_top(&group, start.as_ref()).map(|s| s.widget())),
        _ => panic!("unknown call {call}"),
    }
}
