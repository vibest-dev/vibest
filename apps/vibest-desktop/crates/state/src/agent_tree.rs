//! The agents under a conversation as a tree: each under the one that started it.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::focus::{AgentCard, waits_for_you};
use crate::model::{Session, shown_status};

/// The agents the person folded (true) or opened, by session key. The others are as the settings say.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct AgentFolds(HashMap<String, bool>);

impl AgentFolds {
    pub fn is_folded(&self, agent: &Session, start_folded: bool) -> bool {
        self.0.get(&agent.key()).copied().unwrap_or(start_folded)
    }

    pub fn set(&mut self, key: &str, folded: bool) {
        self.0.insert(key.into(), folded);
    }
}

/// An agent of the tree.
#[derive(Clone, Debug, PartialEq)]
pub struct AgentRow {
    pub card: AgentCard,
    /// How many agents stand over it.
    pub depth: usize,
    /// How many stand under it, or would if it were open.
    pub under: usize,
    /// How many of those wait for the person.
    pub waiting: usize,
    pub folded: bool,
    pub pinned: bool,
}

/// The agents that are shown, from the top down. Those of one level keep the order they are given in, the pinned ones
/// before the others.
pub fn agent_tree(
    agents: &[AgentCard],
    is_pinned: impl Fn(&Session) -> bool,
    is_folded: impl Fn(&Session) -> bool,
) -> Vec<AgentRow> {
    let alone = |card: &AgentCard| AgentRow {
        card: card.clone(),
        depth: 0,
        under: 0,
        waiting: 0,
        folded: is_folded(&card.session),
        pinned: is_pinned(&card.session),
    };
    let mut agents: Vec<AgentRow> = agents.iter().map(alone).collect();
    agents.sort_by_key(|agent| !agent.pinned);
    let is_started = |agent: &AgentRow| agents.iter().any(|each| started(each, agent));
    let tops = agents.iter().filter(|agent| !is_started(agent));
    tops.flat_map(|agent| rows(agent, 0, &agents)).collect()
}

/// An agent and what is shown under it.
fn rows(agent: &AgentRow, depth: usize, agents: &[AgentRow]) -> Vec<AgentRow> {
    let own = agents.iter().filter(|each| started(agent, each));
    let below: Vec<AgentRow> = own.flat_map(|each| rows(each, depth + 1, agents)).collect();
    let (mut under, mut waiting) = (0, 0);
    for row in below.iter().filter(|row| row.depth == depth + 1) {
        under += 1 + row.under;
        waiting += usize::from(waits_for_you(shown_status(&row.card.session))) + row.waiting;
    }
    let folded = under > 0 && agent.folded;
    let row = AgentRow {
        depth,
        under,
        waiting,
        folded,
        ..agent.clone()
    };
    std::iter::once(row)
        .chain(below.into_iter().filter(|_| !folded))
        .collect()
}

fn started(agent: &AgentRow, other: &AgentRow) -> bool {
    agent.card.session.started(&other.card.session)
}
