//! attention.ts: the questions of every project, and what opening one shows.

use crate::focus::Attention;
use crate::groups::{ProjectGroup, main_session};
use crate::model::{IssueUpdate, Session, SessionReply};
use crate::project_page::SessionOrStart;

pub fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn project_of<'g>(groups: &'g [ProjectGroup], environment_id: &str, project_id: &str) -> Option<&'g ProjectGroup> {
    groups.iter().find(|group| {
        group
            .members
            .iter()
            .any(|member| member.place.environment_id == environment_id && member.project.id() == project_id)
    })
}

/// The items of one project; without a group the project is not known here.
#[derive(Clone, Debug, PartialEq)]
pub struct ProjectSection<'g, T> {
    pub key: String,
    pub group: Option<&'g ProjectGroup>,
    pub items: Vec<T>,
}

/// The items under their projects, on whatever machine they are. `place` gives the environment and project id.
pub fn group_by_project<'g, T>(
    items: impl IntoIterator<Item = T>,
    groups: &'g [ProjectGroup],
    place: impl Fn(&T) -> (&str, &str),
) -> Vec<ProjectSection<'g, T>> {
    let mut sections: Vec<ProjectSection<'g, T>> = vec![];
    for item in items {
        let (environment_id, project_id) = place(&item);
        let group = project_of(groups, environment_id, project_id);
        let key = group.map_or_else(|| format!("{environment_id}:{project_id}"), |group| group.key.clone());
        match sections.iter_mut().find(|section| section.key == key) {
            Some(section) => section.items.push(item),
            None => sections.push(ProjectSection {
                key,
                group,
                items: vec![item],
            }),
        }
    }
    sections
}

/// What opening a question or an automation shows: its session, or without one the main session on its machine.
pub fn attention_target<'a>(
    group: &'a ProjectGroup,
    environment_id: &'a str,
    project_id: &str,
    session_id: Option<&str>,
) -> SessionOrStart<'a> {
    let here = |s: &&Session| {
        s.environment_id() == environment_id && s.session.project_id.as_str() == project_id && s.address.is_some()
    };
    SessionOrStart {
        session: match session_id {
            None => main_session(group.tops.iter().filter(here)),
            Some(session_id) => group.sessions.iter().filter(here).find(|s| s.id() == session_id),
        },
        environment_id,
        fresh: true,
    }
}

/// The selected question while it is there, else the first.
pub fn chosen_attention<'a>(keys: &'a [String], selected: Option<&str>) -> Option<&'a str> {
    keys.iter()
        .find(|key| Some(key.as_str()) == selected)
        .or(keys.first())
        .map(String::as_str)
}

/// The newest answer of the session.
pub fn last_reply_id<'a>(replies: &'a [SessionReply], environment_id: &str, session_id: &str) -> Option<&'a str> {
    replies
        .iter()
        .rfind(|each| each.environment_id == environment_id && each.session_id == session_id)
        .map(|each| each.reply.id.as_str())
}

/// The newest known state of the question's issue.
pub fn issue_update<'a>(updates: &'a [IssueUpdate], ask: &Attention) -> Option<&'a IssueUpdate> {
    updates.iter().find(|update| {
        update.environment_id == ask.environment_id && Some(&update.issue.issue_id) == ask.info.issue_id.as_ref()
    })
}
