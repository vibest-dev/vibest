use serde_json::{Value, json};
use vibest_api::types::EnvironmentInfo;
use vibest_state::machine_links::{MachineSpace, machine_link_rows, upgrade_space};

use crate::input::arg;

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "machineLinkRows" => json!(machine_link_rows(&arg::<Vec<EnvironmentInfo>>(input, "environments"))),
        "upgradeSpace" => json!(upgrade_space(&arg::<Vec<MachineSpace>>(input, "spaces"))),
        _ => panic!("unknown call {call}"),
    }
}
