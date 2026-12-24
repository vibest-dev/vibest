//! What a right-click on a tab, on the line of a pane or on an agent's card offers, and stopping a session.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{App, ClipboardItem, Context, Entity, InteractiveElement, ParentElement, Styled, Window, div};
use vibest_api::Target;
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::model::{Session, running_agents};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{Side, terminal_of};

use super::new_menu;
use crate::store::{Beside, Store, TerminalChosen, pane_of, session_of};
use crate::style::CHROME_ICON;
use crate::terminals;
use crate::ui::overlay::{confirm, peek, toast};
use crate::ui::parts::{icon, id};

/// Fills the menu of a session's or a terminal's tab.
pub fn fill(
    store: &Entity<Store>,
    project: &str,
    tab: &TabEntry,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static + use<> {
    let (store, project, tab) = (store.clone(), project.to_string(), tab.clone());
    move |menu, window, cx| {
        let key = tab.key();
        let rename = {
            let (store, project, key) = (store.clone(), project.clone(), key.clone());
            row("rename", "square-pen", "Rename tab…", move |window, cx| {
                terminals::rename(&store, &project, &key, window, cx);
            })
        };
        let put_away = {
            let (store, project, key) = (store.clone(), project.clone(), key.clone());
            row("put-away", "archive", "Put away", move |_, cx| {
                store.update(cx, |store, cx| store.put_away(&project, &key, cx));
            })
        };
        let pane = store.read(cx).splits().of(&key).focused().to_string();
        let menu = splits(menu.item(rename), &store, (&project, &key, &pane), window, cx);
        let menu = of_pane(menu.separator().item(put_away), &store, &key, cx);
        let menu = of_session(menu, &store, &project, &key, cx);
        let tabs = store.read(cx).tabs(&project).iter().filter(|other| other.closable());
        let others: Vec<String> = tabs.map(TabEntry::key).filter(|other| *other != key).collect();
        let (closes, more) = (tab.closable(), !others.is_empty());
        menu.when(closes || more, PopupMenu::separator)
            .when(closes, |menu| {
                menu.item(close("close", "Close tab", &store, &project, vec![key]))
            })
            .when(more, |menu| {
                menu.item(close("close-others", "Close other tabs", &store, &project, others))
            })
    }
}

/// Fills the menu of a pane of the split tab on screen.
pub fn of_split(
    store: &Entity<Store>,
    project: &str,
    tab: &TabEntry,
    pane: &str,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static + use<> {
    let (store, project, tab, pane) = (store.clone(), project.to_string(), tab.clone(), pane.to_string());
    move |menu, window, cx| {
        let rename = {
            let (store, pane) = (store.clone(), pane.clone());
            row("rename-pane", "square-pen", "Rename pane…", move |window, cx| {
                terminals::rename_pane(&store, Some(&pane), window, cx);
            })
        };
        let zoomed = store.read(cx).splits().of(&tab.key()).zoomed().is_some();
        let (glyph, label) = match zoomed {
            true => ("unzoom", "Show all panes"),
            false => ("zoom", "Zoom pane"),
        };
        let zoom = {
            let (store, pane) = (store.clone(), pane.clone());
            row("zoom", glyph, label, move |_, cx| zoom(&store, &pane, cx))
        };
        let menu = splits(menu.item(rename), &store, (&project, &tab.key(), &pane), window, cx);
        let menu = of_pane(menu.item(zoom).separator(), &store, &pane, cx);
        let menu = of_session(menu, &store, &project, &pane, cx);
        menu.when(can_close(&tab, &pane), |menu| {
            let (store, pane) = (store.clone(), pane.clone());
            menu.separator()
                .item(row("close-pane", "x", "Close pane", move |window, cx| {
                    terminals::close_pane(&store, Some(&pane), window, cx);
                }))
        })
    }
}

/// Fills the menu of an agent's card.
pub fn of_agent(
    store: &Entity<Store>,
    project: &str,
    session: &Session,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static + use<> {
    let (store, project, session) = (store.clone(), project.to_string(), session.clone());
    move |menu, _, cx| {
        let pane = pane_of(&session);
        let menu = match session.address {
            Some(_) => ways_to(menu, &store, &session, cx),
            None => menu,
        };
        let menu = of_pane(menu, &store, &pane, cx);
        of_session(menu, &store, &project, &pane, cx)
    }
}

/// Adds the ways to see a helper: over the window, in a tab, and beside the pane with the keyboard.
fn ways_to(menu: PopupMenu, store: &Entity<Store>, session: &Session, cx: &App) -> PopupMenu {
    let pane = pane_of(session);
    let shown = store.read(cx);
    let look = peek::OPEN.map(|open| {
        let (store, session) = (store.clone(), session.clone());
        row("look", "search", "Look into it", move |window, cx| {
            open(store.clone(), session.environment_id(), session.id(), window, cx);
        })
    });
    let tab = {
        let (store, session) = (store.clone(), session.clone());
        row("open", "terminal", open_label(shown.has_place(&pane)), move |_, cx| {
            store.update(cx, |store, cx| {
                store.open_session(session.environment_id(), session.id(), cx);
            });
        })
    };
    let keep = |name: &str, glyph: &'static str, side: Side| {
        let (store, pane) = (store.clone(), pane.clone());
        row(name, glyph, keep_label(side), move |_, cx| {
            store.update(cx, |store, cx| store.keep_beside(&pane, side, cx));
        })
    };
    let menu = menu.when_some(look, PopupMenu::item).item(tab);
    menu.when(shown.can_keep(&pane), |menu| {
        menu.item(keep("keep-right", "split-right", Side::Right))
            .item(keep("keep-down", "split-down", Side::Down))
    })
}

/// What shows a helper in the tabs: `placed` when it has a tab or a pane there.
pub fn open_label(placed: bool) -> &'static str {
    if placed { "Go to it" } else { "Open as tab" }
}

pub fn keep_label(side: Side) -> &'static str {
    match side {
        Side::Down => "Keep below this pane",
        _ => "Keep beside this pane",
    }
}

