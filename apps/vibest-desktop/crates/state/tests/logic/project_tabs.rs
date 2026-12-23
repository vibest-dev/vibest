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
            let TabEntry::Session {
                environment_id,
                session_id,
                ..
            } = arg::<TabEntry>(input, "tab")
            else {
                panic!("a session's tab")
            };
            json!(tabs.project_of(&environment_id, &session_id))
        }
        "parseProjectTabs" => json!(ProjectTabs::parse(text(input, "stored"))),
        _ => panic!("unknown call {call}"),
    }
}

/// The layout has no tabs for terminals, so no fixture tells about them.
#[test]
fn a_terminal_keeps_its_tab_and_its_name_until_it_is_gone() {
    let live = |terminals: Value| {
        serde_json::from_value(json!({
            "sessions": [],
            "terminals": terminals,
            "pendingEnvironments": [],
            "downEnvironments": [],
        }))
        .unwrap()
    };
    let listed =
        |title: &str| json!([{ "environmentId": "mac", "projectKey": "shop", "terminalId": "t1", "title": title }]);
    let mut tabs = ProjectTabs::default();
    let labels = |tabs: &ProjectTabs| -> Vec<String> {
        let entries = tabs.by_project.get("shop").into_iter().flat_map(|list| &list.entries);
        entries.map(|entry| entry.label().to_string()).collect()
    };
    tabs.prune(&live(listed("zsh")));
    assert_eq!(labels(&tabs), ["zsh"]);
    let key = tabs.by_project["shop"].entries[0].key();
    tabs.rename("shop", &key, Some("server".into()));
    tabs.prune(&live(listed("node")));
    tabs = ProjectTabs::parse(&tabs.serialize());
    tabs.prune(&live(Value::Null));
    assert_eq!(labels(&tabs), ["server"]);
    tabs.rename("shop", &key, None);
    assert_eq!(labels(&tabs), ["node"]);
    tabs.prune(&live(json!([])));
    assert!(tabs.by_project.is_empty());
}
