//! From apps/vibest-desktop/crates/app/src/needs.rs; changed: the store goes there, or says what the window has to do.
//!
//! What needs the person, over all projects: the list of the page Attention, and the command that goes to the next.

use std::collections::{BTreeMap, HashSet};

use vibest_state::Session;
use vibest_state::focus::{Needed, Waiting, needed, waiting};
use vibest_state::identity::ProjectKey;

use super::{AskKey, Page, Store, ask_key, open_asks};

/// Where the command led.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Next {
    /// To a session, which is on screen now.
    Session,
    /// To the page Attention, which has to select this.
    Ask(AskKey),
    /// Nowhere; this says why.
    Nothing(&'static str),
}

impl Store {
    /// What stands on the page Attention, the newest first, without what was answered here.
    pub fn waiting(&self) -> Vec<Waiting<'_, '_>> {
        // An agent whose item was answered here waits no more, also before vibestd says so.
        let asks = open_asks(&self.snapshot, self.everyone());
        let has_question = |session: &Session| !self.all_asked(&session.key()).is_empty();
        let mut all = waiting(&self.snapshot.state, self.everyone(), &asks, has_question);
        all.retain(|each| match each {
            Waiting::Item(ask) => !self.answered.contains(&ask_key(ask.ask.environment_id, ask.ask.info)),
            Waiting::Agent { .. } => true,
        });
        all
    }

    /// Works out how many stand there and which agents do, once for each change and not on every frame.
    pub(super) fn follow_waiting(&mut self) {
        let (mut count, mut agents) = (BTreeMap::new(), HashSet::new());
        for each in self.waiting() {
            *count.entry(each.group().key.clone()).or_default() += 1;
            if let Waiting::Agent { session, .. } = each {
                agents.insert(session.key());
            }
        }
        (self.attention, self.waiting_agents) = (count, agents);
    }

    /// How many stand on the page Attention.
    pub fn attention_count(&self) -> usize {
        self.attention.values().sum()
    }

    /// How many of them are of one project.
    pub fn attention_in(&self, project: &ProjectKey) -> usize {
        self.attention.get(project).copied().unwrap_or_default()
    }

    /// Goes on from the one with the keyboard to the one after it, so that a question can be left for later, and from the
    /// last one to the first. `selected` is what the page Attention has selected.
    pub fn go_to_next_needed(&mut self, selected: Option<&AskKey>) -> Next {
        let asks = self.open_asks();
        let all = needed(&self.snapshot.state, self.everyone(), &asks);
        let pane = self.shown_key().or_else(|| self.bot_pane().cloned());
        let ask = selected.filter(|_| self.page == Page::Attention);
        let shown = all.iter().position(|each| match each {
            Needed::Session(each) => pane.as_ref() == Some(&each.key()),
            Needed::Ask(each) => ask == Some(&ask_key(each.environment_id, each.info)),
        });
        let next = match shown {
            Some(at) if all.len() > 1 => all.get((at + 1) % all.len()),
            Some(_) => None,
            None => all.first(),
        };
        match next.copied() {
            Some(Needed::Session(session)) => {
                let (environment_id, session_id) = (session.environment_id().to_string(), session.id().to_string());
                self.open_session(&environment_id, &session_id);
                Next::Session
            }
            Some(Needed::Ask(ask)) => {
                let ask = ask_key(ask.environment_id, ask.info);
                self.open(Page::Attention);
                Next::Ask(ask)
            }
            None if shown.is_some() => Next::Nothing("Nothing else needs you"),
            None => Next::Nothing("Nothing needs you"),
        }
    }
}
