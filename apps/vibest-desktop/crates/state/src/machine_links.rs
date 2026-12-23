//! machine-links.ts: the machines that are not connected and what each one needs, below the projects in the sidebar.

use vibest_api::types::{EnvironmentInfo, EnvironmentInfoStatus};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MachineLink {
    pub environment_id: String,
    pub name: String,
    pub note: &'static str,
    pub why: String,
    /// The command that logs in, where that is what the machine needs.
    pub login: Option<String>,
}

pub fn login_command(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> String {
    let (id, name) = (environment.environment_id.as_str(), environment.name.as_str());
    let shares_name = environments
        .iter()
        .any(|each| each.environment_id.as_str() != id && each.name.as_str() == name);
    format!("vibest environment login {}", if shares_name { id } else { name })
}

pub fn machine_links(environments: &[EnvironmentInfo]) -> Vec<MachineLink> {
    environments
        .iter()
        .filter_map(|environment| {
            let note = match environment.status {
                EnvironmentInfoStatus::Connected | EnvironmentInfoStatus::Unreachable => return None,
                EnvironmentInfoStatus::Connecting => "Connecting…",
                EnvironmentInfoStatus::NeedsLogin => "Needs a login",
                EnvironmentInfoStatus::NeedsUpgrade => "Runs another vibest version",
            };
            Some(MachineLink {
                environment_id: environment.environment_id.to_string(),
                name: environment.name.to_string(),
                note,
                why: environment.why.clone().unwrap_or_default(),
                login: (environment.status == EnvironmentInfoStatus::NeedsLogin)
                    .then(|| login_command(environments, environment)),
            })
        })
        .collect()
}
