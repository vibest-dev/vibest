use serde_json::{Value, json};
use vibest_state::SessionReply;
use vibest_state::switcher::{first_pick, release_action, step_pick, switcher_card, switcher_cards};

use crate::input::{arg, group, groups, maybe};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "switcherCards" => switcher_cards(&groups(input), &arg::<Vec<String>>(input, "recent"), &[])
            .into_iter()
            .map(|card| card.key)
            .collect(),
        "switcherCard" => {
            let mut card = json!(switcher_card(
                &group(input),
                &arg::<Vec<SessionReply>>(input, "replies")
            ));
            card["kind"] = json!("Project");
            // The layout's card counts them as idle.
            let done = card.as_object_mut().unwrap().remove("done");
            card["idle"] = json!(card["idle"].as_u64().unwrap() + done.unwrap().as_u64().unwrap());
            card
        }
        "firstPick" => json!(first_pick(
            &arg::<Vec<String>>(input, "keys"),
            maybe(input, "current"),
            arg(input, "back")
        )),
        "stepPick" => json!(step_pick(arg(input, "pick"), arg(input, "count"), arg(input, "by"))),
        "releaseAction" => json!(release_action(
            arg(input, "control"),
            arg(input, "windowActive"),
            arg(input, "seenActive"),
            arg(input, "leftWindow")
        )),
        _ => panic!("unknown call {call}"),
    }
}
