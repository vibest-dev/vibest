//! From apps/vibest-desktop/crates/app/src/terminals.rs; changed: the store does it; a question and a new name are data for the window to show.
//!
//! The terminals of a project that have no session. herdr-core says which there are; here they are opened, named and
//! closed.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::{Value, json};
use tokio::sync::mpsc;
use vibest_state::confirm_text::{confirm_title, name_list};
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::model::HERE_WITHIN;
use vibest_state::project_tabs::{TabEntry, terminal_tab_key};
use vibest_state::split_layout::{Side, SplitLayout, environment_of, terminal_of};
use vibest_state::terminal_tabs::{self, CoreTerminals};
use vibest_terminal::hc::{Core, Events, Stream};

use super::{Beside, Event, Store, session_of};
use crate::cores::Cores;
use crate::live::RETRY;
use crate::work::{Wake, blocking};

const NOT_OPENED: &str = "Couldn't open a terminal";

/// Tabs or a pane that a program still runs in: what to ask the person before they close.
#[must_use = "they close once `Store::close` has it back"]
#[derive(Clone, Debug)]
pub struct Closing {
    pub title: String,
    pub text: String,
    addresses: Vec<String>,
    project: String,
    /// The tabs of sessions that close with them.
    sessions: Vec<String>,
}

/// The name of a tab or a pane, for the person to change.
#[derive(Clone, Debug)]
pub struct Renaming {
    pub title: &'static str,
    pub now: String,
    of: Named,
}

#[derive(Clone, Debug)]
enum Named {
    Tab { project: String, key: String },
    Pane(String),
}

/// What herdr-core says about its terminals. The window takes a copy when it says something new.
#[derive(Default)]
pub(super) struct Heard {
    terminals: Mutex<CoreTerminals>,
    is_new: AtomicBool,
}

impl Heard {
    fn terminals(&self) -> MutexGuard<'_, CoreTerminals> {
        self.terminals.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `change` tells whether the window shows something of it.
    fn change(&self, change: impl FnOnce(&mut CoreTerminals) -> bool) -> bool {
        let is_new = change(&mut self.terminals());
        self.is_new.fetch_or(is_new, Ordering::AcqRel);
        is_new
    }

    pub(super) fn is_new(&self) -> bool {
        self.is_new.load(Ordering::Acquire)
    }
}

type Pieces = mpsc::UnboundedReceiver<Stream>;

/// herdr-core sends no more than it has credit for, so what waits here has a limit.
fn subscribe(cores: &Cores) -> Option<(Arc<Core>, Events, Pieces)> {
    let core = cores.local().ok()?;
    let (sender, pieces) = mpsc::unbounded_channel();
    let sink = Box::new(move |piece| drop(sender.send(piece)));
    let events = core.subscribe(terminal_tabs::followed(), sink).ok()?;
    Some((core, events, pieces))
}

/// Takes the terminals there are and every event after, until the connection drops.
async fn listen(heard: &Heard, wake: &Wake, (core, events, mut pieces): (Arc<Core>, Events, Pieces)) {
    heard.change(|terminals| {
        terminals.replace(&events.snapshot);
        true
    });
    wake();
    while let Some(Stream::Data(piece)) = pieces.recv().await {
        core.credit(events.channel, piece.len());
        if heard.change(|terminals| terminals.read(&piece)) {
            wake();
        }
    }
}

impl Store {
    /// Keeps the terminals as herdr-core says they are.
    pub(super) fn follow_terminals(&self) {
        let (cores, heard) = (self.cores.clone(), self.heard.clone());
        self.work.follow(|wake| {
            Box::pin(async move {
                loop {
                    let cores = cores.clone();
                    if let Some(subscribed) = blocking(move || subscribe(&cores)).await {
                        listen(&heard, &wake, subscribed).await;
                    }
                    tokio::time::sleep(RETRY).await;
                }
            })
        });
    }

    /// Takes the terminals of a fixture as those that herdr-core lists.
    pub(crate) fn play_terminals(&self, records: &Value) {
        self.heard.change(|terminals| {
            terminals.replace(&json!({ "terminals": records }));
            true
        });
    }

