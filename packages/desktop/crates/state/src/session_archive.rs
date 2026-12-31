//! Archiving a session: the question before it, what the service's typed answer means, and when an archived session
//! leaves the window's tabs.

use vibest_api::types::{
    SessionArchiveAnswer, SessionArchiveAnswerPane, SessionArchiveAnswerProcesses, SessionArchiveAnswerWorktree,
};

use crate::confirm_text::{confirm_title, name_list};
use crate::identity::RowId;
use crate::model::{Session, Watched, environment_down};
use crate::watch::List;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArchivePrompt {
    pub title: String,
    pub words: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArchiveNote {
    pub warning: bool,
    pub detail: Option<String>,
}

/// Whether the session runs in a worktree of its own rather than the project's folder.
pub fn has_own_worktree(session: &Session, project_directory: Option<&str>, has_repositories: bool) -> bool {
    let in_project_folder = project_directory
        .is_some_and(|dir| dir.trim_end_matches('/') == session.session.directory.trim_end_matches('/'));
    has_repositories && !in_project_folder
}

/// Whether the person opened a session in the folder this one works in: that folder is theirs and stays.
pub fn works_in_folder_of_person<'a>(session: &Session, mut sessions: impl Iterator<Item = &'a Session>) -> bool {
    sessions.any(|other| {
        other.environment_id() == session.environment_id()
            && other.session.directory == session.session.directory
            && !other.is_helper()
    })
}

/// The confirmation shown before archiving a session, describing only what vibest's archive operation actually does.
pub fn archive_prompt(
    session: &Session,
    removes_worktree: bool,
    has_repositories: bool,
    helpers: &[&Session],
) -> ArchivePrompt {
    let title = Some(session.session.title.as_str()).filter(|title| !title.is_empty());
    let title = confirm_title("Archive", title.unwrap_or("this session"));
    let first = match (session.is_live(), has_repositories) {
        (true, true) => "The agent ends for good and leaves the lists. Its messages and its branch are kept.",
        (true, false) => "The agent ends for good and leaves the lists. Its messages are kept.",
        (false, true) => "The session ends for good and leaves the lists. Its messages and its branch are kept.",
        (false, false) => "The session ends for good and leaves the lists. Its messages are kept.",
    };
    let folder = match removes_worktree {
        true => "Before removing its worktree, Vibest saves unsaved files in Git for 90 days.",
        false => "The project folder is left alone.",
    };
    let mut words = format!("{first} {folder}");
    if !helpers.is_empty() {
        let names: Vec<String> = helpers
            .iter()
            .map(|agent| match agent.session.title.as_str() {
                "" => agent.id().to_string(),
                name => name.to_string(),
            })
            .collect();
        let they = match names.len() {
            1 => "1 agent it started keeps running".to_string(),
            many => format!("{many} agents it started keep running"),
        };
        words.push_str(&format!("\n\n{they}: {}.", name_list(&names)));
    }
    ArchivePrompt { title, words }
}

/// Whether a refusal asks again: the session has waiting messages it has not taken, and the person has not agreed to
/// drop them yet.
pub fn archive_refused_asks(yes: bool, tag: &str) -> bool {
    !yes && tag == "SessionArchiveRefused"
}

/// The confirmation shown when archiving was refused because messages are waiting.
pub fn archive_refused_prompt(name: &str, message: &str) -> ArchivePrompt {
    let title = confirm_title("Archive", name);
    let intro = "Messages are waiting that it has not taken. Archiving drops them.";
    let words = match message.is_empty() {
        true => intro.into(),
        false => format!("{intro}\n\n{message}"),
    };
    ArchivePrompt { title, words }
}

/// What to show after archiving, decided only from the typed fields of `SessionArchiveAnswer`.
pub fn archive_note(answer: &SessionArchiveAnswer, own_worktree: bool) -> ArchiveNote {
    if answer.pane == SessionArchiveAnswerPane::Kept {
        return ArchiveNote {
            warning: true,
            detail: Some("Its terminal could not be closed.".into()),
        };
    }
    match answer.processes {
        SessionArchiveAnswerProcesses::Alive => {
            return ArchiveNote {
                warning: true,
                detail: Some("Its processes are still running.".into()),
            };
        }
        SessionArchiveAnswerProcesses::Unknown => {
            return ArchiveNote {
                warning: true,
                detail: Some("Its processes could not be confirmed stopped.".into()),
            };
        }
        SessionArchiveAnswerProcesses::Exited => {}
    }
    let kept = answer.worktree == SessionArchiveAnswerWorktree::Kept && own_worktree;
    let detail = kept.then(|| match answer.path.is_empty() {
        true => "Its worktree was kept.".into(),
        false => format!("Its worktree was kept: {}.", answer.path),
    });
    ArchiveNote { warning: false, detail }
}

