//! The terminals of a project that have no session. herdr-core says which there are; here they are opened, named and
//! closed.

use std::sync::Arc;

use gpui_kit::component::WindowExt as _;
use gpui_kit::{App, AsyncApp, Context, Entity, Task, WeakEntity, Window};
use serde_json::{Value, json};
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::project_tabs::{TabEntry, terminal_tab_key};
use vibest_state::split_layout::{Side, SplitLayout, environment_of, terminal_of};
use vibest_state::terminal_tabs;
use vibest_terminal::hc::{Core, Events, Stream};

use crate::herdr_core::{self, Fix};
use crate::live::RETRY;
use crate::store::{Beside, Store, TerminalChosen, session_of};
use crate::terminal::view::initial_display;
use crate::ui::live_terminal::{Cores, Refusal};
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

/// The folder that what runs in a pane is in, as herdr-core says.
fn folder_in(pane: &str, store: &Store) -> Option<String> {
    let folder = store.terminals()?.folder(&store.address_of(pane)?)?;
    Some(folder.to_string())
}

/// The folder a pane is in, and its machine as herdr-core knows it; None when it is out of reach.
pub fn folder_of(pane: &str, store: &Store) -> Option<(String, Option<String>)> {
    let group = store.group()?;
    let mut members = group.members.iter();
    let place = &members
        .find(|member| Some(member.place.environment_id.as_str()) == environment_of(pane))?
        .place;
    if place.label.is_some() && place.machine.is_none() {
        return None;
    }
    let started = || Some(session_of(group, pane)?.session.directory.as_str().to_string());
    Some((folder_in(pane, store).or_else(started)?, place.machine.clone()))
}

/// Opens a shell on a machine of a project, else on its first one, and shows its tab. It starts in the folder of the pane
/// with the keyboard when that is one of the project's there, else in the project's. A `line` runs in the project's
/// folder first.
pub fn open(
    store: &Entity<Store>,
    project: &str,
    environment_id: Option<&str>,
    line: Option<String>,
    window: &mut Window,
    cx: &mut App,
) {
    let shown = store.read(cx);
    let Some(group) = shown.group_of(project) else {
        return;
    };
    let mut members = group.members.iter();
    let there = members.find(|member| Some(member.place.environment_id.as_str()) == environment_id);
    let Some(member) = there.or(group.members.first()) else {
        return;
    };
    let beside = shown.shown_layout().filter(|_| {
        let on_screen = shown.group().is_some_and(|group| group.key == project);
        on_screen && line.is_none()
    });
    let folder = beside.and_then(|layout| {
        let pane = layout.focused();
        folder_in(pane, shown).filter(|_| environment_of(pane) == Some(member.place.environment_id.as_str()))
    });
    let project = project.to_string();
    let show = move |store: &mut Store, key: String, cx: &mut Context<Store>| store.select_tab(&project, &key, cx);
    start(store, &member.clone(), folder.as_deref(), line, show, window, cx);
}

const NOT_OPENED: &str = "Couldn't open a terminal";

/// Starts a shell on the machine of a project, in `folder` or else in the project's own, and gives its key.
fn start(
    store: &Entity<Store>,
    member: &ProjectMember,
    folder: Option<&str>,
    line: Option<String>,
    show: impl FnOnce(&mut Store, String, &mut Context<Store>) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let place = &member.place;
    if let (Some(label), None) = (&place.label, &place.machine) {
        let why = format!("herdr-core on this computer does not know {label}.");
        return toast::failed(NOT_OPENED, why, window, cx);
    }
    let mut params = json!({
        "cwd": folder.unwrap_or(&member.project.project.directory),
        "labels": terminal_tabs::labels(member.project.id()),
        "keep": true,
        "no_parent": true,
        "no_notify": true,
        // For a program that asks for the colours or the size of a cell as it starts.
        "display": initial_display(window),
    });
    if let Some(machine) = &place.machine {
        params["on"] = machine.as_str().into();
    }
    if let Some(line) = line {
        // Ctrl-C ends the line, not the shell that waits for it.
        params["line"] = format!("trap : INT; {line}; exec \"${{SHELL:-/bin/sh}}\" -l").into();
    }
    let environment_id = place.environment_id.clone();
    let done = move |store: &Entity<Store>, record: &Value, window: &mut Window, cx: &mut App| {
        if let Some(address) = record["address"].as_str() {
            let key = terminal_tab_key(&environment_id, address);
            // The form that offered to run something in it would cover it.
            window.close_dialog(cx);
            store.update(cx, |store, cx| show(store, key, cx));
        }
    };
    ask(store, "terminal.run", params, NOT_OPENED, done, window, cx);
}