/// Lets one pane fill the tab on screen, or shows them all again.
pub fn zoom(store: &Entity<Store>, pane: &str, cx: &mut App) {
    store.update(cx, |store, cx| {
        store.arrange_panes(|layout| layout.toggle_zoom(pane), cx);
        cx.emit(TerminalChosen);
    });
}

/// Whether a pane can close: the one a main session's tab has its name from stays as long as the session runs.
pub fn can_close(tab: &TabEntry, pane: &str) -> bool {
    terminal_of(pane).is_some() || tab.closable() || pane != tab.key()
}

/// Adds what opens beside a pane of a tab.
fn splits(
    menu: PopupMenu,
    store: &Entity<Store>,
    (project, tab, pane): (&str, &str, &str),
    window: &mut Window,
    cx: &mut Context<PopupMenu>,
) -> PopupMenu {
    let sides = [
        ("split-right", "Split right", Side::Right),
        ("split-down", "Split down", Side::Down),
    ];
    sides.into_iter().fold(menu, |menu, (glyph, label, side)| {
        let to = Beside {
            project: project.into(),
            tab: tab.into(),
            pane: pane.into(),
            side,
        };
        let glyph = icon(glyph, CHROME_ICON);
        menu.submenu_with_icon(Some(glyph), label, window, cx, new_menu::fill(store, project, Some(to)))
    })
}

/// Adds the pin, and for a helper that has a tab or a pane the way back under the session that started it.
fn of_pane(menu: PopupMenu, store: &Entity<Store>, pane: &str, cx: &App) -> PopupMenu {
    let shown = store.read(cx);
    let pin = shown.pinned(pane).map(|pinned| {
        let (store, pane) = (store.clone(), pane.to_string());
        let (glyph, label) = if pinned { ("pin-off", "Unpin") } else { ("pin", "Pin") };
        row("pin", glyph, label, move |window, cx| {
            terminals::pin(&store, &pane, !pinned, window, cx);
        })
    });
    let parent = shown.parent_of(pane).filter(|_| shown.has_place(pane));
    let back = parent.map(|parent| {
        let (store, pane) = (store.clone(), pane.to_string());
        let label = format!("Send back to {}", name_of(parent));
        row("send-back", "layers", &label, move |_, cx| {
            store.update(cx, |store, cx| store.send_back(&pane, cx));
        })
    });
    menu.when_some(pin, PopupMenu::item).when_some(back, PopupMenu::item)
}

/// Adds what a session has and a terminal has not: its id, and an end that vibest knows of.
fn of_session(menu: PopupMenu, store: &Entity<Store>, project: &str, pane: &str, cx: &App) -> PopupMenu {
    let group = store.read(cx).group_of(project);
    let Some(session) = group.and_then(|group| session_of(group, pane)) else {
        return menu;
    };
    let id = session.id().to_string();
    let copy = row("copy-id", "files", "Copy session ID", move |_, cx| {
        cx.write_to_clipboard(ClipboardItem::new_string(id.clone()));
    });
    let (store, environment_id, id) = (
        store.clone(),
        session.environment_id().to_string(),
        session.id().to_string(),
    );
    let stop = row("stop", "square", "Stop session", move |window, cx| {
        stop(&store, &environment_id, &id, window, cx);
    });
    menu.item(copy).separator().item(stop)
}

fn row(
    name: &str,
    glyph: &'static str,
    label: &str,
    choose: impl Fn(&mut Window, &mut App) + 'static,
) -> PopupMenuItem {
    let (name, text) = (format!("tab-menu-{name}"), label.to_string());
    let row = move |_: &mut Window, _: &mut App| {
        let row = div().id(id(name.clone())).flex_1().truncate();
        row.child(text.clone()).test_support()
    };
    // Kit draws the icon, so that it stands in line with those of the submenus.
    PopupMenuItem::element(row)
        .icon(icon(glyph, CHROME_ICON))
        .accessibility_label(label.to_string())
        .on_click(move |_, window, cx| choose(window, cx))
}

fn close(name: &str, label: &str, store: &Entity<Store>, project: &str, tabs: Vec<String>) -> PopupMenuItem {
    let (store, project) = (store.clone(), project.to_string());
    row(name, "x", label, move |window, cx| {
        terminals::close(&store, &project, &tabs, window, cx);
    })
}

/// Stops a session, and with it the agents it started that still run: then it asks first and names them.
pub fn stop(store: &Entity<Store>, environment_id: &str, session_id: &str, window: &mut Window, cx: &mut App) {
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
