//! project-groups.ts: projects merged by repository across machines, as the sidebar lists them. It names projects that
//! are called the same in its own way.

use std::sync::Arc;

use crate::identity::ProjectKey;
use crate::model::{EnvironmentPlace, Project, Session, Watched, environment_place, locale_compare, millis};
use crate::project_card::folder_end;

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectMember {
    pub place: EnvironmentPlace,
    pub project: Project,
}

impl ProjectMember {
    fn holds(&self, s: &Session) -> bool {
        self.place.environment_id == s.environment_id() && self.project.id() == s.session.project_id.as_str()
    }

    /// Whether git has something to say of it. A project can also be a plain folder.
    pub fn has_repositories(&self) -> bool {
        !self.project.project.repositories.is_empty()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectGroup {
    pub key: ProjectKey,
    pub label: String,
    /// The label, or the folder's name where the label is a path: what its mark is made from.
    pub name: String,
    /// The machine that stands after the label while a project of the same name is on another one; None for this one.
    pub machine: Option<String>,
    pub members: Vec<ProjectMember>,
    /// The live sessions that stand under no other one.
    pub tops: Vec<Session>,
    pub sessions: Vec<Session>,
    pub earlier: Vec<Arc<Session>>,
}

impl ProjectGroup {
    pub fn listed(&self) -> impl Iterator<Item = &Session> {
        self.sessions.iter().chain(self.earlier.iter().map(AsRef::as_ref))
    }

    /// Whether a session has a row of its own.
    pub fn is_main(&self, s: &Session) -> bool {
        match s.is_live() {
            true => self.tops.iter().any(|top| top.is(s.environment_id(), s.id())),
            false => s.is_head(),
        }
    }

    /// The label with the machine, for a line of text.
    pub fn full_name(&self) -> String {
        match &self.machine {
            Some(machine) => format!("{} · {machine}", self.label),
            None => self.label.clone(),
        }
    }

    /// Whether it is a bot with its folder, and no project.
    pub fn is_bot(&self) -> bool {
        self.tops.first().is_some_and(Session::is_bot)
    }

    fn shares_machine(&self, other: &ProjectGroup) -> bool {
        let has = |place: &EnvironmentPlace| other.members.iter().any(|member| member.place == *place);
        self.members.iter().any(|member| has(&member.place))
    }
}

pub fn group_key(p: &Project) -> ProjectKey {
    let repositories = &p.project.repositories;
    let mut identities: Vec<_> = repositories.iter().filter_map(|r| r.identity.clone()).collect();
    if identities.is_empty() || identities.len() < repositories.len() {
        return folder_key(p);
    }
    identities.sort();
    identities.dedup();
    ProjectKey::Repositories {
        repositories: identities,
    }
}

/// The key of a project while its repository has no remote.
pub fn folder_key(p: &Project) -> ProjectKey {
    ProjectKey::Folder {
        environment_id: p.environment_id.clone(),
        directory: p.project.directory.to_string(),
    }
}

/// The live agents a session started, each followed by those it started itself. Those of one that has ended stay.
pub fn group_agents(group: &ProjectGroup, parent: &Session) -> Vec<Session> {
    agents_under(group, parent).0
}

/// The agents under a session at any depth: the live ones, as `group_agents` lists them, and the ones that have ended,
/// the one active last first.
pub fn agents_under(group: &ProjectGroup, parent: &Session) -> (Vec<Session>, Vec<Arc<Session>>) {
    fn gather(group: &ProjectGroup, parent: &Session, live: &mut Vec<Session>, ended: &mut Vec<Arc<Session>>) {
        for s in group.sessions.iter().filter(|s| parent.started(s)) {
            live.push(s.clone());
            gather(group, s, live, ended);
        }
        for s in group.earlier.iter().filter(|s| parent.started(s)) {
            ended.push(s.clone());
            gather(group, s, live, ended);
        }
    }
    let (mut live, mut ended) = (vec![], vec![]);
    gather(group, parent, &mut live, &mut ended);
    ended.sort_by(|a, b| by_recent(a, b));
    (live, ended)
}

fn last_segment(path: &str) -> &str {
    path.split('/').rfind(|s| !s.is_empty()).unwrap_or(path)
}

fn single_identity(p: &Project) -> Option<&str> {
    match p.project.repositories.as_slice() {
        [only] => only.identity.as_deref(),
        _ => None,
    }
}

fn label_of(p: &Project) -> String {
    let folder = last_segment(&p.project.directory);
    let Some(single) = single_identity(p) else {
        return folder.into();
    };
    let name = last_segment(single);
    if folder.to_lowercase() == name.to_lowercase() {
        folder.into()
    } else {
        name.into()
    }
}

fn owner_and_name(identity: &str) -> String {
    let parts: Vec<&str> = identity.split('/').filter(|s| !s.is_empty()).collect();
    parts[parts.len().saturating_sub(2)..].join("/")
}

fn by_recent(a: &Session, b: &Session) -> std::cmp::Ordering {
    b.active_at()
        .partial_cmp(&a.active_at())
        .unwrap_or(std::cmp::Ordering::Equal)
}

/// Earlier agents across projects, most recently active first.
pub fn earlier_agents(groups: &[ProjectGroup]) -> Vec<(&ProjectGroup, &Session)> {
    let mut agents: Vec<_> = groups
        .iter()
        .flat_map(|group| group.earlier.iter().map(move |s| (group, s.as_ref())))
        .collect();
    agents.sort_by(|a, b| by_recent(a.1, b.1));
    agents
}

/// This machine first, then the others by id.
fn by_machine(a: &Session, b: &Session) -> std::cmp::Ordering {
    b.local
        .cmp(&a.local)
        .then_with(|| locale_compare(a.environment_id(), b.environment_id()))
}

/// The one that began first comes first.
pub fn by_creation(a: &Session, b: &Session) -> std::cmp::Ordering {
    let created = |s: &Session| millis(&s.session.created_at);
    created(a).total_cmp(&created(b)).then_with(|| a.id().cmp(b.id()))
}

/// The session a project opens with: one that is shown, here, used last.
pub fn main_session<'a>(sessions: impl IntoIterator<Item = &'a Session>) -> Option<&'a Session> {
    sessions.into_iter().filter(|s| !s.is_helper()).min_by(|a, b| {
        let shown = |s: &Session| s.address.is_some();
        shown(b)
            .cmp(&shown(a))
            .then_with(|| by_machine(a, b))
            .then_with(|| by_recent(a, b))
    })
}