/// Opens a shell beside the pane with the keyboard, on its machine and in its folder.
pub fn split(store: &Entity<Store>, side: Side, window: &mut Window, cx: &mut App) {
    if let Some(to) = store.read(cx).beside(side)
        && let Some(environment_id) = environment_of(&to.pane).map(String::from)
    {
        open_beside(store, to, &environment_id, window, cx);
    }
}

/// Opens a shell beside a pane, in the folder of the pane when it is on the same machine, else in the project's.
pub fn open_beside(store: &Entity<Store>, to: Beside, environment_id: &str, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let mut members = shown.group_of(&to.project).into_iter().flat_map(|group| &group.members);
    let Some(member) = members.find(|member| member.place.environment_id == environment_id) else {
        return;
    };
    let member = member.clone();
    let folder = folder_in(&to.pane, shown).filter(|_| environment_of(&to.pane) == Some(environment_id));
    store.update(cx, |store, cx| store.show_place(&to, cx));
    let show = move |store: &mut Store, new: String, cx: &mut Context<Store>| store.seat(&new, &to, cx);
    start(store, &member, folder.as_deref(), None, show, window, cx);
}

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

/// Closes tabs. A session runs on, and a main one keeps its tab; the terminals end.
pub fn close(store: &Entity<Store>, project: &str, keys: &[String], window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let tabs = shown.tabs(project).iter();
    let tabs: Vec<&TabEntry> = tabs.filter(|tab| tab.closable() && keys.contains(&tab.key())).collect();
    let title = match tabs.as_slice() {
        [tab] => confirm_title("Close", tab.label()),
        tabs => format!("Close {} tabs?", tabs.len()),
    };
    let sessions = tabs.iter().filter(|tab| matches!(tab, TabEntry::Session { .. }));
    let sessions: Vec<String> = sessions.map(|tab| tab.key()).collect();
    let layouts = tabs.iter().map(|tab| shown.splits().of(&tab.key()));
    let addresses = layouts.flat_map(|layout| {
        let terminals = layout.recent().filter_map(terminal_of);
        terminals.map(String::from).collect::<Vec<_>>()
    });
    let (addresses, project) = (addresses.collect(), project.to_string());
    let close_sessions = move |store: &mut Store, cx: &mut Context<Store>| {
        for session in &sessions {
            store.close_tab(&project, session, cx);
        }
    };
    end(store, title, addresses, close_sessions, window, cx);
}

/// Closes a pane of the tab on screen, and with the last one the tab. Without a name it is the one with the keyboard.
pub fn close_pane(store: &Entity<Store>, pane: Option<&str>, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let Some(tab) = shown.tab() else { return };
    let layout = shown.splits().of(&tab.key());
    let pane = pane.unwrap_or(layout.focused());
    if !tab.closes(pane) {
        return;
    }
    let tab = tab.key();
    if !layout.is_split() {
        return close_shown(store, window, cx);
    }
    match terminal_of(pane) {
        Some(address) => end(
            store,
            "Close this pane?".into(),
            vec![address.into()],
            |_, _| {},
            window,
            cx,
        ),
        // A session runs on; the tab goes on as the terminal used before it.
        None => store.update(cx, |store, cx| {
            let close = |layout: &mut SplitLayout| {
                layout.close(pane);
            };
            store.change_splits(|splits| splits.change(&tab, close), cx);
        }),
    }
}

/// Ends terminals, after a question while a program runs in one. Their tabs and panes go once the core says that they
/// ended, as after `exit`.
fn end(
    store: &Entity<Store>,
    title: String,
    addresses: Vec<String>,
    also: impl Fn(&mut Store, &mut Context<Store>) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let core = store.read(cx).terminals();
    let programs = addresses.iter().filter_map(|address| core?.program(address));
    let programs: Vec<String> = programs.map(String::from).collect();
    let store = store.clone();
    let end = move |asked: bool, window: &mut Window, cx: &mut App| {
        store.update(cx, &also);
        for address in &addresses {
            ask(
                &store,
                "terminal.kill",
                json!({ "terminal": address }),
                "Couldn't close the terminal",
                move |store, _, _, cx| {
                    // The question gives the keyboard back to the terminal that had it, and that one is gone.
                    if asked {
                        store.update(cx, |_, cx| cx.emit(TerminalChosen));
                    }
                },
                window,
                cx,
            );
        }
    };
    if programs.is_empty() {
        return end(false, window, cx);
    }
    let end = move |window: &mut Window, cx: &mut App| end(true, window, cx);
    let text = format!("This ends what runs there: {}.", name_list(&programs));
    confirm::confirm(title, text, "Close", end, window, cx);
}

