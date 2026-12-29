//! Scope constructors that determine where Markdown relative pictures, links, and backtick file paths resolve for each
//! desktop surface.

use vibest_state::attention::project_of;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::identity::RowId;
use vibest_state::markdown_files::{Machine, Scope};
use vibest_state::model::{EnvironmentPlace, Session, environment_place, is_disconnected};
use vibest_state::panel_tabs::{PanelFile, WorkflowRef};
use vibest_state::worktrees::{holding, out_of_reach};

use crate::store::Store;

fn machine_for(store: &Store, place: &EnvironmentPlace) -> Machine {
    if out_of_reach(place) || is_disconnected(&store.snapshot().state, &place.environment_id) {
        return Machine::Unavailable;
    }
    Machine::from_hc(place.machine.clone())
}

fn project_scope(
    machine: Machine,
    base: Option<String>,
    owner_dir: Option<&str>,
    owner: Option<(&ProjectGroup, &ProjectMember)>,
    prefer_project_base: bool,
    prefer_pull: bool,
) -> Scope {
    let project_key = owner.map(|(group, _)| group.key.clone());
    if machine == Machine::Unavailable {
        return Scope {
            project_key,
            prefer_project_base,
            prefer_pull,
            ..Scope::default()
        };
    }
    let mut roots = Vec::new();
    if let Some(dir) = owner_dir {
        push_root(&mut roots, dir);
    }
    let vibest_project = owner.map(|(group, member)| {
        push_root(&mut roots, &member.project.project.directory);
        (
            member.place.environment_id.clone(),
            member.project.id().into(),
            group.label.clone(),
        )
    });
    Scope {
        machine,
        base,
        roots,
        project: None,
        project_key,
        open_file: None,
        vibest_project,
        prefer_project_base,
        prefer_pull,
    }
}

fn member_for<'a>(
    store: &Store,
    group: &'a ProjectGroup,
    environment_id: &str,
    project_id: Option<&str>,
    machine: &Machine,
) -> Option<&'a ProjectMember> {
    group.members.iter().find(|m| {
        m.place.environment_id == environment_id
            && project_id.is_none_or(|id| m.project.id() == id)
            && machine_for(store, &m.place) == *machine
    })
}

/// Scope for a session's conversation, plan, or tool step.
pub fn scope_session(store: &Store, pane: &RowId) -> Scope {
    let group = store
        .groups()
        .iter()
        .find(|group| group.listed().any(|each| each.key() == *pane));
    let place = environment_place(&store.snapshot().state, pane.environment_id());
    let machine = machine_for(store, &place);
    let session = store.session_at(pane);
    let folder = session.map(|s| s.session.directory.clone());
    let member = group.and_then(|group| {
        member_for(
            store,
            group,
            pane.environment_id(),
            session.map(|s| s.session.project_id.as_str()),
            &machine,
        )
    });
    let mut scope = project_scope(
        machine,
        folder.clone(),
        folder.as_deref(),
        group.zip(member),
        false,
        false,
    );
    scope.project_key = group.map(|g| g.key.clone());
    scope
}

/// Scope for a Markdown file open in the Files preview, derived strictly from the owner holding `file.path` on
/// `file.on` (plus its project's own folders), never from the focused terminal or sibling sessions.
pub fn scope_document(store: &Store, file: &PanelFile) -> Scope {
    let base = parent_dir(&file.path);
    if store.is_away(file.on.as_deref()) {
        return Scope {
            machine: Machine::Unavailable,
            base,
            open_file: Some(file.path.clone()),
            ..Scope::default()
        };
    }
    let machine = Machine::from_hc(file.on.clone());
    let mut roots = Vec::new();
    let has_project_dir = file
        .project
        .as_ref()
        .is_some_and(|fp| holding([fp.directory.as_str()], &file.path).is_some());
    if has_project_dir && let Some(fp) = &file.project {
        push_root(&mut roots, &fp.directory);
    }
    let (project_key, vibest_project) = match document_owner(store, &machine, &file.path) {
        Some((dir, group, member)) => {
            push_root(&mut roots, dir);
            push_root(&mut roots, &member.project.project.directory);
            let vibest_project = file.project.is_none().then(|| {
                (
                    member.place.environment_id.clone(),
                    member.project.id().into(),
                    group.label.clone(),
                )
            });
            (Some(group.key.clone()), vibest_project)
        }
        None if has_project_dir => {
            let matched = file.project.as_ref().and_then(|fp| {
                let mut found = store.groups().iter().filter(|g| g.label == fp.label).filter_map(|g| {
                    g.members
                        .iter()
                        .find(|m| machine_for(store, &m.place) == machine)
                        .map(|m| (g, m))
                });
                let first = found.next()?;
                found.next().is_none().then_some(first)
            });
            match matched {
                Some((group, member)) => {
                    push_root(&mut roots, &member.project.project.directory);
                    (Some(group.key.clone()), None)
                }
                None => (None, None),
            }
        }
        None => (None, None),
    };
    Scope {
        machine,
        base,
        roots,
        project: file.project.clone(),
        project_key,
        open_file: Some(file.path.clone()),
        vibest_project,
        prefer_project_base: false,
        prefer_pull: false,
    }
}

