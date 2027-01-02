//! What the person changes about an agent from its chat: what it runs with, the commands of its program, and the
//! messages it has not taken yet.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use vibest_api::types::{
    HarnessModel, HarnessModelPage, HarnessSwitchModel, SessionCommand, SessionContextUsage, SessionInboxItemCancelled,
    SessionInboxUpdateInput, SessionInboxUpdateInputDelivery, SessionModel, SessionModelChoice,
    SessionSwitchModelInput,
};
use vibest_api::{Error, Target};
use vibest_state::commands::{named, offered};
use vibest_state::composer::{Attached, Letter};
use vibest_state::fresh::Fresh;
use vibest_state::harness::Harness;
use vibest_state::identity::{Field, RowId};
use vibest_state::runs::{Offers, Runs, Used, in_use, offers, runs, used};

use super::Store;

/// What an agent runs with, beside what its session says.
#[derive(Default)]
pub(super) struct Running {
    asked: Option<ModelsOf>,
    /// What the session said when the person chose another model, and what they chose: it shows until the session says
    /// something else.
    chosen: Option<(Option<SessionModel>, SessionModel)>,
    usage: Option<SessionContextUsage>,
    reads_usage: Fresh,
    pub(super) commands: Vec<SessionCommand>,
    reads_commands: Fresh,
}

/// The models known for one harness on a machine, kept on screen while a newer list is read.
pub(super) struct Models {
    pub(super) list: Vec<HarnessModel>,
    fresh: Fresh,
}

impl Default for Models {
    fn default() -> Self {
        let mut fresh = Fresh::default();
        fresh.changed();
        Self { list: vec![], fresh }
    }
}

/// The model of an agent, those of its harness, and what a change from outside changes there.
type Has<'a> = (Option<SessionModel>, &'a [HarnessModel], Option<HarnessSwitchModel>);

impl Store {
    /// What the agent in a pane runs with; None as long as that is not known.
    pub fn runs(&self, pane: &Field) -> Option<Runs> {
        let (has, models, switches) = self.running(pane)?;
        Some(runs(has.as_ref(), models, switches, pane.project().is_none()))
    }

    /// What can be chosen in its place.
    pub fn run_offers(&self, pane: &Field) -> Option<Offers> {
        let (has, models, _) = self.running(pane)?;
        let mut offers = offers(has.as_ref(), models);
        if pane.project().is_some() {
            // An agent starts with the effort that its harness has.
            offers.efforts.clear();
        }
        Some(offers)
    }

