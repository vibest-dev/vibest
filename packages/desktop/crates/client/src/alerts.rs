//! From apps/vibest-desktop/crates/app/src/alerts.rs; changed: it answers what to tell, and the window shows it.
//!
//! What a change tells the person: an agent needs them, or an agent has finished (herdr-app model.rs alert and
//! alert_for), as a message and as a sound; and that a machine needs a login.

use std::collections::BTreeMap;
use std::sync::Arc;

use vibest_api::types::{AttentionInfo, SessionNeeds};
use vibest_state::focus::{is_asking, needs};
use vibest_state::identity::RowId;
use vibest_state::machine_links::machine_link_rows;
use vibest_state::model::{AgentStatus, Session, Watched};

use crate::live::Snapshot;
use crate::settings::Settings;
use crate::sound;
use crate::store::Store;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum News {
    NeedsYou,
    Finished,
}

/// The news between two states. A session that was not there before is none, so the first listing is silent. A helper
/// tells the person only what it asks them: that it finished or failed, it tells the session that started it. One the
/// person has in front of them, by the key of its pane, is none either.
pub fn news<'a>(before: &Snapshot, after: &'a Snapshot, looking: &[&RowId]) -> Vec<(News, &'a Session)> {
    let told = |session: &'a Session| {
        let mut known = before.state.sessions.iter();
        let was = known.find(|old| old.is(session.environment_id(), session.id()))?;
        let another = || asks_another(before, after, session).then_some(News::NeedsYou);
        let news = news_of(was, session).filter(|news| !session.is_helper() || is_question(*news, session));
        let news = news.or_else(another)?;
        // What wakes a bot often comes to nothing. An old mark, which vibestd takes away while it works, then comes back.
        (!session.is_bot() || is_heard(news, session)).then_some((news, session))
    };
    let sessions = after.state.sessions.iter();
    sessions
        .filter(|session| !looking.contains(&&session.key()))
        .filter_map(told)
        .collect()
}

/// Whether news has a sound: a turn that went well and says nothing has none.
fn is_heard(news: News, session: &Session) -> bool {
    news != News::Finished || !session.is_silent()
}

/// The news to play a sound for: that somebody waits for the person before that somebody finished.
pub fn sound_of(news: &[(News, &Session)]) -> Option<News> {
    let has = |kind: &News| {
        news.iter()
            .any(|(news, session)| news == kind && is_heard(*news, session))
    };
    [News::NeedsYou, News::Finished].into_iter().find(has)
}

/// A session that failed needs an answer too, but asks nothing.
fn is_question(news: News, session: &Session) -> bool {
    news == News::NeedsYou && is_asking(session)
}

fn news_of(was: &Session, is: &Session) -> Option<News> {
    // A vibestd that does not keep what a session needs says it with the status, which comes after the session.
    if was.session.needs.is_none() && was.status == AgentStatus::Unknown {
        return None;
    }
    let now = needs(is).filter(|now| needs(was) != Some(*now))?;
    Some(match now {
        SessionNeeds::Look => News::Finished,
        SessionNeeds::Answer => News::NeedsYou,
    })
}

/// Whether a session with an open attention item has opened one more. Its first one is told by what the session needs, which
/// can come before the item or after it.
fn asks_another(before: &Snapshot, after: &Snapshot, session: &Session) -> bool {
    let was = open_items(before, session);
    !was.is_empty() && open_items(after, session).iter().any(|id| !was.contains(id))
}

fn open_items<'a>(snapshot: &'a Snapshot, session: &Session) -> Vec<&'a str> {
    let items = snapshot.attention.get(session.environment_id()).into_iter().flatten();
    let asked = |item: &&AttentionInfo| item.session_id.as_ref().is_some_and(|id| id.as_str() == session.id());
    items.filter(asked).map(|item| item.attention_id.as_str()).collect()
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
        let looking: Vec<&RowId> = store.looked_at(has_focus).into_iter().map(|(_, pane)| pane).collect();
        let news = news(&before, after, &looking);
        if let Some(news) = sound_of(&news).filter(|_| settings.sounds) {
            let sound: sound::Which = match news {
                News::NeedsYou => |settings| &settings.sound_needs_you,
                News::Finished => |settings| &settings.sound_finished,
            };
            sound::play(sound, settings);
        }
        let sessions = news.into_iter().map(|(news, session)| message(news, session, store));
        sessions.chain(logins(&before.state, &after.state)).collect()
    }
}

fn message(news: News, session: &Session, store: &Store) -> Alert {
    let (environment_id, session_id) = (session.environment_id(), session.id());
    // A bot stands in no project.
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
