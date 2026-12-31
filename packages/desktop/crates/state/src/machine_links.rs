//! machine-links.ts: the machines that need something before their projects are here.

use serde::Serialize;
use serde_json::Value;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoStatus};

use crate::model::{HERE_WITHIN, hc_machine, is_connected, login_command};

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

/// The herdr-core of a machine, as the one of this computer knows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MachineCore {
    /// What this computer calls the machine.
    pub name: String,
    pub version: String,
    /// It is older than the one of this computer, which can give it its own.
    older: bool,
    /// The account whose agents end when its last login does.
    stops: Option<String>,
}

/// Whether the first of two versions of herdr-core is newer.
pub fn is_newer(version: &str, than: &str) -> bool {
    let numbers = |version: &str| -> Vec<u64> {
        let numbers = version.split(['.', '-']);
        numbers.map_while(|number| number.parse().ok()).collect()
    };
    numbers(version) > numbers(than)
}

/// `known` is what the herdr-core of this computer says of its machines, `here` its own version.
pub fn core_of(environment: &EnvironmentInfo, known: &[Value], here: Option<&str>) -> Option<MachineCore> {
    let name = hc_machine(environment)?;
    let core = known.iter().find(|machine| machine["name"] == name.as_str())?;
    let version = core["version"].as_str().unwrap_or_default().to_string();
    // The account is a word of a command, never more.
    let plain = |user: &&str| user.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    let account = core["logout_linger_user"].as_str().filter(plain);
    Some(MachineCore {
        older: here.is_some_and(|here| is_newer(here, &version)),
        stops: account
            .filter(|_| core["keeps_running_after_logout"] == false)
            .map(String::from),
        name,
        version,
    })
}

impl MachineCore {
    pub fn update(&self) -> Option<Help> {
        self.older.then(|| Help {
            name: "update-core",
            label: "Update herdr-core".into(),
            line: format!("hc machine update {}", self.name),
        })
    }

    /// The command, run once on the machine, that keeps its agents after the last login.
    pub fn linger(&self) -> Option<String> {
        let account = self.stops.as_ref()?;
        Some(format!("sudo loginctl enable-linger -- {account}"))
    }
}

/// Which side is the older one stands only in vibestd's explanation. It chooses the command, and no word of it goes into
/// one.
fn upgrade_of(why: &str, environment: &EnvironmentInfo) -> Option<Upgrade> {
    let id = environment.environment_id.as_str();
    let (argv, target) = if why.contains("vibest environment upgrade") {
        (vec!["vibest", "environment", "upgrade", id], environment.name.as_str())
    } else if why.contains("vibest upgrade") {
        (vec!["vibest", "upgrade"], HERE_WITHIN)
    } else {
        return None;
    };
    Some(Upgrade {
        argv: argv.into_iter().map(String::from).collect(),
        target: target.into(),
    })
}

fn machine_link_row(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> Option<MachineLinkRow> {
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
}

pub fn machine_link_rows(environments: &[EnvironmentInfo]) -> Vec<MachineLinkRow> {
    let row = |environment| machine_link_row(environments, environment);
    environments.iter().filter_map(row).collect()
}

/// What stands beside Settings about connections: the words before a name, the name, which alone may be cut, and the
/// words after it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConnectionLine {
    pub before: &'static str,
    pub name: String,
    pub after: &'static str,
    /// It waits for the person.
    pub needs_person: bool,
}

impl ConnectionLine {
    /// What the client says about its own connection; none while it says nothing.
    pub fn own(note: &str) -> Option<Self> {
        (!note.is_empty()).then(|| Self {
            before: "",
            name: note.into(),
            after: "",
            needs_person: false,
        })
    }

    pub fn whole(&self) -> String {
        format!("{}{}{}", self.before, self.name, self.after)
    }
}

