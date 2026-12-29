//! Scope constructors that determine where Markdown relative pictures, links, and backtick file paths resolve for each
//! desktop surface.

use vibest_state::attention::project_of;
use vibest_state::file_meta::TreeRoot;
use vibest_state::identity::RowId;
use vibest_state::markdown_files::{Machine, Scope};
use vibest_state::model::{EnvironmentPlace, Session, environment_place, is_disconnected};
use vibest_state::panel_tabs::{PanelFile, WorkflowRef};
use vibest_state::worktrees::out_of_reach;

use crate::store::Store;

fn machine_for(store: &Store, place: &EnvironmentPlace) -> Machine {
    if out_of_reach(place) || is_disconnected(&store.snapshot().state, &place.environment_id) {
        return Machine::Unavailable;
    }
    Machine::from_hc(place.machine.clone())
}

/// Scope for a session's conversation, plan, or tool step.
pub fn scope_session(store: &Store, pane: &RowId) -> Scope {
    let group = store
        .groups()
        .iter()
        .find(|group| group.sessions.iter().any(|each| each.key() == *pane));
    let project_key = group.map(|group| group.key.clone());
    let place = environment_place(&store.snapshot().state, pane.environment_id());
    let machine = machine_for(store, &place);
    if machine == Machine::Unavailable {
        return Scope {
            project_key,
            ..Scope::default()
        };
    }
    let session = store.session_at(pane);
    let folder = store
        .folder_of(pane)
        .map(|(dir, _)| dir)
        .or_else(|| session.map(|s| s.session.directory.to_string()));
    let mut roots = Vec::new();
    if let Some(dir) = &folder {
        push_root(&mut roots, dir);
    }
    let member = group.and_then(|group| {
        let project_id = session.map(|s| s.session.project_id.as_str());
        group.members.iter().find(|m| {
            m.place.environment_id == pane.environment_id() && project_id.is_none_or(|id| m.project.id() == id)
        })
    });
    let mut vibest_project = None;
    if let Some((group, member)) = group.zip(member)
        && machine_for(store, &member.place) == machine
    {
        push_root(&mut roots, &member.project.project.directory);
        vibest_project = Some((
            member.place.environment_id.clone(),
            member.project.id().into(),
            group.label.clone(),
        ));
    }
    Scope {
        machine,
        base: folder,
        roots,
        project: None,
        project_key,
        open_file: None,
        vibest_project,
        prefer_project_base: false,
        prefer_pull: false,
    }
}

/// Scope for a Markdown file open in the Files preview.
pub fn scope_document(store: &Store, file: &PanelFile, tree_root: Option<&TreeRoot>) -> Scope {
    let base = parent_dir(&file.path);
    let project_key = store.group().map(|group| group.key.clone());
    if store.is_away(file.on.as_deref()) {
        return Scope {
            machine: Machine::Unavailable,
            base,
            project_key,
            open_file: Some(file.path.clone()),
            ..Scope::default()
        };
    }
    let on = file.on.clone();
    let machine = Machine::from_hc(on.clone());
    let mut roots = Vec::new();
    if let Some(project) = &file.project {
        push_root(&mut roots, &project.directory);
    }
    if let Some(cwd) = tree_root
        .filter(|root| root.on == on)
        .and_then(|root| root.cwd.as_deref())
    {
        push_root(&mut roots, cwd);
    }
    if let Some(place) = store.work_place().filter(|place| place.on == on) {
        push_root(&mut roots, &place.wanted);
        for owner in &place.owners {
            push_root(&mut roots, &owner.directory);
        }
    }
    let mut vibest_project = None;
    if let Some(data) = store.project()
        && machine_for(store, &data.member.place) == machine
    {
        push_root(&mut roots, &data.directory);
        push_root(&mut roots, &data.member.project.project.directory);
        if file.project.is_none()
            && let Some(group) = store.group()
        {
            vibest_project = Some((
                data.member.place.environment_id.clone(),
                data.member.project.id().into(),
                group.label.clone(),
            ));
        }
    }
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
    let project_key = store.group().map(|group| group.key.clone());
    let Some(data) = store.project() else {
        return Scope {
            project_key,
            ..Scope::default()
        };
    };
    let place = &data.member.place;
    let machine = machine_for(store, place);
    if machine == Machine::Unavailable {
        return Scope {
            project_key,
            ..Scope::default()
        };
    }
    let mut roots = Vec::new();
    push_root(&mut roots, &data.member.project.project.directory);
    push_root(&mut roots, &data.directory);
    let label = store.group().map(|group| group.label.clone()).unwrap_or_default();
    Scope {
        machine,
        base: None,
        roots,
        project: None,
        project_key,
        open_file: None,
        vibest_project: Some((place.environment_id.clone(), data.member.project.id().into(), label)),
        prefer_project_base: true,
        prefer_pull: false,
    }
}

