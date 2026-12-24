//! What a change tells the person: an agent needs them, or an agent has finished (herdr-app model.rs alert and
//! alert_for), as a toast that opens the session and as a sound; and that a machine needs a login.

use std::collections::BTreeMap;
use std::sync::Arc;

use gpui_kit::component::WindowExt as _;
use gpui_kit::component::notification::Notification;
use gpui_kit::{App, Entity, IntoElement, SharedString, Window};
use vibest_api::types::SessionNeeds;
use vibest_state::focus::needs;
use vibest_state::machine_links::{MachineLinkRow, machine_link_rows};
use vibest_state::model::{AgentStatus, Session, Watched, shown_status};
use vibest_state::project_tabs::session_tab_key;

use crate::settings::{self, Settings, files};
use crate::sound;
use crate::store::Store;
use crate::ui::overlay::machine::command;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum News {
    NeedsYou,
    Finished,
}

/// The news between two states. A session that was not there before is none, so the first listing is silent; a subagent
/// reports to the session that started it. One the person has in front of them, by the key of its pane, is none either.
pub fn news<'a>(before: &Watched, after: &'a Watched, looking: &[&str]) -> Vec<(News, &'a Session)> {
    let told = |session: &'a Session| {
        let mut known = before.sessions.iter();
        let was = known.find(|old| old.is(session.environment_id(), session.id()))?;
        Some((news_of(was, session)?, session))
    };
    let main = after.sessions.iter().filter(|session| session.parent.is_none());
    let pane = |session: &Session| session_tab_key(session.environment_id(), session.id());
    main.filter(|session| !looking.contains(&pane(session).as_str()))
        .filter_map(told)
        .collect()
}

fn news_of(was: &Session, is: &Session) -> Option<News> {
    match needs(is).filter(|now| needs(was) != Some(*now))? {
        // What a turn that failed left to look at is no success.
        SessionNeeds::Look if shown_status(is) != AgentStatus::Error => Some(News::Finished),
        _ => Some(News::NeedsYou),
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
            tell_logins(&store, &before.state, &after.state, window, cx);
        }
    });
    news.detach();
    window.defer(cx, warn);
    window.observe_global::<files::Files>(cx, warn).detach();
}

fn tell(store: &Entity<Store>, before: &Watched, after: &Watched, window: &mut Window, cx: &mut App) {
    let looking = store.read(cx).looked_at(window).into_iter();
    let looking: Vec<&str> = looking.map(|(_, pane)| pane).collect();
    let news = news(before, after, &looking);
    let settings = settings::get(cx);
    let sounds: [(News, fn(&Settings) -> &str); 2] = [
        (News::NeedsYou, |settings| &settings.sound_needs_you),
        (News::Finished, |settings| &settings.sound_finished),
    ];
    let sound = sounds
        .into_iter()
        .find(|(kind, _)| news.iter().any(|(news, _)| news == kind));
    if let Some((_, sound)) = sound.filter(|_| settings.sounds) {
        sound::play(sound, cx);
    }
    for (news, session) in news {
        let key = SharedString::from(session.key());
        window.push_notification(toast(news, session, store, cx).id1::<News>(key), cx);
    }
}

/// "X needs you" or "X finished", with its project; a click opens the session.
fn toast(news: News, session: &Session, store: &Entity<Store>, cx: &App) -> Notification {
    let (environment_id, session_id) = (session.environment_id().to_string(), session.id().to_string());
    let mut groups = store.read(cx).groups().iter();
    let group = groups.find(|group| group.sessions.iter().any(|s| s.is(&environment_id, &session_id)));
    let project = group.map(|group| group.full_name()).unwrap_or_default();
    let name = &session.session.title;
    let toast = match news {
        News::NeedsYou => Notification::warning(project).title(format!("{name} needs you")),
        News::Finished => Notification::success(project).title(format!("{name} finished")),
    };
    let store = store.clone();
    toast.on_click(move |_, window, cx| {
        // A look into another session would lie over it.
        window.close_all_dialogs(cx);
        store.update(cx, |store, cx| store.open_session(&environment_id, &session_id, cx));
    })
}

/// Says that a machine needs a login since `before`, with the command for it, until it has one. The first listing is
/// silent here too.
fn tell_logins(store: &Entity<Store>, before: &Watched, after: &Watched, window: &mut Window, cx: &mut App) {
    let logins = |state: &Watched| -> BTreeMap<String, (String, String)> {
        let links = machine_link_rows(&state.environments).into_iter();
        links
            .filter_map(|link| Some((link.environment_id, (link.name, link.login?))))
            .collect()
    };
    let (was, is) = (logins(before), logins(after));
    for id in was.keys().filter(|id| !is.contains_key(*id)) {
        window.remove_notification1::<MachineLinkRow>(SharedString::from(id.clone()), cx);
    }
    let listed = |id: &str| {
        before
            .environments
            .iter()
            .any(|known| known.environment_id.as_str() == id)
    };
    let new = is.into_iter().filter(|(id, _)| listed(id) && !was.contains_key(id));
    for (id, (name, line)) in new {
        let store = store.clone();
        let toast = Notification::warning(line.clone())
            .title(format!("{name} needs a login"))
            .autohide(false);
        let toast = toast.content(move |_, _, cx| {
            let command = command("machine-login", "Log in".into(), line.clone(), &store, cx);
            command.into_any_element()
        });
        window.push_notification(toast.id1::<MachineLinkRow>(SharedString::from(id)), cx);
    }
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