/// Whether a session is known to be archived: its machine is online, both live and earlier lists have loaded, and the
/// session is in neither.
pub fn is_archived(state: &Watched, environment_id: &str, session_id: &str) -> bool {
    let loaded = |list| matches!(state.lists.get(&(environment_id.to_string(), list)), Some(Ok(())));
    if !loaded(List::Sessions) || !loaded(List::Earlier) || environment_down(state, environment_id).is_some() {
        return false;
    }
    !state.sessions.iter().any(|s| s.is(environment_id, session_id))
        && !state.earlier.contains_key(&RowId::session(environment_id, session_id))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use vibest_api::types::SessionInfo;

    use super::*;
    use crate::model::AgentStatus;
    use crate::watch::{apply_event, earlier_read, empty_state, read_ended, sessions_read, with_inventory};

    const ENV: &str = "00000000-0000-4000-8000-000000000001";
    const ID: &str = "ses_000000000016FixtureFixture";

    fn sample_session(id: &str, title: &str, directory: &str, state: &str, terminal: Value) -> Session {
        let info: SessionInfo = serde_json::from_value(json!({
            "environmentId": ENV,
            "sessionId": id,
            "projectId": "prj_00000000000bFixtureFixture",
            "parentSessionId": null,
            "title": title,
            "agent": "helper",
            "harness": "pi",
            "provider": null,
            "model": null,
            "runtime": "hc",
            "directory": directory,
            "terminal": terminal,
            "to": [],
            "task": null,
            "execution": null,
            "state": state,
            "createdAt": 1,
            "activeAt": 1,
        }))
        .unwrap();
        Session {
            session: info,
            limit: None,
            local: true,
            parent: None,
            address: None,
            status: AgentStatus::Idle,
            branch: String::new(),
            away: false,
            is_starting: false,
        }
    }

    fn live_terminal() -> Value {
        json!({ "runtime": "hc", "target": { "address": "t22" } })
    }

    fn answer(processes: &str, pane: &str, worktree: &str, path: &str) -> SessionArchiveAnswer {
        serde_json::from_value(json!({
            "sessionId": ID,
            "environmentId": ENV,
            "processes": processes,
            "pane": pane,
            "workspace": "none",
            "worktree": worktree,
            "path": path,
            "branches": [],
            "reasons": [],
        }))
        .unwrap()
    }

    #[test]
    fn prompt_describes_worktree_project_folder_plain_folder_ended_and_helpers() {
        let helper = sample_session(ID, "Reviewer", "/trees/reviewer", "running", live_terminal());
        assert!(has_own_worktree(&helper, Some("/work/cards"), true));
        let prompt = archive_prompt(&helper, true, true, &[]);
        assert_eq!(prompt.title, "Archive Reviewer?");
        assert_eq!(
            prompt.words,
            "The agent ends for good and leaves the lists. Its messages and its branch are kept. Before removing its worktree, Vibest saves unsaved files in Git for 90 days."
        );

        let root = sample_session(ID, "Main", "/work/cards/", "running", live_terminal());
        assert!(!has_own_worktree(&root, Some("/work/cards"), true));
        let child = sample_session(
            "ses_000000000017FixtureFixture",
            "Reviewer",
            "/trees/reviewer",
            "running",
            live_terminal(),
        );
        let prompt = archive_prompt(&root, false, true, &[&child]);
        assert!(prompt.words.contains("The project folder is left alone."));
        assert!(
            prompt
                .words
                .ends_with("\n\n1 agent it started keeps running: Reviewer.")
        );

        let plain = sample_session(ID, "", "/work/notes", "running", live_terminal());
        assert!(!has_own_worktree(&plain, Some("/work/notes"), false));
        let prompt = archive_prompt(&plain, false, false, &[]);
        assert_eq!(prompt.title, "Archive this session?");
        assert_eq!(
            prompt.words,
            "The agent ends for good and leaves the lists. Its messages are kept. The project folder is left alone."
        );

        let ended = sample_session(ID, "Old", "/trees/old", "stopped", Value::Null);
        let prompt = archive_prompt(&ended, true, true, &[]);
        assert!(
            prompt
                .words
                .starts_with("The session ends for good and leaves the lists. Its messages and its branch are kept.")
        );
        let prompt = archive_prompt(&ended, false, false, &[]);
        assert!(
            prompt
                .words
                .starts_with("The session ends for good and leaves the lists. Its messages are kept.")
        );
    }

    #[test]
    fn a_folder_the_person_opened_a_session_in_is_theirs_for_every_session_there() {
        let by_person = sample_session(ID, "Main", "/work/cards-checkout", "running", live_terminal());
        let agent_in = |directory: &str| {
            let id = "ses_000000000017FixtureFixture";
            let mut agent = sample_session(id, "Reviewer", directory, "running", live_terminal());
            agent.parent = Some(ID.into());
            agent
        };
        let (beside, own) = (agent_in("/work/cards-checkout"), agent_in("/trees/reviewer"));
        let all = [by_person.clone(), beside.clone(), own.clone()];
        assert!(works_in_folder_of_person(&by_person, all.iter()));
        assert!(works_in_folder_of_person(&beside, all.iter()));
        assert!(!works_in_folder_of_person(&own, all.iter()));
    }

    #[test]
    fn archive_note_uses_typed_fields_only() {
        let none = ArchiveNote {
            warning: false,
            detail: None,
        };
        assert_eq!(
            archive_note(&answer("exited", "closed", "removed", "/work/tree"), true),
            none
        );
        assert_eq!(
            archive_note(&answer("exited", "none", "gone", "/work/tree"), true),
            none
        );
        assert_eq!(
            archive_note(&answer("exited", "closed", "kept", "/work/cards"), false),
            none
        );
        assert_eq!(
            archive_note(&answer("exited", "closed", "kept", "/work/tree"), true),
            ArchiveNote {
                warning: false,
                detail: Some("Its worktree was kept: /work/tree.".into()),
            }
        );
        assert_eq!(
            archive_note(&answer("alive", "closed", "kept", "/work/tree"), true),
            ArchiveNote {
                warning: true,
                detail: Some("Its processes are still running.".into()),
            }
        );
        assert_eq!(
            archive_note(&answer("unknown", "closed", "kept", "/work/tree"), true),
            ArchiveNote {
                warning: true,
                detail: Some("Its processes could not be confirmed stopped.".into()),
            }
        );
        assert_eq!(
            archive_note(&answer("exited", "kept", "kept", "/work/tree"), true),
            ArchiveNote {
                warning: true,
                detail: Some("Its terminal could not be closed.".into()),
            }
        );
    }

    #[test]
    fn refusal_asks_again_with_service_message_unchanged() {
        assert!(archive_refused_asks(false, "SessionArchiveRefused"));
        assert!(!archive_refused_asks(true, "SessionArchiveRefused"));
        assert!(!archive_refused_asks(false, "SessionBusy"));

        let prompt = archive_refused_prompt("Helper B", "service text");
        assert_eq!(prompt.title, "Archive Helper B?");
        assert_eq!(
            prompt.words,
            "Messages are waiting that it has not taken. Archiving drops them.\n\nservice text"
        );
    }

    #[test]
    fn archived_detection_requires_both_lists_and_distinguishes_stopped_from_archived() {
        let mut state = empty_state("");
        with_inventory(&mut state, ENV, &[]);
        let live = sample_session(ID, "Helper B", "/work", "running", live_terminal()).session;
        let stopped = sample_session(
            "ses_000000000015FixtureFixture",
            "Helper A",
            "/work",
            "stopped",
            Value::Null,
        )
        .session;
        sessions_read(&mut state, ENV, std::slice::from_ref(&live));
        read_ended(&mut state, ENV, List::Sessions, Ok(()));
        assert!(!is_archived(&state, ENV, "ses_000000000099FixtureFixture"));

        earlier_read(&mut state, ENV, &[live.clone(), stopped.clone()]);
        read_ended(&mut state, ENV, List::Earlier, Ok(()));
        assert!(!is_archived(&state, ENV, ID));
        assert!(!is_archived(&state, ENV, "ses_000000000015FixtureFixture"));
        assert!(is_archived(&state, ENV, "ses_000000000099FixtureFixture"));

        let removed = serde_json::from_value(json!({
            "type": "session.removed",
            "eventId": "evt_000000000002FixtureFixture",
            "createdAt": 2,
            "environmentId": ENV,
            "data": { "sessionId": ID, "projectId": "prj_00000000000bFixtureFixture" }
        }))
        .unwrap();
        assert!(apply_event(&mut state, &removed, 2));
        assert!(is_archived(&state, ENV, ID));
        assert!(!is_archived(&state, ENV, "ses_000000000015FixtureFixture"));
        assert_eq!(RowId::session(ENV, ID).session_ids(), Some((ENV, ID)));
        assert_eq!(RowId::terminal(ENV, "t22").session_ids(), None);
    }
}
