use serde_json::{Value, json};
use vibest_state::places::{FIRST, TabDrop};
use vibest_state::project_tabs::{ProjectTabs, TabEntry, out_of_sight, session_tab_key};
use vibest_state::split_layout::Side;

use crate::input::{arg, text};

fn single(tabs: &ProjectTabs) -> Value {
    let mut projects = serde_json::Map::new();
    for (key, list) in &tabs.by_project {
        assert!(!list.layout.tree.is_split());
        let row = list.layout.focused();
        projects.insert(
            key.clone(),
            json!({"entries": row.tabs, "activeKey": row.current().map(TabEntry::key), "mru": list.mru}),
        );
    }
    json!({"byProject":projects})
}

pub fn answer(call: &str, input: &Value) -> Value {
    let mut tabs = ProjectTabs::parse(&input["state"].to_string());
    match call {
        "activateProjectTab" => {
            tabs.activate("shop", arg(input, "tab"), arg(input, "max"));
            single(&tabs)
        }
        "closeProjectTab" => {
            let selected = tabs.close("shop", text(input, "tab"));
            json!({ "next": single(&tabs), "focus": selected })
        }
        "pruneProjectTabs" => {
            tabs.prune(&serde_json::from_value(input.clone()).unwrap());
            single(&tabs)
        }
        "previousProjectTab" => json!(tabs.previous("shop")),
        "lastActiveProjectTab" => json!(tabs.last_active("shop")),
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
        "parseProjectTabs" => single(&ProjectTabs::parse(text(input, "stored"))),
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
        let entries = tabs.by_project.get("shop").into_iter().flat_map(|list| list.entries());
        entries.map(|entry| entry.label().to_string()).collect()
    };
    tabs.prune(&live(listed("zsh")));
    assert_eq!(labels(&tabs), ["zsh"]);
    let key = tabs.by_project["shop"].layout.focused().tabs[0].key();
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

/// Main sessions a and b and the helper h of the project "shop".
fn three_sessions() -> ProjectTabs {
    let mut tabs = ProjectTabs::default();
    for (id, top) in [("a", true), ("h", false), ("b", true)] {
        let entry = json!({
            "kind": "session", "environmentId": "mac", "sessionId": id, "title": id, "topLevel": top, "running": true,
        });
        tabs.activate("shop", serde_json::from_value(entry).unwrap(), 12);
    }
    tabs
}

fn follow(tabs: &mut ProjectTabs) {
    let sessions = [("a", true), ("h", false), ("b", true)].map(|(id, top)| {
        json!({
            "environmentId": "mac", "sessionId": id, "projectKey": "shop", "title": id, "isTop": top, "running": true,
            "parentId": null,
        })
    });
    let live = json!({ "sessions": sessions, "pendingEnvironments": [], "downEnvironments": [] });
    tabs.prune(&serde_json::from_value(live).unwrap());
}

fn row(tabs: &ProjectTabs) -> Vec<&str> {
    tabs.by_project["shop"].entries().map(TabEntry::label).collect()
}

#[test]
fn a_tab_stays_where_the_person_moved_it() {
    let mut tabs = three_sessions();
    assert_eq!(row(&tabs), ["a", "b", "h"]);
    tabs.place("shop", &session_tab_key("mac", "h"), 0);
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["h", "a", "b"]);
    tabs = ProjectTabs::parse(&tabs.serialize());
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["h", "a", "b"]);
}

#[test]
fn the_tab_of_a_session_that_ended_stays_until_it_is_closed() {
    let mut tabs = three_sessions();
    let live = json!({ "sessions": [], "pendingEnvironments": [], "downEnvironments": [] });
    tabs.prune(&serde_json::from_value(live).unwrap());
    tabs = ProjectTabs::parse(&tabs.serialize());
    assert_eq!(row(&tabs), ["a", "b", "h"]);
    tabs.close("shop", &session_tab_key("mac", "a"));
    assert_eq!(row(&tabs), ["b", "h"]);
}

#[test]
fn closing_takes_a_tab_that_was_put_away_too() {
    let (mut tabs, helper) = (three_sessions(), session_tab_key("mac", "h"));
    tabs.put_away("shop", &helper);
    tabs.close("shop", &helper);
    assert!(tabs.by_project["shop"].entry(&helper).is_none());
}

#[test]
fn removing_takes_a_running_main_tab_and_one_that_was_put_away() {
    let mut tabs = three_sessions();
    let [a, b] = ["a", "b"].map(|id| session_tab_key("mac", id));
    assert!(tabs.close("shop", &b).is_none());
    assert_eq!(
        tabs.remove("shop", &b).map(|next| next.key()),
        Some(session_tab_key("mac", "h"))
    );
    assert_eq!(row(&tabs), ["a", "h"]);
    tabs.put_away("shop", &a);
    assert!(tabs.by_project["shop"].entry(&a).is_some());
    tabs.remove("shop", &a);
    assert!(tabs.by_project["shop"].entry(&a).is_none());
}

#[test]
fn archiving_the_only_tab_of_a_panel_returns_focus_to_the_surviving_row() {
    let mut tabs = three_sessions();
    let list = tabs.by_project.get_mut("shop").unwrap();
    let b = list.layout.focused().active().clone();
    list.layout.move_tab(&b, FIRST, TabDrop::Edge(Side::Down));
    assert!(list.layout.tree.is_split());
    assert_eq!(tabs.remove("shop", &b.key()).unwrap().label(), "h");
    assert!(!tabs.by_project["shop"].layout.tree.is_split());
    assert_eq!(row(&tabs), ["a", "h"]);
}

#[test]
fn a_session_keeps_the_name_of_its_tab() {
    let mut tabs = three_sessions();
    let key = session_tab_key("mac", "a");
    tabs.rename("shop", &key, Some("review".into()));
    follow(&mut tabs);
    tabs = ProjectTabs::parse(&tabs.serialize());
    assert_eq!(row(&tabs), ["review", "b", "h"]);
    tabs.rename("shop", &key, None);
    assert_eq!(row(&tabs), ["a", "b", "h"]);
}

#[test]
fn a_tab_that_was_put_away_runs_on_and_comes_back() {
    let mut tabs = three_sessions();
    let [a, b, h] = ["a", "b", "h"].map(|id| session_tab_key("mac", id));
    tabs.put_away("shop", &b);
    assert_eq!(tabs.last_active("shop").map(TabEntry::key), Some(h));
    follow(&mut tabs);
    tabs = ProjectTabs::parse(&tabs.serialize());
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["a", "h"]);
    assert_eq!(tabs.by_project["shop"].away[0].key(), b);
    tabs.bring_back("shop", &b);
    assert_eq!(row(&tabs), ["a", "b", "h"]);

    tabs.put_away("shop", &a);
    let entry = tabs.by_project["shop"].entry(&a).unwrap().clone();
    tabs.activate("shop", entry, 12);
    assert_eq!(tabs.last_active("shop").map(TabEntry::key), Some(a));
    assert!(tabs.by_project["shop"].away.is_empty());
}

#[test]
fn a_row_counts_the_tabs_out_of_sight() {
    assert_eq!(out_of_sight(5, 100., 500., 0.), (0, 0));
    assert_eq!(out_of_sight(5, 100., 220., 0.), (0, 3));
    assert_eq!(out_of_sight(5, 100., 220., 260.), (3, 0));
    assert_eq!(out_of_sight(5, 100., 220., 160.), (2, 1));
}
