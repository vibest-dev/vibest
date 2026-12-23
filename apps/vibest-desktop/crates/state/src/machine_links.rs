//! machine-links.ts: the machines that need something before their projects are here.

use serde::Serialize;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoStatus};

use crate::model::login_command;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Upgrade {
    pub argv: Vec<String>,
    /// What it upgrades.
    pub target: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineLinkRow {
    pub environment_id: String,
    pub name: String,
    pub note: &'static str,
    pub why: String,
    /// The command that signs in.
    pub login: Option<String>,
    pub upgrade: Option<Upgrade>,
}

/// The upgrade command the reason names, if it names one.
fn upgrade_of(why: &str, name: &str) -> Option<Upgrade> {
    if let Some((_, rest)) = why.split_once("vibest environment upgrade ") {
        let machine = rest.split_whitespace().next()?;
        let machine = machine.trim_end_matches(|c: char| !c.is_alphanumeric());
        return Some(Upgrade {
            argv: ["vibest", "environment", "upgrade", machine].map(String::from).into(),
            target: name.into(),
        });
    }
    why.contains("vibest upgrade").then(|| Upgrade {
        argv: ["vibest", "upgrade"].map(String::from).into(),
        target: "this computer".into(),
    })
}

pub fn machine_link_rows(environments: &[EnvironmentInfo]) -> Vec<MachineLinkRow> {
    let row = |environment: &EnvironmentInfo| {
        let note = match environment.status {
            EnvironmentInfoStatus::Connecting => "Connecting…",
            EnvironmentInfoStatus::NeedsLogin => "Needs a login",
            EnvironmentInfoStatus::NeedsUpgrade => "Runs another vibest version",
            EnvironmentInfoStatus::Connected | EnvironmentInfoStatus::Unreachable => return None,
        };
        let why = environment.why.clone().unwrap_or_default();
        Some(MachineLinkRow {
            environment_id: environment.environment_id.to_string(),
            name: environment.name.to_string(),
            note,
            login: (environment.status == EnvironmentInfoStatus::NeedsLogin)
                .then(|| login_command(environments, environment)),
            upgrade: (environment.status == EnvironmentInfoStatus::NeedsUpgrade)
                .then(|| upgrade_of(&why, &environment.name))
                .flatten(),
            why,
        })
    };
    environments.iter().filter_map(row).collect()
}
