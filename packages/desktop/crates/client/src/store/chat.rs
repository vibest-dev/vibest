//! The conversations of sessions, for the panes that show one, and what the person says there. What a page changes and
//! where a message shows is worked out in `vibest_state::chat`.

use std::collections::HashMap;
use std::sync::Arc;
use vibest_state::identity::{Field, RowId};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use tokio::sync::broadcast::{self, error::RecvError};
use vibest_api::types::{
    AttentionInfo, AttentionResolveInput, SessionCommandInput, SessionCommandInputFilesItem, SessionInboxItem,
    SessionInboxItemSender, SessionMessagePage, SessionMessagePart, SessionSendInput, SessionSendInputDelivery,
    SessionSendInputFilesItem,
};
use vibest_api::{Client, Error, Older, Target};
use vibest_state::agents::agent_status;
use vibest_state::asked::Reply;
use vibest_state::chat::{Chat, Doing, Which, step};
use vibest_state::commands::given;
use vibest_state::composer::Letter;
use vibest_state::fresh::Fresh;
use vibest_state::live::Live;
use vibest_state::model::{AgentStatus, HERE_WITHIN, environment_down, environment_place, is_disconnected};
use vibest_state::news::News;

use super::chat_controls::{Running, letter_of};
use super::chat_live::files_of;
use super::{Event, Store};
use crate::live::now;
use crate::work::{Job, Queue};

/// What some news change of the conversation in a pane.
type Take = Box<dyn FnOnce(&mut Store, &RowId) + Send>;

/// So many conversations are kept that are not on screen.
const KEPT: usize = 8;

/// A conversation that is read.
#[derive(Default)]
pub(super) struct Reading {
    /// None until the first page came, or did not.
    pub(super) chat: Option<Chat>,
    pub(super) running: Running,
    /// The vibestd that is too old to know the calls of a chat.
    pub(super) too_old: Option<Older>,
    /// The whole steps that were opened, by the `ref` of the step.
    parts: HashMap<String, Arc<SessionMessagePart>>,
    /// The pictures that were read and that nobody has yet, by the `ref` of their part, or as `read_named_picture` was
    /// told.
    pub(super) files: HashMap<String, Arc<[u8]>>,
    /// What the agent is writing.
    pub(super) live: Live,
    /// Follows that, while the conversation is on screen.
    pub(super) writes: Option<Job<()>>,
    /// A page is under way.
    is_reading: bool,
    /// The messages that came or changed are wanted.
    is_stale: bool,
    /// What waits is wanted, and they with it.
    wants_inbox: bool,
    /// The same, if something waits here: the agent took a message, or ended a turn.
    is_taken: bool,
    /// The page before the first message is wanted.
    wants_older: bool,
    /// What the person sends and stops, in their order.
    turns: Queue,
    /// What a bot asked in Attention, also what was answered since.
    pub(super) questions: Vec<AttentionInfo>,
    /// So many messages are under way to vibestd. No page is asked for until it has them.
    sending: usize,
    /// Hears what changes, while the conversation is on screen.
    pub(super) hears: Option<Job<()>>,
    was_working: bool,
}

impl Store {
    /// Where what changes of the conversations is told.
    pub fn follow_news(&mut self, news: broadcast::Sender<News>) {
        self.news = news;
        self.hear_asked();
    }

    /// Whether the session in a pane shows its conversation; it shows its terminal until the person switches. A bot has
    /// nothing else.
    pub fn is_chat(&self, pane: &RowId) -> bool {
        self.views.is_chat(pane) || self.bot(pane).is_some()
    }

    /// Whether what runs in a pane has a conversation to switch to.
    pub fn has_chat(&self, pane: &RowId) -> bool {
        pane.session_ids().is_some() && self.bot(pane).is_none()
    }

    /// Shows the conversation of the session in a pane, or its terminal, and gives it the keyboard. It is shown again
    /// after a restart.
    pub fn switch_chat(&mut self, pane: &RowId, is_chat: bool) {
        if self.has_chat(pane) {
            self.views.show(pane, is_chat);
            self.focus_terminal(pane);
            self.events.push(Event::TerminalChosen);
        }
    }

    /// The conversation of the session in a pane; None until its first page was read.
    pub fn chat(&self, pane: &RowId) -> Option<&Chat> {
        self.reading(pane)?.chat.as_ref()
    }

