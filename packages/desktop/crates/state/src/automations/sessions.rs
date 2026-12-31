use vibest_api::types::{AutomationActor, AutomationInfo, AutomationTarget, SessionInfo, SessionState};

use crate::attention::attention_target;
use crate::groups::ProjectGroup;
use crate::model::{Session, Watched, environment_down};
use crate::watch::List;

use super::{ANOTHER_AGENT, ARCHIVED_AGENT};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrefixMatch<'a, T> {
    One(&'a T),
    None,
    Ambiguous,
}

/// Matches a full session id or unique prefix among `sessions` on `environment_id`.
pub fn match_session<'a>(
    sessions: impl IntoIterator<Item = &'a Session>,
    environment_id: &str,
    selector: &str,
) -> PrefixMatch<'a, Session> {
    let mut matched: Option<&'a Session> = None;
    let mut ambiguous = false;
    for session in sessions {
        if session.environment_id() != environment_id {
            continue;
        }
        if session.id() == selector {
            return PrefixMatch::One(session);
        }
        if !session.id().starts_with(selector) {
            continue;
        }
        match matched {
            None => matched = Some(session),
            Some(first) if first.id() != session.id() => ambiguous = true,
            Some(_) => {}
        }
    }
    if ambiguous {
        PrefixMatch::Ambiguous
    } else {
        matched.map_or(PrefixMatch::None, PrefixMatch::One)
    }
}

/// What the client knows about a session an automation names.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ResolvedSession {
    pub id: Option<String>,
    pub name: Option<String>,
    pub is_archived: bool,
}

impl ResolvedSession {
    pub fn label(&self) -> &str {
        self.name.as_deref().unwrap_or(if self.is_archived {
            ARCHIVED_AGENT
        } else {
            ANOTHER_AGENT
        })
    }
}

fn title_for(title: &str, session_id: &str) -> String {
    match title == session_id {
        true => "Untitled session".into(),
        false => title.into(),
    }
}

fn session_title(session: &Session) -> String {
    title_for(&session.session.title, session.id())
}

fn lists_known_complete(state: &Watched, environment_id: &str) -> bool {
    let loaded = |list| matches!(state.lists.get(&(environment_id.to_string(), list)), Some(Ok(())));
    loaded(List::Sessions) && loaded(List::Earlier) && environment_down(state, environment_id).is_none()
}

pub fn resolved_session(session: &SessionInfo) -> ResolvedSession {
    ResolvedSession {
        id: Some(session.session_id.to_string()),
        name: Some(title_for(&session.title, session.session_id.as_str())),
        is_archived: session.state == SessionState::Archived,
    }
}

/// Resolves a session id or unique prefix across all live and earlier sessions on `environment_id`.
pub fn resolve_session(state: &Watched, environment_id: &str, selector: &str) -> ResolvedSession {
    let all = state.sessions.iter().chain(state.earlier.values().map(AsRef::as_ref));
    match match_session(all, environment_id, selector) {
        PrefixMatch::One(session) => resolved_session(&session.session),
        PrefixMatch::Ambiguous => ResolvedSession::default(),
        PrefixMatch::None => ResolvedSession {
            id: None,
            name: None,
            is_archived: lists_known_complete(state, environment_id),
        },
    }
}

/// The session id this automation sends to: its send target when set, otherwise its creator.
pub fn automation_target_id(automation: &AutomationInfo) -> Option<&str> {
    match (&automation.target, &automation.actor) {
        (Some(AutomationTarget::Send(send)), _) => Some(send.session_id.as_str()),
        (_, AutomationActor::Session(actor)) => Some(actor.session_id.as_str()),
        _ => None,
    }
}

/// The creator, send recipient, and effective target session of an automation, resolved once.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AutomationSessions {
    pub creator: Option<ResolvedSession>,
    pub recipient: Option<ResolvedSession>,
}

impl AutomationSessions {
    /// The session this automation depends on: its send target when set, otherwise its creator.
    pub fn target(&self) -> Option<&ResolvedSession> {
        self.recipient.as_ref().or(self.creator.as_ref())
    }

    pub fn target_archived(&self) -> bool {
        self.target().is_some_and(|resolved| resolved.is_archived)
    }

    pub fn open<'a>(
        &self,
        automation: &AutomationInfo,
        environment_id: &'a str,
        group: Option<&'a ProjectGroup>,
    ) -> Option<&'a Session> {
        let session_id = self.target()?.id.as_deref()?;
        attention_target(group?, environment_id, &automation.project_id, Some(session_id)).session
    }
}

pub fn resolve_automation_sessions(
    automation: &AutomationInfo,
    mut resolve: impl FnMut(&str) -> ResolvedSession,
) -> AutomationSessions {
    let creator_id = match &automation.actor {
        AutomationActor::Session(actor) => Some(actor.session_id.as_str()),
        _ => None,
    };
    let creator = creator_id.map(&mut resolve);
    let recipient = match &automation.target {
        Some(AutomationTarget::Send(send)) if creator_id == Some(send.session_id.as_str()) => creator.clone(),
        Some(AutomationTarget::Send(send)) => Some(resolve(send.session_id.as_str())),
        _ => None,
    };
    AutomationSessions { creator, recipient }
}

/// The session that created an automation.
#[derive(Clone, Debug, PartialEq)]
pub struct Creator<'a> {
    pub name: String,
    /// None when it cannot be opened.
    pub opens: Option<&'a Session>,
}

/// None for an automation that a person created.
pub fn creator_of<'a>(
    automation: &AutomationInfo,
    environment_id: &'a str,
    group: Option<&'a ProjectGroup>,
    resolved: Option<&ResolvedSession>,
) -> Option<Creator<'a>> {
    let AutomationActor::Session(actor) = &automation.actor else {
        return None;
    };
    let session_id = actor.session_id.as_str();
    let live = group.filter(|_| resolved.is_none()).and_then(|group| {
        match match_session(group.listed(), environment_id, session_id) {
            PrefixMatch::One(known) => Some(known),
            _ => None,
        }
    });
    let known = resolved
        .and_then(|r| r.name.clone())
        .or_else(|| live.map(session_title))
        .or_else(|| {
            actor
                .title
                .as_deref()
                .filter(|title| !title.is_empty() && *title != session_id)
                .map(str::to_owned)
        });
    let is_archived = resolved.is_some_and(|r| r.is_archived);
    let open_id = resolved
        .and_then(|r| r.id.as_deref())
        .or_else(|| live.map(Session::id))
        .unwrap_or(session_id);
    Some(Creator {
        name: known.unwrap_or_else(|| if is_archived { ARCHIVED_AGENT } else { ANOTHER_AGENT }.into()),
        opens: group
            .and_then(|group| attention_target(group, environment_id, &automation.project_id, Some(open_id)).session),
    })
}
