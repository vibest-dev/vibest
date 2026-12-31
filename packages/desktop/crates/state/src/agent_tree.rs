//! The agents under a conversation as a tree: each under the one that started it.

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::focus::{AgentCard, waits_for_you};
use crate::groups::ProjectGroup;
use crate::identity::{ProjectKey, RowId};
use crate::model::{AgentStatus, Session, shown_status};

/// The agents the person folded (true) or opened, by session key. The others are as the settings say.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct AgentFolds(Vec<Fold>);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Fold {
    row: RowId,
    folded: bool,
}

impl AgentFolds {
    pub fn is_folded(&self, agent: &Session, start_folded: bool) -> bool {
        self.0
            .iter()
            .find(|f| f.row.session_ids() == Some((agent.environment_id(), agent.id())))
            .map_or(start_folded, |f| f.folded)
    }

    pub fn set(&mut self, key: &RowId, folded: bool) {
        if let Some(old) = self.0.iter_mut().find(|f| &f.row == key) {
            old.folded = folded;
        } else {
            self.0.push(Fold {
                row: key.clone(),
                folded,
            });
        }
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

#[derive(Default)]
pub struct Earlier {
    project: Option<ProjectKey>,
    count: usize,
}

impl Earlier {
    const PAGE: usize = 20;

    pub fn shown(&self, project: &ProjectKey) -> usize {
        if self.project.as_ref() == Some(project) {
            self.count
        } else {
            0
        }
    }

    pub fn toggle(&mut self, project: ProjectKey) {
        self.count = if self.shown(&project) == 0 { Self::PAGE } else { 0 };
        self.project = Some(project);
    }

    /// As many of the agents that ended as are open, and whether there are more.
    pub fn rows(&self, project: &ProjectKey, ended: &[Arc<Session>]) -> (Vec<AgentRow>, bool) {
        let count = self.shown(project);
        let rows = ended.iter().take(count).map(|s| AgentRow::earlier(s)).collect();
        (rows, ended.len() > count)
    }

    pub fn more(&mut self) {
        self.count += Self::PAGE;
    }
}

impl AgentRow {
    fn earlier(session: &Session) -> Self {
        let card = AgentCard {
            session: session.clone(),
            role: None,
            started_by: None,
            issues: vec![],
        };
        Self::new(card, false, false)
    }

    fn new(card: AgentCard, folded: bool, pinned: bool) -> Self {
        Self {
            card,
            depth: 0,
            under: 0,
            waiting: 0,
            folded,
            pinned,
        }
    }
}

/// "1 needs you", "2 need you".
pub fn need_you(count: usize) -> String {
    match count {
        1 => "1 needs you".into(),
        count => format!("{count} need you"),
    }
}

/// What the helpers of a main agent do, with the total count for narrow views.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Helpers {
    pub total: usize,
    pub words: String,
    pub need: Option<String>,
}

/// What the helpers of a main agent do, "3 agents · 2 working", and after it how many of them need the person. None
/// while all of them rest.
pub fn helpers_at_work(group: &ProjectGroup, main: &Session) -> Option<Helpers> {
    let [all, working, waiting] = tally(group, main);
    let mut words = match all {
        1 => "1 agent".to_string(),
        all => format!("{all} agents"),
    };
    if working > 0 {
        words += &format!(" · {working} working");
    }
    (working + waiting > 0).then(|| Helpers {
        total: all,
        words,
        need: (waiting > 0).then(|| need_you(waiting)),
    })
}

/// How many agents stand under one, and how many of those work and wait for the person.
fn tally(group: &ProjectGroup, agent: &Session) -> [usize; 3] {
    let own = group.sessions.iter().filter(|each| agent.started(each));
    own.fold([0; 3], |[all, working, waiting], each| {
        let (status, under) = (shown_status(each), tally(group, each));
        let works = usize::from(status == AgentStatus::Working);
        let waits = usize::from(waits_for_you(status));
        [
            all + 1 + under[0],
            working + works + under[1],
            waiting + waits + under[2],
        ]
    })
}

/// The agents that are shown, from the top down. Those of one level keep the order they are given in, but first come the
/// ones that wait for the person or have one under them that does, then the pinned ones.
pub fn agent_tree(
    agents: &[AgentCard],
    is_pinned: impl Fn(&Session) -> bool,
    is_folded: impl Fn(&Session) -> bool,
) -> Vec<AgentRow> {
    let alone = |card: &AgentCard| AgentRow::new(card.clone(), is_folded(&card.session), is_pinned(&card.session));
    let agents: Vec<AgentRow> = agents.iter().map(alone).collect();
    let is_started = |agent: &AgentRow| agents.iter().any(|each| started(each, agent));
    level(agents.iter().filter(|agent| !is_started(agent)), 0, &agents)
}

/// The agents of one level, each with what is shown under it.
fn level<'a>(of: impl Iterator<Item = &'a AgentRow>, depth: usize, agents: &[AgentRow]) -> Vec<AgentRow> {
    let mut each: Vec<Vec<AgentRow>> = of.map(|agent| rows(agent, depth, agents)).collect();
    each.sort_by_key(|rows| (!waits(&rows[0]) && rows[0].waiting == 0, !rows[0].pinned));
    each.into_iter().flatten().collect()
}

fn waits(agent: &AgentRow) -> bool {
    waits_for_you(shown_status(&agent.card.session))
}

/// An agent and what is shown under it.
fn rows(agent: &AgentRow, depth: usize, agents: &[AgentRow]) -> Vec<AgentRow> {
    let own = agents.iter().filter(|each| started(agent, each));
    let below = level(own, depth + 1, agents);
    let (mut under, mut waiting) = (0, 0);
    for row in below.iter().filter(|row| row.depth == depth + 1) {
        under += 1 + row.under;
        waiting += usize::from(waits(row)) + row.waiting;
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
