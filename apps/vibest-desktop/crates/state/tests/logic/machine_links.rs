use serde_json::{Value, json};
use vibest_api::types::EnvironmentInfo;
use vibest_state::machine_links::machine_link_rows;

use crate::input::arg;

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "machineLinkRows" => {
            let mut rows = machine_link_rows(&arg::<Vec<EnvironmentInfo>>(input, "environments"));
            for row in &mut rows {
                // The layout's command has the name where the client's has the id.
                let argv = row.upgrade.iter_mut().flat_map(|upgrade| &mut upgrade.argv);
                for id in argv.filter(|word| **word == row.environment_id) {
                    id.clone_from(&row.name);
                }
            }
            json!(rows)
        }
        _ => panic!("unknown call {call}"),
    }
}
