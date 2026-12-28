//! From apps/vibest-desktop/crates/app/src/needs.rs; changed: the store goes there, or says what the window has to do.
//!
//! What needs the person, over all projects: the list of the page Attention, and the command that goes to the next.

use vibest_state::Session;
use vibest_state::focus::{Needed, Waiting, needed, waiting};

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
        let asks = open_asks(&self.snapshot, &self.groups);
        let has_question = |session: &Session| !self.all_asked(&session.key()).is_empty();
        let mut all = waiting(&self.snapshot.state, &self.groups, &asks, has_question);
        all.retain(|each| match each {
            Waiting::Item(ask) => !self.answered.contains(&ask_key(ask.ask.environment_id, ask.ask.info)),
            Waiting::Agent { .. } => true,
        });
        all
    }

    /// Works out how many stand there and which agents do, once for each change and not on every frame.
    pub(super) fn follow_waiting(&mut self) {
        let all = self.waiting();
        let agents = all.iter().filter_map(|each| match each {
            Waiting::Agent { session, .. } => Some(session.key()),
            Waiting::Item(_) => None,
        });
        (self.waiting_agents, self.attention) = (agents.collect(), all.len());
    }

    /// Goes on from the one with the keyboard to the one after it, so that a question can be left for later, and from the
    /// last one to the first. `selected` is what the page Attention has selected.
    pub fn go_to_next_needed(&mut self, selected: Option<&AskKey>) -> Next {
        let asks = self.open_asks();
        let all = needed(&self.snapshot.state, &self.groups, &asks);
        let pane = self.shown_key();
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
