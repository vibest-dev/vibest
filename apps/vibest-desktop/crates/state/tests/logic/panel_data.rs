use serde_json::{Value, json};
use vibest_api::types::{EnvironmentInfo, IssueInfo, SessionRef};
use vibest_state::IssueUpdate;
use vibest_state::focus::{FocusItem, FocusKind};
use vibest_state::panel_data::{
    FocusTarget, ProjectBundle, artifact_file, artifact_rel_path, environment_note, focus_card_target, may_read,
    overview_unknown, project_offline_environments, steady_agents, with_feed_issues,
};

use crate::input::{arg, group, list, maybe, read_from, text, watched};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "mayRead" => {
            let mut state = watched(input);
            state.note = arg(input, "note");
            let environment_id = text(input, "environmentId");
            let members = group(input).members;
            let member = members
                .iter()
                .find(|member| member.place.environment_id == environment_id);
            json!(may_read(&state, member.unwrap()))
        }
        "overviewUnknown" => {
            let group = maybe(input, "project").map(|_| group(input));
            let bundle: Option<ProjectBundle> = arg(input, "bundle");
            json!(overview_unknown(group.as_ref().map(|group| &group.members[0]), bundle.as_ref()).unwrap_or_default())
        }
        "withFeedIssues" => {
            let updates: Vec<IssueUpdate> = list(input, "updates")
                .iter()
                .map(|update| {
                    let (environment_id, issue): (_, IssueInfo) = read_from(update);
                    IssueUpdate { issue, environment_id }
                })
                .collect();
            let mut bundle: ProjectBundle = arg(input, "bundle");
            with_feed_issues(&mut bundle, text(input, "projectId"), &updates);
            let issues = bundle.issues.iter();
            issues
                .map(|issue| json!({ "issueId": issue.issue_id, "status": issue.status }))
                .collect()
        }
        "steadyAgents" => steady_agents(&group(input).sessions, &[])
            .iter()
            .map(|card| card.session.key())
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
                FocusTarget::Session(session) => session.key(),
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
        "environmentNote" => {
            let environments: Vec<EnvironmentInfo> = arg(input, "environments");
            let name = text(input, "name");
            let environment = environments
                .iter()
                .find(|environment| environment.name.as_str() == name);
            json!(environment_note(&environments, environment.unwrap()))
        }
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
