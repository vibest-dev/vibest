//! What the person changes about an agent from its chat: what it runs with, the commands of its program, and the
//! messages it has not taken yet.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use vibest_api::types::{
    HarnessModel, HarnessModelPage, SessionCommand, SessionCommandList, SessionContextUsage, SessionInboxCanceled,
    SessionModel, SessionModelSwitch, SessionSendInputDelivery,
};
use vibest_api::{Error, Target};
use vibest_state::commands::offered;
use vibest_state::composer::{Attached, Letter};
use vibest_state::runs::{Offers, Runs, Used, offers, runs, used};

use super::Store;

/// What an agent runs with, as vibestd said it last.
#[derive(Default)]
pub(super) struct Running {
    is_asked: bool,
    model: Option<SessionModel>,
    usage: Option<SessionContextUsage>,
    commands: Vec<SessionCommand>,
}

impl Store {
    /// What the agent in a pane runs with; None as long as that is not known.
    pub fn runs(&self, pane: &str) -> Option<Runs> {
        let (has, models) = self.running(pane)?;
        Some(runs(&has, models))
    }

    /// What can be chosen in its place.
    pub fn run_offers(&self, pane: &str) -> Option<Offers> {
        let (has, models) = self.running(pane)?;
        Some(offers(&has, models))
    }

    fn running(&self, pane: &str) -> Option<(SessionModel, &[HarnessModel])> {
        if self.is_start(pane) {
            return self.starts();
        }
        let has = self.reading(pane)?.running.model.clone()?;
        let models = self.models.get(&self.models_key(pane)?);
        Some((has, models.map_or(&[], Vec::as_slice)))
    }

    /// How much of its context the agent in a pane uses; None before the first message and while it is not known.
    pub fn used(&self, pane: &str) -> Option<Used> {
        let reading = self.reading(pane)?;
        let has_begun = !reading.chat.as_ref()?.messages.is_empty();
        used(reading.running.usage.as_ref().filter(|_| has_begun)?)
    }

