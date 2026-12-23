use serde_json::{Value, json};
use vibest_api::types::EnvironmentInfo;
use vibest_state::machine_links::machine_link_rows;

use crate::input::arg;

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "machineLinkRows" => json!(machine_link_rows(&arg::<Vec<EnvironmentInfo>>(input, "environments"))),
        _ => panic!("unknown call {call}"),
    }
}
