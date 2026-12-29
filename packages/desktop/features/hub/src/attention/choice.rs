//! What the person chose in each place that lists what waits: the page Attention, over every project, and Overview of a
//! project in its panel. One of them is on screen at a time.

use std::collections::HashMap;

use vibest_api::types::AttentionInfo;
use vibest_client::store::{AskKey, Page, Store, ask_key};
use vibest_state::focus::{self, OpenAsk, Waiting};
use vibest_state::identity::{ProjectKey, RowId};

use super::agent;
use crate::form::Form;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Place {
    Page,
    Overview(ProjectKey),
}

impl Place {
    pub fn on_screen(store: &Store) -> Option<Self> {
        if *store.page() == Page::Attention {
            return Some(Self::Page);
        }
        let project = store.group().filter(|_| store.panel_visible())?;
        Some(Self::Overview(project.key.clone()))
    }

    pub fn has(&self, waiting: &Waiting) -> bool {
        match self {
            Self::Page => true,
            Self::Overview(project) => waiting.group().key == *project,
        }
    }

    /// What its list has, the newest first: of all that waits what is of this place, and what was closed elsewhere
    /// before the person's words for it were sent.
    pub fn listed<'a>(
        &self,
        store: &'a Store,
        waiting: Vec<Waiting<'a, 'a>>,
        known: &'a HashMap<AskKey, Known>,
    ) -> Vec<Waiting<'a, 'a>> {
        let closed = known.iter().filter(|(_, known)| known.is_closed);
        let closed = closed.filter_map(|(key, known)| known.waiting(store, key));
        let mut listed: Vec<Waiting> = waiting.into_iter().chain(closed).collect();
        listed.retain(|each| self.has(each));
        listed.sort_by(|a, b| b.at().total_cmp(&a.at()));
        listed
    }
}

#[derive(Default)]
pub(super) struct Choice {
    /// What stands in the question pane.
    pub key: Option<AskKey>,
    /// The specific question or active agent request that owns opened evidence.
    pub evidence_key: Option<EvidenceKey>,
    /// Whether the question pane is open.
    pub is_open: bool,
    /// Where `key` stood in the list, so the next waiting item takes the same place when it closes.
    pub index: usize,
    /// Whether the person explicitly put the question pane away on the page Attention.
    pub dismissed: bool,
}

/// An item or an agent that was shown, as it was when it last waited.
pub(super) struct Known {
    /// The key of its project.
    group: ProjectKey,
    what: What,
    /// Whether it was closed elsewhere while the person's words for it were not sent. It stays in the lists until they
    /// were told, and then until they go to another one or leave the place.
    pub is_closed: bool,
    /// What was written for a question of an agent that was answered elsewhere.
    pub lost: Option<String>,
    /// Whether it was on screen that the words were not sent.
    pub is_told: bool,
}

enum What {
    Item(Box<AttentionInfo>),
    /// What an agent asked, in one line: the headline once it waits no more.
    Agent(String),
}

impl Known {
    pub fn new(store: &Store, waiting: &Waiting) -> Self {
        let what = match waiting {
            Waiting::Item(ask) => What::Item(Box::new(ask.ask.info.clone())),
            Waiting::Agent { session, .. } => What::Agent(agent::asked_by_agent_in(store, session).line),
        };
        Self {
            group: waiting.group().key.clone(),
            what,
            is_closed: false,
            lost: None,
            is_told: false,
        }
    }

    /// Hears how it stands while it waits.
    pub fn waits(&mut self, store: &Store, waiting: &Waiting) {
        let lost = self.lost.take();
        let is_told = self.is_told && lost.is_some();
        *self = Self {
            lost,
            is_told,
            ..Self::new(store, waiting)
        };
    }

    /// Whether an agent's question still stands though the agent is not among those that wait, as on a machine that is
    /// away. The card then keeps what was written.
    pub fn stands(&self, store: &Store, key: &AskKey) -> bool {
        self.is_agent() && !store.still_asked(&RowId::session(&key.0, &key.1)).is_empty()
    }

    /// Whether the person wrote an answer for it that was not sent.
    pub fn has_unsent(&self, form: Option<&Form>) -> bool {
        self.lost.is_some() || form.is_some_and(Form::is_filled_in)
    }

    pub fn is_agent(&self) -> bool {
        matches!(self.what, What::Agent(_))
    }

    /// What an agent asked that waits no more.
    pub fn asked(&self) -> Option<&str> {
        match &self.what {
            What::Agent(line) if self.is_closed => Some(line),
            _ => None,
        }
    }

    /// It as it stands in the store, open or not; None once its project or its session is gone.
    fn waiting<'a>(&'a self, store: &'a Store, key: &'a AskKey) -> Option<Waiting<'a, 'a>> {
        let (group, environment_id) = (store.group_of(&self.group)?, key.0.as_str());
        if let What::Item(info) = &self.what {
            let ask = focus::Attention { info, environment_id };
            return Some(Waiting::Item(OpenAsk { ask, group }));
        }
        let mut sessions = group.sessions.iter();
        let session = sessions.find(|session| session.is(environment_id, &key.1))?;
        Some(Waiting::Agent { session, group })
    }
}

pub(super) fn key_of(ask: &OpenAsk) -> AskKey {
    ask_key(ask.ask.environment_id, ask.ask.info)
}

/// Identifies the specific attention item or active agent request that owns opened evidence.
pub(super) type EvidenceKey = (String, String, Option<String>);

pub(super) fn item_evidence_key(ask: &AskKey) -> EvidenceKey {
    (ask.0.clone(), ask.1.clone(), None)
}

/// An agent's evidence is keyed by its session and currently active request id so answering one request clears its
/// opened evidence before the agent's next request takes its place.
pub(super) fn evidence_key(store: &Store, waiting: &Waiting) -> EvidenceKey {
    match waiting {
        Waiting::Item(ask) => {
            let (env, id) = key_of(ask);
            (env, id, None)
        }
        Waiting::Agent { session, .. } => {
            let request_id = store.still_asked(&session.key()).first().map(|ask| ask.id().to_owned());
            (session.environment_id().into(), session.id().into(), request_id)
        }
    }
}

/// An agent goes by its session, whose id is never that of an item.
pub(super) fn waiting_key(waiting: &Waiting) -> AskKey {
    match waiting {
        Waiting::Item(ask) => key_of(ask),
        Waiting::Agent { session, .. } => (session.environment_id().into(), session.id().into()),
    }
}

pub(super) fn find<'o, 'g, 's>(listed: &'o [Waiting<'g, 's>], key: Option<&AskKey>) -> Option<&'o Waiting<'g, 's>> {
    listed.iter().find(|each| Some(&waiting_key(each)) == key)
}

/// The selected one, else the first of the list.
pub(super) fn chosen<'o, 'g, 's>(
    listed: &'o [Waiting<'g, 's>],
    selected: Option<&AskKey>,
) -> Option<&'o Waiting<'g, 's>> {
    find(listed, selected).or(listed.first())
}
