//! Reads the input of a case.

use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde_json::Value;
use vibest_state::Watched;
use vibest_state::groups::{ProjectGroup, project_groups};

use crate::scenario::{project_label, run};

pub fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../packages/state/fixtures")
}

pub fn arg<T: DeserializeOwned>(input: &Value, key: &str) -> T {
    serde_json::from_value(input[key].clone()).unwrap_or_else(|error| panic!("{key} in {input}: {error}"))
}

/// None for null.
pub fn maybe<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input[key].as_str()
}

pub fn text<'a>(input: &'a Value, key: &str) -> &'a str {
    maybe(input, key).unwrap_or_else(|| panic!("no text {key} in {input}"))
}

/// An item of the API and the environment it was read from.
pub fn read_from<T: DeserializeOwned>(item: &Value) -> (String, T) {
    let environment_id = text(item, "environmentId").into();
    let mut item = item.clone();
    item.as_object_mut().unwrap().remove("environmentId");
    let info = serde_json::from_value(item).unwrap_or_else(|error| panic!("{error}"));
    (environment_id, info)
}

pub fn list<'a>(input: &'a Value, key: &str) -> &'a [Value] {
    input[key]
        .as_array()
        .unwrap_or_else(|| panic!("no list {key} in {input}"))
}

/// The state after the `scenario`, with the terminals that run in hc.
pub fn watched(input: &Value) -> Watched {
    let path = fixtures().join(format!("{}.json", text(input, "scenario")));
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut state = run(list(&fixture, "steps"));
    for session in &mut state.sessions {
        let terminal = session
            .session
            .terminal
            .iter()
            .filter(|terminal| terminal.runtime.as_str() == "hc");
        let mut target = terminal.flat_map(|terminal| &terminal.target);
        session.address = target
            .find(|(key, _)| key.as_str() == "address")
            .map(|(_, address)| address.to_string());
    }
    state
}

pub fn groups(input: &Value) -> Vec<ProjectGroup> {
    project_groups(&watched(input))
}

/// The group of the `project`.
pub fn group(input: &Value) -> ProjectGroup {
    let key = text(input, "project");
    groups(input)
        .into_iter()
        .find(|group| project_label(&group.key) == key)
        .unwrap()
}
