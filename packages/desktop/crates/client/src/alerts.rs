//! From apps/vibest-desktop/crates/app/src/alerts.rs; changed: it answers what to tell, and the window shows it.
//!
//! What a change tells the person: an agent needs them, or an agent has finished (herdr-app model.rs alert and
//! alert_for), as a message and as a sound; and that a machine needs a login.

use std::collections::BTreeMap;
use std::sync::Arc;

use vibest_api::types::SessionNeeds;
use vibest_state::focus::needs;
use vibest_state::machine_links::machine_link_rows;
use vibest_state::model::{AgentStatus, Session, Watched};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::watch::List;

use crate::live::Snapshot;
use crate::settings::Settings;
use crate::sound;
use crate::store::Store;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum News {
    NeedsYou,
    Finished,
}

/// The news between two states. A session that was not there before is none, so the first listing is silent; a subagent
/// reports to the session that started it. One the person has in front of them, by the key of its pane, is none either.
/// The questions of a vibestd that does not say what a session needs are a list of their own: its first is silent too.
pub fn news<'a>(before: &Watched, after: &'a Watched, looking: &[&str]) -> Vec<(News, &'a Session)> {
    let told = |session: &'a Session| {
        let mut known = before.sessions.iter();
        let was = known.find(|old| old.is(session.environment_id(), session.id()))?;
        let asks = (session.environment_id().to_string(), List::Attention);
        let is_first = was.session.needs.is_none() && !before.lists.contains_key(&asks);
        let is_listed = is_first && session.session.needs == Some(Some(SessionNeeds::Answer));
        Some((news_of(was, session).filter(|_| !is_listed)?, session))
    };
    let main = after.sessions.iter().filter(|session| session.parent.is_none());
    let pane = |session: &Session| session_tab_key(session.environment_id(), session.id());
    main.filter(|session| !looking.contains(&pane(session).as_str()))
        .filter_map(told)
        .collect()
}

fn news_of(was: &Session, is: &Session) -> Option<News> {
    // Where vibestd does not say what a session needs, its terminal says that a turn ended.
    let has_ended = was.session.needs.is_none() && was.status == AgentStatus::Working && is.status == AgentStatus::Done;
    match needs(is).filter(|now| needs(was) != Some(*now)) {
        Some(SessionNeeds::Answer) => Some(News::NeedsYou),
        Some(SessionNeeds::Look) => Some(News::Finished),
        None => has_ended.then_some(News::Finished),
    }
}

/// A message for the person.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Alert {
    /// "X needs you" or "X finished", with its project; a click opens the session. One for each session.
    Session {
        news: News,
        environment_id: String,
        session_id: String,
        title: String,
        project: String,
    },
    /// A machine needs a login, with the command for it. It stays until the machine has one.
    Login {
        environment_id: String,
        title: String,
        line: String,
    },
    /// The machine has it.
    LoggedIn { environment_id: String },
}

/// What the person was told last.
pub struct Alerts {
    before: Arc<Snapshot>,
}

impl Alerts {
    /// What is there now is no news.
    pub fn new(store: &Store) -> Self {
        Self {
            before: store.snapshot().clone(),
        }
    }

    /// What the store says that it did not say the last time, with the sound for it. `has_focus`: the window has it.
    pub fn follow(&mut self, store: &Store, settings: &Settings, has_focus: bool) -> Vec<Alert> {
        if Arc::ptr_eq(&self.before, store.snapshot()) {
            return vec![];
        }
        let before = std::mem::replace(&mut self.before, store.snapshot().clone());
        let after = store.snapshot();
        let looking: Vec<&str> = store.looked_at(has_focus).into_iter().map(|(_, pane)| pane).collect();
        let news = news(&before.state, &after.state, &looking);
        let sounds: [(News, sound::Which); 2] = [
            (News::NeedsYou, |settings| &settings.sound_needs_you),
            (News::Finished, |settings| &settings.sound_finished),
        ];
        let sound = sounds
            .into_iter()
            .find(|(kind, _)| news.iter().any(|(news, _)| news == kind));
        if let Some((_, sound)) = sound.filter(|_| settings.sounds) {
            sound::play(sound, settings);
        }
        let sessions = news.into_iter().map(|(news, session)| message(news, session, store));
        sessions.chain(logins(&before.state, &after.state)).collect()
    }
}

fn message(news: News, session: &Session, store: &Store) -> Alert {
    let (environment_id, session_id) = (session.environment_id(), session.id());
    let mut groups = store.groups().iter();
    let group = groups.find(|group| group.sessions.iter().any(|s| s.is(environment_id, session_id)));
    let name = &session.session.title;
    Alert::Session {
        news,
        environment_id: environment_id.into(),
        session_id: session_id.into(),
        title: match news {
            News::NeedsYou => format!("{name} needs you"),
            News::Finished => format!("{name} finished"),
        },
        project: group.map(|group| group.full_name()).unwrap_or_default(),
    }
}

/// The machines that need a login since `before`, and those that have it again. The first listing is silent here too.
fn logins(before: &Watched, after: &Watched) -> Vec<Alert> {
    let logins = |state: &Watched| -> BTreeMap<String, (String, String)> {
        let links = machine_link_rows(&state.environments).into_iter();
        links
            .filter_map(|link| Some((link.environment_id, (link.name, link.login?))))
            .collect()
    };
    let (was, is) = (logins(before), logins(after));
    let have = was.keys().filter(|id| !is.contains_key(*id));
    let have: Vec<Alert> = have
        .map(|id| Alert::LoggedIn {
            environment_id: id.clone(),
        })
        .collect();
    let listed = |id: &str| {
        before
            .environments
            .iter()
            .any(|known| known.environment_id.as_str() == id)
    };
    let new = is.into_iter().filter(|(id, _)| listed(id) && !was.contains_key(id));
    let new = new.map(|(environment_id, (name, line))| Alert::Login {
        environment_id,
        title: format!("{name} needs a login"),
        line,
    });
    have.into_iter().chain(new).collect()
}
