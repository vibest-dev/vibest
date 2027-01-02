//! harness-list.ts.

use serde::Deserialize;
use vibest_api::types::{HarnessInfo, HarnessListing, HarnessStatus, HarnessSwitchModel};

use crate::model::{Watched, cannot_watch, is_connected};
use crate::watch::{List, why_unread};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Availability {
    Available,
    Missing,
    Outdated,
    Setup,
    Plugin,
}

impl Availability {
    pub fn as_str(self) -> &'static str {
        match self {
            Availability::Available => "available",
            Availability::Missing => "missing",
            Availability::Outdated => "outdated",
            Availability::Setup => "setup",
            Availability::Plugin => "plugin",
        }
    }

    /// Why the harness cannot start.
    pub fn problem(self) -> Option<&'static str> {
        match self {
            Availability::Available => None,
            Availability::Missing => Some("Not installed"),
            Availability::Outdated => Some("Needs an update"),
            Availability::Setup => Some("Needs setup"),
            Availability::Plugin => Some("Plugin isn't working"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Harness {
    pub id: String,
    pub availability: Availability,
    pub fix: Option<Vec<String>>,
    pub model_retry_at: Option<i64>,
    /// What a change of the model from outside its terminal changes; None when only the terminal can.
    pub switch_model: Option<HarnessSwitchModel>,
    /// The agent can go back to before an earlier message of the person.
    #[serde(default)]
    pub edit_messages: bool,
}

impl Harness {
    /// What its `fix` command does, for the row that runs it.
    pub fn fix_label(&self) -> Option<&'static str> {
        self.fix.as_ref()?;
        match self.availability {
            Availability::Outdated => Some("Update"),
            Availability::Setup => Some("Set up"),
            Availability::Available | Availability::Missing | Availability::Plugin => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessList {
    pub environment_id: String,
    pub harnesses: Vec<Harness>,
}

fn harness_of(info: &HarnessInfo) -> Harness {
    let (availability, fix) = match &info.status {
        HarnessStatus::Available(_) => (Availability::Available, None),
        HarnessStatus::Missing(_) => (Availability::Missing, None),
        HarnessStatus::Outdated(outdated) => (Availability::Outdated, Some(outdated.update.clone())),
        HarnessStatus::Setup(setup) => (Availability::Setup, Some(setup.setup.clone())),
        HarnessStatus::Plugin(_) => (Availability::Plugin, None),
    };
    Harness {
        id: info.harness_id.clone(),
        availability,
        fix,
        model_retry_at: match &info.listing {
            HarnessListing::Failed(failure) => Some(failure.retry_at),
            _ => None,
        },
        switch_model: info.switch_model,
        edit_messages: info.edit_messages == Some(true),
    }
}

pub fn without_harness_list(state: &mut Watched, environment_id: &str) {
    state.harnesses.retain(|list| list.environment_id != environment_id);
}

pub fn harnesses_connected(state: &mut Watched, environment_id: &str, infos: &[HarnessInfo]) {
    without_harness_list(state, environment_id);
    state.harnesses.push(HarnessList {
        environment_id: environment_id.into(),
        harnesses: infos.iter().map(harness_of).collect(),
    });
}

pub fn harness_changed(state: &mut Watched, environment_id: &str, info: &HarnessInfo) {
    let next = harness_of(info);
    for list in state
        .harnesses
        .iter_mut()
        .filter(|list| list.environment_id == environment_id)
    {
        match list.harnesses.iter_mut().find(|h| h.id == next.id) {
            Some(known) => *known = next.clone(),
            None => list.harnesses.push(next.clone()),
        }
    }
}

fn reachable(state: &Watched, environment_id: &str) -> bool {
    state.local_environment_id.as_deref() == Some(environment_id)
        || state
            .environments
            .iter()
            .any(|e| e.environment_id.as_str() == environment_id && is_connected(e))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessView {
    pub harnesses: Vec<Harness>,
    pub loading: bool,
    pub failed: bool,
    /// What the machine said when it could not list them.
    pub why: Option<String>,
}

pub fn harness_view(state: &Watched, environment_id: &str) -> HarnessView {
    if let Some(list) = state
        .harnesses
        .iter()
        .find(|list| list.environment_id == environment_id)
    {
        return HarnessView {
            harnesses: list.harnesses.clone(),
            loading: false,
            failed: false,
            why: None,
        };
    }
    let why = why_unread(state, environment_id, List::Harnesses).map(String::from);
    let failed = why.is_some() || cannot_watch(&state.note) || !reachable(state, environment_id);
    HarnessView {
        harnesses: vec![],
        loading: !failed,
        failed,
        why,
    }
}
