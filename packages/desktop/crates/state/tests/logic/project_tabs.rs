use serde_json::{Value, json};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::places::{FIRST, TabDrop};
use vibest_state::project_tabs::{ProjectTabs, TabEntry};
use vibest_state::split_layout::Side;

use crate::input::{arg, text};

fn shop() -> ProjectKey {
    ProjectKey::repository("shop")
}

// Adapt the shared layout cases at the test boundary. A fixture has only session tabs.
fn session(tab: &Value) -> TabEntry {
    TabEntry {
        row: RowId::session(text(tab, "environmentId"), text(tab, "sessionId")),
        title: arg(tab, "title"),
        name: None,
        top_level: arg(tab, "topLevel"),
        running: arg(tab, "running"),
    }
}

fn printed(tab: &TabEntry) -> Value {
    let (environment, id) = tab.row.session_ids().unwrap();
    json!({"kind":"session", "environmentId":environment, "sessionId":id, "title":tab.title,
        "topLevel":tab.top_level, "running":tab.running})
}

fn single(tabs: &ProjectTabs) -> Value {
    let mut projects = serde_json::Map::new();
    for (key, list) in &tabs.by_project {
        assert!(!list.layout.tree.is_split());
        let row = list.layout.focused();
        let entries: Vec<_> = row.tabs.iter().map(printed).collect();
        let mru: Vec<_> = list.mru.iter().map(ToString::to_string).collect();
        projects.insert(
            key.to_string(),
            json!({"entries": entries, "activeKey": row.current().map(|tab| tab.row.to_string()), "mru": mru}),
        );
    }
    json!({"byProject":projects})
}

pub fn answer(call: &str, input: &Value) -> Value {
    let mut tabs = ProjectTabs::default();
    let project = shop();
    let state = &input["state"]["byProject"]["shop"];
    if let Some(entries) = state["entries"].as_array() {
        for entry in entries {
            tabs.activate(&project, session(entry), usize::MAX);
        }
        if let Some(list) = tabs.by_project.get_mut(&project) {
            let row = |name: &Value| {
                list.entries()
                    .find(|tab| name == &tab.row.to_string())
                    .map(TabEntry::key)
            };
            let mru: Vec<_> = state["mru"].as_array().into_iter().flatten().filter_map(row).collect();
            if let Some(current) = row(&state["activeKey"]) {
                list.select(current, None);
            }
            list.mru = mru;
        }
    }
    match call {
        "activateProjectTab" => {
            tabs.activate(&project, session(&input["tab"]), arg(input, "max"));
            single(&tabs)
        }
        "closeProjectTab" => {
            let key = tabs.by_project[&project]
                .entries()
                .find(|tab| tab.row.to_string() == text(input, "tab"))
                .unwrap()
                .key();
            let selected = tabs.close(&project, &key);
            json!({ "next": single(&tabs), "focus": selected.as_ref().map(printed) })
        }
        "pruneProjectTabs" => {
            let mut input = input.clone();
            for entry in input["sessions"].as_array_mut().unwrap() {
                entry["projectKey"] = json!(ProjectKey::repository(text(entry, "projectKey")));
            }
            tabs.prune(&serde_json::from_value(input).unwrap());
            single(&tabs)
        }
        "previousProjectTab" => json!(tabs.previous(&project).map(printed)),
        "lastActiveProjectTab" => json!(tabs.last_active(&project).map(printed)),
        "findProjectForSession" => {
            let tab = &input["tab"];
            json!(
                tabs.project_of(text(tab, "environmentId"), text(tab, "sessionId"))
                    .map(ToString::to_string)
            )
        }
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
        |title: &str| json!([{ "environmentId": "mac", "projectKey": shop(), "terminalId": "t1", "title": title }]);
    let mut tabs = ProjectTabs::default();
    let labels = |tabs: &ProjectTabs| -> Vec<String> {
        let entries = tabs.by_project.get(&shop()).into_iter().flat_map(|list| list.entries());
        entries.map(|entry| entry.label().to_string()).collect()
    };
    tabs.prune(&live(listed("zsh")));
    assert_eq!(labels(&tabs), ["zsh"]);
    let key = tabs.by_project[&shop()].layout.focused().tabs[0].key();
    tabs.rename(&shop(), &key, Some("server".into()));
    tabs.prune(&live(listed("node")));
    tabs = serde_json::from_value(json!(tabs)).unwrap();
    tabs.prune(&live(Value::Null));
    assert_eq!(labels(&tabs), ["server"]);
    tabs.rename(&shop(), &key, None);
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
        tabs.activate(&shop(), session(&entry), 12);
    }
    tabs
}

