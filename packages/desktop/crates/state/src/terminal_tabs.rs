//! The terminals of the projects, kept up to date from herdr-core's events. Their labels say whose they are and which
//! session was started in them, so they are found again after a restart.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::confirm_text::{TitledPane, TitledTab, thread_title};
use crate::groups::{ProjectGroup, ProjectMember};
use crate::identity::{ProjectKey, RowId};
use crate::model::AgentStatus;
use crate::project_tabs::LiveTerminal;

const RUNTIME: (&str, &str) = ("vibest.runtime", "hc");
const PROJECT: &str = "vibest.project";
const SESSION: &str = "vibest.session";
/// Shows the terminal in herdr-app, in the space Vibest's layout has for the project.
const SPACE: &str = "herdr.space";
/// The person keeps the terminal in front of the others; herdr-app reads it too.
const PINNED: &str = "herdr.pinned";

const SHELLS: [&str; 8] = ["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"];

/// The labels of a new terminal of the project.
pub fn labels(project_id: &str) -> Value {
    json!({ RUNTIME.0: RUNTIME.1, PROJECT: project_id, SPACE: format!("vibest-{project_id}") })
}

/// The label that pins a terminal, and the one that takes the pin away.
pub fn pin(pinned: bool) -> Value {
    json!({ PINNED: if pinned { "1" } else { "" } })
}

/// The labels to follow: those of every terminal of Vibest.
pub fn followed() -> Value {
    json!({ RUNTIME.0: RUNTIME.1 })
}

#[derive(Clone, Deserialize)]
struct Record {
    /// `t7`, or `studio/t7` on another machine.
    address: String,
    state: String,
    created_ms: u64,
    cwd: String,
    #[serde(default)]
    labels: BTreeMap<String, String>,
    #[serde(default)]
    title: String,
    pid: Option<u32>,
    foreground: Option<Foreground>,
    #[serde(default)]
    status: Value,
}

#[derive(Clone, Deserialize)]
struct Foreground {
    pid: u32,
    name: String,
    argv: Vec<String>,
    cwd: String,
}

/// The name a command is known by: its file, without the dash of a login shell.
pub fn command_name(command: &str) -> &str {
    let file = command.rsplit('/').next().unwrap_or(command);
    file.trim_start_matches('-')
}

impl Foreground {
    fn command(&self) -> &str {
        self.argv
            .first()
            .map(String::as_str)
            .map(command_name)
            .filter(|name| !name.is_empty())
            .unwrap_or(self.name.as_str())
    }

    fn is_shell(&self) -> bool {
        let name = command_name(&self.name);
        SHELLS.contains(&name) && self.argv.iter().skip(1).all(|arg| arg.starts_with('-'))
    }
}

/// What herdr-core says about its terminals.
#[derive(Clone, Default)]
pub struct CoreTerminals {
    records: BTreeMap<String, Record>,
    /// The start of a line whose end has not come yet.
    cut: Vec<u8>,
}

impl CoreTerminals {
    /// Takes all terminals anew, from the answer to `events.subscribe`.
    pub fn replace(&mut self, snapshot: &Value) {
        self.records.clear();
        for record in snapshot["terminals"].as_array().into_iter().flatten() {
            self.put(record);
        }
    }

    /// Takes a piece of the event stream, which may end within a line. Whether it says something the window shows.
    pub fn read(&mut self, piece: &[u8]) -> bool {
        self.cut.extend_from_slice(piece);
        let Some(end) = self.cut.iter().rposition(|byte| *byte == b'\n') else {
            return false;
        };
        let rest = self.cut.split_off(end + 1);
        let mut shown = false;
        for line in std::mem::replace(&mut self.cut, rest).split(|byte| *byte == b'\n') {
            shown |= self.notice(line);
        }
        shown
    }

    fn notice(&mut self, line: &[u8]) -> bool {
        let Ok(notice) = serde_json::from_slice::<Value>(line) else {
            return false;
        };
        let event = &notice["params"];
        if notice["method"] == "missed" {
            self.replace(event);
            return true;
        }
        let (Some(address), Some(kind)) = (event["terminal"].as_str(), event["type"].as_str()) else {
            return false;
        };
        let data = &event["data"];
        match (kind, self.records.get_mut(address)) {
            ("created" | "restarted", _) => self.put(data),
            ("finished" | "removed", _) => {
                self.records.remove(address);
            }
            ("labels", None) => self.put(&data["record"]),
            ("labels", Some(record)) => record.labels = decode(&data["labels"]).unwrap_or_default(),
            ("title", Some(record)) => {
                record.title = decode(&data["title"]).unwrap_or_default();
                return record.is_plain();
            }
            ("foreground", Some(record)) => {
                let before = (record.folder().to_owned(), record.argv().map(<[String]>::to_vec));
                record.foreground = decode(data);
                let runs_other = record.argv() != before.1.as_deref();
                return record.folder() != before.0 || (record.is_plain() && runs_other);
            }
            ("status", Some(record)) => {
                let before = record.status();
                record.status = data["status"].clone();
                return record.is_plain() && record.status() != before;
            }
            _ => return false,
        }
        true
    }

    /// Takes what the core says about one terminal now.
    pub fn put(&mut self, record: &Value) {
        let Some(record) = decode::<Record>(record) else { return };
        if record.state == "live" {
            self.records.insert(record.address.clone(), record);
        } else {
            self.records.remove(&record.address);
        }
    }