    /// What stands in place of the chat of a session whose Vibest is too old for it.
    pub fn chat_needs(&self, pane: &RowId) -> Option<String> {
        let too_old = self.reading(pane)?.too_old?;
        let machine = environment_place(&self.snapshot.state, pane.environment_id()).label;
        let machine = machine.filter(|_| too_old == Older::There);
        let machine = machine.as_deref().unwrap_or(HERE_WITHIN);
        Some(format!("Chat needs a newer Vibest on {machine}."))
    }

    /// Whether the computer of the session in a pane is away, which says nothing of how its turn goes.
    pub fn is_cut_off(&self, pane: &RowId) -> bool {
        is_disconnected(&self.snapshot.state, pane.environment_id())
    }

    /// Why the conversation of the session in a pane has nothing to show; None when it has something, and in a session
    /// where nothing was said yet.
    pub fn chat_unread(&self, pane: &RowId) -> Option<String> {
        let reading = self.reading(pane)?;
        match &reading.chat {
            Some(chat) => chat.unread.clone(),
            None => environment_down(&self.snapshot.state, pane.environment_id()),
        }
    }

    /// A whole step that was read, by its `ref`.
    pub fn chat_part(&self, pane: &RowId, part: &str) -> Option<&Arc<SessionMessagePart>> {
        self.reading(pane)?.parts.get(part)
    }

    /// The bytes of a picture that was read, until `drop_chat_files`, or is in a message that is sent now, by the `ref`
    /// of its part.
    pub fn chat_file(&self, pane: &RowId, part: &str) -> Option<&Arc<[u8]>> {
        let reading = self.reading(pane)?;
        let sent = || reading.chat.as_ref()?.sent_file(part);
        reading.files.get(part).or_else(sent)
    }

    pub fn has_chat_files(&self, pane: &RowId) -> bool {
        self.reading(pane).is_some_and(|reading| !reading.files.is_empty())
    }

