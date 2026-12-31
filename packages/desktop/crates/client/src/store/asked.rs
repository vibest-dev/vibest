//! What the agents ask that wait for the person, for their conversations and for the page Attention. vibestd tells every
//! question and every answer as it comes. The list of an agent is read when it is shown, once after each connect.

use tokio::sync::broadcast::error::RecvError;
use vibest_state::asked::{Ask, asks};
use vibest_state::fresh::Fresh;
use vibest_state::identity::RowId;
use vibest_state::model::is_disconnected;
use vibest_state::news::News;

use super::{Change, Store};

/// What an agent asks.
pub(super) struct Asked {
    asks: Vec<Ask>,
    /// Whether vibestd was heard on it.
    is_known: bool,
    /// The list, as it was read.
    fresh: Fresh,
}

impl Default for Asked {
    fn default() -> Self {
        let mut fresh = Fresh::default();
        fresh.changed();
        Self {
            asks: vec![],
            is_known: false,
            fresh,
        }
    }
}

impl Asked {
    fn ask(&mut self, ask: Ask) {
        self.fresh.told();
        self.is_known = true;
        match self.asks.iter_mut().find(|each| each.id() == ask.id()) {
            // The list had it already, or it is asked once more with other choices.
            Some(same) => *same = ask,
            None => self.asks.push(ask),
        }
    }

    fn answered(&mut self, ask: &str) {
        self.fresh.told();
        self.asks.retain(|each| each.id() != ask);
    }
}

impl Store {
    /// What the agent in a pane asks; None until that is known, and when its harness does not tell it.
    pub fn asked(&self, pane: &RowId) -> Option<&Ask> {
        self.all_asked(pane).first()
    }

    /// All of it, the oldest first.
    pub fn all_asked(&self, pane: &RowId) -> &[Ask] {
        self.known_asked(pane).unwrap_or_default()
    }

    /// The same; None as long as vibestd was not heard on it.
    pub(super) fn known_asked(&self, pane: &RowId) -> Option<&[Ask]> {
        let asked = self.asked.get(pane).filter(|asked| asked.is_known)?;
        Some(&asked.asks)
    }

    /// The same for the page Attention, where an agent that waits no more asks nothing. A machine that is away says
    /// nothing: what its agents asked stays as it was, not closed.
    pub fn still_asked(&self, pane: &RowId) -> &[Ask] {
        let is_away = is_disconnected(&self.snapshot.state, pane.environment_id());
        match is_away || self.waiting_agents.contains(pane) {
            true => self.all_asked(pane),
            false => &[],
        }
    }

    /// Whether `read_asked` has something to do.
    pub fn has_unread_asked(&self) -> bool {
        let is_unread = |pane: &RowId| self.asked.get(pane).is_none_or(|asked| asked.fresh.is_wanted());
        self.waiting_agents.iter().any(is_unread)
    }

    /// Reads what the agents ask that wait now, where it was not read yet.
    pub fn read_asked(&mut self) {
        for pane in self.waiting_agents.clone() {
            self.read_asks(&pane);
        }
    }

    /// Reads what the agent in a pane asks, unless it was read since its machine connected.
    pub(super) fn read_asks(&mut self, pane: &RowId) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        if !self.asked.entry(pane.clone()).or_default().fresh.begin() {
            return;
        }
        let answer = async move {
            let permissions = client.session_permission_list(&target, &session_id);
            let forms = client.session_form_list(&target, &session_id);
            let (permissions, forms) = tokio::try_join!(permissions, forms).ok()?;
            Some(asks(permissions, forms))
        };
        let pane = pane.clone();
        let take = move |store: &mut Self, asks: Option<Vec<Ask>>| {
            let Some(asked) = store.asked.get_mut(&pane) else {
                return;
            };
            if !asked.fresh.end() {
                return store.read_asks(&pane);
            }
            asked.is_known = true;
            // One that did not come leaves what is there.
            if let Some(asks) = asks {
                asked.asks = asks;
                store.follow_waiting();
            }
        };
        self.after(answer, take).detach();
    }

    /// Takes what vibestd told of an agent. One that has an item in Attention stands there with its question too.
    fn hear(&mut self, pane: RowId, heard: impl FnOnce(&mut Asked)) {
        heard(self.asked.entry(pane).or_default());
        self.follow_waiting();
    }

    /// Has the lists of these agents read again: now in the conversations on screen, else when they are shown.
    fn ask_again(&mut self, of: impl Fn(&RowId) -> bool) {
        for (_, asked) in self.asked.iter_mut().filter(|(pane, _)| of(pane)) {
            asked.fresh.changed();
        }
        let shown: Vec<_> = self.shown_chats().cloned().collect();
        for pane in shown {
            self.read_asks(&pane);
        }
    }

    /// Hears what the agents ask, what was answered, and what becomes of what was sent: the store listens once.
    pub(super) fn hear_asked(&self) {
        let (mut news, change) = (self.news.subscribe(), self.change.clone());
        self.work.follow(|wake| {
            Box::pin(async move {
                loop {
                    let hear: Change = match news.recv().await {
                        Ok(News::Asked(pane, ask)) => Box::new(move |store| store.hear(pane, |asked| asked.ask(ask))),
                        Ok(News::Answered(pane, ask)) => {
                            Box::new(move |store| store.hear(pane, |asked| asked.answered(&ask)))
                        }
                        Ok(News::Queued(pane, request, message_id)) => {
                            Box::new(move |store| store.page_turns.on_queued(&pane, &request, message_id))
                        }
                        Ok(News::Delivered(pane, message_id, execution_id)) => Box::new(move |store| {
                            store.mark_delivered(&pane, message_id);
                            store.page_turns.on_delivered(&pane, message_id, execution_id);
                        }),
                        Ok(News::InboxEnded(pane, message_id)) => {
                            Box::new(move |store| store.page_turns.on_inbox_ended(&pane, message_id))
                        }
                        Ok(News::ExecutionEnded {
                            pane,
                            execution_id,
                            completed,
                        }) => {
                            Box::new(move |store| store.page_turns.on_execution_ended(&pane, execution_id, completed))
                        }
                        Ok(News::Connected(on)) => Box::new(move |store| {
                            store.ask_again(|pane| pane.environment_id() == on);
                            store.reload_models(Some(&on));
                            store.reconcile_page_turns(Some(&on));
                        }),
                        Ok(News::HarnessUpdated(on)) => Box::new(move |store| {
                            store.reload_models(Some(&on));
                        }),
                        Ok(_) => continue,
                        Err(RecvError::Lagged(_)) => Box::new(|store| {
                            store.ask_again(|_| true);
                            store.reload_models(None);
                            store.reconcile_page_turns(None);
                        }),
                        Err(RecvError::Closed) => return,
                    };
                    if change.send(hear).await.is_err() {
                        return;
                    }
                    wake();
                }
            })
        });
    }
}
