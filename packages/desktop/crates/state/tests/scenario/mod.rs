//! Applies the wire steps of a scenario (packages/state/fixtures/*.json) as the app applies them.

use std::collections::HashMap;

use serde::Deserialize;
use serde_json::Value;
use vibest_api::types::{
    EnvironmentInfo, EnvironmentInfoKind, Event, HarnessInfo, ProjectInfo, SessionInfo, SessionStatus,
};
use vibest_state::Watched;
use vibest_state::harness::harnesses_connected;
use vibest_state::identity::ProjectKey;
use vibest_state::watch::{
    List, Reads, apply_event, empty_state, projects_read, read_ended, sessions_read, statuses_read, with_inventory,
};

// The shared TypeScript fixtures still print a single project label for multiple repositories.
pub fn project_label(project: &ProjectKey) -> String {
    match project {
        ProjectKey::Repositories { repositories } => repositories.join("+"),
        ProjectKey::Folder { .. } => project.to_string(),
    }
}

const CONNECTING: &str = "Connecting…";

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
    projects: Vec<ProjectInfo>,
    sessions: Vec<SessionInfo>,
    statuses: Vec<SessionStatus>,
    harnesses: Vec<HarnessInfo>,
    local_kind: Option<EnvironmentInfoKind>,
    peer: Option<EnvironmentInfo>,
}

fn field<T: serde::de::DeserializeOwned>(step: &Value, key: &str) -> T {
    serde_json::from_value(step[key].clone()).unwrap_or_else(|e| panic!("{key} in {step}: {e}"))
}

pub fn run(steps: &[Value]) -> Watched {
    let mut reads = Reads::default();
    let mut started: HashMap<String, Vec<(List, u64)>> = HashMap::new();
    let mut state = empty_state(CONNECTING);
    for step in steps {
        if step.get("inventory").is_some() {
            let inventory: Inventory = field(step, "inventory");
            with_inventory(&mut state, &inventory.environment_id, &inventory.data);
        } else if step.get("event").is_some() {
            let now: i64 = field(step, "now");
            let event: Event = field(step, "event");
            if let Event::ServerConnected(e) = &event {
                let at = e.environment_id.to_string();
                let lists = [List::Projects, List::Sessions, List::Harnesses];
                let lists = lists.map(|list| (list.clone(), reads.start(&at, list)));
                started.insert(at, lists.into());
            }
            reads.arrive(&event);
            apply_event(&mut state, &event, now);
        } else {
            let now: i64 = field(step, "now");
            let step: ListsStep = field(step, "lists");
            let at = &step.environment_id;
            for (list, read) in started.remove(at).unwrap_or_default() {
                let Some(since) = reads.settle(at, list.clone(), read) else {
                    continue;
                };
                match list {
                    List::Projects => projects_read(&mut state, at, &step.projects, now),
                    List::Sessions => {
                        sessions_read(&mut state, at, &step.sessions);
                        statuses_read(&mut state, &step.statuses);
                    }
                    _ => harnesses_connected(&mut state, at, &step.harnesses),
                }
                for event in &since {
                    apply_event(&mut state, event, now);
                }
                read_ended(&mut state, at, list, Ok(()));
            }
            if let Some(peer) = &step.peer {
                let mut machines = state.environments.iter_mut();
                if let Some(machine) = machines.find(|e| e.environment_id == peer.environment_id) {
                    machine.here = peer.here.clone();
                }
            }
            if state.local_environment_id.as_ref() == Some(at) {
                state.local_kind = step.local_kind;
            }
        }
    }
    state
}
