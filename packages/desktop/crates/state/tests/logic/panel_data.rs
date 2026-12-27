use serde_json::{Value, json};
use vibest_api::types::{EnvironmentInfo, SessionRef};
use vibest_state::focus::{FocusItem, FocusKind};
use vibest_state::panel_data::{
    FocusTarget, artifact_file, artifact_rel_path, focus_card_target, project_offline_environments, steady_agents,
};

use crate::input::{arg, group, maybe, text, watched};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "steadyAgents" => steady_agents(&group(input).sessions, &[])
            .iter()
            .map(|card| card.session.widget())
            .collect(),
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
