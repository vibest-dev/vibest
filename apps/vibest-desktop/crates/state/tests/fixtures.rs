//! Runs packages/state/fixtures/*.json, which the TypeScript code computed, through the Rust port and compares every
//! projection. See docs/testing/client-state-fixtures.md.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, EnvironmentInfo, Event, IssueInfo};
use vibest_state::focus::{
    AgentCard, Attention, FocusItem, FocusKind, agent_cards, focus_of, merge_issues, open_attention,
};
use vibest_state::groups::{ProjectGroup, project_groups};
use vibest_state::harness::harness_view;
use vibest_state::machine_links::machine_links;
use vibest_state::mark::project_mark;
use vibest_state::panel_data::{FocusTarget, environment_note, focus_card_target, offline_environments, steady_agents};
use vibest_state::panel_tabs::{panel_tab_size, panel_tab_strip};
use vibest_state::project_card::{project_card, short_folder, short_path, tail_folder};
use vibest_state::watch::{ListOrder, ListRead, Lists, apply_event, empty_state, lists_read, with_inventory};
use vibest_state::{Watched, is_disconnected, project_status, session_key, status_label_of};

const CONNECTING: &str = "Connecting…";

#[derive(Deserialize)]
struct Fixture {
    steps: Vec<Value>,
    issues: HashMap<String, Vec<IssueInfo>>,
    attention: HashMap<String, Vec<AttentionInfo>>,
    expect: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Inventory {
    environment_id: String,
    data: Vec<EnvironmentInfo>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListsStep {
    environment_id: String,
    #[serde(flatten)]
    lists: Lists,
}

fn field<T: serde::de::DeserializeOwned>(step: &Value, key: &str) -> T {
    serde_json::from_value(step[key].clone()).unwrap_or_else(|e| panic!("{key} in {step}: {e}"))
}

fn run(fixture: &Fixture) -> Watched {
    let mut order = ListOrder::default();
    let mut reads: HashMap<String, ListRead> = HashMap::new();
    let mut state = empty_state(CONNECTING);
    for step in &fixture.steps {
        if step.get("inventory").is_some() {
            let inventory: Inventory = field(step, "inventory");
            with_inventory(&mut state, &inventory.environment_id, &inventory.data);
        } else if step.get("event").is_some() {
            let now: i64 = field(step, "now");
            let arrival = order.arrive(field::<Event>(step, "event"));
            for event in &arrival.apply {
                apply_event(&mut state, event, now);
            }
            if let Some(read) = arrival.read {
                reads.insert(read.environment_id.clone(), read);
            }
        } else {
            let now: i64 = field(step, "now");
            let step: ListsStep = field(step, "lists");
            if let Some(read) = reads.get(&step.environment_id)
                && let Some(held) = order.settle(read)
            {
                lists_read(&mut state, read, &step.lists, &held, now);
            }
        }
    }
    state
}

fn card_out(card: &AgentCard) -> Value {
    json!({
        "session": card.session.key(),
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
        "session": item.session.as_ref().map(|s| s.key()),
    })
}

fn projections(fixture: &Fixture, state: &Watched) -> Value {
    let groups = project_groups(state);
    let sidebar: Vec<Value> = groups
        .iter()
        .map(|group| {
            let mark = project_mark(&group.label);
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
                "key": group.key,
                "label": group.label,
                "mark": { "text": mark.text, "color": mark.color },
                "members": members,
                "tops": group.tops.iter().map(|s| s.key()).collect::<Vec<_>>(),
                "sessions": group.sessions.iter().map(|s| s.key()).collect::<Vec<_>>(),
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
                        "headline": focus.headline,
                        "needsYou": focus.needs_you.iter().map(item_out).collect::<Vec<_>>(),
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
            "group": open.group.key,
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
        .map(|r| json!({ "session": session_key(&r.environment_id, &r.session_id), "id": r.reply.id, "reply": r.reply.reply }))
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
        let got = projections(&fixture, &run(&fixture));
        if got != fixture.expect {
            panic!(
                "{} differs from the Rust port.\nexpected: {}\ngot: {}",
                path.display(),
                serde_json::to_string_pretty(&fixture.expect).unwrap(),
                serde_json::to_string_pretty(&got).unwrap()
            );
        }
    }
}

/// The state a scenario's steps leave.
fn watched(scenario: &Value) -> Watched {
    let name = scenario.as_str().expect("a scenario");
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../../../packages/state/fixtures/{name}.json"));
    run(&serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap())
}

fn group_of(input: &Value) -> ProjectGroup {
    let groups = project_groups(&watched(&input["scenario"]));
    let key = input["project"].as_str().unwrap_or_default();
    groups.into_iter().find(|g| g.key == key).expect("the project")
}

/// What the Rust port answers to a logic case, without the parts of an answer only herdr-app uses; None for a function
/// that is not ported.
fn answer(call: &str, input: &Value) -> Option<Value> {
    let text = |key: &str| input[key].as_str().unwrap_or_default();
    let number = |key: &str| input[key].as_f64().unwrap_or_default() as f32;
    Some(match call {
        "shortPath" => json!(short_path(text("directory"), text("home"))),
        "tailFolder" => json!(tail_folder(text("folder"))),
        "projectCard" => {
            let card = project_card(&group_of(input), text("home"));
            let places: Vec<Value> = card
                .places
                .iter()
                .map(|place| json!({ "machine": place.machine, "folder": place.folder }))
                .collect();
            json!({ "places": places, "agents": card.agents, "status": card.status, "lastActive": card.last_active })
        }
        "shortFolder" => json!(short_folder(text("directory"), text("root"))),
        "focusCardTarget" => {
            let key = |s: &Value| Some(session_key(s["environmentId"].as_str()?, s["sessionId"].as_str()?));
            let at = key(&input["session"]);
            let item = FocusItem {
                id: String::new(),
                title: String::new(),
                detail: String::new(),
                session: watched(&input["scenario"])
                    .sessions
                    .into_iter()
                    .find(|s| Some(s.key()) == at),
                kind: match text("kind") {
                    "session" => FocusKind::Session,
                    "issue" => FocusKind::Issue,
                    _ => FocusKind::Attention,
                },
            };
            match focus_card_target(&item) {
                Some(FocusTarget::Session(session)) => json!(session.key()),
                Some(FocusTarget::Issues) => json!("issues"),
                None => Value::Null,
            }
        }
        "steadyAgents" => steady_agents(&group_of(input).sessions, &[])
            .iter()
            .map(|card| json!(card.session.key()))
            .collect(),
        "environmentNote" => {
            let environments: Vec<EnvironmentInfo> = field(input, "environments");
            let named = environments.iter().find(|e| e.name.as_str() == text("name"));
            json!(environment_note(&environments, named.expect("the machine")))
        }
        "projectOfflineEnvironments" => {
            let environments: Vec<EnvironmentInfo> = field(input, "environments");
            offline_environments(&group_of(input), &environments)
                .iter()
                .map(|e| json!(e.name.as_str()))
                .collect()
        }
        "machineLinkRows" => machine_links(&field::<Vec<EnvironmentInfo>>(input, "environments"))
            .into_iter()
            .map(|row| {
                json!({
                    "environmentId": row.environment_id,
                    "name": row.name,
                    "note": row.note,
                    "why": row.why,
                    "login": row.login,
                })
            })
            .collect(),
        "panelTabSize" => {
            let size = panel_tab_size(number("room"));
            json!({ "width": size.width, "compact": size.compact })
        }
        "panelTabStrip" => {
            let reveal = input["reveal"].as_u64().map(|at| at as usize);
            let strip = panel_tab_strip(number("room"), number("count") as usize, number("offset"), reveal);
            json!({ "left": strip.left, "fadeLeft": strip.fade_left, "fadeRight": strip.fade_right })
        }
        _ => return None,
    })
}

/// Drops what only herdr-app uses: its icon choices, the tab under the pointer (GPUI tells the client) and the upgrade it
/// starts in a terminal. Numbers become f64, as JavaScript has them.
fn shared(value: &Value) -> Value {
    match value {
        Value::Object(fields) => fields
            .iter()
            .filter(|(key, _)| !["iconMachine", "hovered", "upgrade"].contains(&key.as_str()))
            .map(|(key, value)| (key.clone(), shared(value)))
            .collect(),
        Value::Array(items) => items.iter().map(shared).collect(),
        Value::Number(n) => json!(n.as_f64()),
        _ => value.clone(),
    }
}

#[test]
fn rust_port_answers_the_logic_cases_as_the_typescript_code_does() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../packages/state/fixtures/logic");
    let mut ported = BTreeSet::new();
    for path in [
        "branch",
        "machine-links",
        "panel-data",
        "panel-tabs",
        "project-card",
        "start",
    ] {
        // Some cases name their machines env_a, env_b or vps; the wire type wants a UUID.
        let text = std::fs::read_to_string(folder.join(format!("{path}.json")))
            .unwrap()
            .replace("env_", "00000000-0000-4000-8000-00000000000")
            .replace(
                r#""environmentId": "vps""#,
                r#""environmentId": "00000000-0000-4000-8000-00000000000f""#,
            );
        for case in serde_json::from_str::<Vec<Value>>(&text).unwrap() {
            let call = case["call"].as_str().unwrap();
            if let Some(answer) = answer(call, &case["input"]) {
                assert_eq!(shared(&answer), shared(&case["answer"]), "{}", case["rule"]);
                ported.insert(call.to_string());
            }
        }
    }
    let calls = [
        "environmentNote",
        "focusCardTarget",
        "machineLinkRows",
        "panelTabSize",
        "panelTabStrip",
        "projectCard",
        "projectOfflineEnvironments",
        "shortFolder",
        "shortPath",
        "steadyAgents",
        "tailFolder",
    ];
    assert_eq!(ported, calls.map(String::from).into());
}
