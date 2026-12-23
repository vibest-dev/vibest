//! Applies the wire steps of a scenario (packages/state/fixtures/*.json) as the app applies them.

use std::collections::HashMap;

use serde::Deserialize;
use serde_json::Value;
use vibest_api::types::{EnvironmentInfo, Event};
use vibest_state::Watched;
use vibest_state::watch::{ListOrder, ListRead, Lists, apply_event, empty_state, lists_read, with_inventory};

const CONNECTING: &str = "Connecting…";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Inventory {
    environment_id: String,
    data: Vec<EnvironmentInfo>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListsStep {
    environment_id: String,
    #[serde(flatten)]
    lists: Lists,
}

fn field<T: serde::de::DeserializeOwned>(step: &Value, key: &str) -> T {
    serde_json::from_value(step[key].clone()).unwrap_or_else(|e| panic!("{key} in {step}: {e}"))
}

pub fn run(steps: &[Value]) -> Watched {
    let mut order = ListOrder::default();
    let mut reads: HashMap<String, ListRead> = HashMap::new();
    let mut state = empty_state(CONNECTING);
    for step in steps {
        if step.get("inventory").is_some() {
            let inventory: Inventory = field(step, "inventory");
            with_inventory(&mut state, &inventory.environment_id, &inventory.data);
        } else if step.get("event").is_some() {
            let now: i64 = field(step, "now");
            let arrival = order.arrive(field::<Event>(step, "event"));
            for event in &arrival.apply {
                apply_event(&mut state, event, now);
            }
            if let Some(read) = arrival.read {
                reads.insert(read.environment_id.clone(), read);
            }
        } else {
            let now: i64 = field(step, "now");
            let step: ListsStep = field(step, "lists");
            if let Some(read) = reads.get(&step.environment_id)
                && let Some(held) = order.settle(read)
            {
                lists_read(&mut state, read, &step.lists, &held, now);
            }
        }
    }
    state
}
