use serde_json::{Value, json};
use vibest_state::harness::Harness;
use vibest_state::start::{chosen_harness, first_prompt, harness_rows, short_path};

use crate::input::{arg, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let harnesses = || arg::<Vec<Harness>>(input, "harnesses");
    match call {
        "chosenHarness" => json!(
            chosen_harness(&harnesses(), maybe(input, "picked"))
                .map(|harness| json!({ "id": harness.id, "availability": harness.availability.as_str() }))
        ),
        "shortPath" => json!(short_path(text(input, "directory"), text(input, "home"))),
        "firstPrompt" => json!(first_prompt(text(input, "text"))),
        "harnessRows" => json!(harness_rows(&harnesses())),
        _ => panic!("unknown call {call}"),
    }
}
