//! Runs packages/state/fixtures/*.json, which the TypeScript code computed, through the Rust port and compares every
//! projection. See docs/testing/client-state-fixtures.md.

#![allow(clippy::disallowed_methods, reason = "the tests are read from files")]

mod scenario;

use std::collections::HashMap;
use std::path::Path;

use scenario::{project_label, run};
use serde::Deserialize;
use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, IssueInfo};
use vibest_state::focus::{
    AgentCard, Attention, FocusItem, FocusKind, agent_cards, focus_of, merge_issues, open_attention,
};
use vibest_state::groups::{group_key, project_groups};
use vibest_state::harness::harness_view;
use vibest_state::mark::project_mark;
use vibest_state::model::{HERE_WITHIN, environment_place, hidden_terminal_note, out_of_core};
use vibest_state::{Watched, is_disconnected, project_status, status_label_of};

#[derive(Deserialize)]
struct Fixture {
    steps: Vec<Value>,
    issues: HashMap<String, Vec<IssueInfo>>,
    attention: HashMap<String, Vec<AttentionInfo>>,
    expect: Value,
}

fn card_out(card: &AgentCard) -> Value {
    json!({
        "session": card.session.widget(),
        "status": card.session.status,
        "role": card.role,
        "startedBy": card.started_by,
        "issues": card.issues.iter().map(|issue| issue.number).collect::<Vec<_>>(),
    })
}

fn item_out(item: &FocusItem) -> Value {
    let kind = match item.kind {
        FocusKind::Session => "session",
        FocusKind::Issue => "issue",
        FocusKind::Attention => "attention",
    };
    json!({
        "kind": kind,
        "id": item.id,
        "title": item.title,
        "detail": item.detail,
        "session": item.session.as_ref().map(|s| s.widget()),
    })
}

/// The layout of Herdr lists the conversations of a project by title, this client by when they began; Overview in this
/// client shows Attention directly, not Focus::needs_you or Focus::headline.
fn without_order(mut of: Value) -> Value {
    for group in of["sidebar"].as_array_mut().into_iter().flatten() {
        if let Some(tops) = group["tops"].as_array_mut() {
            tops.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        }
    }
    if let Some(projects) = of["projects"].as_object_mut() {
        for project in projects.values_mut() {
            if let Some(focus) = project["focus"].as_object_mut() {
                focus.remove("headline");
                focus.remove("needsYou");
            }
        }
    }
    of
}