/// The part of the project on the machine of the selected session, else the first.
pub fn active_project_member<'a>(group: &'a ProjectGroup, selected: Option<&Session>) -> Option<&'a ProjectMember> {
    selected
        .and_then(|s| group.members.iter().find(|member| member.holds(s)))
        .or(group.members.first())
}

/// Whether this project is the folder of a bot. Its place tells that too, until the history is read with a bot that rests.
fn is_of_bot(state: &Watched, project: &Project) -> bool {
    let mut above = project.project.directory.rsplit('/').skip(1);
    let is_home = above.next() == Some("bots") && above.next() == Some(".vibest");
    is_home || state.bots().any(|bot| is_in(bot, project))
}

fn is_in(s: &Session, project: &Project) -> bool {
    project.environment_id == s.environment_id() && project.id() == s.session.project_id.as_str()
}

/// The bots, the oldest first, each as a group of its own: its folder, and its one session whether it runs or not.
pub fn bot_groups(state: &Watched) -> Vec<ProjectGroup> {
    let mut bots: Vec<&Session> = state.bots().collect();
    bots.sort_by(|a, b| by_creation(a, b));
    let group = |bot: &Session| {
        let project = state.projects.iter().find(|project| is_in(bot, project))?;
        let name = bot.session.title.clone();
        Some(ProjectGroup {
            key: group_key(project),
            label: name.clone(),
            name,
            machine: None,
            members: vec![ProjectMember {
                place: environment_place(state, &project.environment_id),
                project: project.clone(),
            }],
            tops: vec![bot.clone()],
            sessions: vec![bot.clone()],
            earlier: vec![],
        })
    };
    bots.into_iter().filter_map(group).collect()
}

/// The projects, without the bots.
pub fn project_groups(state: &Watched) -> Vec<ProjectGroup> {
    let local = state.local_environment_id.as_deref();
    let mut gathered: Vec<(ProjectKey, Vec<ProjectMember>, Vec<Session>)> = vec![];
    for project in state.projects.iter().filter(|project| !is_of_bot(state, project)) {
        let key = group_key(project);
        let index = gathered.iter().position(|(k, ..)| *k == key).unwrap_or_else(|| {
            gathered.push((key, vec![], vec![]));
            gathered.len() - 1
        });
        let (_, members, sessions) = &mut gathered[index];
        let member = ProjectMember {
            place: environment_place(state, &project.environment_id),
            project: project.clone(),
        };
        sessions.extend(state.sessions.iter().filter(|s| member.holds(s)).cloned());
        members.push(member);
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
            let mut earlier: Vec<_> = state
                .earlier
                .values()
                .filter(|s| members.iter().any(|m| m.holds(s)))
                .cloned()
                .collect();
            earlier.sort_by(|a, b| by_recent(a, b));
            // One started from another machine stands under its starter only where the two share the project.
            let starter = |s: &Session| {
                let by = state.starter(s)?;
                let is_here = by.environment_id() == s.environment_id() || members.iter().any(|m| m.holds(by));
                is_here.then_some(by)
            };
            let is_under = |s: &Session| std::iter::successors(starter(s), |by| starter(by)).any(Session::is_head);
            let mut tops: Vec<Session> = sessions.iter().filter(|s| !is_under(s)).cloned().collect();
            tops.sort_by(by_creation);
            sessions.sort_by(by_recent);
            let label = label_of(&members[0].project);
            ProjectGroup {
                key,
                name: label.clone(),
                label,
                machine: None,
                members,
                tops,
                sessions,
                earlier,
            }
        })
        .collect();
    let same_name = |g: &ProjectGroup| {
        let others = groups.iter().filter(|other| other.key != g.key && other.name == g.name);
        let (near, far): (Vec<_>, Vec<_>) = others.partition(|other| g.shares_machine(other));
        (!near.is_empty(), !far.is_empty())
    };
    let same_names: Vec<(bool, bool)> = groups.iter().map(same_name).collect();
    for (g, (near, far)) in groups.iter_mut().zip(same_names) {
        let ProjectMember { place, project } = &g.members[0];
        if far {
            g.machine = place.label.clone();
        }
        if near {
            match single_identity(project) {
                Some(identity) => {
                    g.label = owner_and_name(identity);
                    g.name = g.label.clone();
                }
                None => g.label = folder_end(&project.project.directory),
            }
        }
    }
    groups
}