/// One line for all machines: those that need the person before those that are connecting.
pub fn connection_line(environments: &[EnvironmentInfo]) -> Option<ConnectionLine> {
    use EnvironmentInfoStatus::{Connecting, NeedsLogin, NeedsUpgrade};
    let of = |wanted: &[EnvironmentInfoStatus]| -> Vec<&EnvironmentInfo> {
        environments
            .iter()
            .filter(|each| wanted.contains(&each.status))
            .collect()
    };
    let needs = of(&[NeedsLogin, NeedsUpgrade]);
    let line = |before, name: String, after, needs_person| {
        Some(ConnectionLine {
            before,
            name,
            after,
            needs_person,
        })
    };
    match needs.as_slice() {
        [one] => {
            let after = match one.status {
                NeedsLogin => " needs a login",
                _ => " runs another version",
            };
            line("", one.name.to_string(), after, true)
        }
        [] => {
            let name = match of(&[Connecting]).as_slice() {
                [] => return None,
                [one] => one.name.to_string(),
                many => format!("{} environments", many.len()),
            };
            line("Connecting to ", name, "…", false)
        }
        many => line("", format!("{} environments need you", many.len()), "", true),
    }
}

/// What the person can do about a machine when no command helps.
pub fn advice(environment: &EnvironmentInfo) -> Option<String> {
    let why = environment.why.as_deref().unwrap_or_default();
    match environment.status {
        EnvironmentInfoStatus::NeedsUpgrade => Some("Install one release on both machines.".into()),
        // Only vibestd's explanation tells it from a machine that does not answer.
        EnvironmentInfoStatus::Unreachable if why.contains("vibest environment invite") => Some(format!(
            "It no longer accepts {HERE_WITHIN}: remove it, then add it again with a new code."
        )),
        _ => None,
    }
}

/// What a person reads about a machine that is not connected: its state, and what helps. None while it is connected.
/// The words of ssh and of the network stand in the log of vibestd.
pub fn away(environments: &[EnvironmentInfo], environment: &EnvironmentInfo) -> Option<String> {
    let state = match environment.status {
        EnvironmentInfoStatus::Connected => return None,
        EnvironmentInfoStatus::Connecting => "is connecting",
        EnvironmentInfoStatus::NeedsLogin => "needs a login",
        EnvironmentInfoStatus::NeedsUpgrade => "runs another vibest version",
        EnvironmentInfoStatus::Unreachable => "cannot be reached",
    };
    let state = format!("{} {state}", environment.name.as_str());
    let help = machine_link_row(environments, environment).and_then(|row| row.help());
    Some(match (help, advice(environment)) {
        (Some(help), _) => format!("{state}: run {}", help.line),
        (None, Some(advice)) => format!("{state}. {advice}"),
        (None, None) => state,
    })
}