    /// Lets go of the bytes that were read: who shows the pictures has them.
    pub fn drop_chat_files(&mut self, pane: &RowId) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.files = HashMap::new();
        }
    }

    /// Whether the agent in a pane is in a turn, so that a message waits and there is something to stop. A bot is only in
    /// one that the person began.
    pub fn is_busy(&self, pane: &RowId) -> bool {
        let is_own = || self.bot(pane).is_none() || self.chat(pane).is_some_and(Chat::is_owed);
        matches!(
            agent_status(self.everyone(), pane),
            Some(AgentStatus::Working | AgentStatus::Blocked)
        ) && is_own()
    }

    /// What the agent in a pane does, for the line at the end of its conversation.
    pub fn doing(&self, pane: &RowId) -> Option<Doing> {
        let status = agent_status(self.everyone(), pane)?;
        self.chat(pane)?.doing(status, self.known_asked(pane))
    }

    /// Reads the conversation of the session in a pane, and follows it until `hide_chat`.
    pub fn show_chat(&mut self, pane: &RowId) {
        let at = self.chats.iter().position(|(key, _)| key == pane);
        let mut reading = at.map(|at| self.chats.remove(at).1).unwrap_or_default();
        reading.hears = Some(self.hear_chat(pane));
        self.chats.push((pane.clone(), reading));
        if self.chat(pane).is_some() {
            self.read_asks(pane);
        }
        self.read_runs(pane);
        self.refresh_chat(pane);
        self.follow_live(pane);
        self.keep_questions(pane);
        self.read_questions(pane);
    }

    /// The panes on screen that show a conversation.
    pub fn shown_chats(&self) -> impl Iterator<Item = &RowId> {
        self.chats
            .iter()
            .filter(|(_, reading)| reading.hears.is_some())
            .map(|(key, _)| key)
    }

    /// Follows a conversation no more: it went off the screen.
    pub fn hide_chat(&mut self, pane: &RowId) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.hears = None;
            reading.writes = None;
            reading.live.stop();
        }
        // What the person wrote there and the agent does not get stays until they see it.
        let has_unsent = |reading: &Reading| reading.chat.as_ref().is_some_and(Chat::has_unsent);
        let can_go = |(_, reading): &(RowId, Reading)| reading.hears.is_none() && !has_unsent(reading);
        let hidden = self.chats.iter().filter(|reading| can_go(reading)).count();
        let oldest = self.chats.iter().position(can_go);
        if let Some(oldest) = oldest.filter(|_| hidden > KEPT) {
            self.chats.remove(oldest);
        }
    }

    /// Reads the page before the first message, if there is one.
    pub fn read_older_chat(&mut self, pane: &RowId) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.wants_older = true;
            self.read_chat(pane);
        }
    }

    /// Reads a whole step, for `chat_part`, or a picture, for `chat_file`.
    pub fn read_chat_part(&mut self, pane: &RowId, part: &str) {
        let call = self.session_call(pane);
        let Some(((client, target, session_id), chat)) = call.zip(self.chat(pane)) else {
            return;
        };
        let file = chat.message_with_file(part);
        let is_file = file.is_some();
        let Some(message_id) = file.or_else(|| chat.message_with_step(part)).map(String::from) else {
            return;
        };
        let (pane, part) = (pane.clone(), part.to_string());
        let wanted = part.clone();
        let answer = async move {
            client
                .session_message_get(&target, &session_id, &message_id, &wanted)
                .await
        };
        let take = move |store: &mut Self, answer: Result<_, Error>| {
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            match answer {
                Ok(message) if is_file => reading.files.extend(files_of(&message)),
                Ok(message) => {
                    let step = step(&message, &part).cloned();
                    reading.parts.extend(step.map(|step| (part, Arc::new(step))));
                }
                Err(error) => store.fail("Couldn't read the step", error.message()),
            }
        };
        self.after(answer, take).detach();
    }

    /// Sends the agent a message, which shows at once. It comes back when there is no session to send it to.
    pub(super) fn send_letter(&mut self, pane: &RowId, letter: Letter) -> Result<(), Letter> {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return Err(letter);
        };
        // What the person writes to a bot goes into its turn: it never waits for the end of one.
        let is_bot = self.bot(pane).is_some();
        let rests = is_bot || !self.is_busy(pane);
        let question = is_bot.then(|| self.only_question(pane)).flatten();
        let Some(reading) = self.reading_mut(pane) else {
            return Err(letter);
        };
        let command = given(&letter.text, &reading.running.commands);
        let command = command.map(|(name, text)| (name.to_string(), text.to_string()));
        // The row of a command comes from vibestd.
        let is_message = command.is_none();
        let question = question.filter(|_| is_message && letter.files.is_empty());
        let answered = question.as_ref().map(|(ask, _)| ask.clone());
        let sent = is_message.then(|| reading.chat.get_or_insert_default().send(letter.clone(), now(), rests));
        let (id, request) = sent.unzip();
        reading.sending += 1;
        let back = letter.clone();
        let answer = reading.turns.put(async move {
            match (command, question) {
                (Some((name, text)), _) => {
                    let input = SessionCommandInput {
                        name,
                        text,
                        files: files(letter, |name, content| SessionCommandInputFilesItem { name, content }),
                        delivery: None,
                    };
                    client.session_command(&target, &session_id, &input).await
                }
                (None, Some(((on, ask), project_id))) => {
                    let input = AttentionResolveInput {
                        attention_id: Some(ask),
                        all: None,
                        message: Some(letter.text),
                    };
                    let target = Target::project(&on, &project_id);
                    client.attention_resolve(&target, &input).await.map(drop)
                }
                (None, None) => {
                    let input = SessionSendInput {
                        text: letter.text.clone(),
                        actor: None,
                        delivery: is_bot.then_some(SessionSendInputDelivery::Steer),
                        files: files(letter, |name, content| SessionSendInputFilesItem { name, content }),
                        request_id: request.and_then(|request| request.parse().ok()),
                    };
                    client.session_send(&target, &session_id, &input).await.map(drop)
                }
            }
        });
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            let is_answer = answered.is_some();
            match (&answer, answered) {
                (Ok(()), Some(ask)) => store.answered(ask),
                (Ok(()), None) => {}
                (Err(_), _) => store.forget_errand(&pane),
            }
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            reading.sending = reading.sending.saturating_sub(1);
            if let Some(id) = id {
                if let Some(chat) = &mut reading.chat {
                    // What becomes of it, the events say, if there are any. An answer in Attention goes under a request
                    // of vibestd's own.
                    reading.wants_inbox |= chat.sent(id, answer.map_err(|error| error.message())) || is_answer;
                }
                return store.read_chat(&pane);
            }
            if let Err(error) = answer {
                store.give_back(&pane, back);
                store.fail("Couldn't give the command", error.message());
            }
            store.refresh_chat(&pane);
        };
        self.after(answer, take).detach();
        Ok(())
    }

    /// Stops what the agent in a pane does. What the person wrote and it has not taken yet goes back into the field
    /// first, so that nothing of it starts by itself.
    pub fn stop_turn(&mut self, pane: &RowId) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some(reading) = self.reading_mut(pane) else { return };
        let answer = reading.turns.put(async move {
            let (mut back, mut kept) = (vec![], None);
            let waiting = client.session_inbox_list(&target, &session_id).await;
            let waiting = waiting.unwrap_or_else(|error| {
                kept = Some(error);
                vec![]
            });
            for item in waiting {
                if matches!(item.sender, SessionInboxItemSender::User(_)) && item.failed.is_none() {
                    match client.session_inbox_cancel(&target, &session_id, item.id).await {
                        Ok(taken) => back.push(letter_of(taken)),
                        // The agent has taken it by now.
                        Err(Error::Api { tag, .. }) if tag == "InboxItemNotWaiting" => {}
                        Err(error) => kept = Some(error),
                    }
                }
            }
            (back, kept, client.session_interrupt(&target, &session_id).await)
        });
        let pane = pane.clone();
        let take = move |store: &mut Self, (back, kept, answer): (Vec<Letter>, Option<Error>, Result<_, Error>)| {
            // Each goes before what the field has.
            for letter in back.into_iter().rev() {
                store.give_back(&pane, letter);
            }
            store.refresh_chat(&pane);
            if let Err(error) = answer {
                store.fail("Couldn't stop the agent", error.message());
            } else if let Some(error) = kept {
                store.fail("Couldn't take back what waits", error.message());
            }
        };
        self.after(answer, take).detach();
    }

    /// How the answer to a request fared that was sent from a field: false while it is on its way, true once it got
    /// through; None when none was sent from there, or it did not get through.
    pub fn replied(&self, field: &Field, ask: &str) -> Option<bool> {
        self.replies.get(&(field.to_owned(), ask.to_owned())).copied()
    }

    /// Answers from a field what the agent asks. vibestd tells when that is over, also when its terminal was faster.
    pub fn reply(&mut self, field: &Field, ask: &str, reply: Reply) {
        let Some(pane) = field.row().cloned() else { return };
        let Some((client, target, session_id)) = self.session_call(&pane) else {
            return;
        };
        let ask = ask.to_string();
        let sent = (field.clone(), ask.clone());
        self.replies.insert(sent.clone(), false);
        let answer = async move {
            match reply {
                Reply::Permission(reply) => {
                    let call = client.session_permission_reply(&target, &session_id, &ask, &reply);
                    call.await
                }
                Reply::Form(reply) => client.session_form_reply(&target, &session_id, &ask, &reply).await,
            }
        };
        let take = move |store: &mut Self, answer: Result<(), Error>| {
            match answer {
                Ok(()) => {
                    store.replies.insert(sent, true);
                }
                Err(error) => {
                    store.replies.remove(&sent);
                    // Answered elsewhere: the card says so, where it has words to give back.
                    let is_answered = matches!(&error, Error::Api { tag, .. }
                        if tag == "PermissionNotFound" || tag == "FormNotFound");
                    if !is_answered {
                        store.fail("Couldn't send the answer", error.message());
                    }
                }
            }
        };
        self.after(answer, take).detach();
    }

    /// Has the conversations on screen follow what the snapshot says of their agents.
    pub(super) fn follow_chats(&mut self) {
        let shown: Vec<_> = self.shown_chats().cloned().collect();
        for pane in shown {
            self.keep_questions(&pane);
            // Its session may be listed only now.
            self.know_runs(&pane);
            self.read_chat(&pane);
            self.end_live(&pane);
            self.follow_live(&pane);
        }
    }

    pub(super) fn reading(&self, pane: &RowId) -> Option<&Reading> {
        self.chats
            .iter()
            .find(|(key, _)| key == pane)
            .map(|(_, reading)| reading)
    }

    pub(super) fn reading_mut(&mut self, pane: &RowId) -> Option<&mut Reading> {
        self.chats
            .iter_mut()
            .find(|(key, _)| key == pane)
            .map(|(_, reading)| reading)
    }

    /// Where the calls about the session in a pane go.
    pub(super) fn session_call(&self, pane: &RowId) -> Option<(Client, Target, String)> {
        let session = self.session_at(pane)?;
        let target = Target::environment(session.environment_id());
        Some((self.client.clone(), target, session.id().into()))
    }

    /// Takes what the news of one conversation says, or reads again what it is about.
    fn hear_chat(&self, pane: &RowId) -> Job<()> {
        let (mut news, change, wake) = (self.news.subscribe(), self.change.clone(), self.work.wake());
        let pane = pane.clone();
        self.work.start(async move {
            loop {
                let told = news.recv().await;
                // A Vibest that is too old for the chat is asked again only when it connects.
                let is_anew = matches!(told, Ok(News::Connected(_)) | Err(RecvError::Lagged(_)));
                let take: Take = match told {
                    Ok(News::Waits(of)) if of == pane => Box::new(Self::refresh_chat),
                    Ok(News::Queued(of, request, number)) if of == pane => {
                        Box::new(move |store: &mut Self, pane: &RowId| {
                            let chat = store.reading_mut(pane).and_then(|reading| reading.chat.as_mut());
                            if !chat.is_some_and(|chat| chat.queued(&request, number)) {
                                store.refresh_chat(pane);
                            }
                        })
                    }
                    Ok(News::Taken(of)) if of == pane => Box::new(|store: &mut Self, pane: &RowId| {
                        if let Some(reading) = store.reading_mut(pane) {
                            reading.is_taken = true;
                            store.read_chat(pane);
                        }
                    }),
                    Ok(News::Context(of, usage)) if of == pane => {
                        Box::new(move |store: &mut Self, pane: &RowId| store.take_usage(pane, usage))
                    }
                    Ok(News::Commands(of)) if of == pane => Box::new(Self::read_commands),
                    Ok(News::Connected(on)) if pane.environment_id() == on => Box::new(Self::read_all),
                    Ok(_) => continue,
                    Err(RecvError::Lagged(_)) => Box::new(Self::read_all),
                    Err(RecvError::Closed) => return,
                };
                let pane = pane.clone();
                let hear = move |store: &mut Self| {
                    if is_anew || store.chat_needs(&pane).is_none() {
                        take(store, &pane);
                    }
                };
                if change.send(Box::new(hear)).await.is_err() {
                    return;
                }
                wake();
            }
        })
    }

    fn read_all(&mut self, pane: &RowId) {
        self.refresh_chat(pane);
        self.read_runs(pane);
    }

    /// Reads what waits, and the messages that came or changed.
    pub(super) fn refresh_chat(&mut self, pane: &RowId) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.wants_inbox = true;
            self.read_chat(pane);
        }
    }

    /// Reads the messages that came or changed.
    pub(super) fn read_newer_chat(&mut self, pane: &RowId) {
        if let Some(reading) = self.reading_mut(pane) {
            reading.is_stale = true;
            self.read_chat(pane);
        }
    }

    /// Reads one page at a time: the newer messages first, then the older ones.
    fn read_chat(&mut self, pane: &RowId) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some((which, with_inbox)) = self.reading_mut(pane).and_then(Reading::next) else {
            return;
        };
        let answer = async move {
            // Read first, so that a message the agent takes now is in one of the two.
            let inbox = match with_inbox {
                true => client.session_inbox_list(&target, &session_id).await.ok(),
                false => None,
            };
            let page = client.session_message_list(&target, &session_id, which.cursor()).await;
            match page {
                // The agent began another record, or its turn is longer than a page.
                Err(Error::Api { ref tag, .. }) if tag == "InvalidCursor" && matches!(which, Which::Since(_)) => {
                    let page = client.session_message_list(&target, &session_id, None).await;
                    (Which::Newest, inbox, page)
                }
                page => (which, inbox, page),
            }
        };
        let pane = pane.clone();
        let take = move |store: &mut Self, (which, inbox, page): (Which, Option<Vec<SessionInboxItem>>, _)| {
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            for part in reading.take(&which, inbox, page) {
                store.read_chat_part(&pane, &part);
            }
            if which == Which::Newest {
                store.read_asks(&pane);
            }
            store.read_chat(&pane);
            store.end_live(&pane);
            store.follow_live(&pane);
        };
        self.after(answer, take).detach();
    }

    /// What an agent was writing when it stopped is in its conversation: nobody says that such a text has ended.
    fn end_live(&mut self, pane: &RowId) {
        if self.is_cut_off(pane) {
            return;
        }
        let works = agent_status(self.everyone(), pane) == Some(AgentStatus::Working);
        let has_more = |reading: &mut Reading| {
            let was_working = std::mem::replace(&mut reading.was_working, works);
            was_working && !works && reading.live.end_all()
        };
        if self.reading_mut(pane).is_some_and(has_more) {
            self.read_newer_chat(pane);
        }
    }

    /// Reads something of a conversation that may be another now, one read at a time.
    pub(super) fn read_again<T: Send + 'static, R: Future<Output = T> + Send + 'static>(
        &mut self,
        pane: &RowId,
        fresh: fn(&mut Reading) -> &mut Fresh,
        read: fn(Client, Target, String) -> R,
        keep: fn(&mut Reading, T),
    ) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let Some(asked) = self.reading_mut(pane).map(fresh) else {
            return;
        };
        asked.changed();
        if !asked.begin() {
            return;
        }
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: T| {
            let Some(reading) = store.reading_mut(&pane) else {
                return;
            };
            match fresh(reading).end() {
                true => keep(reading, answer),
                false => store.read_again(&pane, fresh, read, keep),
            }
        };
        self.after(read(client, target, session_id), take).detach();
    }
}

