//! start.ts: the start page's harness list and folder names; what the person chose for the agents they start.

use serde::{Deserialize, Serialize};
use vibest_api::types::{AgentPageDataItem as Role, IssueInfo};

use crate::harness::Harness;

fn usable(harness: &Harness) -> bool {
    harness.availability.problem().is_none()
}

/// The picked harness while it can start, else the first that can.
pub fn chosen_harness<'a>(harnesses: &'a [Harness], picked: Option<&str>) -> Option<&'a Harness> {
    let mut usable = harnesses.iter().filter(|harness| usable(harness));
    let first = usable.clone().next();
    usable.find(|harness| Some(harness.id.as_str()) == picked).or(first)
}

/// The folder with `~` for the home folder.
pub fn short_path(directory: &str, home: &str) -> String {
    match directory.strip_prefix(home) {
        Some(rest) if !home.is_empty() && (rest.is_empty() || rest.starts_with('/')) => format!("~{rest}"),
        _ => directory.into(),
    }
}

/// What the field on the start page of a project is kept under, beside those of the panes.
pub fn start_key(project: &str) -> String {
    format!("start:{project}")
}

/// The project whose start page that is; None for a pane.
pub fn start_project(key: &str) -> Option<&str> {
    key.strip_prefix("start:")
}

/// The role to keep when the person picks one of the list. The first is the default of this computer: it is taken as
/// any other and then none, which follows the default when it changes and leaves its harness and model.
pub fn kept_role<'a>(roles: &'a [Role], picked: &str) -> Option<&'a str> {
    let mut others = roles.iter().skip(1).map(|role| role.agent_id.as_str());
    others.find(|role| *role == picked)
}

/// What the person chose for the agents they start. It stays for the next one, also over a restart.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Chosen {
    pub harness: Option<String>,
    /// The name of an agent definition.
    pub role: Option<String>,
    provider: Option<String>,
    model: Option<String>,
}

impl Chosen {
    /// Another harness has other models.
    pub fn take_harness(&mut self, harness: &str) {
        if self.harness.as_deref() != Some(harness) {
            (self.provider, self.model) = (None, None);
        }
        self.harness = Some(harness.into());
    }

    pub fn take_model(&mut self, harness: &str, provider: Option<String>, model: String) {
        self.take_harness(harness);
        self.provider = provider.or(self.provider.take());
        self.model = Some(model);
    }

    /// A role brings the harness and the model that it names.
    pub fn take_role(&mut self, role: Option<&Role>) {
        self.role = role.map(|role| role.agent_id.clone());
        if let Some(role) = role.filter(|role| role.harness.is_some()) {
            self.harness.clone_from(&role.harness);
            self.provider.clone_from(&role.provider);
            self.model.clone_from(&role.model);
        }
    }

    /// The provider and the model for a start with this harness; without them it takes its own.
    pub fn runs(&self, harness: &str) -> (Option<&str>, Option<&str>) {
        match self.harness.as_deref() == Some(harness) {
            true => (self.provider.as_deref(), self.model.as_deref()),
            false => (None, None),
        }
    }
}

/// What an agent is told that starts on an issue.
pub fn issue_task(issue: &IssueInfo) -> String {
    format!("Work on I-{}: {}\n", issue.number, *issue.title)
}

/// What an agent is told that starts on a pull request. It starts in the project's folder, whose branch stays.
pub fn pull_task(number: u64, title: &str, branch: &str) -> String {
    format!("Work on pull request #{number}: {title}\nStart from its branch, {branch}, in a worktree of its own.\n")
}

/// What an agent is told that starts on a branch.
pub fn branch_task(branch: &str) -> String {
    format!("Work on the branch {branch}, in a worktree of its own.\n")
}

/// A draft with a task below what the person typed. It takes the place of the task that was there before.
pub fn with_task(draft: &str, before: Option<&str>, task: &str) -> String {
    let typed = match before {
        Some(before) => draft.replacen(before.trim_end(), "", 1),
        None => draft.into(),
    };
    match typed.trim() {
        "" => task.into(),
        typed => format!("{typed}\n\n{task}"),
    }
}

/// Whether a text still says what it was begun for: I-12, #12 or a branch.
pub fn names(text: &str, what: &str) -> bool {
    let goes_on = |letter: Option<char>| letter.is_some_and(|letter| letter.is_ascii_alphanumeric() || letter == '-');
    text.match_indices(what).any(|(at, found)| {
        let (before, after) = (&text[..at], &text[at + found.len()..]);
        !goes_on(before.chars().next_back()) && !goes_on(after.chars().next())
    })
}

