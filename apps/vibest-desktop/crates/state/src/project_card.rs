//! project-card.ts: what the card beside a project in the sidebar says.

use crate::groups::ProjectGroup;
use crate::model::{AgentStatus, project_status, shown_status, status_label_of};

/// A folder of the project, on one machine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CardPlace {
    pub environment_id: String,
    pub machine: String,
    pub folder: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectCard {
    pub places: Vec<CardPlace>,
    pub agents: String,
    pub status: Option<&'static str>,
    pub last_active: Option<i64>,
}

const FOLDER_MAX: usize = 32;

/// start.ts shortPath: a folder under the home directory starts with ~.
pub fn short_path(directory: &str, home: &str) -> String {
    match directory.strip_prefix(home) {
        Some(rest) if !home.is_empty() && (rest.is_empty() || rest.starts_with('/')) => format!("~{rest}"),
        _ => directory.into(),
    }
}

/// branch.ts shortFolder: the project's own folder by its name, another one, such as a worktree, by its last two parts.
pub fn short_folder(directory: &str, root: &str) -> String {
    let directory = directory.trim_end_matches('/');
    let keep = if directory == root.trim_end_matches('/') { 1 } else { 2 };
    let parts: Vec<&str> = directory.split('/').collect();
    parts[parts.len().saturating_sub(keep)..].join("/")
}

/// A long folder as its last two parts.
pub fn tail_folder(folder: &str) -> String {
    let parts: Vec<&str> = folder.split('/').filter(|part| !part.is_empty()).collect();
    match folder.chars().count() <= FOLDER_MAX || parts.len() <= 2 {
        true => folder.into(),
        false => format!("…/{}", parts[parts.len() - 2..].join("/")),
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

pub fn project_card(group: &ProjectGroup, home: &str) -> ProjectCard {
    let count = |of: &[AgentStatus]| group.sessions.iter().filter(|s| of.contains(&shown_status(s))).count();
    let working = count(&[AgentStatus::Working]);
    let waiting = count(&[AgentStatus::Blocked, AgentStatus::Error]);
    let mut agents = vec![match group.sessions.len() {
        0 => "No agent running".into(),
        n => plural(n, "agent running", "agents running"),
    }];
    if working > 0 {
        agents.push(format!("{working} working"));
    }
    if waiting > 0 {
        agents.push(plural(waiting, "needs you", "need you"));
    }
    ProjectCard {
        places: group
            .members
            .iter()
            .map(|member| {
                let directory = &member.project.project.directory;
                CardPlace {
                    environment_id: member.place.environment_id.clone(),
                    machine: member.place.label.clone().unwrap_or_else(|| "This computer".into()),
                    folder: tail_folder(&match member.place.label {
                        Some(_) => directory.to_string(),
                        None => short_path(directory, home),
                    }),
                }
            })
            .collect(),
        agents: agents.join(" · "),
        status: status_label_of(project_status(&group.sessions, 0)),
        last_active: group.sessions.iter().map(|s| s.active_at() as i64).max(),
    }
}
