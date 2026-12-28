//! project-card.ts and archive-failure.ts: the card of a project, and what archiving it can answer.

use serde::Serialize;

use crate::groups::ProjectGroup;
use crate::model::{AgentStatus, HERE, HERE_WITHIN, project_status, shown_status, status_label_of};
use crate::start::short_path;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardPlace {
    pub machine: String,
    pub folder: String,
    /// The machine whose icon is shown; None for this one.
    pub icon_machine: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCard {
    pub places: Vec<CardPlace>,
    pub agents: String,
    pub status: Option<&'static str>,
    pub last_active: Option<f64>,
}

const FOLDER_MAX: usize = 32;

/// The last two parts of a folder.
pub fn folder_end(folder: &str) -> String {
    let parts: Vec<&str> = folder.split('/').filter(|part| !part.is_empty()).collect();
    match parts.as_slice() {
        [_, .., parent, name] => format!("…/{parent}/{name}"),
        _ => folder.into(),
    }
}

/// A long folder shows its end.
pub fn tail_folder(folder: &str) -> String {
    match folder.chars().count() > FOLDER_MAX {
        true => folder_end(folder),
        false => folder.into(),
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// How many agents work and how many need the person, or how many stand idle when none does.
fn agents_text(group: &ProjectGroup) -> String {
    let open = group.sessions.len();
    if open == 0 {
        return "No agent running".into();
    }
    let count = |statuses: &[AgentStatus]| {
        group
            .sessions
            .iter()
            .filter(|s| statuses.contains(&shown_status(s)))
            .count()
    };
    let running = count(&[AgentStatus::Working]);
    let waiting = count(&[AgentStatus::Blocked, AgentStatus::Error]);
    if running == 0 && waiting == 0 {
        return match group.sessions.iter().any(|s| s.away) {
            true => plural(open, "agent", "agents"),
            false => plural(open, "agent idle", "agents idle"),
        };
    }
    let mut parts = Vec::new();
    if running > 0 {
        parts.push(plural(running, "agent running", "agents running"));
    }
    if waiting > 0 {
        parts.push(plural(waiting, "needs you", "need you"));
    }
    parts.join(" · ")
}

pub fn project_card(group: &ProjectGroup, home: &str) -> ProjectCard {
    ProjectCard {
        places: group
            .members
            .iter()
            .map(|member| {
                let directory = &member.project.project.directory;
                let place = &member.place;
                match &place.label {
                    None => CardPlace {
                        machine: HERE.into(),
                        folder: tail_folder(&short_path(directory, home)),
                        icon_machine: None,
                    },
                    Some(label) => CardPlace {
                        machine: label.clone(),
                        folder: tail_folder(directory),
                        icon_machine: Some(place.machine.as_ref().unwrap_or(&place.environment_id).clone()),
                    },
                }
            })
            .collect(),
        agents: agents_text(group),
        status: status_label_of(project_status(&group.sessions, 0)),
        last_active: group.sessions.iter().map(|s| s.active_at()).reduce(f64::max),
    }
}

/// The machine that could not archive its part; None for this one.
pub fn archive_failure(machine: Option<&str>) -> String {
    format!("Couldn't archive the project on {}", machine.unwrap_or(HERE_WITHIN))
}

/// Whether a refusal to archive is asked about again: sessions still run, and the person has not agreed yet.
/// `tag` is the error's, `reason` the type of its reason.
pub fn archive_asks(force: bool, tag: &str, reason: Option<&str>) -> bool {
    !force && tag == "ProjectArchiveRefused" && reason == Some("live_sessions")
}
