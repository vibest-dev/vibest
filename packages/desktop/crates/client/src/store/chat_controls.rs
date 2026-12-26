//! What the person changes about an agent from its chat: what it runs with, the commands of its program, and the
//! messages it has not taken yet.

use std::collections::HashMap;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use vibest_api::types::{
    HarnessModel, HarnessModelPage, SessionChat, SessionChatAsked, SessionChatAskedStatus, SessionChatCommand,
    SessionChatControl, SessionSendInputDelivery, SessionTakenBack,
};
use vibest_api::{Error, Target};
use vibest_state::commands::{self, Entered};
use vibest_state::composer::{Attached, Letter};
use vibest_state::runs::{Offers, Runs, Used, offers, runs, used};

use super::Store;

/// What an agent runs with, as vibestd said it last.
#[derive(Default)]
pub(super) struct Running {
    is_asked: bool,
    chat: Option<SessionChat>,
    /// The changes that were asked for here and are not made yet, by their ids.
    asked: Vec<String>,
    /// The commands that were given here since the last message, by their ids.
    given: Vec<String>,
    /// What was typed for those that its program has not done yet, by their ids.
    typed: HashMap<String, Letter>,
}

impl Store {
    /// What the agent in a pane runs with; None as long as that is not known.
    pub fn runs(&self, pane: &str) -> Option<Runs> {
        if self.is_start(pane) {
            return Some(self.starts()?.0);
        }
        let (chat, models) = self.running(pane)?;
        Some(runs(chat, models))
    }

    /// What can be chosen in its place.
    pub fn run_offers(&self, pane: &str) -> Option<Offers> {
        if self.is_start(pane) {
            return Some(self.starts()?.1);
        }
        let (chat, models) = self.running(pane)?;
        Some(offers(chat, models))
    }

    fn running(&self, pane: &str) -> Option<(&SessionChat, &[HarnessModel])> {
        let chat = self.reading(pane)?.running.chat.as_ref()?;
        let models = self.models.get(&self.models_key(pane)?);
        Some((chat, models.map_or(&[], Vec::as_slice)))
    }

    /// How much of its context the agent in a pane uses; None before the first message and while it is not known.
    pub fn used(&self, pane: &str) -> Option<Used> {
        let reading = self.reading(pane)?;
        let has_begun = !reading.chat.as_ref()?.messages.is_empty();
        used(reading.running.chat.as_ref().filter(|_| has_begun)?)
    }

    /// Asks the agent in a pane for another model or effort. One that is not started yet will start with it.
    pub fn control(&mut self, pane: &str, control: SessionChatControl) {
        if self.is_start(pane) {
            if let SessionChatControl::Model(chosen) = control {
                self.choose_start_model(chosen.provider, chosen.model);
            }
            return;
        }
        self.order(
            pane,
            control,
            |running, id| running.asked.push(id),
            |store, _, why| store.fail(NOT_CHANGED, why),
        );
    }

    /// The commands of the agent's program to choose from while the name of one is typed.
    pub fn commands(&self, pane: &str, typed: &str) -> Vec<&SessionChatCommand> {
        let chat = self.reading(pane).and_then(|reading| reading.running.chat.as_ref());
        chat.map_or(vec![], |chat| commands::offered(typed, chat))
    }

    /// What became of the commands that were given since the last message.
    pub fn said(&self, pane: &str) -> Vec<String> {
        let Some(running) = self.reading(pane).map(|reading| &reading.running) else {
            return vec![];
        };
        let controls = running.chat.iter().flat_map(|chat| &chat.controls);
        let given = controls.filter(|asked| running.given.contains(&asked.control_id));
        given.filter_map(commands::said).collect()
    }

