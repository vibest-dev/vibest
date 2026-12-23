//! What a right-click on a tab offers, and stopping a session.

use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};
use gpui_kit::{App, ClipboardItem, Context, Entity, IntoElement, Window};
use vibest_api::Target;
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::model::{Session, running_agents};
use vibest_state::project_tabs::TabEntry;

use super::new_menu::entry;
use crate::store::Store;
use crate::style::CHROME_ICON;
use crate::terminals;
use crate::ui::overlay::{confirm, toast};
use crate::ui::parts::icon;

/// Fills the menu of a session's or a terminal's tab.
pub fn fill(
    store: &Entity<Store>,
    project: &str,
    tab: &TabEntry,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static + use<> {
    let (store, project, tab) = (store.clone(), project.to_string(), tab.clone());
    move |menu, _, cx| match &tab {
        TabEntry::Session {
            environment_id,
            session_id,
            running,
            ..
        } => {
            let id = session_id.clone();
            let mut menu = menu.item(row("copy-id", "files", "Copy session ID", move |_, cx| {
                cx.write_to_clipboard(ClipboardItem::new_string(id.clone()));
            }));
            if *running || tab.closable() {
                menu = menu.separator();
            }
            if *running {
                let (store, environment_id, id) = (store.clone(), environment_id.clone(), session_id.clone());
                menu = menu.item(row("stop", "square", "Stop session", move |window, cx| {
                    stop(&store, &environment_id, &id, window, cx);
                }));
            }
            match tab.closable() {
                true => menu.item(close("close", "Close tab", &store, &project, vec![tab.key()])),
                false => menu,
            }
        }
        TabEntry::Terminal { .. } => {
            let tabs = store.read(cx).tabs(&project).iter();
            let others = tabs.filter(|other| other.closable() && other.key() != tab.key());
            let others: Vec<String> = others.map(TabEntry::key).collect();
            let rename = {
                let (store, project, key) = (store.clone(), project.clone(), tab.key());
                row("rename", "square-pen", "Rename tab…", move |window, cx| {
                    terminals::rename(&store, &project, &key, window, cx);
                })
            };
            let menu = menu.item(rename).separator();
            let menu = menu.item(close("close", "Close tab", &store, &project, vec![tab.key()]));
            match others.is_empty() {
                true => menu,
                false => menu.item(close("close-others", "Close other tabs", &store, &project, others)),
            }
        }
    }
}

fn row(
    name: &str,
    glyph: &'static str,
    label: &str,
    choose: impl Fn(&mut Window, &mut App) + 'static,
) -> PopupMenuItem {
    let lead = move |_: &App| icon(glyph, CHROME_ICON).into_any_element();
    entry(format!("tab-menu-{name}"), lead, label.into(), String::new())
        .on_click(move |_, window, cx| choose(window, cx))
}

fn close(name: &str, label: &str, store: &Entity<Store>, project: &str, tabs: Vec<String>) -> PopupMenuItem {
    let (store, project) = (store.clone(), project.to_string());
    row(name, "x", label, move |window, cx| {
        terminals::close(&store, &project, &tabs, window, cx);
    })
}

/// Stops a session, and with it the agents it started that still run: then it asks first and names them.
fn stop(store: &Entity<Store>, environment_id: &str, session_id: &str, window: &mut Window, cx: &mut App) {
    let sessions = &store.read(cx).snapshot().state.sessions;
    let Some(session) = sessions.iter().find(|s| s.is(environment_id, session_id)) else {
        return;
    };
    let agents = running_agents(sessions, session);
    let ids: Vec<String> = agents.iter().chain([&session]).map(|s| s.id().to_string()).collect();
    let to = Target::environment(environment_id);
    if agents.is_empty() {
        return end(store, to, ids, window, cx);
    }
    let title = Some(session.session.title.as_str()).filter(|title| !title.is_empty());
    let title = confirm_title("Stop", title.unwrap_or("this session"));
    let names: Vec<String> = agents.iter().map(|agent| name_of(agent)).collect();
    let they = match names.len() {
        1 => "1 agent it started is".to_string(),
        many => format!("{many} agents it started are"),
    };
    let text = format!(
        "{they} still running: {}. They stop too; a message resumes any of them.",
        name_list(&names)
    );
    let store = store.clone();
    let on_yes = move |window: &mut Window, cx: &mut App| end(&store, to.clone(), ids.clone(), window, cx);
    confirm::confirm(title, text, "Stop", on_yes, window, cx);
}

fn name_of(session: &Session) -> String {
    match session.session.title.as_str() {
        "" => session.id().into(),
        title => title.into(),
    }
}

fn end(store: &Entity<Store>, to: Target, sessions: Vec<String>, window: &mut Window, cx: &mut App) {
    let client = store.read(cx).client().clone();
    window
        .spawn(cx, async move |cx| {
            for session in sessions {
                if let Err(error) = client.session_stop(&to, &session).await {
                    let failed = "Couldn't stop the session";
                    let _ = cx.update(|window, cx| toast::failed(failed, error.message(), window, cx));
                }
            }
        })
        .detach();
}
