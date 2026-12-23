//! What a change of the sessions tells the person: an agent needs them, or an agent has finished (herdr-app model.rs
//! alert and alert_for). It comes as a toast that opens the session, and as a sound.

use std::sync::Arc;

use gpui_kit::component::WindowExt as _;
use gpui_kit::component::notification::Notification;
use gpui_kit::{App, Entity, SharedString, Window};
use vibest_state::model::{AgentStatus, Session, Watched, is_busy, shown_status};

use crate::settings::{self, files};
use crate::sound;
use crate::store::Store;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum News {
    NeedsYou,
    Finished,
}

/// The news between two states. A session that was not there before is none, so the first listing is silent; a subagent
/// reports to the session that started it. The session the person has in front of them, by its key, only needs them.
pub fn news<'a>(before: &Watched, after: &'a Watched, looking: Option<&str>) -> Vec<(News, &'a Session)> {
    let told = |session: &'a Session| {
        let mut known = before.sessions.iter();
        let was = known.find(|old| old.is(session.environment_id(), session.id()))?;
        let news = news_of(shown_status(was), shown_status(session))?;
        let seen = news == News::Finished && looking == Some(session.key().as_str());
        (!seen).then_some((news, session))
    };
    let main = after.sessions.iter().filter(|session| session.parent.is_none());
    main.filter_map(told).collect()
}

fn news_of(was: AgentStatus, is: AgentStatus) -> Option<News> {
    let waits = |status| matches!(status, AgentStatus::Blocked | AgentStatus::Error);
    let busy = |status| is_busy(status) || waits(status);
    if waits(is) && !waits(was) {
        Some(News::NeedsYou)
    } else if busy(was) && !busy(is) && is != AgentStatus::Unknown {
        Some(News::Finished)
    } else {
        None
    }
}

/// Tells the window's person the news from now on, and what is wrong with a file of their settings.
pub fn follow(store: &Entity<Store>, window: &mut Window, cx: &mut App) {
    let mut before = store.read(cx).snapshot().clone();
    let news = window.observe(store, cx, move |store, window, cx| {
        let after = store.read(cx).snapshot().clone();
        let before = std::mem::replace(&mut before, after.clone());
        if !Arc::ptr_eq(&before, &after) {
            tell(&store, &before.state, &after.state, window, cx);
        }
    });
    news.detach();
    window.defer(cx, warn);
    window.observe_global::<files::Files>(cx, warn).detach();
}

fn tell(store: &Entity<Store>, before: &Watched, after: &Watched, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx).session().map(Session::key);
    let looking = shown.filter(|_| window.is_window_active());
    let news = news(before, after, looking.as_deref());
    let settings = settings::get(cx);
    let sounds = [
        (News::NeedsYou, &settings.sound_needs_you),
        (News::Finished, &settings.sound_finished),
    ];
    let sound = sounds
        .into_iter()
        .find(|(kind, _)| news.iter().any(|(news, _)| news == kind));
    if let Some((_, sound)) = sound.filter(|_| settings.sounds) {
        sound::play(sound);
    }
    for (news, session) in news {
        let key = session.key();
        if looking.as_ref() != Some(&key) {
            window.push_notification(toast(news, session, store, cx).id1::<News>(SharedString::from(key)), cx);
        }
    }
}

/// "X needs you" or "X finished", with its project; a click opens the session.
fn toast(news: News, session: &Session, store: &Entity<Store>, cx: &App) -> Notification {
    let (environment_id, session_id) = (session.environment_id().to_string(), session.id().to_string());
    let mut groups = store.read(cx).groups().iter();
    let group = groups.find(|group| group.sessions.iter().any(|s| s.is(&environment_id, &session_id)));
    let project = group.map(|group| group.label.clone()).unwrap_or_default();
    let name = &session.session.title;
    let toast = match news {
        News::NeedsYou => Notification::warning(project).title(format!("{name} needs you")),
        News::Finished => Notification::success(project).title(format!("{name} finished")),
    };
    let store = store.clone();
    toast.on_click(move |_, _, cx| {
        store.update(cx, |store, cx| store.open_session(&environment_id, &session_id, cx));
    })
}

fn warn(window: &mut Window, cx: &mut App) {
    let mistakes = files::mistakes(cx);
    if mistakes.is_empty() {
        window.remove_notification::<files::Files>(cx);
    } else {
        let toast = Notification::warning(mistakes.join("\n")).title("Settings can't be read");
        window.push_notification(toast.id::<files::Files>(), cx);
    }
}
