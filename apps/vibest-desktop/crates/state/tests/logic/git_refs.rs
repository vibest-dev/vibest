use serde_json::{Value, json};
use vibest_state::git_refs::compare_base;

use crate::input::text;

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "compareBase" => json!(compare_base(text(input, "forEachRef"))),
        _ => panic!("unknown call {call}"),
    }
}
