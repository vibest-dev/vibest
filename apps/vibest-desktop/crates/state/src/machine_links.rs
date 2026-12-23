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

/// The command for a machine: a name for it, what its button says, and its line, which is shown, copied and run as it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Help {
    pub name: &'static str,
    pub label: String,
    pub line: String,
}

impl MachineLinkRow {
    pub fn help(&self) -> Option<Help> {
        let login = self.login.clone().map(|line| Help {
            name: "login",
            label: "Log in".into(),
            line,
        });
        login.or_else(|| {
            let upgrade = self.upgrade.as_ref()?;
            Some(Help {
                name: "upgrade",
                label: format!("Upgrade {}", upgrade.target),
                line: upgrade.argv.join(" "),
            })
        })
    }
}

/// Which side is the older one stands only in vibestd's explanation. It chooses the command, and no word of it goes into
/// one.
fn upgrade_of(why: &str, environment: &EnvironmentInfo) -> Option<Upgrade> {
    let id = environment.environment_id.as_str();
    let (argv, target) = if why.contains("vibest environment upgrade") {
        (vec!["vibest", "environment", "upgrade", id], environment.name.as_str())
    } else if why.contains("vibest upgrade") {
        (vec!["vibest", "upgrade"], "this computer")
    } else {
        return None;
    };
    Some(Upgrade {
        argv: argv.into_iter().map(String::from).collect(),
        target: target.into(),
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
                .then(|| upgrade_of(&why, environment))
                .flatten(),
            why,
        })
    };
    environments.iter().filter_map(row).collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn an_upgrade_names_its_target_and_takes_no_word_of_the_reason() {
        let id = "00000000-0000-4000-8000-000000000002";
        let help = |why: &str| {
            let environment = json!({
                "name": "build_", "environmentId": id, "target": { "type": "ssh", "destination": "me@build" },
                "status": "needs_upgrade", "why": why,
            });
            let environment = serde_json::from_value(environment).unwrap();
            let help = machine_link_rows(&[environment]).remove(0).help();
            help.map(|help| (help.label, help.line))
        };
        assert_eq!(
            help("build_ runs vibest 0.1.0; run vibest environment upgrade build_"),
            Some(("Upgrade build_".into(), format!("vibest environment upgrade {id}")))
        );
        assert_eq!(
            help("build_ runs vibest 9.0.0; update this environment (vibest upgrade)"),
            Some(("Upgrade this computer".into(), "vibest upgrade".into()))
        );
        assert_eq!(help("install one release on both environments"), None);
    }
}