fn projections(fixture: &Fixture, state: &Watched) -> Value {
    let groups = project_groups(state);
    let sidebar: Vec<Value> = groups
        .iter()
        .map(|group| {
            let mark = project_mark(&group.name);
            let members: Vec<Value> = group
                .members
                .iter()
                .map(|member| {
                    let id = &member.place.environment_id;
                    let status = project_status(group.sessions.iter().filter(|s| s.environment_id() == id), 0);
                    json!({
                        "environmentId": id,
                        "projectId": member.project.id(),
                        "label": member.place.label,
                        "status": status,
                        "statusLabel": status_label_of(status),
                    })
                })
                .collect();
            json!({
                "key": project_label(&group.key),
                "label": group.label,
                "mark": { "text": mark.text, "color": mark.color },
                "members": members,
                "tops": group.tops.iter().map(|s| s.widget()).collect::<Vec<_>>(),
                "sessions": group.sessions.iter().map(|s| s.widget()).collect::<Vec<_>>(),
            })
        })
        .collect();
    let mut projects = serde_json::Map::new();
    for group in &groups {
        for member in &group.members {
            let environment_id = member.place.environment_id.as_str();
            let project_id = member.project.id();
            let own: Vec<IssueInfo> = fixture
                .issues
                .get(environment_id)
                .into_iter()
                .flatten()
                .filter(|issue| issue.project_id.as_str() == project_id)
                .cloned()
                .collect();
            let updates: Vec<IssueInfo> = state
                .issues
                .iter()
                .filter(|update| {
                    update.environment_id == environment_id && update.issue.project_id.as_str() == project_id
                })
                .map(|update| update.issue.clone())
                .collect();
            let issues = merge_issues(&own, &updates);
            let attention: Vec<Attention> = fixture
                .attention
                .get(environment_id)
                .into_iter()
                .flatten()
                .filter(|ask| ask.project_id.as_str() == project_id)
                .map(|info| Attention { info, environment_id })
                .collect();
            let cards = agent_cards(&group.sessions, &issues);
            let here = |list: &[AgentCard]| -> Vec<AgentCard> {
                list.iter()
                    .filter(|card| card.session.environment_id() == environment_id)
                    .cloned()
                    .collect()
            };
            let mine = vibest_state::focus::AgentCards {
                active: here(&cards.active),
                finished: here(&cards.finished),
            };
            let focus = focus_of(&mine, &issues, &attention);
            projects.insert(
                format!("{environment_id}:{project_id}"),
                json!({
                    "cards": {
                        "active": cards.active.iter().map(card_out).collect::<Vec<_>>(),
                        "finished": cards.finished.iter().map(card_out).collect::<Vec<_>>(),
                    },
                    "focus": {
                        "status": focus.status,
                        "toReview": focus.to_review.iter().map(item_out).collect::<Vec<_>>(),
                        "working": focus.working.iter().map(item_out).collect::<Vec<_>>(),
                    },
                }),
            );
        }
    }
    let attention: Vec<Value> = open_attention(&groups, |member| {
        let environment_id = member.place.environment_id.as_str();
        fixture
            .attention
            .get(environment_id)
            .into_iter()
            .flatten()
            .filter(|ask| ask.project_id.as_str() == member.project.id())
            .map(|info| Attention {
                info,
                environment_id: &member.place.environment_id,
            })
            .collect()
    })
    .iter()
    .map(|open| {
        json!({
            "group": project_label(&open.group.key),
            "environmentId": open.ask.environment_id,
            "projectId": open.ask.info.project_id,
            "attentionId": open.ask.info.attention_id,
            "disconnected": is_disconnected(state, open.ask.environment_id),
        })
    })
    .collect();
    let harnesses: Vec<Value> = state
        .local_environment_id
        .iter()
        .cloned()
        .chain(state.environments.iter().map(|e| e.environment_id.to_string()))
        .map(|environment_id| {
            let view = harness_view(state, &environment_id);
            let list: Vec<Value> = view
                .harnesses
                .iter()
                .map(|h| match &h.fix {
                    Some(fix) => json!({ "id": h.id, "availability": h.availability.as_str(), "fix": fix }),
                    None => json!({ "id": h.id, "availability": h.availability.as_str() }),
                })
                .collect();
            json!({ "environmentId": environment_id, "loading": view.loading, "failed": view.failed, "harnesses": list })
        })
        .collect();
    let replies: Vec<Value> = state
        .replies
        .iter()
        .map(|r| json!({ "session": format!("{}:{}", r.environment_id, r.session_id), "id": r.reply.id, "reply": r.reply.reply }))
        .collect();
    json!({ "note": state.note, "sidebar": sidebar, "projects": projects, "attention": attention, "harnesses": harnesses, "replies": replies })
}

#[test]
fn rust_port_computes_what_the_typescript_code_computed() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../packages/state/fixtures");
    let mut names: Vec<_> = std::fs::read_dir(&folder)
        .expect("packages/state/fixtures")
        .map(|e| e.unwrap().path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "json"))
        .collect();
    names.sort();
    assert!(!names.is_empty());
    for path in names {
        let fixture: Fixture = serde_json::from_str(&std::fs::read_to_string(&path).unwrap())
            .unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let got = without_order(projections(&fixture, &run(&fixture.steps)));
        let expect = without_order(fixture.expect);
        if got != expect {
            panic!(
                "{} differs from the Rust port.\nexpected: {}\ngot: {}",
                path.display(),
                serde_json::to_string_pretty(&expect).unwrap(),
                serde_json::to_string_pretty(&got).unwrap()
            );
        }
    }
}

