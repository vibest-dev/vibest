use std::collections::HashMap;

use serde_json::{Value, json};
use vibest_state::harness::Harness;
use vibest_state::start::{
    KnownAgent, agent_rows, chosen_harness, first_prompt, harness_rows, next_menu_hover, short_path, switch_draft,
};

use crate::input::{arg, list, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let harnesses = || arg::<Vec<Harness>>(input, "harnesses");
    match call {
        "chosenHarness" => json!(
            chosen_harness(&harnesses(), maybe(input, "picked"))
                .map(|harness| json!({ "id": harness.id, "availability": harness.availability.as_str() }))
        ),
        "shortPath" => json!(short_path(text(input, "directory"), text(input, "home"))),
        "firstPrompt" => json!(first_prompt(text(input, "text"))),
        "switchDraft" => {
            let mut drafts = HashMap::new();
            list(input, "switches")
                .iter()
                .map(|step| {
                    switch_draft(
                        &mut drafts,
                        maybe(step, "from"),
                        text(step, "current"),
                        text(step, "to"),
                    )
                })
                .collect()
        }
        "harnessRows" => json!(harness_rows(&harnesses())),
        "agentRows" => json!(agent_rows(
            &arg::<Vec<KnownAgent>>(input, "known"),
            arg(input, "failed")
        )),
        "nextMenuHover" => json!(next_menu_hover(
            &arg::<Vec<String>>(input, "ids"),
            maybe(input, "current"),
            arg(input, "key")
        )),
        _ => panic!("unknown call {call}"),
    }
}
