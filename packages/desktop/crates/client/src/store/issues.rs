//! From apps/vibest-desktop/crates/app/src/ui/panel/issues.rs; changed: these are methods of the store.
//!
//! What a person does with an issue: a new one, another status, another title, and the artifact it leads to.

use serde_json::json;
use vibest_api::types::{IssueCreateInput, IssueInfo, IssueStatus, IssueUpdateInput, ProjectFolder};
use vibest_api::{Error, Target};
use vibest_state::attention_links::AttentionLink;
use vibest_state::model::out_of_core;
use vibest_state::panel_data::artifact_file;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::IssueRef;

use super::Store;
use super::project::issues_problem;
use crate::model::issue_in;

fn target(at: &IssueRef) -> Target {
    Target::project(&at.environment_id, &at.project_id)
}

impl Store {
    pub fn issue(&self, at: &IssueRef) -> Option<&IssueInfo> {
        issue_in(self.snapshot(), &at.environment_id, &at.project_id, &at.issue_id)
    }

    /// The issue an Attention link (`I-31` or `iss_...`) leads to, in the item's environment and project.
    pub fn linked_issue(&self, environment_id: &str, project_id: &str, link: &AttentionLink) -> Option<&IssueInfo> {
        let snapshot = self.snapshot();
        let updates = snapshot
            .state
            .issues
            .iter()
            .filter(|u| u.environment_id == environment_id && u.issue.project_id.as_str() == project_id)
            .map(|u| &u.issue);
        let listed = snapshot
            .issues
            .get(environment_id)
            .and_then(|all| all.get(project_id))
            .into_iter()
            .flatten();
        let mut issues = updates.chain(listed);
        match link.number {
            Some(number) => issues.find(|issue| issue.number.get() == number),
            None => issues.find(|issue| issue.issue_id.as_str() == link.target),
        }
    }

    /// Why an issue cannot be read now.
    pub fn issue_problem(&self, at: &IssueRef) -> Option<String> {
        issues_problem(self.snapshot(), &at.environment_id)
    }

    /// Makes an issue in the project on screen, and opens its page.
    pub fn create_issue(&self, title: String) {
        let Some(member) = self.project().map(|data| &data.member) else {
            return;
        };
        let environment_id = member.place.environment_id.clone();
        let target = Target::project(&environment_id, member.project.id());
        let client = self.client().clone();
        let input = IssueCreateInput {
            title,
            status: None,
            sessions: vec![],
            artifacts: vec![],
        };
        let answer = async move { client.issue_create(&target, &input).await };
        let show = move |store: &mut Self, answer: Result<IssueInfo, Error>| match answer {
            Ok(issue) => store.show_issue(&IssueRef::of(&environment_id, &issue)),
            Err(error) => store.fail("Couldn't create the issue", error.message()),
        };
        self.after(answer, show).detach();
    }

    pub fn set_issue_status(&self, at: IssueRef, status: IssueStatus) {
        let change = IssueUpdateInput {
            status: Some(status),
            ..IssueUpdateInput::default()
        };
        self.change_issue(at, change);
    }

    pub fn set_issue_title(&self, at: IssueRef, title: String) {
        let change = IssueUpdateInput {
            title: Some(title),
            ..IssueUpdateInput::default()
        };
        self.change_issue(at, change);
    }

    /// Links a session to an issue, whose project may not be on screen any more.
    pub(super) fn link_issue(&self, at: IssueRef, environment_id: &str, session_id: &str) {
        let session = json!({ "environmentId": environment_id, "sessionId": session_id });
        let change = IssueUpdateInput {
            add_sessions: serde_json::from_value(session).into_iter().collect(),
            ..IssueUpdateInput::default()
        };
        self.change_issue(at, change);
    }

    fn change_issue(&self, at: IssueRef, change: IssueUpdateInput) {
        let client = self.client().clone();
        let number = at.number;
        let answer = async move { client.issue_update(&target(&at), &at.issue_id, &change).await };
        let tell = move |store: &mut Self, answer: Result<IssueInfo, Error>| {
            if let Err(error) = answer {
                store.fail(format!("Couldn't update I-{number}"), error.message());
            }
        };
        self.after(answer, tell).detach();
    }

    /// Shows an artifact of an issue in the panel, as a file of its project's folder. The path is the one below the folder
    /// of artifacts.
    pub fn open_artifact(&mut self, at: &IssueRef, path: &str) {
        if self.group().is_none() {
            let project = self.groups.iter().find_map(|group| {
                group
                    .members
                    .iter()
                    .any(|m| m.place.environment_id == at.environment_id && m.project.id() == at.project_id)
                    .then(|| group.key.clone())
            });
            if let Some(project) = project {
                self.open(super::Page::Project(project));
            }
        }
        let member = self.member_at(&at.environment_id, &at.project_id);
        let Some((group, member)) = self.group().zip(member) else {
            return;
        };
        let (path, place) = (path.to_string(), &member.place);
        let failed = format!("Couldn't open {path}");
        if let Some(why) = out_of_core(&self.snapshot().state, place) {
            return self.fail(failed, why);
        }
        let (label, machine) = (group.label.clone(), place.machine.clone());
        let (client, target) = (self.client().clone(), target(at));
        let folder = async move { client.project_current(&target).await };
        let open = move |store: &mut Self, folder: Result<ProjectFolder, Error>| match folder {
            Ok(folder) => {
                let file = artifact_file(&folder, &path, machine.as_deref(), &label);
                store.open_item(PanelItem::File(file), false);
            }
            Err(error) => store.fail(failed, error.message()),
        };
        self.after(folder, open).detach();
    }
}
