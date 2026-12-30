use serde_json::{Value, json};
use vibest_api::types::AutomationInfo;
use vibest_state::automations::{
    ResolvedSession, ago, automation_actions, automation_now, automation_sections, creator_of, fenced, next_run,
    output_of, run_counts, target_text, trigger_label, trigger_with_zone,
};

use crate::input::{arg, group, list, read_from, text};

fn resolved(value: &Value) -> Option<ResolvedSession> {
    value.as_object().map(|map| ResolvedSession {
        id: map.get("id").and_then(Value::as_str).map(str::to_owned),
        name: map.get("name").and_then(Value::as_str).map(str::to_owned),
        is_archived: map.get("archived").and_then(Value::as_bool).unwrap_or(false),
    })
}

pub fn answer(call: &str, input: &Value) -> Value {
    let automation = || read_from::<AutomationInfo>(&input["automation"]);
    let now = || arg::<i64>(input, "now");
    match call {
        "triggerLabel" => json!(trigger_label(&arg(input, "trigger"))),
        "triggerWithZone" => json!(trigger_with_zone(&automation().1)),
        "automationSections" => {
            let automations: Vec<(String, AutomationInfo)> = list(input, "automations").iter().map(read_from).collect();
            let archived: Vec<&str> = input["archived"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let now = now();
            automation_sections(
                automations.iter().map(|(at, automation)| (at.as_str(), automation)),
                now,
                |(_, each)| archived.contains(&each.name.as_str()),
            )
            .iter()
            .map(|section| {
                let items: Vec<Value> = section
                    .items
                    .iter()
                    .map(|(_, each)| {
                        json!({
                            "name": each.name,
                            "buttons": automation_actions(each, now, archived.contains(&each.name.as_str())),
                        })
                    })
                    .collect();
                // JavaScript writes "all" as its largest number.
                let shown = section.shown.unwrap_or(9_007_199_254_740_991);
                json!({ "title": section.title, "shown": shown, "items": items })
            })
            .collect()
        }
        "automationNow" => json!(automation_now(
            &automation().1,
            now(),
            input["targetArchived"].as_bool().unwrap_or(false),
        )),
        "nextRun" => json!(next_run(&automation().1, now())),
        "ago" => json!(ago(arg(input, "at"), now())),
        "runCounts" => json!(run_counts(&automation().1)),
        "creatorOf" => {
            let (environment_id, automation) = automation();
            let group = group(input);
            let known = resolved(&input["resolved"]);
            let creator = creator_of(&automation, &environment_id, Some(&group), known.as_ref());
            json!(creator.map(|creator| json!({ "name": creator.name, "opens": creator.opens.map(|s| s.widget()) })))
        }
        "targetText" => {
            let recipient = resolved(&input["recipient"]);
            json!(target_text(
                &automation().1,
                recipient.as_ref(),
                input["creator"]["name"].as_str(),
            ))
        }
        "outputOf" => json!(output_of(&automation().1)),
        "fenced" => json!(fenced(text(input, "text"), text(input, "language"))),
        _ => panic!("unknown call {call}"),
    }
}