    /// Takes what herdr-core says now.
    pub(super) fn take_terminals(&mut self) {
        self.heard.is_new.store(false, Ordering::Release);
        self.terminals = Some(self.heard.terminals().clone());
        self.derive();
    }

    /// What a new terminal's program is told of the colours and the size of a cell, for one that asks as it starts.
    pub fn set_display(&mut self, display: Value) {
        self.display = display;
    }

    /// The folder that what runs in a pane is in, as herdr-core says.
    fn folder_in(&self, pane: &str) -> Option<String> {
        let folder = self.terminals.as_ref()?.folder(&self.address_of(pane)?)?;
        Some(folder.to_string())
    }

    /// The folder a pane is in, and its machine as herdr-core knows it; None when it is out of reach.
    pub fn folder_of(&self, pane: &str) -> Option<(String, Option<String>)> {
        let group = self.group()?;
        let mut members = group.members.iter();
        let place = &members
            .find(|member| Some(member.place.environment_id.as_str()) == environment_of(pane))?
            .place;
        if place.label.is_some() && place.machine.is_none() {
            return None;
        }
        let started = || Some(session_of(group, pane)?.session.directory.as_str().to_string());
        Some((self.folder_in(pane).or_else(started)?, place.machine.clone()))
    }

    /// Opens a shell on a machine of a project, else on its first one, and shows its tab. It starts in the folder of the
    /// pane with the keyboard when that is one of the project's there, else in the project's. A `line` runs in the
    /// project's folder first.
    pub fn new_terminal(&mut self, project: &str, environment_id: Option<&str>, line: Option<String>) {
        let Some(group) = self.group_of(project) else {
            return;
        };
        let mut members = group.members.iter();
        let there = members.find(|member| Some(member.place.environment_id.as_str()) == environment_id);
        let Some(member) = there.or(group.members.first()).cloned() else {
            return;
        };
        let beside = self.shown_layout().filter(|_| {
            let on_screen = self.group().is_some_and(|group| group.key == project);
            on_screen && line.is_none()
        });
        let folder = beside.and_then(|layout| {
            let pane = layout.focused();
            let is_there = environment_of(pane) == Some(member.place.environment_id.as_str());
            self.folder_in(pane).filter(|_| is_there)
        });
        let project = project.to_string();
        self.start_shell(&member, folder.as_deref(), line, move |store, key| {
            store.select_tab(&project, &key);
        });
    }

    /// Starts a shell on the machine of a project, in `folder` or else in the project's own, and shows it by its key.
    fn start_shell(
        &mut self,
        member: &ProjectMember,
        folder: Option<&str>,
        line: Option<String>,
        show: impl FnOnce(&mut Self, String) + Send + 'static,
    ) {
        let place = &member.place;
        if let (Some(label), None) = (&place.label, &place.machine) {
            let why = format!("herdr-core on {HERE_WITHIN} does not know {label}.");
            return self.fail(NOT_OPENED, why);
        }
        let mut params = json!({
            "cwd": folder.unwrap_or(&member.project.project.directory),
            "labels": terminal_tabs::labels(member.project.id()),
            "keep": true,
            "no_parent": true,
            "no_notify": true,
        });
        if !self.display.is_null() {
            params["display"] = self.display.clone();
        }
        if let Some(machine) = &place.machine {
            params["on"] = machine.as_str().into();
        }
        if let Some(line) = line {
            // Ctrl-C ends the line, not the shell that waits for it.
            params["line"] = format!("trap : INT; {line}; exec \"${{SHELL:-/bin/sh}}\" -l").into();
        }
        let environment_id = place.environment_id.clone();
        self.opens();
        self.ask("terminal.run", params, NOT_OPENED, move |store, record| {
            store.opening = false;
            if let Some(address) = record["address"].as_str() {
                if std::mem::take(&mut store.given_up) {
                    return store.kill(address, false);
                }
                let key = terminal_tab_key(&environment_id, address);
                store.events.push(Event::TerminalOpened(key.clone()));
                show(store, key);
            }
        });
    }

