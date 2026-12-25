//! start.ts: the start page's harness list, drafts and folder names.

use std::collections::HashMap;

use serde::Serialize;
use vibest_api::types::IssueInfo;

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

/// Keeps the draft of the project that was shown and gives the draft of the one that is shown now.
pub fn switch_draft(drafts: &mut HashMap<String, String>, from: Option<&str>, current: &str, to: &str) -> String {
    if let Some(from) = from {
        drafts.insert(from.into(), current.into());
    }
    drafts.get(to).cloned().unwrap_or_default()
}

pub fn first_prompt(text: &str) -> &str {
    text.trim()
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

/// A draft with a task below it, once.
pub fn with_task(draft: &str, task: &str) -> String {
    match draft.trim_end() {
        "" => task.into(),
        draft if draft.contains(task.trim_end()) => format!("{draft}\n"),
        draft => format!("{draft}\n\n{task}"),
    }
}

/// The key that starts the nth usable row: 1 to 9, then none.
fn shortcut(nth: usize) -> String {
    if nth <= 9 { nth.to_string() } else { String::new() }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct HarnessRow {
    pub harness: String,
    pub enabled: bool,
    /// The number that starts it, or why it cannot start.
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
    use super::*;

    #[test]
    fn a_task_goes_below_what_was_typed_and_only_once() {
        let task = branch_task("fix/cart");
        assert_eq!(with_task("", &task), task);
        let both = with_task("Hurry.", &task);
        assert_eq!(both, format!("Hurry.\n\n{task}"));
        assert_eq!(with_task(&both, &task), both);
    }
}
