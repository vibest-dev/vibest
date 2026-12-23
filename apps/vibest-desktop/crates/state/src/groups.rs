//! project-groups.ts: projects merged by repository across machines, as the sidebar lists them.

use std::collections::HashSet;

use crate::model::{EnvironmentPlace, Project, Session, Watched, environment_place, locale_compare, session_key};

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectMember {
    pub place: EnvironmentPlace,
    pub project: Project,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectGroup {
    pub key: String,
    pub label: String,
    pub members: Vec<ProjectMember>,
    /// The sessions no listed session started.
    pub tops: Vec<Session>,
    pub sessions: Vec<Session>,
}

pub fn group_key(p: &Project) -> String {
    let repositories = &p.project.repositories;
    let mut identities: Vec<&str> = repositories.iter().filter_map(|r| r.identity.as_deref()).collect();
    if identities.is_empty() || identities.len() < repositories.len() {
        return format!("environment:{}:{}", p.environment_id, p.project.directory);
    }
    identities.sort();
    identities.dedup();
    identities.join("+")
}

/// The agents a session started, each followed by those it started itself (groupAgents).
pub fn group_agents(group: &ProjectGroup, parent: &Session) -> Vec<Session> {
    let started =
        |s: &&Session| s.environment_id() == parent.environment_id() && s.parent.as_deref() == Some(parent.id());
    let agents = group.sessions.iter().filter(started);
    agents
        .flat_map(|s| std::iter::once(s.clone()).chain(group_agents(group, s)))
        .collect()
}

fn last_segment(path: &str) -> &str {
    path.split('/').rfind(|s| !s.is_empty()).unwrap_or(path)
}

fn single_identity<'a>(key: &str, p: &'a Project) -> Option<&'a str> {
    match p.project.repositories.as_slice() {
        [only] => only.identity.as_deref().filter(|identity| *identity == key),
        _ => None,
    }
}

fn label_of(key: &str, p: &Project) -> String {
    let folder = last_segment(&p.project.directory);
    let Some(single) = single_identity(key, p) else {
        return folder.into();
    };
    let name = last_segment(single);
    if folder.to_lowercase() == name.to_lowercase() {
        folder.into()
    } else {
        name.into()
    }
}

fn owner_and_name(key: &str, p: &Project) -> String {
    let Some(single) = single_identity(key, p) else {
        return p.project.directory.clone();
    };
    let parts: Vec<&str> = single.split('/').filter(|s| !s.is_empty()).collect();
    parts[parts.len().saturating_sub(2)..].join("/")
}

fn by_recent(a: &Session, b: &Session) -> std::cmp::Ordering {
    b.active_at()
        .partial_cmp(&a.active_at())
        .unwrap_or(std::cmp::Ordering::Equal)
}

/// This machine first, then the others by id.
fn by_machine(a: &Session, b: &Session) -> std::cmp::Ordering {
    b.local
        .cmp(&a.local)
        .then_with(|| locale_compare(a.environment_id(), b.environment_id()))
}

fn steady(a: &Session, b: &Session) -> std::cmp::Ordering {
    by_machine(a, b)
        .then_with(|| locale_compare(&a.session.title, &b.session.title))
        .then_with(|| locale_compare(a.id(), b.id()))
}

/// The session a project opens with: one that is shown, here, used last.
pub fn main_session<'a>(sessions: impl IntoIterator<Item = &'a Session>) -> Option<&'a Session> {
    sessions.into_iter().filter(|s| s.parent.is_none()).min_by(|a, b| {
        let shown = |s: &Session| s.address.is_some();
        shown(b)
            .cmp(&shown(a))
            .then_with(|| by_machine(a, b))
            .then_with(|| by_recent(a, b))
    })
}

/// The part of the project on the machine of the selected session, else the first.
pub fn active_project_member<'a>(group: &'a ProjectGroup, selected: Option<&Session>) -> Option<&'a ProjectMember> {
    let holds = |member: &&ProjectMember, s: &Session| {
        member.place.environment_id == s.environment_id() && member.project.id() == s.session.project_id.as_str()
    };
    selected
        .and_then(|s| group.members.iter().find(|member| holds(member, s)))
        .or(group.members.first())
}

pub fn project_groups(state: &Watched) -> Vec<ProjectGroup> {
    let local = state.local_environment_id.as_deref();
    let listed: HashSet<String> = state.sessions.iter().map(Session::key).collect();
    let started_by_listed = |s: &&Session| {
        s.parent
            .as_ref()
            .is_some_and(|parent| listed.contains(&session_key(s.environment_id(), parent)))
    };
    let mut gathered: Vec<(String, Vec<ProjectMember>, Vec<Session>)> = vec![];
    for project in &state.projects {
        let key = group_key(project);
        let index = gathered.iter().position(|(k, ..)| *k == key).unwrap_or_else(|| {
            gathered.push((key, vec![], vec![]));
            gathered.len() - 1
        });
        let (_, members, sessions) = &mut gathered[index];
        members.push(ProjectMember {
            place: environment_place(state, &project.environment_id),
            project: project.clone(),
        });
        sessions.extend(
            state
                .sessions
                .iter()
                .filter(|s| {
                    s.environment_id() == project.environment_id && s.session.project_id.as_str() == project.id()
                })
                .cloned(),
        );
    }
    let mut groups: Vec<ProjectGroup> = gathered
        .into_iter()
        .map(|(key, mut members, mut sessions)| {
            members.sort_by(|a, b| {
                let here = |m: &ProjectMember| Some(m.place.environment_id.as_str()) == local;
                here(b)
                    .cmp(&here(a))
                    .then_with(|| locale_compare(&a.place.environment_id, &b.place.environment_id))
            });
            let mut tops: Vec<Session> = sessions.iter().filter(|s| !started_by_listed(s)).cloned().collect();
            tops.sort_by(steady);
            sessions.sort_by(by_recent);
            ProjectGroup {
                label: label_of(&key, &members[0].project),
                key,
                members,
                tops,
                sessions,
            }
        })
        .collect();
    let labels: Vec<String> = groups.iter().map(|g| g.label.clone()).collect();
    for g in &mut groups {
        if labels.iter().filter(|label| **label == g.label).count() > 1 {
            g.label = owner_and_name(&g.key, &g.members[0].project);
        }
    }
    groups
}