/// The number herdr-app's layout starts the nth usable row by: 1 to 9, then none.
fn shortcut(nth: usize) -> String {
    if nth <= 9 { nth.to_string() } else { String::new() }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct HarnessRow {
    pub harness: String,
    pub enabled: bool,
    /// Why it cannot start, or the number that starts it in herdr-app's layout.
    pub hint: String,
}

pub fn harness_rows(harnesses: &[Harness]) -> Vec<HarnessRow> {
    let mut started = 0;
    harnesses
        .iter()
        .map(|harness| {
            let problem = harness.availability.problem();
            started += usize::from(problem.is_none());
            HarnessRow {
                harness: harness.id.clone(),
                enabled: problem.is_none(),
                hint: problem.map_or_else(|| shortcut(started), Into::into),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_task_goes_below_what_was_typed_and_another_one_takes_its_place() {
        let (one, other) = (branch_task("fix/cart"), branch_task("fix/tea"));
        assert_eq!(with_task("", None, &one), one);
        let both = with_task("Hurry.", None, &one);
        assert_eq!(both, format!("Hurry.\n\n{one}"));
        assert_eq!(with_task(&both, Some(&one), &one), both);
        assert_eq!(with_task(&both, Some(&one), &other), format!("Hurry.\n\n{other}"));
    }

    #[test]
    fn a_role_brings_its_model_and_another_harness_leaves_it() {
        let role = |role: serde_json::Value| -> Role { serde_json::from_value(role).unwrap() };
        let reviewer = role(json!({ "agentId": "reviewer", "description": "", "plugin": "agents",
            "harness": "claude", "provider": "own", "model": "opus" }));
        let general = role(json!({ "agentId": "general", "description": "", "plugin": "vibest" }));
        let mut chosen = Chosen::default();
        chosen.take_model("pi", Some("cloud".into()), "glm".into());
        assert_eq!(chosen.runs("pi"), (Some("cloud"), Some("glm")));
        assert_eq!(chosen.runs("claude"), (None, None));
        chosen.take_role(Some(&reviewer));
        assert_eq!(chosen.harness.as_deref(), Some("claude"));
        assert_eq!(chosen.runs("claude"), (Some("own"), Some("opus")));
        chosen.take_model("claude", None, "haiku".into());
        chosen.take_role(Some(&general));
        assert_eq!(chosen.runs("claude"), (Some("own"), Some("haiku")));
        chosen.take_harness("grok");
        assert_eq!(
            (chosen.runs("grok"), chosen.role.as_deref()),
            ((None, None), Some("general"))
        );
    }

    #[test]
    fn picking_the_first_role_keeps_none_and_what_it_brings() {
        let role = |id: &str, harness: &str, model: &str| -> Role {
            serde_json::from_value(json!({ "agentId": id, "description": "", "plugin": "agents",
                "harness": harness, "model": model }))
            .unwrap()
        };
        let roles = [role("reviewer", "claude", "opus"), role("general", "pi", "glm")];
        assert_eq!(kept_role(&roles, "general"), Some("general"));
        assert_eq!(kept_role(&roles, "reviewer"), None);
        let mut chosen = Chosen::default();
        chosen.take_role(Some(&roles[1]));
        chosen.take_role(Some(&roles[0]));
        chosen.take_role(None);
        assert_eq!(chosen.role, None);
        assert_eq!(chosen.harness.as_deref(), Some("claude"));
        assert_eq!(chosen.runs("claude"), (None, Some("opus")));
    }

    #[test]
    fn a_text_that_became_another_one_is_not_what_it_was_begun_for_any_more() {
        let issue = json!({
            "issueId": "iss_000000000001FixtureFixture",
            "projectId": "prj_00000000000bFixtureFixture",
            "number": 1,
            "title": "Cut the film",
            "status": "todo",
            "sessions": [],
            "artifacts": [],
            "createdAt": 1,
            "updatedAt": 1,
        });
        let issue: IssueInfo = serde_json::from_value(issue).unwrap();
        assert!(names(&format!("Hurry.\n\n{}", issue_task(&issue)), "I-1"));
        assert!(names("处理I-1的问题", "I-1"));
        assert!(!names("Fix the typo, not I-12", "I-1"));
        assert!(names(&pull_task(31, "Count the discounts", "fix/cart"), "#31"));
        assert!(names(&branch_task("fix/cart"), "fix/cart"));
        assert!(!names("Work on the branch fix/cart-2", "fix/cart"));
    }
}
