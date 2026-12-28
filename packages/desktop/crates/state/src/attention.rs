//! attention.ts: the questions of every project, and what opening one shows.

use crate::focus::Attention;
use crate::groups::{ProjectGroup, main_session};
use crate::model::{IssueUpdate, Session};
use crate::project_page::SessionOrStart;

pub fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn project_of<'g>(
    groups: impl IntoIterator<Item = &'g ProjectGroup>,
    environment_id: &str,
    project_id: &str,
) -> Option<&'g ProjectGroup> {
    groups.into_iter().find(|group| {
        group
            .members
            .iter()
            .any(|member| member.place.environment_id == environment_id && member.project.id() == project_id)
    })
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

/// The newest known state of the question's issue.
pub fn issue_update<'a>(updates: &'a [IssueUpdate], ask: &Attention) -> Option<&'a IssueUpdate> {
    updates.iter().find(|update| {
        update.environment_id == ask.environment_id && Some(&update.issue.issue_id) == ask.info.issue_id.as_ref()
    })
}
