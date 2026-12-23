//! start.ts: the start page's harness list, drafts and folder names.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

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

/// An agent a space can start.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KnownAgent {
    pub key: String,
    pub installed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AgentRow {
    pub agent: KnownAgent,
    pub enabled: bool,
    pub hint: String,
}

/// The installed agents, then two that are not. When the check `failed`, only the installed ones of last time.
pub fn agent_rows(known: &[KnownAgent], failed: bool) -> Vec<AgentRow> {
    let (installed, missing): (Vec<&KnownAgent>, Vec<&KnownAgent>) = known.iter().partition(|agent| agent.installed);
    let offered = missing.into_iter().take(if failed { 0 } else { 2 });
    let rows = installed.into_iter().zip(1..).map(|(agent, nth)| AgentRow {
        agent: agent.clone(),
        enabled: true,
        hint: shortcut(nth),
    });
    rows.chain(offered.map(|agent| AgentRow {
        agent: agent.clone(),
        enabled: false,
        hint: "not installed".into(),
    }))
    .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MenuKey {
    Up,
    Down,
}

/// The row an arrow key selects; after the last comes the first.
pub fn next_menu_hover<'a>(ids: &'a [String], current: Option<&str>, key: MenuKey) -> Option<&'a str> {
    let at = ids.iter().position(|id| Some(id.as_str()) == current);
    let next = match (key, at) {
        (MenuKey::Down, at) => ids.get(at.map_or(0, |at| at + 1)).or(ids.first()),
        (MenuKey::Up, Some(at)) if at > 0 => ids.get(at - 1),
        (MenuKey::Up, _) => ids.last(),
    };
    next.map(String::as_str)
}
