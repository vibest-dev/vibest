//! switcher.ts: the cards of Ctrl+Tab.

use std::collections::HashSet;

use serde::Serialize;

use crate::groups::ProjectGroup;
use crate::model::{AgentStatus, SessionReply, session_key, shown_status};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SwitcherCard {
    pub key: String,
    pub label: String,
    pub machine: String,
    pub working: usize,
    pub blocked: usize,
    pub done: usize,
    pub idle: usize,
    /// The newest session.
    pub latest: Option<String>,
    pub reply: Option<String>,
}

const REPLY_LINES: usize = 3;
const HERE: &str = "This computer";

/// The card selected first: the project used last before this one, or the last card when going back.
pub fn first_pick(keys: &[String], current: Option<&str>, back: bool) -> usize {
    if back {
        return keys.len().saturating_sub(1);
    }
    keys.iter()
        .position(|key| Some(key.as_str()) != current)
        .unwrap_or_default()
}

/// After the last card comes the first.
pub fn step_pick(pick: usize, count: usize, by: isize) -> usize {
    match count {
        0 => 0,
        _ => (pick as isize + by).rem_euclid(count as isize) as usize,
    }
}

fn first_lines(text: &str) -> String {
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    let shown: Vec<&str> = lines.by_ref().take(REPLY_LINES).collect();
    let more = if lines.next().is_some() { "…" } else { "" };
    shown.join("\n") + more
}

pub fn switcher_card(group: &ProjectGroup, replies: &[SessionReply]) -> SwitcherCard {
    let (mut working, mut blocked, mut done, mut idle) = (0, 0, 0, 0);
    for status in group.sessions.iter().map(shown_status) {
        match status {
            AgentStatus::Working => working += 1,
            AgentStatus::Blocked | AgentStatus::Error => blocked += 1,
            AgentStatus::Done => done += 1,
            AgentStatus::Idle => idle += 1,
            AgentStatus::Unknown => {}
        }
    }
    let sessions: HashSet<String> = group.sessions.iter().map(|s| s.key()).collect();
    let newest = replies
        .iter()
        .filter(|reply| sessions.contains(&session_key(&reply.environment_id, &reply.session_id)))
        .max_by_key(|reply| reply.reply.created);
    let mut machines: Vec<&str> = vec![];
    for member in &group.members {
        let machine = member.place.label.as_deref().unwrap_or(HERE);
        if !machines.contains(&machine) {
            machines.push(machine);
        }
    }
    SwitcherCard {
        key: group.key.clone(),
        label: group.label.clone(),
        machine: machines.join(", "),
        working,
        blocked,
        done,
        idle,
        latest: group.sessions.first().map(|s| s.session.title.clone()),
        reply: newest.map(|reply| first_lines(&reply.reply.reply)),
    }
}

/// The project that was opened last comes first, then the others in the order of the sidebar.
pub fn switcher_cards(groups: &[ProjectGroup], recent: &[String], replies: &[SessionReply]) -> Vec<SwitcherCard> {
    let mut cards: Vec<SwitcherCard> = groups.iter().map(|group| switcher_card(group, replies)).collect();
    cards.sort_by_key(|card| recent.iter().position(|key| *key == card.key).unwrap_or(usize::MAX));
    cards
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Release {
    Commit,
    Dismiss,
    Hold,
}

/// Letting go of Ctrl opens the card; leaving the window closes the switcher without opening anything.
pub fn release_action(control: bool, window_active: bool, seen_active: bool, left_window: bool) -> Release {
    if left_window || (seen_active && !window_active) {
        Release::Dismiss
    } else if window_active && !control {
        Release::Commit
    } else {
        Release::Hold
    }
}
