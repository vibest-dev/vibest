//! Runs packages/state/fixtures/logic/*.json: a file for each module, a case for each rule, with what the TypeScript code
//! answered. See docs/testing/client-state-fixtures.md.

#![allow(clippy::disallowed_methods, reason = "the tests are read from files")]

mod input;
#[path = "../scenario/mod.rs"]
mod scenario;

mod attention;
mod automations;
mod branch;
mod changes;
mod confirm_text;
mod file_meta;
mod git_refs;
mod library;
mod machine_links;
mod panel_data;
mod panel_state;
mod panel_tabs;
mod project_card;
mod project_page;
mod project_tabs;
mod pulls;
mod start;
mod status;
mod worktrees;
mod zoom;

use serde::Deserialize;
use serde_json::{Value, json};
use vibest_state::model::{HERE, HERE_WITHIN};

#[derive(Deserialize)]
struct Case {
    rule: String,
    call: String,
    input: Value,
    answer: Value,
}

/// A field that is null and one that is not there mean the same, as do 1 and 1.0.
fn normal(value: Value) -> Value {
    match value {
        Value::Object(fields) => fields
            .into_iter()
            .filter(|(_, value)| !value.is_null())
            .map(|(key, value)| (key, normal(value)))
            .collect(),
        Value::Array(items) => items.into_iter().map(normal).collect(),
        Value::Number(number) => json!(number.as_f64()),
        other => other,
    }
}

/// What only the layout does: Kit's menus move their own selection, the store decides when a start page closes, a
/// machine that is away says so without the words of ssh, no key selects a tab by its number, the client's tabs are as
/// wide as their words, each start page has a field of its own, and only the layout reads string-keyed tab files.
const ONLY_LAYOUT: [&str; 13] = [
    "agentRows",
    "nextMenuHover",
    "closeStartPage",
    "switchDraft",
    "projectAfterLastTab",
    "previousProjectTab",
    "environmentNote",
    "parseProjectTabs",
    "projectTabAtIndex",
    "panelTabSize",
    "panelTabControls",
    "panelTabStrip",
    "firstPrompt",
];

/// What the client says in other words than the layout.
fn own_words(answer: Value) -> Value {
    let own = [
        ("This computer", HERE),
        ("this computer", HERE_WITHIN),
        ("this machine", HERE_WITHIN),
        ("detached at ", "commit "),
        ("detached ", "commit "),
        ("no upstream", "not pushed yet"),
        // "Running" counts the agents that work.
        ("5 agents running · 3 working", "3 agents running"),
        ("5 agents running · 2 working", "2 agents running"),
    ];
    match answer {
        Value::Object(fields) => fields.into_iter().map(|(key, value)| (key, own_words(value))).collect(),
        Value::Array(items) => items.into_iter().map(own_words).collect(),
        Value::String(text) => own
            .iter()
            .fold(text, |text, (theirs, ours)| text.replace(theirs, ours))
            .into(),
        other => other,
    }
}

fn check(module: &str, answer: fn(&str, &Value) -> Value) {
    let path = input::fixtures().join(format!("logic/{}.json", module.replace('_', "-")));
    let cases: Vec<Case> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut wrong = vec![];
    for case in cases {
        // Only the layout has spaces.
        if ONLY_LAYOUT.contains(&case.call.as_str())
            || case.input.get("space").is_some()
            || case.input["spaces"].as_array().is_some_and(|spaces| !spaces.is_empty())
        {
            continue;
        }
        let expected = if module == "project_tabs" {
            project_tabs::expected(case.answer, &case.input, &case.call)
        } else {
            case.answer
        };
        let (expected, got) = (normal(own_words(expected)), normal(answer(&case.call, &case.input)));
        if got != expected {
            wrong.push(format!(
                "{}: {}\n  expected {expected}\n  got      {got}",
                case.call, case.rule
            ));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

macro_rules! modules {
    ($($module:ident)+) => {
        const MODULES: &[&str] = &[$(stringify!($module)),+];
        $(
            #[test]
            fn $module() {
                check(stringify!($module), $module::answer);
            }
        )+
    };
}

modules! {
    attention automations branch changes confirm_text file_meta git_refs library machine_links panel_data panel_state
    panel_tabs project_card project_page project_tabs pulls start status worktrees zoom
}

#[test]
fn every_fixture_has_a_module() {
    let mut files: Vec<String> = std::fs::read_dir(input::fixtures().join("logic"))
        .unwrap()
        .map(|entry| {
            entry
                .unwrap()
                .path()
                .file_stem()
                .unwrap()
                .to_str()
                .unwrap()
                .replace('-', "_")
        })
        // The layout has another page of issues.
        .filter(|module| !["issues", "space_tabs", "space_tree", "switcher"].contains(&module.as_str()))
        .collect();
    files.sort();
    assert_eq!(files, MODULES);
}
