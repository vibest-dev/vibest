//! project-page.ts: the start page of a project, and when a project shows it.

use serde::Deserialize;
use vibest_api::types::SessionRef;

use crate::groups::{ProjectGroup, main_session};
use crate::identity::ProjectKey;
use crate::model::Session;

/// A machine a session can start on.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartPlace {
    pub environment_id: String,
    pub project_id: String,
}

/// The open start page.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct StartRequest {
    /// The project.
    pub key: ProjectKey,
    /// New session opened it, so it stays while other sessions exist.
    pub fresh: bool,
    /// The session it started.
    pub launched: Option<SessionRef>,
}

/// What a project opens: a session, or its start page on a machine.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SessionOrStart<'a> {
    pub session: Option<&'a Session>,
    pub environment_id: &'a str,
    pub fresh: bool,
}

/// The session the start page gives way to.
pub fn followed_top<'a>(group: &'a ProjectGroup, start: Option<&StartRequest>) -> Option<&'a Session> {
    let start = start.filter(|start| start.key == group.key)?;
    match &start.launched {
        Some(launched) => group
            .tops
            .iter()
            .find(|s| s.is(&launched.environment_id, &launched.session_id)),
        None if start.fresh => None,
        None => main_session(&group.tops),
    }
}