/// Scope for project-panel Markdown (pull requests).
pub fn scope_project(store: &Store, prefer_pull: bool) -> Scope {
    let project_key = store.group().map(|group| group.key.clone());
    let Some(data) = store.project() else {
        return Scope {
            project_key,
            prefer_pull,
            ..Scope::default()
        };
    };
    let place = &data.member.place;
    let machine = machine_for(store, place);
    if machine == Machine::Unavailable {
        return Scope {
            project_key,
            prefer_pull,
            ..Scope::default()
        };
    }
    let mut roots = Vec::new();
    push_root(&mut roots, &data.directory);
    push_root(&mut roots, &data.member.project.project.directory);
    let label = store.group().map(|group| group.label.clone()).unwrap_or_default();
    Scope {
        machine,
        base: Some(data.directory.clone()),
        roots,
        project: None,
        project_key,
        open_file: None,
        vibest_project: Some((place.environment_id.clone(), data.member.project.id().into(), label)),
        prefer_project_base: false,
        prefer_pull,
    }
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
                .find(|g| g.sessions.iter().any(|s| s.key() == creator_key))
        })
        .or_else(|| {
            store
                .group()
                .filter(|g| g.members.iter().any(|m| m.place.environment_id == at.environment_id))
        });
    let project_key = group.map(|g| g.key.clone());
    let place = environment_place(&store.snapshot().state, &at.environment_id);
    let machine = machine_for(store, &place);
    if machine == Machine::Unavailable {
        return Scope {
            project_key,
            prefer_pull: true,
            ..Scope::default()
        };
    }
    let member = group.and_then(|g| {
        let project_id = creator.map(|s| s.session.project_id.as_str());
        g.members
            .iter()
            .find(|m| m.place.environment_id == at.environment_id && project_id.is_none_or(|id| m.project.id() == id))
    });
    let session_dir = store
        .folder_of(&creator_key)
        .map(|(dir, _)| dir)
        .or_else(|| creator.map(|s| s.session.directory.to_string()));
    let mut roots = Vec::new();
    if let Some(dir) = &session_dir {
        push_root(&mut roots, dir);
    }
    let mut vibest_project = None;
    if let Some((group, member)) = group.zip(member) {
        push_root(&mut roots, &member.project.project.directory);
        vibest_project = Some((
            at.environment_id.clone(),
            member.project.id().into(),
            group.label.clone(),
        ));
    }
    let base = session_dir.or_else(|| member.map(|m| m.project.project.directory.clone()));
    Scope {
        machine,
        base,
        roots,
        project: None,
        project_key,
        open_file: None,
        vibest_project,
        prefer_project_base: false,
        prefer_pull: true,
    }
}

/// Scope for Hub Markdown (Attention items, waiting agent details, and Automation prompts).
pub fn scope_hub(store: &Store, environment_id: &str, project_id: &str, session: Option<&Session>) -> Scope {
    let group = project_of(store.groups(), environment_id, project_id);
    let project_key = group.map(|group| group.key.clone());
    let member = group.and_then(|group| {
        group
            .members
            .iter()
            .find(|m| m.place.environment_id == environment_id && m.project.id() == project_id)
    });
    let Some((group, member)) = group.zip(member) else {
        return Scope {
            project_key,
            ..Scope::default()
        };
    };
    let machine = machine_for(store, &member.place);
    if machine == Machine::Unavailable {
        return Scope {
            project_key,
            ..Scope::default()
        };
    }
    let session_dir = session
        .filter(|s| s.environment_id() == environment_id)
        .map(|s| s.session.directory.to_string());
    let mut roots = Vec::new();
    if let Some(dir) = &session_dir {
        push_root(&mut roots, dir);
    }
    push_root(&mut roots, &member.project.project.directory);
    Scope {
        machine,
        base: session_dir.or_else(|| Some(member.project.project.directory.clone())),
        roots,
        project: None,
        project_key,
        open_file: None,
        vibest_project: Some((environment_id.to_owned(), project_id.to_owned(), group.label.clone())),
        prefer_project_base: false,
        prefer_pull: false,
    }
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
