//! What the agents ask that wait in their terminals, for the page Attention. It is read only while that is on screen.

use tokio::sync::broadcast::error::RecvError;
use vibest_api::{Client, Target};
use vibest_state::asked::{Ask, asks};
use vibest_state::focus::Waiting;
use vibest_state::split_layout::environment_of;
use vibest_state::watch::News;

use super::{Change, Store, pane_of};

/// What an agent asks, as it was read last.
#[derive(Default)]
pub(super) struct Asked {
    ask: Option<Ask>,
    /// It was read, or is being read, since it last changed.
    is_read: bool,
}

impl Store {
    /// What the agent in a pane asks; None until it was read, and when its harness does not tell it.
    pub fn asked(&self, pane: &str) -> Option<&Ask> {
        self.asked.get(pane)?.ask.as_ref()
    }

    /// Whether `read_asked` has something to do.
    pub fn has_unread_asked(&self) -> bool {
        let is_read = |pane: &String| self.asked.get(pane).is_some_and(|asked| asked.is_read);
        !self.waiting_panes().iter().all(is_read)
    }

    /// Reads what the agents ask that wait now, where it is new.
    pub fn read_asked(&mut self) {
        let panes = self.waiting_panes();
        self.asked.retain(|pane, _| panes.contains(pane));
        for pane in panes {
            let asked = self.asked.entry(pane.clone()).or_default();
            if std::mem::replace(&mut asked.is_read, true) {
                continue;
            }
            let Some((client, target, session_id)) = self.session_call(&pane) else {
                continue;
            };
            let answer = async move { asks_of(&client, &target, &session_id).await };
            let take = move |store: &mut Self, asks: Option<Vec<Ask>>| {
                if let Some(asked) = store.asked.get_mut(&pane) {
                    asked.ask = asks.into_iter().flatten().next();
                }
            };
            self.after(answer, take).detach();
        }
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
                            asked.is_read = false;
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

/// All that an agent asks; None from a vibestd that does not tell it.
pub(super) async fn asks_of(client: &Client, target: &Target, session_id: &str) -> Option<Vec<Ask>> {
    let permissions = client.session_permission_list(target, session_id);
    let forms = client.session_form_list(target, session_id);
    let (permissions, forms) = tokio::try_join!(permissions, forms).ok()?;
    Some(asks(permissions, forms))
}