    fn running(&self, pane: &Field) -> Option<Has<'_>> {
        if let Some(project) = pane.project() {
            let (has, models) = self.start_runs(project)?;
            return Some((has, models, Some(HarnessSwitchModel::Session)));
        }
        let pane = pane.row()?;
        let session = self.session_at(pane)?;
        let now = in_use(&session.session);
        let chosen = self.reading(pane)?.running.chosen.as_ref();
        let chosen = chosen.filter(|(was, _)| *was == now).map(|(_, to)| to.clone());
        let models = self.models.get(&self.models_key(pane)?);
        let switches = self
            .harness_in(pane)
            .filter(|_| session.is_live())
            .and_then(|harness| harness.switch_model);
        Some((
            chosen.or(now),
            models.map_or(&[], |known| known.list.as_slice()),
            switches,
        ))
    }

    /// The harness of the agent in a pane, as its machine lists it.
    fn harness_in(&self, pane: &RowId) -> Option<&Harness> {
        let session = self.session_at(pane)?;
        let mut lists = self.snapshot.state.harnesses.iter();
        let list = lists.find(|list| list.environment_id == session.environment_id())?;
        list.harnesses.iter().find(|each| each.id == session.session.harness)
    }

    /// How much of its context the agent in a pane uses; None before the first message and while it is not known.
    pub fn used(&self, pane: &RowId) -> Option<Used> {
        let reading = self.reading(pane)?;
        let has_begun = !reading.chat.as_ref()?.messages.is_empty();
        used(reading.running.usage.as_ref().filter(|_| has_begun)?)
    }

    /// Has the agent in a pane run with another model or effort, which shows at once. One that is not started yet will
    /// start with it.
    pub fn switch_model(&mut self, pane: &Field, to: SessionModelChoice) {
        if let Some(project) = pane.project() {
            return self.choose_start_model(project, to.provider_id, to.id);
        }
        let Some(pane) = pane.row() else {
            return;
        };
        let was = self.session_at(pane).and_then(|session| in_use(&session.session));
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        if let Some(reading) = self.reading_mut(pane) {
            let shown = SessionModel {
                provider_id: to.provider_id.clone(),
                id: to.id.clone(),
                variant: to.variant.clone().or(was.as_ref().and_then(|was| was.variant.clone())),
            };
            reading.running.chosen = Some((was, shown));
        }
        let input = SessionSwitchModelInput { model: to };
        let answer = async move { client.session_switch_model(&target, &session_id, &input).await };
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            if let Err(error) = answer {
                if let Some(reading) = store.reading_mut(&pane) {
                    reading.running.chosen = None;
                }
                store.fail("Couldn't change what the agent runs with", error.message());
            }
        };
        self.after(answer, take).detach();
    }

    /// The commands of the agent's program to choose from while the name of one is typed.
    pub fn commands(&self, pane: &RowId, typed: &str) -> Vec<&SessionCommand> {
        let reading = self.reading(pane);
        reading.map_or(vec![], |reading| offered(typed, &reading.running.commands))
    }

    /// The command that a message would give to a program which does not say what commands it has, such as Grok Build. As
    /// words it opens a menu in the terminal, which nobody sees and which takes the next message.
    pub fn only_in_terminal<'t>(&self, pane: &RowId, text: &'t str) -> Option<&'t str> {
        // Any other program has no commands either until it has said them, but its model can be changed from here.
        let is_silent = self.harness_in(pane)?.switch_model.is_none();
        let has_none = self.reading(pane)?.running.commands.is_empty();
        named(text).filter(|_| is_silent && has_none)
    }

    /// Sends the agent a message, or gives it the command that the message begins with. It shows at once.
    pub fn send_chat(&mut self, pane: &Field, letter: Letter) -> Result<(), Letter> {
        match pane {
            Field::Start { project } => self.start_agent(project, letter),
            Field::Message { row } => self.send_letter(row, letter),
            Field::Answer { .. } => Err(letter),
        }
    }

    /// Reads what belongs to the model of the agent in a pane, unless that was done for its current harness and
    /// provider.
    pub(super) fn know_runs(&mut self, pane: &RowId) {
        let now = self.session_at(pane).and_then(|session| in_use(&session.session));
        let key = self.models_key(pane);
        let Some(reading) = self.reading_mut(pane) else { return };
        let is_changed = reading.running.chosen.take_if(|(was, _)| *was != now).is_some();
        if is_changed || reading.running.asked.is_none() {
            self.read_runs(pane);
        } else if let Some(key) = key.filter(|key| reading.running.asked.as_ref() != Some(key)) {
            self.read_models(key.clone());
            if let Some(reading) = self.reading_mut(pane) {
                reading.running.asked = Some(key);
            }
        }
    }

    pub(super) fn read_runs(&mut self, pane: &RowId) {
        if let Some(key) = self.models_key(pane) {
            self.read_models(key.clone());
            if let Some(reading) = self.reading_mut(pane) {
                reading.running.asked = Some(key);
            }
        }
        self.read_usage(pane);
        self.read_commands(pane);
    }

    /// Marks cached models and start choices stale for a machine, and re-reads them for open conversations.
    /// Keeps the old list on screen until the new one arrives.
    pub(super) fn reload_models(&mut self, environment_id: Option<&str>) {
        let matches = |on: &str| environment_id.is_none_or(|id| id == on);
        for ((on, _, _), known) in &mut self.models {
            if matches(on) {
                known.fresh.changed();
            }
        }
        self.choices_read.retain(|(on, _)| !matches(on));
        for (pane, reading) in &mut self.chats {
            if matches(pane.environment_id()) {
                reading.running.asked = None;
            }
        }
        let shown: Vec<_> = self
            .shown_chats()
            .filter(|pane| matches(pane.environment_id()))
            .cloned()
            .collect();
        for pane in shown {
            self.read_runs(&pane);
        }
    }

    /// What cannot be read leaves what is there, here and in `read_commands`.
    fn read_usage(&mut self, pane: &RowId) {
        self.read_again(
            pane,
            |reading| &mut reading.running.reads_usage,
            |client, target, session_id| async move { client.session_context_usage(&target, &session_id).await },
            |reading, usage| {
                if let Ok(usage) = usage {
                    reading.running.usage = usage;
                }
            },
        );
    }

    /// The usage as an event has it.
    pub(super) fn take_usage(&mut self, pane: &RowId, usage: Option<SessionContextUsage>) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.running.usage = usage;
            // The answer to a read that is under way may be older.
            reading.running.reads_usage.changed();
        }
    }

    pub(super) fn read_commands(&mut self, pane: &RowId) {
        self.read_again(
            pane,
            |reading| &mut reading.running.reads_commands,
            |client, target, session_id| async move { client.command_list(&target, &session_id).await },
            |reading, commands| {
                if let Ok(commands) = commands {
                    reading.running.commands = commands;
                }
            },
        );
    }

    /// Reads which models a harness has when none were read yet or they were marked stale.
    pub(super) fn read_models(&mut self, key: ModelsOf) {
        if !self.models.entry(key.clone()).or_default().fresh.begin() {
            return;
        }
        let (on, harness, provider) = key.clone();
        let (client, target) = (self.client.clone(), Target::environment(&on));
        let answer = async move { client.harness_models(&target, &harness, provider.as_deref()).await };
        let take = move |store: &mut Self, answer: Result<HarnessModelPage, Error>| {
            let Some(known) = store.models.get_mut(&key) else {
                return;
            };
            if !known.fresh.end() {
                return store.read_models(key);
            }
            match answer {
                Ok(page) => known.list = page.data,
                Err(_) => known.fresh.changed(),
            }
        };
        self.after(answer, take).detach();
    }

    fn models_key(&self, pane: &RowId) -> Option<ModelsOf> {
        let session = self.session_at(pane)?;
        let of = &session.session;
        Some((session.environment_id().into(), of.harness.clone(), of.provider.clone()))
    }

    /// Takes a message that the agent has not taken yet back into the field: `take_returned` has it then.
    pub fn take_back(&mut self, pane: &RowId, message_id: i64) {
        let call = self.session_call(pane);
        let Some(chat) = self.reading_mut(pane).and_then(|reading| reading.chat.as_mut()) else {
            return;
        };
        // One that vibestd never had is only here.
        if let Some(letter) = chat.take_back(message_id) {
            return self.give_back(pane, letter);
        }
        let Some((client, target, session_id)) = call else {
            return;
        };
        chat.hide(message_id, true);
        let answer = async move {
            let answer = client.session_inbox_cancel(&target, &session_id, message_id).await;
            answer.map(letter_of)
        };
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: Result<Letter, Error>| match answer {
            Ok(letter) => store.give_back(&pane, letter),
            Err(Error::Api { tag, .. }) if tag == "InboxItemNotWaiting" => {
                if let Some(chat) = store.reading_mut(&pane).and_then(|reading| reading.chat.as_mut()) {
                    chat.mark_delivered(message_id);
                    chat.show_if_waiting(message_id);
                }
                store.refresh_chat(&pane);
            }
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

    /// Whether an earlier message of the person can be changed in this pane now.
    pub fn can_reword(&self, pane: &RowId) -> bool {
        self.harness_in(pane).is_some_and(|harness| harness.edit_messages)
            && !self.is_busy(pane)
            && self.chat(pane).is_some_and(|chat| chat.waiting.is_empty())
    }

    pub fn is_resending(&self, pane: &RowId) -> bool {
        self.resending.contains(pane)
    }

    /// Changes an earlier message of the person: `take_resent` has the pane once the agent went back.
    pub fn resend(&mut self, pane: &RowId, message_id: String, words: String) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        if !self.resending.insert(pane.clone()) {
            return;
        }
        let answer = async move {
            let call = client.session_message_resend(&target, &session_id, &message_id, &words);
            call.await
        };
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            store.resending.remove(&pane);
            match answer {
                Ok(()) => {
                    store.resent.push(Field::Message { row: pane.clone() });
                    if let Some(reading) = store.reading_mut(&pane) {
                        reading.is_whole = true;
                    }
                }
                Err(error) => store.fail("Couldn't change the message", error.message()),
            }
            store.refresh_chat(&pane);
        };
        self.after(answer, take).detach();
    }

    pub fn has_resent(&self) -> bool {
        !self.resent.is_empty()
    }

    /// The fields whose changed message was sent since.
    pub fn take_resent(&mut self) -> Vec<Field> {
        std::mem::take(&mut self.resent)
    }

    /// Has the agent read a message that waits for the end of the turn at its next step.
    pub fn send_now(&mut self, pane: &RowId, message_id: i64) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let answer = async move {
            let input = SessionInboxUpdateInput {
                delivery: SessionInboxUpdateInputDelivery::Steer,
            };
            let call = client.session_inbox_update(&target, &session_id, message_id, &input);
            call.await
        };
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            if let Err(error) = answer {
                let is_handed = matches!(&error, Error::Api { tag, .. } if tag == "InboxItemNotWaiting");
                if !is_handed {
                    store.fail("Couldn't send the message now", error.message());
                    store.refresh_chat(&pane);
                    return;
                }
            }
            if let Some(chat) = store.reading_mut(&pane).and_then(|reading| reading.chat.as_mut()) {
                chat.mark_delivered(message_id);
            }
            store.refresh_chat(&pane);
        };
        self.after(answer, take).detach();
    }

    pub(super) fn give_back(&mut self, pane: &RowId, letter: Letter) {
        self.returned.push((Field::Message { row: pane.clone() }, letter));
    }

    pub fn has_returned(&self) -> bool {
        !self.returned.is_empty()
    }

    /// The messages that came back since, each with its pane, for the fields.
    pub fn take_returned(&mut self) -> Vec<(Field, Letter)> {
        std::mem::take(&mut self.returned)
    }
}

/// A harness on a machine, with the provider it was started with.
pub(super) type ModelsOf = (String, String, Option<String>);

pub(super) fn letter_of(back: SessionInboxItemCancelled) -> Letter {
    let files = back.payload.files.into_iter().filter_map(|file| {
        let bytes = STANDARD.decode(file.content).ok()?.into();
        Some(Attached {
            name: file.name,
            bytes,
            path: None,
        })
    });
    let files = files.collect();
    Letter {
        text: back.payload.text,
        files,
    }
}
