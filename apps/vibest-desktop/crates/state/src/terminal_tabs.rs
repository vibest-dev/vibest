//! The terminals that a project opened without a session, kept up to date from herdr-core's events. Their labels say whose
//! they are, so they are found again after a restart.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::confirm_text::{TitledPane, TitledTab, thread_title};

const RUNTIME: (&str, &str) = ("vibest.runtime", "hc");
const PROJECT: &str = "vibest.project";
const SESSION: &str = "vibest.session";

const SHELLS: [&str; 8] = ["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"];

/// The labels of a new terminal of the project.
pub fn labels(project_id: &str) -> Value {
    json!({ RUNTIME.0: RUNTIME.1, PROJECT: project_id })
}

/// The labels to follow: those of every terminal of Vibest.
pub fn followed() -> Value {
    json!({ RUNTIME.0: RUNTIME.1 })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlainTerminal {
    /// `t7`, or `studio/t7` on another machine.
    pub address: String,
    pub project_id: String,
    pub title: String,
    /// The program in it that is not the shell: closing the terminal ends it.
    pub program: Option<String>,
}

impl PlainTerminal {
    /// The machine as herdr-core names it; None is this one.
    pub fn machine(&self) -> Option<&str> {
        self.address.rsplit_once('/').map(|(machine, _)| machine)
    }
}

#[derive(Deserialize)]
struct Record {
    address: String,
    state: String,
    created_ms: u64,
    #[serde(default)]
    labels: BTreeMap<String, String>,
    #[serde(default)]
    title: String,
    pid: Option<u32>,
    foreground: Option<Foreground>,
}

#[derive(Deserialize)]
struct Foreground {
    pid: u32,
    name: String,
    argv: Vec<String>,
}

impl Foreground {
    fn is_shell(&self) -> bool {
        let name = self.name.trim_start_matches('-');
        let name = name.rsplit('/').next().unwrap_or(name);
        SHELLS.contains(&name) && self.argv.iter().skip(1).all(|arg| arg.starts_with('-'))
    }
}

/// What herdr-core says about its terminals.
#[derive(Default)]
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
            self.add(record);
        }
    }

    /// Takes a piece of the event stream, which may end within a line.
    pub fn read(&mut self, piece: &[u8]) {
        self.cut.extend_from_slice(piece);
        let Some(end) = self.cut.iter().rposition(|byte| *byte == b'\n') else {
            return;
        };
        let rest = self.cut.split_off(end + 1);
        for line in std::mem::replace(&mut self.cut, rest).split(|byte| *byte == b'\n') {
            self.notice(line);
        }
    }

    fn notice(&mut self, line: &[u8]) {
        let Ok(notice) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        let event = &notice["params"];
        if notice["method"] == "missed" {
            return self.replace(event);
        }
        let (Some(address), Some(kind)) = (event["terminal"].as_str(), event["type"].as_str()) else {
            return;
        };
        let data = &event["data"];
        let known = self.records.get_mut(address);
        match (kind, known) {
            ("created" | "restarted", _) => self.add(data),
            ("finished" | "removed", _) => {
                self.records.remove(address);
            }
            ("labels", None) => self.add(&data["record"]),
            ("labels", Some(record)) => record.labels = decode(&data["labels"]).unwrap_or_default(),
            ("title", Some(record)) => record.title = decode(&data["title"]).unwrap_or_default(),
            ("foreground", Some(record)) => record.foreground = decode(data),
            _ => {}
        }
    }

    fn add(&mut self, record: &Value) {
        if let Some(record) = decode::<Record>(record).filter(|record| record.state == "live") {
            self.records.insert(record.address.clone(), record);
        }
    }

    /// The terminals without a session, the oldest first.
    pub fn plain(&self) -> Vec<PlainTerminal> {
        let mut records: Vec<_> = self
            .records
            .values()
            .filter(|record| record.labels.get(RUNTIME.0).is_some_and(|runtime| runtime == RUNTIME.1))
            .filter(|record| !record.labels.contains_key(SESSION))
            .filter_map(|record| Some((record, record.labels.get(PROJECT)?)))
            .collect();
        records.sort_by_key(|(record, _)| record.created_ms);
        let mut opened: BTreeMap<&str, usize> = BTreeMap::new();
        records
            .into_iter()
            .map(|(record, project_id)| {
                let index = opened.entry(project_id).or_default();
                *index += 1;
                PlainTerminal {
                    address: record.address.clone(),
                    project_id: project_id.clone(),
                    title: record.title(*index),
                    program: record.program(),
                }
            })
            .collect()
    }
}

impl Record {
    /// What the program says it does, else the place of the terminal in its project.
    fn title(&self, index: usize) -> String {
        let tab = TitledTab {
            index,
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

    fn program(&self) -> Option<String> {
        let foreground = self.foreground.as_ref()?;
        let at_shell = Some(foreground.pid) == self.pid && foreground.is_shell();
        (!at_shell).then(|| foreground.name.clone())
    }
}

fn decode<T: serde::de::DeserializeOwned>(value: &Value) -> Option<T> {
    T::deserialize(value).ok()
}