/// Pins what runs in a pane, or takes the pin away. herdr-core keeps it.
pub fn pin(store: &Entity<Store>, pane: &str, pinned: bool, window: &mut Window, cx: &mut App) {
    if let Some(address) = store.read(cx).address_of(pane) {
        let params = json!({ "terminal": address, "labels": terminal_tabs::pin(pinned) });
        ask(
            store,
            "terminal.label",
            params,
            "Couldn't pin it",
            |_, _, _, _| {},
            window,
            cx,
        );
    }
}

/// Asks for a name for the tab on screen.
pub fn rename_shown(store: &Entity<Store>, window: &mut Window, cx: &mut App) {
    match shown(store, cx) {
        Some((project, key)) => rename(store, &project, &key, window, cx),
        None => cx.propagate(),
    }
}

/// Asks for a name for a tab.
pub fn rename(store: &Entity<Store>, project: &str, key: &str, window: &mut Window, cx: &mut App) {
    let mut tabs = store.read(cx).tabs(project).iter();
    let Some(tab) = tabs.find(|tab| tab.key() == key) else {
        return;
    };
    let name = tab.label().to_string();
    let (store, project, key) = (store.clone(), project.to_string(), key.to_string());
    let on_name = move |name, cx: &mut App| {
        store.update(cx, |store, cx| store.rename_tab(&project, &key, name, cx));
    };
    ask_name("Rename tab", name, on_name, window, cx);
}

/// Asks for a name for a pane of the tab on screen, the one with the keyboard when none is given. A tab that is not split
/// is renamed itself.
pub fn rename_pane(store: &Entity<Store>, pane: Option<&str>, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let Some(layout) = shown.shown_layout().filter(SplitLayout::is_split) else {
        return rename_shown(store, window, cx);
    };
    let pane = pane.unwrap_or(layout.focused()).to_string();
    let title = shown.pane_title(&layout, &pane).to_string();
    let store = store.clone();
    let on_name = move |name, cx: &mut App| {
        store.update(cx, |store, cx| {
            store.arrange_panes(|layout| layout.give_name(&pane, name), cx);
        });
    };
    ask_name("Rename pane", title, on_name, window, cx);
}

/// Asks for a name. An empty one gives back None: the name follows the program or the session again.
fn ask_name(
    title: &'static str,
    now: String,
    on_name: impl Fn(Option<String>, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let before = now.clone();
    let on_name = move |name: String, _: &mut Window, cx: &mut App| {
        if name != before {
            on_name(Some(name).filter(|name| !name.is_empty()), cx);
        }
    };
    confirm::rename(title, now, on_name, window, cx);
}

/// The project and the key of the tab on screen.
fn shown(store: &Entity<Store>, cx: &App) -> Option<(String, String)> {
    let store = store.read(cx);
    Some((store.group()?.key.clone(), store.tab()?.key()))
}

/// Asks the core of this computer to do something with a terminal. Its answer is what the terminal is now.
fn ask(
    store: &Entity<Store>,
    method: &'static str,
    params: Value,
    failed: &'static str,
    done: impl FnOnce(&Entity<Store>, &Value, &mut Window, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let (store, cores) = (store.clone(), store.read(cx).cores().clone());
    let on = cores.clone();
    let call = async move {
        let answer = on.local()?.call(method, params);
        answer.map_err(|error| Refusal::from(error.root_cause().to_string()))
    };
    window
        .spawn(cx, async move |cx| {
            let answer = cx.background_executor().spawn(call).await;
            let _ = cx.update(|window, cx| match answer {
                Ok(record) => {
                    window.remove_notification::<Fix>(cx);
                    store.update(cx, |store, cx| {
                        store.change_terminals(
                            |terminals| {
                                terminals.put(&record);
                                true
                            },
                            cx,
                        );
                    });
                    done(&store, &record, window, cx);
                }
                Err(why) => herdr_core::refused(failed, why, cores, window, cx),
            });
        })
        .detach();
}