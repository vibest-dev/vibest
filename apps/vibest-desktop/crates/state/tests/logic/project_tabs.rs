use serde_json::{Value, json};
use vibest_state::project_tabs::{ProjectTabs, TabEntry};

use crate::input::{arg, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let mut tabs = ProjectTabs::parse(&input["state"].to_string());
    match call {
        "activateProjectTab" => {
            tabs.activate("shop", arg(input, "tab"), arg(input, "max"));
            json!(tabs)
        }
        "closeProjectTab" => {
            let selected = tabs.close("shop", text(input, "tab"));
            json!({ "next": tabs, "focus": selected })
        }
        "pruneProjectTabs" => {
            tabs.prune(&serde_json::from_value(input.clone()).unwrap());
            json!(tabs)
        }
        "previousProjectTab" => json!(tabs.previous("shop")),
        "lastActiveProjectTab" => json!(tabs.last_active("shop")),
        "projectTabAtIndex" => json!(tabs.at("shop", arg(input, "index"))),
        "findProjectForSession" => {
            let tab: TabEntry = arg(input, "tab");
            json!(tabs.project_of(&tab.environment_id, &tab.session_id))
        }
        "parseProjectTabs" => json!(ProjectTabs::parse(text(input, "stored"))),
        _ => panic!("unknown call {call}"),
    }
}
