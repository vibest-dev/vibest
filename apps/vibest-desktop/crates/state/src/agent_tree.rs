//! The agents under a conversation as a tree: each under the one that started it.

use std::collections::HashSet;

use crate::focus::{AgentCard, waits_for_you};
use crate::model::{AgentStatus, shown_status};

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
}

/// The agents that are shown, from the top down, those of one level in the order they are given in. `folded` has the
/// keys of the folded ones.
pub fn agent_tree(agents: &[AgentCard], folded: &HashSet<String>, show_finished: bool) -> Vec<AgentRow> {
    let started = |agent: &AgentCard| agents.iter().any(|each| each.session.started(&agent.session));
    let tops = agents.iter().filter(|agent| !started(agent));
    tops.flat_map(|agent| rows(agent, 0, agents, folded, show_finished))
        .collect()
}

/// How many agents show only with the finished ones.
pub fn finished_agents(agents: &[AgentCard]) -> usize {
    agents.iter().filter(|agent| is_finished(agent, agents)).count()
}

/// An agent and what is shown under it.
fn rows(
    agent: &AgentCard,
    depth: usize,
    agents: &[AgentCard],
    folded: &HashSet<String>,
    show_finished: bool,
) -> Vec<AgentRow> {
    if !show_finished && is_finished(agent, agents) {
        return vec![];
    }
    let below: Vec<AgentRow> = started_by(agent, agents)
        .flat_map(|each| rows(each, depth + 1, agents, folded, show_finished))
        .collect();
    let (mut under, mut waiting) = (0, 0);
    for row in below.iter().filter(|row| row.depth == depth + 1) {
        under += 1 + row.under;
        waiting += usize::from(waits_for_you(shown_status(&row.card.session))) + row.waiting;
    }
    let folded = under > 0 && folded.contains(&agent.session.key());
    let row = AgentRow {
        card: agent.clone(),
        depth,
        under,
        waiting,
        folded,
    };
    std::iter::once(row)
        .chain(below.into_iter().filter(|_| !folded))
        .collect()
}

/// A quiet agent with only quiet ones under it. One that is done, failed or waits still has something to say.
fn is_finished(agent: &AgentCard, agents: &[AgentCard]) -> bool {
    matches!(shown_status(&agent.session), AgentStatus::Idle | AgentStatus::Unknown)
        && started_by(agent, agents).all(|each| is_finished(each, agents))
}

fn started_by<'a>(agent: &'a AgentCard, agents: &'a [AgentCard]) -> impl Iterator<Item = &'a AgentCard> {
    agents.iter().filter(move |each| agent.session.started(&each.session))
}
