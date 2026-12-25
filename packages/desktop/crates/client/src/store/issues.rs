//! From apps/vibest-desktop/crates/app/src/ui/panel/issues.rs; changed: these are methods of the store.
//!
//! What a person does with an issue: a new one, another status, another title, and the artifact it leads to.

use serde_json::json;
use vibest_api::types::{IssueCreateInput, IssueInfo, IssueStatus, IssueUpdateInput, ProjectFolder};
use vibest_api::{Error, Target};
use vibest_state::model::HERE_WITHIN;
use vibest_state::panel_data::artifact_file;
use vibest_state::panel_state::PanelItem;

use super::{ProjectData, Store};

pub(super) fn target(data: &ProjectData) -> Target {
    Target::project(&data.member.place.environment_id, data.member.project.id())
}

impl Store {
    /// Makes an issue in the project on screen, and leads to it.
    pub fn create_issue(&self, title: String) {
        let Some(target) = self.project().map(target) else {
            return;
        };
        let client = self.client().clone();
        let input = IssueCreateInput {
            title,
            status: None,
            sessions: vec![],
            artifacts: vec![],
        };
        let answer = async move { client.issue_create(&target, &input).await };
        let show = |store: &mut Self, answer: Result<IssueInfo, Error>| match answer {
            Ok(issue) => store.show_issue(&issue.issue_id),
            Err(error) => store.fail("Couldn't create the issue", error.message()),
        };
        self.after(answer, show).detach();
    }

    pub fn set_issue_status(&self, issue: &IssueInfo, status: IssueStatus) {
        let change = IssueUpdateInput {
            status: Some(status),
            ..IssueUpdateInput::default()
        };
        self.change_shown_issue(issue, change);
    }

    pub fn set_issue_title(&self, issue: &IssueInfo, title: String) {
        let change = IssueUpdateInput {
            title: Some(title),
            ..IssueUpdateInput::default()
        };
        self.change_shown_issue(issue, change);
    }

    /// Links a session to an issue, whose project may not be on screen any more.
    pub(super) fn link_issue(&self, target: Target, issue: &IssueInfo, environment_id: &str, session_id: &str) {
        let session = json!({ "environmentId": environment_id, "sessionId": session_id });
        let change = IssueUpdateInput {
            add_sessions: serde_json::from_value(session).into_iter().collect(),
            ..IssueUpdateInput::default()
        };
        self.change_issue(target, issue, change);
    }

    fn change_shown_issue(&self, issue: &IssueInfo, change: IssueUpdateInput) {
        if let Some(target) = self.project().map(target) {
            self.change_issue(target, issue, change);
        }
    }

    fn change_issue(&self, target: Target, issue: &IssueInfo, change: IssueUpdateInput) {
        let client = self.client().clone();
        let (issue_id, number) = (issue.issue_id.to_string(), issue.number);
        let answer = async move { client.issue_update(&target, &issue_id, &change).await };
        let tell = move |store: &mut Self, answer: Result<IssueInfo, Error>| {
            if let Err(error) = answer {
                store.fail(format!("Couldn't update I-{number}"), error.message());
            }
        };
        self.after(answer, tell).detach();
    }

    /// Shows an artifact in the panel, as a file of the project's folder. The path is the one below the folder of
    /// artifacts.
    pub fn open_artifact(&mut self, path: &str) {
        let Some((group, data)) = self.group().zip(self.project()) else {
            return;
        };
        let (path, place) = (path.to_string(), &data.member.place);
        let failed = format!("Couldn't open {path}");
        if let (Some(label), None) = (&place.label, &place.machine) {
            let why = format!("herdr-core on {HERE_WITHIN} does not know {label}.");
            return self.fail(failed, why);
        }
        let (label, machine) = (group.label.clone(), place.machine.clone());
        let (client, target) = (self.client().clone(), target(data));
        let folder = async move { client.project_current(&target).await };
        let open = move |store: &mut Self, folder: Result<ProjectFolder, Error>| match folder {
            Ok(folder) => {
                let file = artifact_file(&folder, &path, machine.as_deref(), &label);
                store.open_item(PanelItem::File(file), true);
            }
            Err(error) => store.fail(failed, error.message()),
        };
        self.after(folder, open).detach();
    }
}
