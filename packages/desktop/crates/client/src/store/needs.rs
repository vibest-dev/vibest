//! From apps/vibest-desktop/crates/app/src/needs.rs; changed: the store goes there, or says what the window has to do.
//!
//! What needs the person, over all projects: the list of the page Attention, and the command that goes to the next.

use vibest_state::focus::{Needed, Waiting, needed, waiting};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::SplitLayout;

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
        let mut all = waiting(&self.snapshot.state, &self.groups, &asks);
        all.retain(|each| match each {
            Waiting::Item(ask) => !self.answered.contains(&ask_key(ask.ask.environment_id, ask.ask.info)),
            Waiting::Agent { .. } => true,
        });
        all
    }

    /// Goes on from the one with the keyboard to the one after it, so that a question can be left for later, and from the
    /// last one to the first. `selected` is what the page Attention has selected.
    pub fn go_to_next_needed(&mut self, selected: Option<&AskKey>) -> Next {
        let asks = self.open_asks();
        let all = needed(&self.snapshot.state, &self.groups, &asks);
        let layout = self.shown_layout();
        let pane = layout.as_ref().map(SplitLayout::focused);
        let ask = selected.filter(|_| self.page == Page::Attention);
        let shown = all.iter().position(|each| match each {
            Needed::Session(each) => pane == Some(session_tab_key(each.environment_id(), each.id()).as_str()),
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
