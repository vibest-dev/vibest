//! The bots. Each is one conversation above all projects, on a page of its own: it has no terminal, no tab and no panel,
//! and no list of projects, sessions or agents has it.

use vibest_api::types::{AttentionInfo, SessionNeeds, VibestUiMessageRole as Role};
use vibest_api::{Error, Target};
use vibest_state::agents::agent_status;
use vibest_state::bot::{Question, without_question};
use vibest_state::chat::Chat;
use vibest_state::composer::{Attached, Letter};
use vibest_state::focus::OpenAsk;
use vibest_state::groups::{ProjectGroup, bot_groups};
use vibest_state::identity::RowId;
use vibest_state::model::{AgentStatus, millis};

use super::chat_live::files_of;
use super::{AskKey, Page, Store, ask_key, session_of};

/// Whether the session in this pane asks it.
fn is_of(ask: &OpenAsk, pane: &RowId) -> bool {
    let id = ask.ask.info.session_id.as_ref();
    id.is_some_and(|id| RowId::session(ask.ask.environment_id, id) == *pane)
}

fn key_of(ask: &OpenAsk) -> AskKey {
    ask_key(ask.ask.environment_id, ask.ask.info)
}

impl Store {
    /// The bots, the oldest first, each as a group with its one session.
    pub fn bots(&self) -> &[ProjectGroup] {
        &self.bots
    }

    /// The projects and after them the bots, for what is about both: Attention, Automation, links and alerts.
    pub fn everyone(&self) -> impl Iterator<Item = &ProjectGroup> + Clone {
        self.groups.iter().chain(&self.bots)
    }

    /// The bot in a pane.
    pub fn bot(&self, pane: &RowId) -> Option<&ProjectGroup> {
        self.bots.iter().find(|bot| session_of(bot, pane).is_some())
    }

    /// The pane of the bot whose page is open.
    pub fn bot_pane(&self) -> Option<&RowId> {
        match &self.page {
            Page::Bot { row } => Some(row),
            _ => None,
        }
    }

    /// Takes the bots out of a new snapshot. The page of one that was archived goes.
    pub(super) fn follow_bots(&mut self) {
        self.bots = bot_groups(&self.snapshot.state);
        let open = self.bot_pane().and_then(RowId::session_ids);
        if open.is_some_and(|(on, id)| self.is_archived(on, id)) {
            self.page = Page::Home;
        }
        if self.bot_read.as_ref().is_some_and(|bot| !self.has_written(bot)) {
            self.bot_read = None;
        }
    }

    /// Whether a bot told the person something that they have not read, as vibestd says.
    pub fn has_written(&self, pane: &RowId) -> bool {
        let bot = self.session_at(pane);
        bot.is_some_and(|bot| bot.session.needs == Some(Some(SessionNeeds::Look)))
    }

    /// The bot on screen, as long as vibestd does not know that the person read what it wrote. One whose conversation
    /// could not be read shows nothing of it.
    pub fn unread_bot(&self) -> Option<&RowId> {
        let is_read = |bot: &&RowId| self.chat(bot).is_some_and(|chat| chat.unread.is_none());
        let shown = self.bot_pane().filter(|_| self.visible).filter(is_read)?;
        (self.bot_read.as_ref() != Some(shown) && self.has_written(shown)).then_some(shown)
    }

    /// Tells vibestd once that the person has read what a bot wrote.
    pub fn read_bot(&mut self, pane: &RowId) {
        if let Some((client, target, session_id)) = self.session_call(pane) {
            let mark = async move { client.session_mark_seen(&target, &session_id).await.is_ok() };
            self.work.start(mark).detach();
            self.bot_read = Some(pane.clone());
        }
    }

    /// Whether a bot is at an answer to the person. What an agent or an automation woke it for is never shown, for it may
    /// come to nothing.
    pub fn writes_back(&self, pane: &RowId) -> bool {
        let is_still = matches!(agent_status(&self.bots, pane), None | Some(AgentStatus::Blocked));
        !is_still && self.asked(pane).is_none() && self.chat(pane).is_some_and(Chat::is_owed)
    }