/// The files of a letter as vibestd takes them, each made by `item` of its name and its content.
pub(super) fn files<T>(letter: Letter, item: fn(String, String) -> T) -> Option<Vec<T>> {
    let files = letter.files.into_iter();
    let files: Vec<T> = files.map(|file| item(file.name, STANDARD.encode(file.bytes))).collect();
    (!files.is_empty()).then_some(files)
}

impl Reading {
    /// The page to ask for now, if one is wanted, and whether what waits is asked for with it.
    fn next(&mut self) -> Option<(Which, bool)> {
        if self.is_reading || self.sending > 0 {
            return None;
        }
        let is_taken = std::mem::take(&mut self.is_taken) && self.chat.as_ref().is_some_and(Chat::has_waiting);
        let with_inbox = std::mem::take(&mut self.wants_inbox) || is_taken;
        // What waits is not read alone: a message that is gone there is in the page.
        let next = if std::mem::take(&mut self.is_stale) || with_inbox {
            self.live.ask();
            if let Some(chat) = self.chat.as_mut().filter(|_| with_inbox) {
                chat.ask();
            }
            (self.chat.as_ref().map_or(Which::Newest, Chat::newer), with_inbox)
        } else if std::mem::take(&mut self.wants_older) {
            (self.chat.as_ref()?.older()?, false)
        } else {
            return None;
        };
        self.is_reading = true;
        Some(next)
    }