    /// Opens a shell beside the pane with the keyboard, on its machine and in its folder.
    pub fn split(&mut self, side: Side) {
        if let Some(to) = self.beside(side)
            && let Some(environment_id) = environment_of(&to.pane).map(String::from)
        {
            self.new_terminal_beside(to, &environment_id);
        }
    }

    /// Opens a shell beside a pane, in the folder of the pane when it is on the same machine, else in the project's.
    pub fn new_terminal_beside(&mut self, to: Beside, environment_id: &str) {
        let mut members = self.group_of(&to.project).into_iter().flat_map(|group| &group.members);
        let Some(member) = members
            .find(|member| member.place.environment_id == environment_id)
            .cloned()
        else {
            return;
        };
        let is_there = environment_of(&to.pane) == Some(environment_id);
        let folder = self.folder_in(&to.pane).filter(|_| is_there);
        self.show_place(&to);
        self.start_shell(&member, folder.as_deref(), None, move |store, new| {
            store.seat(&new, &to)
        });
    }

    /// Runs a command on this computer in a terminal of the project on screen, else of the first one that is here.
    pub fn run_line(&mut self, line: String) {
        let here = |group: &ProjectGroup| {
            let member = group.members.iter().find(|member| member.place.label.is_none())?;
            Some((group.key.clone(), member.place.environment_id.clone()))
        };
        let place = self.group().and_then(here);
        match place.or_else(|| self.groups.iter().find_map(here)) {
            Some((project, environment_id)) => self.new_terminal(&project, Some(&environment_id), Some(line)),
            None => self.fail(
                NOT_OPENED,
                format!("Add a project on {HERE_WITHIN}, or run it yourself: {line}"),
            ),
        }
    }

    /// Closes what the row of tabs shows: the start page, or the tab on screen. The same answer as of `close_tabs`.
    pub fn close_shown(&mut self) -> Option<Closing> {
        if self.start().is_some() {
            self.close_start();
            return None;
        }
        let (project, key) = self.shown()?;
        self.close_tabs(&project, &[key])
    }

    /// Closes tabs. A session runs on, and a main one keeps its tab; the terminals end. None when that is done, else what
    /// to ask first.
    pub fn close_tabs(&mut self, project: &str, keys: &[String]) -> Option<Closing> {
        let tabs = self.tabs(project).iter();
        let tabs: Vec<&TabEntry> = tabs.filter(|tab| tab.closable() && keys.contains(&tab.key())).collect();
        let title = match tabs.as_slice() {
            [tab] => confirm_title("Close", tab.label()),
            tabs => format!("Close {} tabs?", tabs.len()),
        };
        let sessions = tabs.iter().filter(|tab| matches!(tab, TabEntry::Session { .. }));
        let sessions = sessions.map(|tab| tab.key()).collect();
        let layouts = tabs.iter().map(|tab| self.splits.of(&tab.key()));
        let addresses = layouts.flat_map(|layout| {
            let terminals = layout.recent().filter_map(terminal_of);
            terminals.map(String::from).collect::<Vec<_>>()
        });
        let addresses = addresses.collect();
        self.end(title, addresses, project, sessions)
    }

    /// Closes a pane of the tab on screen, and with the last one the tab. Without a name it is the one with the keyboard.
    /// The same answer as of `close_tabs`.
    pub fn close_pane(&mut self, pane: Option<&str>) -> Option<Closing> {
        let (project, key) = self.shown()?;
        let layout = self.splits.of(&key);
        let pane = pane.unwrap_or(layout.focused());
        if !self.tab()?.closes(pane) {
            return None;
        }
        if !layout.is_split() {
            return self.close_shown();
        }
        if let Some(address) = terminal_of(pane) {
            return self.end("Close this pane?".into(), vec![address.into()], &project, vec![]);
        }
        // A session runs on; the tab goes on as the terminal used before it.
        let close = |layout: &mut SplitLayout| {
            layout.close(pane);
        };
        self.change_splits(|splits| splits.change(&key, close));
        None
    }

