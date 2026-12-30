//! Agents that go on by themselves after a usage limit, by an automation that sends one message.

use vibest_api::{Error, Target};
use vibest_state::handoff::{AtReset, go_on_at_reset, planned};
use vibest_state::model::Session;

use super::Store;
use crate::live::now;

impl Store {
    /// Whether an agent goes on by itself after its usage limit; None when it cannot.
    pub fn at_reset(&self, session: &Session) -> Option<AtReset> {
        let is_changing = self.going_on.contains_key(&session.key());
        AtReset::new(
            session,
            planned(session, self.automations_beside(session)),
            now(),
            is_changing,
        )
    }

    /// Has an agent go on after the reset, or no longer.
    pub fn go_on_at_reset(&mut self, session: &Session, wanted: bool) {
        let key = session.key();
        let plan = planned(session, self.automations_beside(session)).map(|plan| plan.automation_id.to_string());
        if self.going_on.contains_key(&key) || plan.is_some() == wanted {
            return;
        }
        let to = Target::project(session.environment_id(), &session.session.project_id);
        let (client, input) = (self.client.clone(), go_on_at_reset(session));
        let answer = async move {
            match (plan, input) {
                (Some(id), _) => client.automation_remove(&to, &id).await,
                (None, Some(input)) => client.automation_create(&to, &input).await.map(drop),
                (None, None) => Ok(()),
            }
        };
        self.going_on.insert(key.clone(), wanted);
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            if let Err(error) = answer {
                store.going_on.remove(&key);
                let title = if wanted {
                    "Couldn't create the automation"
                } else {
                    "Couldn't remove the automation"
                };
                store.fail(title, error.message());
            }
        };
        self.after(answer, take).detach();
    }

    /// The buttons wait until the list of automations says what was chosen.
    pub(super) fn follow_going_on(&mut self) {
        let mut going_on = std::mem::take(&mut self.going_on);
        let sessions = &self.snapshot.state.sessions;
        going_on.retain(|key, wanted| {
            let session = sessions.iter().find(|session| session.key() == *key);
            session.is_some_and(|session| planned(session, self.automations_beside(session)).is_some() != *wanted)
        });
        self.going_on = going_on;
    }

    fn automations_beside(&self, session: &Session) -> &[vibest_api::types::AutomationInfo] {
        let automations = &self.snapshot.automations;
        automations.get(session.environment_id()).map_or(&[], Vec::as_slice)
    }
}