/// Scope for the project's `notes.md` page.
pub fn scope_notes(store: &Store) -> Scope {
    let Some((group, data)) = store.group().zip(store.project()) else {
        return Scope {
            project_key: store.group().map(|g| g.key.clone()),
            ..Scope::default()
        };
    };
    let machine = machine_for(store, &data.member.place);
    let mut scope = project_scope(machine, None, None, Some((group, &data.member)), true, false);
    if scope.machine != Machine::Unavailable {
        push_root(&mut scope.roots, &data.directory);
    }
    scope
}

/// Scope for project-panel Markdown (pull requests).
pub fn scope_project(store: &Store, prefer_pull: bool) -> Scope {
    let Some((group, data)) = store.group().zip(store.project()) else {
        return Scope {
            project_key: store.group().map(|g| g.key.clone()),
            prefer_pull,
            ..Scope::default()
        };
    };
    let machine = machine_for(store, &data.member.place);
    project_scope(
        machine,
        Some(data.directory.clone()),
        Some(&data.directory),
        Some((group, &data.member)),
        false,
        prefer_pull,
    )
}

/// Scope for a workflow run's page, bound to the run's own environment and creator session rather than the focused pane.
pub fn scope_workflow(store: &Store, at: &WorkflowRef) -> Scope {
    let creator_key = RowId::session(&at.environment_id, &at.creator_session_id);
    let creator = store.session_at(&creator_key);
    let group = creator
        .and_then(|s| project_of(store.groups(), &at.environment_id, s.session.project_id.as_str()))
        .or_else(|| {
            store
                .groups()
                .iter()
                .find(|g| g.listed().any(|s| s.key() == creator_key))
        })
        .or_else(|| {
            store
                .group()
                .filter(|g| g.members.iter().any(|m| m.place.environment_id == at.environment_id))
        });
    let place = environment_place(&store.snapshot().state, &at.environment_id);
    let machine = machine_for(store, &place);
    let member = group.and_then(|g| {
        member_for(
            store,
            g,
            &at.environment_id,
            creator.map(|s| s.session.project_id.as_str()),
            &machine,
        )
    });
    let session_dir = creator.map(|s| s.session.directory.clone());
    let base = session_dir
        .clone()
        .or_else(|| member.map(|m| m.project.project.directory.clone()));
    let mut scope = project_scope(machine, base, session_dir.as_deref(), group.zip(member), false, true);
    scope.project_key = group.map(|g| g.key.clone());
    scope
}

/// Scope for Hub Markdown (Attention items, waiting agent details, and Automation prompts).
pub fn scope_hub(store: &Store, environment_id: &str, project_id: &str, session: Option<&Session>) -> Scope {
    let group = project_of(store.groups(), environment_id, project_id);
    let member = group.and_then(|group| {
        group
            .members
            .iter()
            .find(|m| m.place.environment_id == environment_id && m.project.id() == project_id)
    });
    let Some((group, member)) = group.zip(member) else {
        return Scope {
            project_key: group.map(|g| g.key.clone()),
            ..Scope::default()
        };
    };
    let machine = machine_for(store, &member.place);
    let session_dir = session
        .filter(|s| s.environment_id() == environment_id)
        .map(|s| s.session.directory.clone());
    let base = session_dir
        .clone()
        .or_else(|| Some(member.project.project.directory.clone()));
    project_scope(
        machine,
        base,
        session_dir.as_deref(),
        Some((group, member)),
        false,
        false,
    )
}

fn document_owner<'a>(
    store: &'a Store,
    machine: &Machine,
    path: &str,
) -> Option<(&'a str, &'a ProjectGroup, &'a ProjectMember)> {
    let mut candidates: Vec<(&'a str, &'a ProjectGroup, &'a ProjectMember)> = Vec::new();
    for group in store.groups() {
        for member in &group.members {
            if machine_for(store, &member.place) != *machine {
                continue;
            }
            let dir = member.project.project.directory.as_str();
            if !dir.is_empty() {
                candidates.push((dir, group, member));
            }
        }
        for session in group.listed() {
            let Some(member) = member_for(
                store,
                group,
                session.environment_id(),
                Some(session.session.project_id.as_str()),
                machine,
            ) else {
                continue;
            };
            let dir = session.session.directory.as_str();
            if !dir.is_empty() {
                candidates.push((dir, group, member));
            }
        }
    }
    let held = holding(candidates.iter().map(|(dir, _, _)| *dir), path)?;
    candidates.into_iter().find(|(dir, _, _)| *dir == held)
}

fn parent_dir(path: &str) -> Option<String> {
    let (dir, _) = path.rsplit_once('/')?;
    Some(if dir.is_empty() { "/".into() } else { dir.into() })
}

fn push_root(roots: &mut Vec<String>, dir: &str) {
    if !dir.is_empty() && !roots.iter().any(|existing| existing == dir) {
        roots.push(dir.to_owned());
    }
}
