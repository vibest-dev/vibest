//! Runs packages/state/fixtures/*.json, which the TypeScript code computed, through the Rust port and compares every
//! projection. See docs/testing/client-state-fixtures.md.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, EnvironmentInfo, Event, IssueInfo};
use vibest_state::focus::{
    AgentCard, Attention, FocusItem, FocusKind, agent_cards, focus_of, merge_issues, open_attention,
};
use vibest_state::groups::project_groups;
use vibest_state::harness::harness_view;
use vibest_state::mark::project_mark;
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
