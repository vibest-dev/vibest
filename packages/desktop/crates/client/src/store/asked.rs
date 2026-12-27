//! What the agents ask that wait in their terminals, for the page Attention. It is read only while that is on screen.

use tokio::sync::broadcast::error::RecvError;
use vibest_api::{Client, Target};
use vibest_state::asked::{Ask, asks};
use vibest_state::focus::Waiting;
use vibest_state::fresh::Fresh;
use vibest_state::model::is_disconnected;
use vibest_state::split_layout::environment_of;
use vibest_state::watch::News;

use super::{Change, Store, pane_of};

/// What an agent asks, as it was read last.
#[derive(Default)]
pub(super) struct Asked {
    asks: Vec<Ask>,
    fresh: Fresh,
}

impl Store {
    /// What the agent in a pane asks; None until it was read, and when its harness does not tell it.
    pub fn asked(&self, pane: &str) -> Option<&Ask> {
        self.all_asked(pane).first()
    }

    /// All of it, the oldest first.
    pub fn all_asked(&self, pane: &str) -> &[Ask] {
        self.asked.get(pane).map_or(&[], |asked| &asked.asks)
    }

    /// Whether `read_asked` has something to do.
    pub fn has_unread_asked(&self) -> bool {
        let is_unread = |pane: &String| self.asked.get(pane).is_none_or(|asked| asked.fresh.is_wanted());
        let panes = self.waiting_panes();
        // What an agent that waits no more has asked is to be forgotten.
        panes.iter().any(is_unread) || self.asked.keys().any(|pane| !self.keeps_asked(&panes, pane))
    }

    /// Reads what the agents ask that wait now, where it is new.
    pub fn read_asked(&mut self) {
        let panes = self.waiting_panes();
        let gone = self.asked.keys().filter(|pane| !self.keeps_asked(&panes, pane));
        for pane in gone.cloned().collect::<Vec<_>>() {
            self.asked.remove(&pane);
        }
        for pane in panes {
            let asked = self.asked.entry(pane.clone()).or_insert_with(|| {
                let mut asked = Asked::default();
                asked.fresh.changed();
                asked
            });
            if !asked.fresh.begin() {
                continue;
            }
            let Some((client, target, session_id)) = self.session_call(&pane) else {
                continue;
            };
            let answer = async move { asks_of(&client, &target, &session_id).await };
            let take = move |store: &mut Self, asks: Option<Vec<Ask>>| {
                let Some(asked) = store.asked.get_mut(&pane) else {
                    return;
                };
                // An old answer is not shown, and one that did not come leaves what is there.
                let is_new = asked.fresh.end();
                if let Some(asks) = asks.filter(|_| is_new) {
                    asked.asks = asks;
                }
            };
            self.after(answer, take).detach();
        }
    }

    /// A machine that is away says nothing: what its agents asked stays as it was, not closed.
    fn keeps_asked(&self, panes: &[String], pane: &str) -> bool {
        let is_away = environment_of(pane).is_some_and(|on| is_disconnected(&self.snapshot.state, on));
        is_away || panes.iter().any(|waiting| waiting == pane)
    }

    fn waiting_panes(&self) -> Vec<String> {
        let waiting = self.waiting().into_iter();
        let agents = waiting.filter_map(|each| match each {
            Waiting::Agent { session, .. } => Some(pane_of(session)),
            Waiting::Item(_) => None,
        });
        agents.collect()
    }

    /// Hears when what an agent asks has changed.
    pub(super) fn hear_asked(&self) {
        let (mut news, change) = (self.news.subscribe(), self.change.clone());
        self.work.follow(|wake| {
            Box::pin(async move {
                loop {
                    let has_changed: Box<dyn Fn(&str) -> bool + Send> = match news.recv().await {
                        Ok(News::Asked(of)) => Box::new(move |pane| pane == of),
                        Ok(News::Connected(on)) => Box::new(move |pane| environment_of(pane) == Some(on.as_str())),
                        Ok(_) => continue,
                        Err(RecvError::Lagged(_)) => Box::new(|_| true),
                        Err(RecvError::Closed) => return,
                    };
                    let forget: Change = Box::new(move |store| {
                        let asked = store.asked.iter_mut();
                        for (_, asked) in asked.filter(|(pane, _)| has_changed(pane)) {
                            asked.fresh.changed();
                        }
                    });
                    if change.send(forget).await.is_err() {
                        return;
                    }
                    wake();
                }
            })
        });
    }
}

/// All that an agent asks; None when it could not be read.
pub(super) async fn asks_of(client: &Client, target: &Target, session_id: &str) -> Option<Vec<Ask>> {
    let permissions = client.session_permission_list(target, session_id);
    let forms = client.session_form_list(target, session_id);
    let (permissions, forms) = tokio::try_join!(permissions, forms).ok()?;
    Some(asks(permissions, forms))
}