/// Nothing on this hc machine can be read now, as none of its environments is connected. None is this computer.
pub fn is_away(environments: &[EnvironmentInfo], on: Option<&str>) -> bool {
    let mut connected = environments.iter().filter(|each| is_connected(each));
    on.is_some() && !connected.any(|each| hc_machine(each).as_deref() == on)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_machine_is_offered_the_newer_core_of_this_computer() {
        let environment = json!({
            "name": "studio", "environmentId": "00000000-0000-4000-8000-000000000002", "status": "connected",
            "target": { "type": "ssh", "destination": "studio" }, "here": [{ "runtime": "hc", "visible": true, "as": "studio-hc" }],
        });
        let environment: EnvironmentInfo = serde_json::from_value(environment).unwrap();
        let known = [json!({
            "name": "studio-hc", "version": "0.9.10", "keeps_running_after_logout": false, "logout_linger_user": "me",
        })];
        let line = |here: &str| {
            core_of(&environment, &known, Some(here))?
                .update()
                .map(|help| help.line)
        };
        assert_eq!(line("0.10.0"), Some("hc machine update studio-hc".into()));
        assert_eq!(line("0.9.10"), None);
        assert_eq!(line("0.9.9"), None);
        let core = core_of(&environment, &known, None).unwrap();
        assert_eq!(core.linger(), Some("sudo loginctl enable-linger -- me".into()));
        assert_eq!(core_of(&environment, &[], None), None);
    }

    #[test]
    fn only_the_machine_that_is_asked_for_is_away() {
        let machine = |id: &str, name: &str, status: &str| -> EnvironmentInfo {
            let environment = json!({
                "name": name, "environmentId": id, "status": status, "target": { "type": "ssh", "destination": name },
                "here": [{ "runtime": "hc", "visible": true, "as": name }],
            });
            serde_json::from_value(environment).unwrap()
        };
        let machines = [
            machine("00000000-0000-4000-8000-000000000002", "studio", "connected"),
            machine("00000000-0000-4000-8000-000000000003", "devbox", "unreachable"),
        ];
        let away = [None, Some("studio"), Some("devbox")].map(|on| is_away(&machines, on));
        assert_eq!(away, [false, false, true]);
    }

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
            Some((format!("Upgrade {HERE_WITHIN}"), "vibest upgrade".into()))
        );
        assert_eq!(help("install one release on both environments"), None);
    }

    #[test]
    fn one_line_says_what_needs_the_person_before_what_is_connecting() {
        let said = |statuses: &[(&str, &str)]| {
            let environments: Vec<EnvironmentInfo> = statuses
                .iter()
                .map(|(name, status)| {
                    let environment = json!({
                        "name": name, "environmentId": "00000000-0000-4000-8000-000000000002", "status": status,
                        "target": { "type": "ssh", "destination": name },
                    });
                    serde_json::from_value(environment).unwrap()
                })
                .collect();
            connection_line(&environments).map(|line| (line.whole(), line.needs_person))
        };
        let text = |said: &str, needs: bool| Some((said.to_string(), needs));
        assert_eq!(said(&[("M1", "connected"), ("box", "unreachable")]), None);
        assert_eq!(said(&[("M1", "connecting")]), text("Connecting to M1…", false));
        assert_eq!(
            said(&[("M1", "connecting"), ("box", "connecting")]),
            text("Connecting to 2 environments…", false)
        );
        assert_eq!(
            said(&[("box", "connecting"), ("M1", "needs_login")]),
            text("M1 needs a login", true)
        );
        assert_eq!(said(&[("M1", "needs_upgrade")]), text("M1 runs another version", true));
        assert_eq!(
            said(&[("M1", "needs_upgrade"), ("box", "needs_login")]),
            text("2 environments need you", true)
        );
    }

    #[test]
    fn a_machine_that_is_away_says_so_in_plain_words() {
        let id = "00000000-0000-4000-8000-000000000002";
        let said = |status: &str, why: &str| {
            let environment = json!({
                "name": "studio", "environmentId": id, "target": { "type": "ssh", "destination": "me@studio" },
                "status": status, "why": why,
            });
            let environment: EnvironmentInfo = serde_json::from_value(environment).unwrap();
            away(std::slice::from_ref(&environment), &environment)
        };
        let text = |said: &str| Some(said.to_string());
        assert_eq!(said("connected", ""), None);
        assert_eq!(said("connecting", ""), text("studio is connecting"));
        assert_eq!(
            said(
                "unreachable",
                "aborted by peer: the server refused to accept a new connection"
            ),
            text("studio cannot be reached")
        );
        assert_eq!(
            said(
                "unreachable",
                "add it again with a new code from vibest environment invite on studio"
            ),
            Some(format!(
                "studio cannot be reached. It no longer accepts {HERE_WITHIN}: remove it, then add it again with a new \
                 code."
            ))
        );
        assert_eq!(
            said(
                "needs_login",
                "me@studio wants a login typed by a person (a password or a code)"
            ),
            text("studio needs a login: run vibest environment login studio")
        );
        assert_eq!(
            said(
                "needs_upgrade",
                "studio runs vibest 9.0.0; update this environment (vibest upgrade)"
            ),
            text("studio runs another vibest version: run vibest upgrade")
        );
        assert_eq!(
            said("needs_upgrade", "install one release on both environments"),
            text("studio runs another vibest version. Install one release on both machines.")
        );
    }
}