#[test]
fn all_repositories_identify_a_project_or_it_belongs_to_its_folder() {
    let fixture: Fixture =
        serde_json::from_str(include_str!("../../../../../packages/state/fixtures/machines.json")).unwrap();
    let state = run(&fixture.steps);
    let mut shop = state
        .projects
        .into_iter()
        .find(|p| p.project.directory == "/Users/me/work/shop")
        .unwrap();
    let key = group_key(&shop);
    assert_eq!(
        json!(key),
        json!({"repositories": ["git.example.com/shop/api", "git.example.com/shop/web"]})
    );
    shop.project.repositories.reverse();
    shop.project.repositories.push(shop.project.repositories[0].clone());
    assert_eq!(group_key(&shop), key);
    shop.project.repositories[0].identity = None;
    assert_eq!(
        json!(group_key(&shop)),
        json!({"environmentId": shop.environment_id, "directory": shop.project.directory})
    );
}

#[test]
fn a_project_says_its_machine_or_folder_while_another_has_its_name() {
    let machines = include_str!("../../../../../packages/state/fixtures/machines.json");
    let fixture: Fixture = serde_json::from_str(machines).unwrap();
    let mut state = run(&fixture.steps);
    let notes = state.projects.iter().find(|p| p.project.directory == "/Users/me/notes");
    let notes = notes.unwrap().clone();
    let there = state.environments[0].environment_id.to_string();
    let copy = |environment_id: &str, directory: &str| {
        let mut copy = notes.clone();
        copy.environment_id = environment_id.into();
        copy.project.directory = directory.into();
        copy
    };
    let named = |state: &Watched| -> Vec<(String, Option<String>)> {
        let groups = project_groups(state).into_iter().filter(|group| group.name == "notes");
        groups.map(|group| (group.label, group.machine)).collect()
    };
    let far = ("notes".to_string(), Some("mac-mini".to_string()));

    state.projects.push(copy(&there, "/Users/me/notes"));
    assert_eq!(named(&state), [("notes".into(), None), far.clone()]);

    state.projects.push(copy(&notes.environment_id, "/Users/me/old/notes"));
    let [first, second] = ["…/me/notes", "…/old/notes"].map(|folder| (folder.to_string(), None));
    assert_eq!(named(&state), [first, far, second]);
}

#[test]
fn a_terminal_this_machine_does_not_show_has_vibestds_reason() {
    let machines = include_str!("../../../../../packages/state/fixtures/machines.json");
    let mut fixture: Fixture = serde_json::from_str(machines).unwrap();
    let note = "mac-mini is not a machine of this herdr-core";
    let mini = &mut fixture.steps[0]["inventory"]["data"][0];
    mini["here"] = json!([{ "runtime": "hc", "visible": false, "note": note }]);
    let there = mini["environmentId"].clone();
    let state = run(&fixture.steps);
    let mut sessions = state.sessions.iter().filter(|s| there == s.environment_id());
    let runs = sessions.find(|s| s.session.terminal.is_some()).unwrap();
    assert_eq!(hidden_terminal_note(&state, &runs.session).as_deref(), Some(note));
}

#[test]
fn a_machine_that_is_away_is_not_called_unknown() {
    let machines = include_str!("../../../../../packages/state/fixtures/machines.json");
    let fixture: Fixture = serde_json::from_str(machines).unwrap();
    let mut state = run(&fixture.steps);
    let why = |state: &Watched, at: usize| {
        let machine = state.environments[at].environment_id.to_string();
        out_of_core(state, &environment_place(state, &machine))
    };
    assert_eq!(why(&state, 0), None);
    assert!(why(&state, 1).unwrap().starts_with("devbox cannot be reached"));

    state.environments[0].here = None;
    let unknown = format!("herdr-core on {HERE_WITHIN} does not know mac-mini.");
    assert_eq!(why(&state, 0), Some(unknown));
}