    /// The terminals of these projects, the oldest first. One in which a session was started names it, and has no title.
    pub fn in_projects(&self, groups: &[ProjectGroup], numbers: &mut Numbers) -> Vec<LiveTerminal> {
        let mut records: Vec<_> = self
            .records
            .values()
            .filter_map(|record| Some((record, record.project()?)))
            .collect();
        records.sort_by_key(|(record, _)| record.created_ms);
        records
            .into_iter()
            .filter_map(|(record, project_id)| {
                let (group, member) = member_on(groups, record.machine(), project_id)?;
                let mut terminal = LiveTerminal {
                    environment_id: member.place.environment_id.clone(),
                    project_key: group.key.clone(),
                    terminal_id: record.address.clone(),
                    title: String::new(),
                    session_id: record.label(SESSION).map(String::from),
                };
                if record.is_plain() {
                    terminal.title = record.title(numbers.of(&group.key, terminal.key()));
                }
                Some(terminal)
            })
            .collect()
    }

    /// The terminals of these projects without a session: the address of each and the key of its pane.
    pub fn without_session(&self, groups: &[ProjectGroup]) -> impl Iterator<Item = (String, RowId)> {
        self.records
            .values()
            .filter(|record| record.is_plain())
            .filter_map(|record| {
                let (_, member) = member_on(groups, record.machine(), record.project()?)?;
                let pane = RowId::terminal(&member.place.environment_id, &record.address);
                Some((record.address.clone(), pane))
            })
    }

    /// The program in a terminal that is not its shell: closing the terminal ends it.
    pub fn program(&self, address: &str) -> Option<&str> {
        let record = self.records.get(address)?;
        let foreground = record.foreground.as_ref()?;
        let at_shell = Some(foreground.pid) == record.pid && foreground.is_shell();
        (!at_shell).then_some(foreground.command())
    }

    /// What runs in a terminal now, its shell too: the program and its arguments.
    pub fn argv(&self, address: &str) -> Option<&[String]> {
        self.records.get(address)?.argv()
    }

    /// Whether the person pinned a terminal. None for one the core does not list.
    pub fn terminal_pinned(&self, address: &str) -> Option<bool> {
        self.records.get(address).map(Record::is_pinned)
    }

    /// What the program in a terminal says it is doing: `Unknown` when it says nothing.
    pub fn status(&self, address: &str) -> Option<AgentStatus> {
        Some(self.records.get(address)?.status())
    }

    /// The folder that what runs in a terminal is in.
    pub fn folder(&self, address: &str) -> Option<&str> {
        self.records.get(address).map(Record::folder)
    }
}

/// The numbers of the terminals of each project, by the key of a pane. A terminal gets the lowest one that is free when it
/// opens, and keeps it until its pane is gone.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Numbers(Vec<Number>);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Number {
    project: ProjectKey,
    row: RowId,
    number: usize,
}

impl Numbers {
    fn of(&mut self, project: &ProjectKey, row: RowId) -> usize {
        if let Some(given) = self.0.iter().find(|given| given.row == row) {
            return given.number;
        }
        let mut number = 1;
        while self
            .0
            .iter()
            .any(|given| &given.project == project && given.number == number)
        {
            number += 1;
        }
        self.0.push(Number {
            project: project.clone(),
            row,
            number,
        });
        number
    }

    pub fn follow(&mut self, from: &ProjectKey, to: &ProjectKey) {
        for given in self.0.iter_mut().filter(|given| &given.project == from) {
            given.project.clone_from(to);
        }
    }

    pub fn retain(&mut self, stays: impl Fn(&RowId) -> bool) {
        self.0.retain(|given| stays(&given.row));
    }
}

/// The project a terminal on this machine of herdr-core belongs to; None is this computer.
fn member_on<'g>(
    groups: &'g [ProjectGroup],
    machine: Option<&str>,
    project_id: &str,
) -> Option<(&'g ProjectGroup, &'g ProjectMember)> {
    let there = |member: &&ProjectMember| {
        let place = &member.place;
        member.project.id() == project_id
            && place.machine.as_deref() == machine
            && place.label.is_some() == machine.is_some()
    };
    groups
        .iter()
        .find_map(|group| Some((group, group.members.iter().find(there)?)))
}

impl Record {
    fn machine(&self) -> Option<&str> {
        self.address.rsplit_once('/').map(|(machine, _)| machine)
    }

    fn label(&self, name: &str) -> Option<&str> {
        self.labels.get(name).map(String::as_str)
    }

    /// The project it belongs to, when it is one of Vibest.
    fn project(&self) -> Option<&str> {
        self.label(PROJECT).filter(|_| self.label(RUNTIME.0) == Some(RUNTIME.1))
    }

    fn status(&self) -> AgentStatus {
        decode(&self.status["state"]).unwrap_or(AgentStatus::Unknown)
    }

    fn is_pinned(&self) -> bool {
        self.label(PINNED).is_some_and(|pinned| !pinned.is_empty())
    }

    /// Whether it is a project's terminal without a session.
    fn is_plain(&self) -> bool {
        self.project().is_some() && self.label(SESSION).is_none()
    }

    fn argv(&self) -> Option<&[String]> {
        self.foreground.as_ref().map(|foreground| foreground.argv.as_slice())
    }

    fn folder(&self) -> &str {
        match &self.foreground {
            Some(foreground) => &foreground.cwd,
            None => &self.cwd,
        }
    }

    /// What the program says it does, else the number of the terminal in its project.
    fn title(&self, number: usize) -> String {
        let tab = TitledTab {
            index: number,
            name: String::new(),
            named: false,
        };
        let pane = TitledPane {
            terminal: Some(self.address.clone()),
            title: self.title.clone(),
            program: None,
        };
        thread_title(&tab, &[&pane])
    }
}

fn decode<T: serde::de::DeserializeOwned>(value: &Value) -> Option<T> {
    T::deserialize(value).ok()
}