    /// Has the agent in a pane run with another model or effort, which shows at once. One that is not started yet will
    /// start with it.
    pub fn switch_model(&mut self, pane: &str, to: SessionModelSwitch) {
        if self.is_start(pane) {
            return self.choose_start_model(to.provider, to.model);
        }
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        if let Some(has) = self
            .reading_mut(pane)
            .and_then(|reading| reading.running.model.as_mut())
        {
            has.provider.clone_from(&to.provider);
            has.model = Some(to.model.clone());
            has.effort = to.effort.clone().or(has.effort.take());
        }
        let answer = async move { client.session_switch_model(&target, &session_id, &to).await };
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            if let Err(error) = answer {
                store.fail("Couldn't change what the agent runs with", error.message());
                store.read_model(&pane);
            }
        };
        self.after(answer, take).detach();
    }

    /// The commands of the agent's program to choose from while the name of one is typed.
    pub fn commands(&self, pane: &str, typed: &str) -> Vec<&SessionCommand> {
        let reading = self.reading(pane);
        reading.map_or(vec![], |reading| offered(typed, &reading.running.commands))
    }

    /// Sends the agent a message, which shows at once.
    pub fn send_chat(&mut self, pane: &str, letter: Letter) -> Result<(), Letter> {
        match self.is_start(pane) {
            true => self.start_agent(letter),
            false => self.send_letter(pane, letter, None),
        }
    }

    /// Reads what the agent in a pane runs with, unless that was done.
    pub(super) fn know_runs(&mut self, pane: &str) {
        if self.reading(pane).is_some_and(|reading| !reading.running.is_asked) {
            self.read_runs(pane);
        }
    }

    pub(super) fn read_runs(&mut self, pane: &str) {
        self.read_model(pane);
        self.read_usage(pane);
        self.read_commands(pane);
    }

    pub(super) fn read_model(&mut self, pane: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some(reading) = self.reading_mut(pane) else { return };
        reading.running.is_asked = true;
        let answer = async move { client.session_model(&target, &session_id).await };
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<SessionModel, Error>| {
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            reading.is_old = answer.as_ref().is_err_and(Error::is_unknown_call);
            // Without it the chat does not say what the agent runs with.
            let Ok(model) = answer else { return };
            reading.running.model = Some(model);
            if let Some(key) = store.models_key(&pane) {
                store.read_models(key);
            }
        };
        self.after(answer, take).detach();
    }

    pub(super) fn read_usage(&mut self, pane: &str) {
        if let Some((client, target, session_id)) = self.session_call(pane) {
            let answer = async move { client.session_context_usage(&target, &session_id).await };
            self.keep_answer(pane, answer, |running, usage| running.usage = usage);
        }
    }

    pub(super) fn read_commands(&mut self, pane: &str) {
        if let Some((client, target, session_id)) = self.session_call(pane) {
            let answer = async move { client.session_command_list(&target, &session_id).await };
            self.keep_answer(pane, answer, |running, list: SessionCommandList| {
                running.commands = list.data
            });
        }
    }

    /// Without the answer the chat does not say it.
    fn keep_answer<T: Send + 'static>(
        &self,
        pane: &str,
        answer: impl Future<Output = Result<T, Error>> + Send + 'static,
        keep: fn(&mut Running, T),
    ) {
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<T, Error>| {
            if let (Some(reading), Ok(answer)) = (store.reading_mut(&pane), answer) {
                keep(&mut reading.running, answer);
            }
        };
        self.after(answer, take).detach();
    }

    /// Reads once which models a harness has.
    pub(super) fn read_models(&mut self, key: ModelsOf) {
        if self.models.contains_key(&key) {
            return;
        }
        self.models.insert(key.clone(), vec![]);
        let (on, harness, provider) = key.clone();
        let (client, target) = (self.client.clone(), Target::environment(&on));
        let answer = async move { client.harness_models(&target, &harness, provider.as_deref()).await };
        let take = move |store: &mut Self, answer: Result<HarnessModelPage, Error>| match answer {
            Ok(page) => drop(store.models.insert(key, page.data)),
            // The model goes by its id until the next look.
            Err(_) => drop(store.models.remove(&key)),
        };
        self.after(answer, take).detach();
    }

    fn models_key(&self, pane: &str) -> Option<ModelsOf> {
        let session = self.session_at(pane)?;
        let of = &session.session;
        Some((session.environment_id().into(), of.harness.clone(), of.provider.clone()))
    }

    /// Takes a message that the agent has not taken yet back into the field: `take_returned` has it then.
    pub fn take_back(&mut self, pane: &str, message_id: i64) {
        self.bring_back(pane, message_id, Self::give_back);
    }

    /// Sends a message that waits for the end of the turn once more, for the agent's next step.
    pub fn send_now(&mut self, pane: &str, message_id: i64) {
        self.bring_back(pane, message_id, |store, pane, letter| {
            let now = Some(SessionSendInputDelivery::Steer);
            if let Err(letter) = store.send_letter(pane, letter, now) {
                store.give_back(pane, letter);
            }
        });
    }

    pub(super) fn give_back(&mut self, pane: &str, letter: Letter) {
        self.returned.push((pane.into(), letter));
    }

    pub fn has_returned(&self) -> bool {
        !self.returned.is_empty()
    }

    /// The messages that came back since, each with its pane, for the fields.
    pub fn take_returned(&mut self) -> Vec<(String, Letter)> {
        std::mem::take(&mut self.returned)
    }

    fn bring_back(&mut self, pane: &str, message_id: i64, then: fn(&mut Self, &str, Letter)) {
        let call = self.session_call(pane);
        let Some(chat) = self.reading_mut(pane).and_then(|reading| reading.chat.as_mut()) else {
            return;
        };
        // One that vibestd never had is only here.
        if let Some(letter) = chat.take_back(message_id) {
            return then(self, pane, letter);
        }
        let Some((client, target, session_id)) = call else {
            return;
        };
        chat.hide(message_id, true);
        let answer = async move {
            client
                .session_inbox_cancel(&target, &session_id, message_id)
                .await
                .map(letter)
        };
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<Letter, Error>| match answer {
            Ok(letter) => then(store, &pane, letter),
            Err(error) => {
                if let Some(chat) = store.reading_mut(&pane).and_then(|reading| reading.chat.as_mut()) {
                    chat.hide(message_id, false);
                }
                store.fail("Couldn't take the message back", error.message());
                store.refresh_chat(&pane);
            }
        };
        self.after(answer, take).detach();
    }
}

/// A harness on a machine, with the provider it was started with.
pub(super) type ModelsOf = (String, String, Option<String>);

fn letter(back: SessionInboxCanceled) -> Letter {
    let files = back.files.into_iter().filter_map(|file| {
        let bytes = STANDARD.decode(file.content).ok()?.into();
        Some(Attached { name: file.name, bytes })
    });
    Letter {
        text: back.text,
        files: files.collect(),
    }
}