    /// Ends terminals at once when no program runs in one. Their tabs and panes go once the core says that they ended, as
    /// after `exit`.
    fn end(&mut self, title: String, addresses: Vec<String>, project: &str, sessions: Vec<String>) -> Option<Closing> {
        let core = self.terminals.as_ref();
        let programs = addresses.iter().filter_map(|address| core?.program(address));
        let programs: Vec<String> = programs.map(String::from).collect();
        let closing = Closing {
            title,
            text: format!("This ends what runs there: {}.", name_list(&programs)),
            addresses,
            project: project.into(),
            sessions,
        };
        if !programs.is_empty() {
            return Some(closing);
        }
        self.end_all(closing, false);
        None
    }

    /// Closes what the person was asked about.
    pub fn close(&mut self, closing: Closing) {
        self.end_all(closing, true);
    }

    fn end_all(&mut self, closing: Closing, asked: bool) {
        for session in &closing.sessions {
            self.close_tab(&closing.project, session);
        }
        for address in &closing.addresses {
            self.kill(address, asked);
        }
    }

    fn kill(&self, address: &str, asked: bool) {
        let params = json!({ "terminal": address });
        self.ask(
            "terminal.kill",
            params,
            "Couldn't close the terminal",
            move |store, _| {
                // The question gives the keyboard back to the terminal that had it, and that one is gone.
                if asked {
                    store.events.push(Event::TerminalChosen);
                }
            },
        );
    }

    /// Pins what runs in a pane, or takes the pin away. herdr-core keeps it.
    pub fn pin(&mut self, pane: &str, pinned: bool) {
        if let Some(address) = self.address_of(pane) {
            let params = json!({ "terminal": address, "labels": terminal_tabs::pin(pinned) });
            self.ask("terminal.label", params, "Couldn't pin it", |_, _| {});
        }
    }

    /// The name of the tab on screen.
    pub fn renaming_shown(&self) -> Option<Renaming> {
        let (project, key) = self.shown()?;
        self.renaming_tab(&project, &key)
    }

    pub fn renaming_tab(&self, project: &str, key: &str) -> Option<Renaming> {
        let tab = self.tabs(project).iter().find(|tab| tab.key() == key)?;
        Some(Renaming {
            title: "Rename tab",
            now: tab.label().to_string(),
            of: Named::Tab {
                project: project.into(),
                key: key.into(),
            },
        })
    }

    /// The name of a pane of the tab on screen, the one with the keyboard when none is given; of the tab itself while it
    /// is not split.
    pub fn renaming_pane(&self, pane: Option<&str>) -> Option<Renaming> {
        let Some(layout) = self.shown_layout().filter(SplitLayout::is_split) else {
            return self.renaming_shown();
        };
        let pane = pane.unwrap_or(layout.focused());
        Some(Renaming {
            title: "Rename pane",
            now: self.pane_title(&layout, pane).to_string(),
            of: Named::Pane(pane.into()),
        })
    }

    /// Gives it this name. An empty one takes the person's away: it follows the program or the session again.
    pub fn rename(&mut self, renaming: Renaming, name: String) {
        if name == renaming.now {
            return;
        }
        let name = Some(name).filter(|name| !name.is_empty());
        match renaming.of {
            Named::Tab { project, key } => self.rename_tab(&project, &key, name),
            Named::Pane(pane) => self.arrange_panes(|layout| layout.give_name(&pane, name)),
        }
    }

    /// The project and the key of the tab on screen.
    fn shown(&self) -> Option<(String, String)> {
        Some((self.group()?.key.clone(), self.tab()?.key()))
    }

    /// Asks the core of this computer to do something with a terminal. Its answer is what the terminal is now.
    fn ask(
        &self,
        method: &'static str,
        params: Value,
        failed: &'static str,
        done: impl FnOnce(&mut Self, &Value) + Send + 'static,
    ) {
        let cores = self.cores.clone();
        let answer = async move { cores.ask(method, params).await };
        let take = move |store: &mut Self, answer| match answer {
            Ok(record) => {
                store.events.push(Event::CoreAnswers);
                store.heard.change(|terminals| {
                    terminals.put(&record);
                    true
                });
                store.take_terminals();
                done(store, &record);
            }
            Err(refusal) => store.fail(failed, refusal),
        };
        self.after(answer, take).detach();
    }
}
