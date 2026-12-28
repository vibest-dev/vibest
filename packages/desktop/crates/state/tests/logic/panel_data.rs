use serde_json::{Value, json};
use vibest_api::types::{EnvironmentInfo, IssueInfo, SessionRef};
use vibest_state::focus::{FocusItem, FocusKind, card_issues};
use vibest_state::panel_data::{
    FocusTarget, agent_line, artifact_file, artifact_rel_path, focus_card_target, project_offline_environments,
    steady_agents,
};

use crate::input::{arg, group, maybe, text, watched};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "steadyAgents" => steady_agents(&group(input).sessions, &[])
            .iter()
            .map(|card| card.session.widget())
            .collect(),
        "cardIssues" => card_issues(&arg::<Vec<IssueInfo>>(input, "issues"))
            .iter()
            .map(|issue| json!(issue.number))
            .collect(),
        "agentLine" => {
            let issues: Vec<f32> = arg(input, "issues");
            let [room, gap, more, branch] = ["room", "gap", "more", "branch"].map(|name| arg(input, name));
            let line = agent_line(room, gap, &issues, more, branch);
            json!({ "issues": line.issues, "branch": line.branch })
        }
        "focusCardTarget" => {
            let item = FocusItem {
                id: "item".into(),
                title: String::new(),
                detail: String::new(),
                kind: match text(input, "kind") {
                    "session" => FocusKind::Session,
                    "issue" => FocusKind::Issue,
                    _ => FocusKind::Attention,
                },
                session: arg::<Option<SessionRef>>(input, "session").and_then(|wanted| {
                    let mut sessions = watched(input).sessions.into_iter();
                    sessions.find(|s| s.is(&wanted.environment_id, &wanted.session_id))
                }),
            };
            json!(focus_card_target(&item).map(|target| match target {
                FocusTarget::Session(session) => session.widget(),
                FocusTarget::Issues => "issues".into(),
            }))
        }
        "artifactRelPath" => json!(artifact_rel_path(text(input, "ref"))),
        "artifactFile" => json!(artifact_file(
            &arg(input, "folder"),
            text(input, "rel"),
            maybe(input, "machine"),
            text(input, "label")
        )),
        "projectOfflineEnvironments" => {
            let environments: Vec<EnvironmentInfo> = arg(input, "environments");
            project_offline_environments(&group(input), &environments)
                .iter()
                .map(|environment| environment.name.as_str())
                .collect()
        }
        _ => panic!("unknown call {call}"),
    }
}