    /// Sends the agent a message, which shows at once, or gives its program the command that it is. It comes back when
    /// it cannot go, and a command also when the program fails to do it.
    pub fn send_chat(&mut self, pane: &str, letter: Letter) -> Result<(), Letter> {
        if self.is_start(pane) {
            return self.start_agent(letter);
        }
        let chat = self.reading(pane).and_then(|reading| reading.running.chat.as_ref());
        let command = match chat.map_or(Entered::Message, |chat| commands::entered(&letter, chat)) {
            Entered::Message => None,
            Entered::Command(control) => Some(control),
            Entered::Refused(why) => {
                self.fail(NOT_SENT, why);
                return Err(letter);
            }
        };
        if let Some(reading) = self.reading_mut(pane) {
            let Running { given, typed, .. } = &mut reading.running;
            given.retain(|id| typed.contains_key(id));
        }
        let Some(control) = command else {
            return self.send_letter(pane, letter, None);
        };
        let typed = letter.clone();
        self.order(
            pane,
            control,
            |running, id| {
                running.given.push(id.clone());
                running.typed.insert(id, typed);
            },
            move |store, pane, why| {
                store.fail(NOT_SENT, why);
                store.give_back(pane, letter);
            },
        );
        Ok(())
    }

    /// Hands a change to the harness of an agent. `keep` gets its id.
    fn order(
        &mut self,
        pane: &str,
        control: SessionChatControl,
        keep: impl FnOnce(&mut Running, String) + Send + 'static,
        failed: impl FnOnce(&mut Self, &str, String) + Send + 'static,
    ) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let answer = async move { client.session_control(&target, &session_id, &control).await };
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<SessionChatAsked, Error>| match answer {
            Ok(asked) => {
                if let Some(reading) = store.reading_mut(&pane) {
                    keep(&mut reading.running, asked.control_id.clone());
                    if let Some(chat) = &mut reading.running.chat {
                        chat.controls.push(asked);
                    }
                }
                store.read_runs(&pane);
            }
            Err(error) => failed(store, &pane, error.message()),
        };
        self.after(answer, take).detach();
    }

    /// Reads what the agent in a pane runs with, unless that was done.
    pub(super) fn know_runs(&mut self, pane: &str) {
        if self.reading(pane).is_some_and(|reading| !reading.running.is_asked) {
            self.read_runs(pane);
        }
    }

    pub(super) fn read_runs(&mut self, pane: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some(reading) = self.reading_mut(pane) else { return };
        reading.running.is_asked = true;
        let answer = async move { client.session_chat(&target, &session_id).await };
        let pane = pane.to_string();
        let take = move |store: &mut Self, answer: Result<SessionChat, Error>| {
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            reading.is_old = answer.as_ref().is_err_and(Error::is_unknown_call);
            // Without it the chat does not say what the agent runs with.
            let Ok(chat) = answer else { return };
            let (whys, letters) = reading.running.take(chat);
            for why in whys {
                store.fail(NOT_CHANGED, why);
            }
            for letter in letters {
                store.give_back(&pane, letter);
            }
            if let Some(key) = store.models_key(&pane) {
                store.read_models(key);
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
                .session_take_back(&target, &session_id, message_id)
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

const NOT_CHANGED: &str = "Couldn't change what the agent runs with";
pub(super) const NOT_SENT: &str = "Couldn't send the message";

/// A harness on a machine, with the provider it was started with.
pub(super) type ModelsOf = (String, String, Option<String>);

impl Running {
    /// Keeps what vibestd says now. Gives why changes failed that were asked for here, and the commands that failed.
    fn take(&mut self, chat: SessionChat) -> (Vec<String>, Vec<Letter>) {
        let mut whys = vec![];
        self.asked.retain(|id| {
            let Some(asked) = chat.controls.iter().find(|asked| asked.control_id == *id) else {
                return true;
            };
            if asked.status == SessionChatAskedStatus::Failed {
                whys.push(asked.text.clone().unwrap_or_else(|| "The agent did not say why".into()));
            }
            asked.status == SessionChatAskedStatus::Waiting
        });
        let mut letters = vec![];
        for asked in &chat.controls {
            if asked.status != SessionChatAskedStatus::Waiting {
                let typed = self.typed.remove(&asked.control_id);
                letters.extend(typed.filter(|_| asked.status == SessionChatAskedStatus::Failed));
            }
        }
        self.chat = Some(chat);
        (whys, letters)
    }
}

fn letter(back: SessionTakenBack) -> Letter {
    let files = back.files.into_iter().filter_map(|file| {
        let bytes = STANDARD.decode(file.content).ok()?.into();
        Some(Attached { name: file.name, bytes })
    });
    Letter {
        text: back.text,
        files: files.collect(),
    }
}
