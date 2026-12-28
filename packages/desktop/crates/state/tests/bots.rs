//! A bot is a session without a terminal in a folder of its own, and stands apart from the projects.

use serde_json::{Value, json};
use vibest_state::Watched;
use vibest_state::groups::{ProjectGroup, bot_groups, project_groups};
use vibest_state::watch::{earlier_read, empty_state, projects_read, sessions_read, with_inventory};

const HERE: &str = "00000000-0000-4000-8000-000000000001";

fn id(kind: &str, number: u32) -> String {
    format!("{kind}_{number:012}FixtureFixture")
}

fn project(number: u32, directory: &str) -> Value {
    json!({ "projectId": id("prj", number), "directory": directory, "archivedAt": null, "repositories": [] })
}

fn session(number: u32, title: &str, runtime: &str, state: &str) -> Value {
    json!({
        "sessionId": id("ses", number), "environmentId": HERE, "projectId": id("prj", number), "parentSessionId": null,
        "title": title, "agent": title.to_lowercase(), "harness": "claude", "provider": null, "model": null,
        "runtime": runtime, "directory": "/work", "to": [], "task": null, "execution": null, "terminal": null,
        "state": state, "needs": null, "createdAt": number, "activeAt": number,
    })
}

fn rows<T: serde::de::DeserializeOwned>(rows: &[Value]) -> Vec<T> {
    serde_json::from_value(json!(rows)).unwrap()
}

fn names(state: &Watched) -> (Vec<String>, Vec<String>) {
    let name = |group: ProjectGroup| group.name;
    (
        project_groups(state).into_iter().map(name).collect(),
        bot_groups(state).into_iter().map(name).collect(),
    )
}

#[test]
fn a_bot_is_no_project_also_while_it_rests() {
    let mut state = empty_state("");
    with_inventory(&mut state, HERE, &[]);
    let folders = [
        project(1, "/work/shop"),
        project(2, "/home/me/.vibest/bots/juno"),
        project(3, "/home/me/.vibest/bots/ada"),
    ];
    projects_read(&mut state, HERE, &rows(&folders), 0);
    let shop = session(1, "Shop", "hc", "running");
    sessions_read(&mut state, HERE, &rows(&[shop, session(3, "Ada", "none", "running")]));
    let shown = |names: (Vec<String>, Vec<String>)| (names.0.join(" "), names.1.join(" "));
    assert_eq!(
        shown(names(&state)),
        ("shop".into(), "Ada".into()),
        "Juno comes with the history"
    );
    earlier_read(&mut state, HERE, &rows(&[session(2, "Juno", "none", "stopped")]));
    assert_eq!(
        shown(names(&state)),
        ("shop".into(), "Juno Ada".into()),
        "the oldest first"
    );
}
