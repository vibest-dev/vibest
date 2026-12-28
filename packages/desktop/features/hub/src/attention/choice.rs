//! What the person chose in each place that lists what waits: the page Attention, over every project, and the tab of a
//! project in its panel. One of them is on screen at a time.

use std::collections::HashMap;

use vibest_api::types::AttentionInfo;
use vibest_client::store::{AskKey, Page, Store, ask_key};
use vibest_state::focus::{self, OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_tabs::PanelTab;

use crate::form::Form;

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Place {
    Page,
    Tab(ProjectKey),
}

impl Place {
    pub fn on_screen(store: &Store) -> Option<Self> {
        if *store.page() == Page::Attention {
            return Some(Self::Page);
        }
        let project = store.group().filter(|_| store.shows(PanelTab::Attention))?;
        Some(Self::Tab(project.key.clone()))
    }

    /// What waits there, the newest first.
    pub fn open<'s>(&self, store: &'s Store) -> Vec<Waiting<'s, 's>> {
        let mut open = store.waiting();
        if let Self::Tab(project) = self {
            open.retain(|each| each.group().key == *project);
        }
        open
    }
}

#[derive(Default)]
pub(super) struct Choice {
    /// What stands beside the list, or in its place. Only `follow` sets it.
    pub shown: Option<Shown>,
    /// The item or the session to show next.
    pub picked: Option<AskKey>,
    /// Whether the person opened what is shown. Where there is no room for both, the list stands there otherwise.
    pub is_open: bool,
}

pub(super) struct Shown {
    pub key: AskKey,
    /// The key of its project.
    pub group: ProjectKey,
    pub what: What,
    /// Whether it was closed elsewhere while the person wrote an answer. It is kept until they go to another one or
    /// leave the place.
    pub is_closed: bool,
    /// What was written for a question of an agent that was answered elsewhere.
    pub lost: Option<String>,
}

pub(super) enum What {
    /// An item as it was when it was last open.
    Item(Box<AttentionInfo>),
    /// What an agent asked, in one line: the headline once it waits no more.
    Agent(String),
}

impl Choice {
    /// The key of what is shown, or will be.
    pub fn key(&self) -> Option<&AskKey> {
        self.picked.as_ref().or(self.shown.as_ref().map(|shown| &shown.key))
    }

    /// Whether the person wrote an answer for what is shown that was not sent.
    pub fn has_unsent(&self, forms: &HashMap<AskKey, Form>) -> bool {
        let is_filled_in = |key: &AskKey| forms.get(key).is_some_and(Form::is_filled_in);
        let shown = self.shown.as_ref();
        shown.is_some_and(|shown| shown.lost.is_some() || is_filled_in(&shown.key))
    }

    /// Whether it goes on with an item that was closed elsewhere while the person wrote an answer.
    pub fn keeps_closed(&mut self, store: &Store, open: &[Waiting], forms: &HashMap<AskKey, Form>) -> bool {
        let may_stay = self.picked.is_none() && self.has_unsent(forms);
        let Some(shown) = &mut self.shown else { return false };
        let is_open = open.iter().any(|each| waiting_key(each) == shown.key);
        shown.is_closed = may_stay && !is_open && shown.waiting(store).is_some();
        shown.is_closed
    }

    /// Shows this one. It is open when the person chose it, and not when it follows one that went.
    pub fn show(&mut self, shown: Shown) {
        let picked = self.picked.take();
        let before = self.shown.take().filter(|before| before.key == shown.key);
        self.is_open &= before.is_some() || picked.as_ref() == Some(&shown.key);
        let lost = before.and_then(|before| before.lost);
        self.shown = Some(Shown { lost, ..shown });
    }

    /// An item that is closed while the person is elsewhere stays for when they are back, and they are told then.
    pub fn leave(&mut self) {
        let is_over = |shown: &mut Shown| shown.is_closed || matches!(shown.what, What::Agent(_));
        if let Some(left) = self.shown.take_if(is_over) {
            self.picked.get_or_insert(left.key);
        }
    }

    /// What is shown, as it stands in the store, while `open` waits there or it was closed as the person wrote.
    pub fn on_show<'a>(&'a self, store: &'a Store, open: &[Waiting]) -> Option<(&'a Shown, Waiting<'a, 'a>)> {
        let shown = self.shown.as_ref();
        let shown = shown.filter(|shown| shown.is_closed || !open.is_empty())?;
        Some((shown, shown.waiting(store)?))
    }
}

impl Shown {
    /// It as it stands in the store, open or not; None once its project or its session is gone.
    fn waiting<'a>(&'a self, store: &'a Store) -> Option<Waiting<'a, 'a>> {
        let (group, environment_id) = (store.group_of(&self.group)?, self.key.0.as_str());
        if let What::Item(info) = &self.what {
            let ask = focus::Attention { info, environment_id };
            return Some(Waiting::Item(OpenAsk { ask, group }));
        }
        let mut sessions = group.sessions.iter();
        let session = sessions.find(|session| session.is(environment_id, &self.key.1))?;
        Some(Waiting::Agent { session, group })
    }
}

pub(super) fn key_of(ask: &OpenAsk) -> AskKey {
    ask_key(ask.ask.environment_id, ask.ask.info)
}

/// An agent goes by its session, whose id is never that of an item.
pub(super) fn waiting_key(waiting: &Waiting) -> AskKey {
    match waiting {
        Waiting::Item(ask) => key_of(ask),
        Waiting::Agent { session, .. } => (session.environment_id().into(), session.id().into()),
    }
}

/// The selected one, else the first of the list.
pub(super) fn chosen<'o, 'g, 's>(
    open: &'o [Waiting<'g, 's>],
    selected: Option<&AskKey>,
) -> Option<&'o Waiting<'g, 's>> {
    let selected = open.iter().find(|each| Some(&waiting_key(each)) == selected);
    selected.or(open.first())
}
