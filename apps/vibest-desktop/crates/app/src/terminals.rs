//! The terminals of a project that have no session. herdr-core says which there are; here they are opened, named and
//! closed.

use std::sync::Arc;

use gpui_kit::{App, AsyncApp, Entity, Task, WeakEntity, Window};
use serde_json::{Value, json};
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::groups::ProjectGroup;
use vibest_state::project_tabs::{TabEntry, terminal_tab_key};
use vibest_state::terminal_tabs;
use vibest_terminal::hc::{Core, Events, Stream};

use crate::live::RETRY;
use crate::store::Store;
use crate::ui::live_terminal::Cores;
use crate::ui::overlay::{confirm, toast};

/// Keeps the store's terminals as herdr-core says they are, while the task lives.
pub fn follow(store: &Entity<Store>, cx: &App) -> Task<()> {
    let (cores, store) = (store.read(cx).cores().clone(), store.downgrade());
    cx.spawn(async move |cx| {
        while store.upgrade().is_some() {
            let cores = cores.clone();
            let subscribed = cx.background_executor().spawn(async move { subscribe(&cores) }).await;
            if let Some((core, events)) = subscribed {
                listen(&store, &core, &events, cx).await;
            }
            cx.background_executor().timer(RETRY).await;
        }
    })
}

fn subscribe(cores: &Cores) -> Option<(Arc<Core>, Events)> {
    let core = cores.local().ok()?;
    let events = core.subscribe(terminal_tabs::followed()).ok()?;
    Some((core, events))
}

/// Takes the terminals there are and every event after, until the connection drops.
async fn listen(store: &WeakEntity<Store>, core: &Core, events: &Events, cx: &mut AsyncApp) {
    let _ = store.update(cx, |store, cx| {
        store.change_terminals(
            |terminals| {
                terminals.replace(&events.snapshot);
                true
            },
            cx,
        );
    });
    while let Ok(Stream::Data(piece)) = events.stream.recv().await {
        core.credit(events.channel, piece.len());
        let _ = store.update(cx, |store, cx| {
            store.change_terminals(|terminals| terminals.read(&piece), cx);
        });
    }
}

/// Opens a shell in the project's folder on a machine, else on its first one, and shows its tab. A `line` runs in it
/// first.
pub fn open(
    store: &Entity<Store>,
    project: &str,
    environment_id: Option<&str>,
    line: Option<String>,
    window: &mut Window,
    cx: &mut App,
) {
    let Some(group) = store.read(cx).group_of(project) else {
        return;
    };
    let mut members = group.members.iter();
    let there = members.find(|member| Some(member.place.environment_id.as_str()) == environment_id);
    let Some(member) = there.or(group.members.first()) else {
        return;
    };
    let place = &member.place;
    if let (Some(label), None) = (&place.label, &place.machine) {
        let why = format!("herdr-core on this computer does not know {label}.");
        return toast::failed(NOT_OPENED, why, window, cx);
    }
    let mut params = json!({
        "cwd": member.project.project.directory,
        "labels": terminal_tabs::labels(member.project.id()),
        "keep": true,
        "no_parent": true,
        "no_notify": true,
    });
    if let Some(machine) = &place.machine {
        params["on"] = machine.as_str().into();
    }
    if let Some(line) = line {
        // Ctrl-C ends the line, not the shell that waits for it.
        params["line"] = format!("trap : INT; {line}; exec \"${{SHELL:-/bin/sh}}\" -l").into();
    }
    let (project, environment_id) = (project.to_string(), place.environment_id.clone());
    let show = move |store: &Entity<Store>, record: &Value, cx: &mut App| {
        let Some(address) = record["address"].as_str() else {
            return;
        };
        let key = terminal_tab_key(&environment_id, address);
        store.update(cx, |store, cx| store.select_tab(&project, &key, cx));
    };
    ask(store, "terminal.run", params, NOT_OPENED, show, window, cx);
}

const NOT_OPENED: &str = "Couldn't open a terminal";

/// Runs a command on this computer in a terminal of the project on screen, else of the first one that is here.
pub fn run(store: &Entity<Store>, line: String, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let here = |group: &ProjectGroup| {
        let member = group.members.iter().find(|member| member.place.label.is_none())?;
        Some((group.key.clone(), member.place.environment_id.clone()))
    };
    let place = shown
        .group()
        .and_then(here)
        .or_else(|| shown.groups().iter().find_map(here));
    match place {
        Some((project, environment_id)) => open(store, &project, Some(&environment_id), Some(line), window, cx),
        None => toast::failed(
            NOT_OPENED,
            format!("Add a project on this computer, or run it yourself: {line}"),
            window,
            cx,
        ),
    }
}