    /// What a bot asked the person, the oldest first; none before its conversation is shown.
    pub fn questions(&self, pane: &RowId) -> Vec<Question> {
        let known = self
            .reading(pane)
            .map_or(&[][..], |reading| reading.questions.as_slice());
        let open: Vec<AskKey> = self.open_asks().iter().map(key_of).collect();
        let mut asked: Vec<Question> = known
            .iter()
            .map(|info| {
                let key = ask_key(pane.environment_id(), info);
                Question {
                    is_open: open.contains(&key),
                    key,
                    text: info.summary.to_string(),
                    at: millis(&info.created_at) as i64,
                }
            })
            .collect();
        asked.sort_by_key(|question| question.at);
        asked
    }

    /// The one question that a bot waits with, and its project: what the person writes answers it. None while there are
    /// several, for nothing says which is meant.
    pub(super) fn only_question(&self, pane: &RowId) -> Option<(AskKey, String)> {
        let open = self.open_asks();
        let own: Vec<&OpenAsk> = open.iter().filter(|ask| is_of(ask, pane)).collect();
        let [only] = own.as_slice() else { return None };
        Some((key_of(only), only.ask.info.project_id.to_string()))
    }

    /// Keeps what a bot asks now, so that it is still there once it was answered.
    pub(super) fn keep_questions(&mut self, pane: &RowId) {
        if self.bot(pane).is_none() {
            return;
        }
        let asks = self.open_asks();
        let asks = asks.iter().filter(|ask| is_of(ask, pane));
        let asks: Vec<AttentionInfo> = asks.map(|ask| ask.ask.info.clone()).collect();
        let Some(reading) = self.reading_mut(pane) else { return };
        for ask in asks {
            if reading
                .questions
                .iter()
                .all(|known| known.attention_id != ask.attention_id)
            {
                reading.questions.push(ask);
            }
        }
    }

    /// Reads what a bot asked before its conversation was shown.
    pub(super) fn read_questions(&mut self, pane: &RowId) {
        let session = self.bot(pane).and_then(|bot| session_of(bot, pane));
        let Some(session) = session else { return };
        let id = session.id().to_owned();
        let target = Target::project(session.environment_id(), session.session.project_id.as_str());
        let client = self.client.clone();
        let answer = async move { client.attention_all(&target).await };
        let pane = pane.clone();
        let take = move |store: &mut Self, answer: Result<Vec<AttentionInfo>, Error>| {
            // Without them the answers stand there alone, until the conversation is shown again.
            let Ok(mut asked) = answer else { return };
            asked.retain(|info| info.session_id.as_ref().is_some_and(|own| own.as_str() == id));
            if let Some(reading) = store.reading_mut(&pane) {
                reading.questions = asked;
            }
            store.keep_questions(&pane);
        };
        self.after(answer, take).detach();
    }

    /// Sends the last message of the person to a bot once more, with its files.
    pub fn say_again(&mut self, pane: &RowId) {
        let messages = self.chat(pane).map(|chat| &chat.messages);
        let last = messages.and_then(|all| all.iter().rfind(|message| message.role == Role::User));
        let Some((said, (client, target, session_id))) = last.cloned().zip(self.session_call(pane)) else {
            return;
        };
        let answer = async move {
            let given = &said.metadata.delivered;
            let words: Vec<&str> = given.iter().map(|given| without_question(&given.text)).collect();
            let mut files = vec![];
            for file in given.iter().flat_map(|given| &given.files) {
                let part = &file.provider_metadata.vibest.ref_;
                let whole = client.session_message_get(&target, &session_id, &said.id, part).await?;
                let read = files_of(&whole).into_iter().find(|(each, _)| each == part);
                files.extend(read.map(|(_, bytes)| Attached {
                    name: file.filename.clone().unwrap_or_default(),
                    bytes,
                }));
            }
            let text = words.join("\n\n");
            Ok::<_, Error>(Letter { text, files })
        };
        let pane = pane.clone();
        let take = move |store: &mut Self, letter: Result<Letter, Error>| match letter {
            Ok(letter) => drop(store.send_letter(&pane, letter)),
            Err(error) => store.fail("Couldn't read the files of your message", error.message()),
        };
        self.after(answer, take).detach();
    }
}
