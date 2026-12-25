use serde_json::{Value, json};
use vibest_state::project_page::{StartRequest, followed_top};

use crate::input::{arg, group};

pub fn answer(call: &str, input: &Value) -> Value {
    let start = || arg::<Option<StartRequest>>(input, "start");
    match call {
        "followedTop" => json!(followed_top(&group(input), start().as_ref()).map(|s| s.key())),
        _ => panic!("unknown call {call}"),
    }
}