    /// Puts a page in its place, and names the opened steps that are different since. What was read stays when a later
    /// page cannot be read.
    fn take(
        &mut self,
        which: &Which,
        inbox: Option<Vec<SessionInboxItem>>,
        page: Result<SessionMessagePage, Error>,
    ) -> Vec<String> {
        self.is_reading = false;
        if let Some(inbox) = inbox {
            self.chat.get_or_insert_default().take_inbox(inbox);
        }
        match page {
            Ok(page) => {
                self.too_old = None;
                if !matches!(which, Which::Before(_)) {
                    self.live.settle();
                }
                let chat = self.chat.get_or_insert_default();
                let steps =
                    |chat: &Chat| -> Vec<_> { self.parts.keys().map(|part| chat.step(part).cloned()).collect() };
                let before = steps(chat);
                chat.take(which, page);
                let is_new = before.into_iter().zip(steps(chat)).map(|(before, now)| before != now);
                let parts = self.parts.keys().zip(is_new).filter(|(_, is_new)| *is_new);
                parts.map(|(part, _)| part.clone()).collect()
            }
            Err(error) if *which == Which::Newest => {
                self.too_old = error.unknown_to();
                if self.too_old.is_some() {
                    self.writes = None;
                }
                self.chat.get_or_insert_default().unread = Some(error.message());
                vec![]
            }
            Err(_) => vec![],
        }
    }
}