/// Closes what the row of tabs shows: the start page, or the tab on screen.
pub fn close_shown(store: &Entity<Store>, window: &mut Window, cx: &mut App) {
    if store.read(cx).start().is_some() {
        store.update(cx, Store::close_start);
    } else if let Some((project, key)) = shown(store, cx) {
        close(store, &project, &[key], window, cx);
    }
}

/// Closes tabs. A session runs on; a terminal ends, after a question while a program runs in one.
pub fn close(store: &Entity<Store>, project: &str, keys: &[String], window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let tabs = shown.tabs(project).iter().filter(|tab| keys.contains(&tab.key()));
    let (terminals, sessions): (Vec<_>, Vec<_>) =
        tabs.cloned().partition(|tab| matches!(tab, TabEntry::Terminal { .. }));
    let addresses: Vec<String> = terminals.iter().filter_map(address_of).map(String::from).collect();
    let programs: Vec<String> = addresses
        .iter()
        .filter_map(|address| shown.terminals()?.program(address))
        .map(String::from)
        .collect();
    store.update(cx, |store, cx| {
        for session in &sessions {
            store.close_tab(project, &session.key(), cx);
        }
    });
    if programs.is_empty() {
        return end(store, &addresses, window, cx);
    }
    let title = match terminals.as_slice() {
        [terminal] => confirm_title("Close", terminal.label()),
        terminals => format!("Close {} terminals?", terminals.len()),
    };
    let text = format!("This ends what runs there: {}.", name_list(&programs));
    let store = store.clone();
    let on_yes = move |window: &mut Window, cx: &mut App| end(&store, &addresses, window, cx);
    confirm::confirm(title, text, "Close", on_yes, window, cx);
}

/// Ends terminals. Their tabs go once the core says that they ended, as after `exit`.
fn end(store: &Entity<Store>, addresses: &[String], window: &mut Window, cx: &mut App) {
    for address in addresses {
        let params = json!({ "terminal": address });
        ask(
            store,
            "terminal.kill",
            params,
            "Couldn't close the terminal",
            |_, _, _| {},
            window,
            cx,
        );
    }
}

/// Asks for a name for the terminal on screen.
pub fn rename_shown(store: &Entity<Store>, window: &mut Window, cx: &mut App) {
    match shown(store, cx) {
        Some((project, key)) => rename(store, &project, &key, window, cx),
        None => cx.propagate(),
    }
}

/// Asks for a name for a terminal. A session has the title it gave itself.
pub fn rename(store: &Entity<Store>, project: &str, key: &str, window: &mut Window, cx: &mut App) {
    let mut tabs = store.read(cx).tabs(project).iter();
    let Some(tab @ TabEntry::Terminal { .. }) = tabs.find(|tab| tab.key() == key) else {
        return cx.propagate();
    };
    let name = tab.label().to_string();
    let (store, project, key) = (store.clone(), project.to_string(), key.to_string());
    let on_name = move |name: String, _: &mut Window, cx: &mut App| {
        let name = Some(name).filter(|name| !name.is_empty());
        store.update(cx, |store, cx| store.rename_tab(&project, &key, name, cx));
    };
    confirm::rename("Rename terminal", name, on_name, window, cx);
}

/// The project and the key of the tab on screen.
fn shown(store: &Entity<Store>, cx: &App) -> Option<(String, String)> {
    let store = store.read(cx);
    Some((store.group()?.key.clone(), store.tab()?.key()))
}

fn address_of(tab: &TabEntry) -> Option<&str> {
    match tab {
        TabEntry::Terminal { terminal_id, .. } => Some(terminal_id),
        TabEntry::Session { .. } => None,
    }
}

/// Asks the core of this computer to do something with a terminal. Its answer is what the terminal is now.
fn ask(
    store: &Entity<Store>,
    method: &'static str,
    params: Value,
    failed: &'static str,
    done: impl FnOnce(&Entity<Store>, &Value, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let (store, cores) = (store.clone(), store.read(cx).cores().clone());
    let call = async move {
        let core = cores.local().map_err(|refusal| refusal.to_string())?;
        core.call(method, params)
            .map_err(|error| error.root_cause().to_string())
    };
    window
        .spawn(cx, async move |cx| {
            let answer = cx.background_executor().spawn(call).await;
            let _ = cx.update(|window, cx| match answer {
                Ok(record) => {
                    store.update(cx, |store, cx| {
                        store.change_terminals(
                            |terminals| {
                                terminals.put(&record);
                                true
                            },
                            cx,
                        );
                    });
                    done(&store, &record, cx);
                }
                Err(why) => toast::failed(failed, why, window, cx),
            });
        })
        .detach();
}
