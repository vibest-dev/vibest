use serde_json::{Value, json};
use vibest_api::types::AutomationInfo;
use vibest_state::automations::{
    ago, automation_now, automation_sections, creator_of, fenced, next_run, run_counts, target_text, trigger_label,
    trigger_with_zone,
};

use crate::input::{arg, group, list, read_from, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let automation = || read_from::<AutomationInfo>(&input["automation"]);
    let now = || arg::<i64>(input, "now");
    match call {
        "triggerLabel" => json!(trigger_label(&arg(input, "trigger"))),
        "triggerWithZone" => json!(trigger_with_zone(&automation().1)),
        "automationSections" => {
            let automations: Vec<(String, AutomationInfo)> = list(input, "automations").iter().map(read_from).collect();
            automation_sections(
                automations.iter().map(|(at, automation)| (at.as_str(), automation)),
                now(),
            )
            .iter()
            .map(|section| {
                let names: Vec<&str> = section.items.iter().map(|(_, each)| each.name.as_str()).collect();
                // JavaScript writes "all" as its largest number.
                let shown = section.shown.unwrap_or(9_007_199_254_740_991);
                json!({ "title": section.title, "shown": shown, "items": names })
            })
            .collect()
        }
        "automationNow" => json!(automation_now(&automation().1, now())),
        "nextRun" => json!(next_run(&automation().1, now())),
        "ago" => json!(ago(arg(input, "at"), now())),
        "runCounts" => json!(run_counts(&automation().1)),
        "creatorOf" => {
            let (environment_id, automation) = automation();
            let group = group(input);
            let archived = input["archived"].as_bool().unwrap_or(false);
            let creator = creator_of(&automation, &environment_id, Some(&group), archived);
            json!(creator.map(|creator| json!({ "name": creator.name, "opens": creator.opens.map(|s| s.widget()) })))
        }
        "targetText" => {
            let archived = input["recipientArchived"].as_bool().unwrap_or(false);
            json!(target_text(
                &automation().1,
                None,
                archived,
                input["creator"]["name"].as_str(),
            ))
        }
        "fenced" => json!(fenced(text(input, "text"), text(input, "language"))),
        _ => panic!("unknown call {call}"),
    }
}
