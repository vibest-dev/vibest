//! The bots. Each is one conversation above all projects, on a page of its own: it has no terminal, no tab and no panel,
//! and no list of projects, sessions or agents has it.

use vibest_api::Error;
use vibest_api::types::{SessionNeeds, VibestUiMessageRole as Role};
use vibest_state::agents::agent_status;
use vibest_state::chat::Chat;
use vibest_state::composer::{Attached, Letter};
use vibest_state::groups::{ProjectGroup, bot_groups};
use vibest_state::identity::RowId;
use vibest_state::model::AgentStatus;

use super::chat_live::files_of;
use super::{Page, Store, session_of};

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

    /// The bot on screen, as long as vibestd does not know that the person looked at it.
    pub fn unread_bot(&self) -> Option<&RowId> {
        let shown = self.bot_pane().filter(|bot| self.visible && self.chat(bot).is_some())?;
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

    /// Sends the last message of the person to a bot once more, with its files.
    pub fn say_again(&mut self, pane: &RowId) {
        let messages = self.chat(pane).map(|chat| &chat.messages);
        let last = messages.and_then(|all| all.iter().rfind(|message| message.role == Role::User));
        let Some((said, (client, target, session_id))) = last.cloned().zip(self.session_call(pane)) else {
            return;
        };
        let answer = async move {
            let given = &said.metadata.delivered;
            let words: Vec<&str> = given.iter().map(|given| given.text.as_str()).collect();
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