fn follow(tabs: &mut ProjectTabs) {
    let sessions = [("a", true), ("h", false), ("b", true)].map(|(id, top)| {
        json!({
            "environmentId": "mac", "sessionId": id, "projectKey": shop(), "title": id, "isTop": top, "running": true,
            "parentId": null,
        })
    });
    let live = json!({ "sessions": sessions, "pendingEnvironments": [], "downEnvironments": [] });
    tabs.prune(&serde_json::from_value(live).unwrap());
}

fn row(tabs: &ProjectTabs) -> Vec<&str> {
    tabs.by_project[&shop()].entries().map(TabEntry::label).collect()
}

#[test]
fn a_tab_stays_where_the_person_moved_it() {
    let mut tabs = three_sessions();
    assert_eq!(row(&tabs), ["a", "b", "h"]);
    let list = tabs.by_project.get_mut(&shop()).unwrap();
    let helper = list.entry(&RowId::session("mac", "h")).unwrap().clone();
    list.layout.move_tab(&helper, FIRST, TabDrop::Row(0));
    list.layout.focused_mut().options.arranged = true;
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["h", "a", "b"]);
    tabs = serde_json::from_value(json!(tabs)).unwrap();
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["h", "a", "b"]);
}

#[test]
fn the_tab_of_a_session_that_ended_stays_until_it_is_closed() {
    let mut tabs = three_sessions();
    let live = json!({ "sessions": [], "pendingEnvironments": [], "downEnvironments": [] });
    tabs.prune(&serde_json::from_value(live).unwrap());
    tabs = serde_json::from_value(json!(tabs)).unwrap();
    assert_eq!(row(&tabs), ["a", "b", "h"]);
    tabs.close(&shop(), &RowId::session("mac", "a"));
    assert_eq!(row(&tabs), ["b", "h"]);
}

#[test]
fn closing_takes_a_tab_that_was_put_away_too() {
    let (mut tabs, helper) = (three_sessions(), RowId::session("mac", "h"));
    tabs.put_away(&shop(), &helper);
    tabs.close(&shop(), &helper);
    assert!(tabs.by_project[&shop()].entry(&helper).is_none());
}

#[test]
fn removing_takes_a_running_main_tab_and_one_that_was_put_away() {
    let mut tabs = three_sessions();
    let [a, b] = ["a", "b"].map(|id| RowId::session("mac", id));
    assert!(tabs.close(&shop(), &b).is_none());
    assert_eq!(
        tabs.remove(&shop(), &b).map(|next| next.key()),
        Some(RowId::session("mac", "h"))
    );
    assert_eq!(row(&tabs), ["a", "h"]);
    tabs.put_away(&shop(), &a);
    assert!(tabs.by_project[&shop()].entry(&a).is_some());
    tabs.remove(&shop(), &a);
    assert!(tabs.by_project[&shop()].entry(&a).is_none());
}

#[test]
fn archiving_the_only_tab_of_a_panel_returns_focus_to_the_surviving_row() {
    let mut tabs = three_sessions();
    let list = tabs.by_project.get_mut(&shop()).unwrap();
    let b = list.layout.focused().active().clone();
    list.layout.move_tab(&b, FIRST, TabDrop::Edge(Side::Down));
    assert!(list.layout.tree.is_split());
    assert_eq!(tabs.remove(&shop(), &b.key()).unwrap().label(), "h");
    assert!(!tabs.by_project[&shop()].layout.tree.is_split());
    assert_eq!(row(&tabs), ["a", "h"]);
}

#[test]
fn a_session_keeps_the_name_of_its_tab() {
    let mut tabs = three_sessions();
    let key = RowId::session("mac", "a");
    tabs.rename(&shop(), &key, Some("review".into()));
    follow(&mut tabs);
    tabs = serde_json::from_value(json!(tabs)).unwrap();
    assert_eq!(row(&tabs), ["review", "b", "h"]);
    tabs.rename(&shop(), &key, None);
    assert_eq!(row(&tabs), ["a", "b", "h"]);
}

#[test]
fn a_tab_that_was_put_away_runs_on_and_comes_back() {
    let mut tabs = three_sessions();
    let [a, b, h] = ["a", "b", "h"].map(|id| RowId::session("mac", id));
    tabs.put_away(&shop(), &b);
    assert_eq!(tabs.last_active(&shop()).map(TabEntry::key), Some(h));
    follow(&mut tabs);
    tabs = serde_json::from_value(json!(tabs)).unwrap();
    follow(&mut tabs);
    assert_eq!(row(&tabs), ["a", "h"]);
    assert_eq!(tabs.by_project[&shop()].away[0].key(), b);
    tabs.bring_back(&shop(), &b);
    assert_eq!(row(&tabs), ["a", "b", "h"]);

    tabs.put_away(&shop(), &a);
    let entry = tabs.by_project[&shop()].entry(&a).unwrap().clone();
    tabs.activate(&shop(), entry, 12);
    assert_eq!(tabs.last_active(&shop()).map(TabEntry::key), Some(a));
    assert!(tabs.by_project[&shop()].away.is_empty());
}
