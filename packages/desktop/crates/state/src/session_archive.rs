//! Archiving a session: the question before it, what the service's answer and refusals mean in plain words, and when
//! an archived session leaves the window's tabs.

use vibest_api::types::{SessionArchiveAnswer, SessionArchiveAnswerPane, SessionArchiveAnswerProcesses};

use crate::confirm_text::{confirm_title, name_list};
use crate::model::{Session, Watched, environment_down, session_key};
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

/// The confirmation shown before archiving a session, describing only what vibest's archive operation actually does.
pub fn archive_prompt(
    session: &Session,
    project_directory: Option<&str>,
    has_repositories: bool,
    helpers: &[&Session],
) -> ArchivePrompt {
    let title = Some(session.session.title.as_str()).filter(|title| !title.is_empty());
    let title = confirm_title("Archive", title.unwrap_or("this session"));
    let first = match (session.is_live(), has_repositories) {
        (true, true) => {
            "The agent ends for good and leaves the lists. Its messages stay readable and its branch is kept."
        }
        (true, false) => "The agent ends for good and leaves the lists. Its messages stay readable.",
        (false, true) => {
            "The session ends for good and leaves the lists. Its messages stay readable and its branch is kept."
        }
        (false, false) => "The session ends for good and leaves the lists. Its messages stay readable.",
    };
    let in_project_folder = project_directory
        .is_some_and(|dir| dir.trim_end_matches('/') == session.session.directory.trim_end_matches('/'));
    let folder = if has_repositories && !in_project_folder {
        "Its worktree is removed when nothing in it is unsaved, and kept otherwise."
    } else {
        "The project folder is left alone."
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

/// Plain words for a `SessionArchiveRefused` answer, without the raw session ID or CLI flags.
pub fn waiting_messages_words(session_id: &str, message: &str) -> String {
    let (head, rest) = message
        .split_once("\n\n")
        .map_or((message, None), |(head, rest)| (head, Some(rest)));
    let head = strip_session_prefix(session_id, head);
    let head = head
        .replace(
            "1 queued message it has not taken; archiving drops them:",
            "1 waiting message it has not taken. Archiving drops it without telling its sender:",
        )
        .replace(
            "queued messages it has not taken; archiving drops them:",
            "waiting messages it has not taken. Archiving drops them without telling their senders:",
        );
    let body = match rest {
        Some(rest) => format!("{head}\n\n{rest}"),
        None => head,
    };
    if body.to_lowercase().contains("drop") {
        body
    } else {
        format!("{body}\n\nArchiving drops them without telling their senders.")
    }
}

/// Plain words for a non-refusal error returned by `session.archive`.
pub fn archive_error_message(session_id: &str, message: &str) -> String {
    strip_session_prefix(session_id, message)
}

/// Summarizes anything notable in the service's archive answer, skipping routine notes for root folders or normal
/// interrupts.
pub fn archive_note(
    session_id: &str,
    answer: &SessionArchiveAnswer,
    name_of: impl Fn(&str) -> Option<String>,
) -> ArchiveNote {
    let warning =
        answer.processes != SessionArchiveAnswerProcesses::Exited || answer.pane == SessionArchiveAnswerPane::Kept;
    let mut notes: Vec<String> = answer
        .reasons
        .iter()
        .filter(|reason| !is_routine_reason(reason))
        .map(|reason| humanize_reason(session_id, reason, &name_of))
        .collect();
    if notes.is_empty() && warning {
        let fallback = if answer.pane == SessionArchiveAnswerPane::Kept {
            "Its terminal could not be closed."
        } else if answer.processes == SessionArchiveAnswerProcesses::Alive {
            "Its processes are still running."
        } else {
            "Its processes could not be confirmed stopped."
        };
        notes.push(fallback.into());
    }
    ArchiveNote {
        warning,
        detail: (!notes.is_empty()).then(|| notes.join("\n")),
    }
}

/// Whether a session is known to be archived: its machine is online, both live and earlier lists have loaded, and the
/// session is in neither.
pub fn is_archived(state: &Watched, environment_id: &str, session_id: &str) -> bool {
    let loaded = |list| matches!(state.lists.get(&(environment_id.to_string(), list)), Some(Ok(())));
    if !loaded(List::Sessions) || !loaded(List::Earlier) || environment_down(state, environment_id).is_some() {
        return false;
    }
    !state.sessions.iter().any(|s| s.is(environment_id, session_id))
        && !state.earlier.contains_key(&session_key(environment_id, session_id))
}

/// The environment id and session id of a session pane key; None for a plain terminal pane.
pub fn session_of_pane(pane: &str) -> Option<(&str, &str)> {
    pane.strip_prefix("session:")?.split_once(':')
}

fn strip_session_prefix(session_id: &str, text: &str) -> String {
    match text.strip_prefix(session_id).and_then(|rest| rest.strip_prefix(' ')) {
        Some(rest) => format!("It {rest}"),
        None => text.to_string(),
    }
}

fn is_routine_reason(reason: &str) -> bool {
    reason == "it was working: interrupted, then its terminal closed"
        || reason == "worktree kept as asked (--keep-worktree)"
        || reason.ends_with("is the project's own directory; nothing to remove")
        || reason.ends_with("was already gone")
        || reason.ends_with("is not a worktree of its repository; left alone")
        || (reason.contains(" is not under ") && reason.ends_with("; left alone"))
        || reason.ends_with("records no directory; nothing was deleted")
}

fn humanize_reason(session_id: &str, reason: &str, name_of: &impl Fn(&str) -> Option<String>) -> String {
    if let Some(rest) = reason.strip_prefix("worktree kept: session ")
        && let Some(ids) = rest.strip_suffix(" still works in it")
    {
        let names: Vec<String> = ids
            .split(", ")
            .map(|id| name_of(id).unwrap_or_else(|| id.to_string()))
            .collect();
        let verb = if names.len() == 1 { "works" } else { "work" };
        return format!("Worktree kept: {} still {verb} in it.", name_list(&names));
    }
    let cleaned = strip_session_prefix(session_id, reason).replace(&format!(" of {session_id}"), "");
    let mut sentence = capitalize(&cleaned);
    if !sentence.ends_with(['.', '!', '?']) {
        sentence.push('.');
    }
    sentence
}

fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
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
        }
    }

    fn live_terminal() -> Value {
        json!({ "runtime": "hc", "target": { "address": "t22" } })
    }

    fn answer(processes: &str, pane: &str, worktree: &str, reasons: &[&str]) -> SessionArchiveAnswer {
        serde_json::from_value(json!({
            "sessionId": ID,
            "environmentId": ENV,
            "processes": processes,
            "pane": pane,
            "workspace": "none",
            "worktree": worktree,
            "path": "/work/tree",
            "branches": [],
            "reasons": reasons,
        }))
        .unwrap()
    }

    #[test]
    fn prompt_describes_worktree_project_folder_plain_folder_ended_and_helpers() {
        let helper = sample_session(ID, "Reviewer", "/trees/reviewer", "running", live_terminal());
        let prompt = archive_prompt(&helper, Some("/work/cards"), true, &[]);
        assert_eq!(prompt.title, "Archive Reviewer?");
        assert_eq!(
            prompt.words,
            "The agent ends for good and leaves the lists. Its messages stay readable and its branch is kept. Its worktree is removed when nothing in it is unsaved, and kept otherwise."
        );

        let root = sample_session(ID, "Main", "/work/cards/", "running", live_terminal());
        let child = sample_session(
            "ses_000000000017FixtureFixture",
            "Reviewer",
            "/trees/reviewer",
            "running",
            live_terminal(),
        );
        let prompt = archive_prompt(&root, Some("/work/cards"), true, &[&child]);
        assert_eq!(prompt.title, "Archive Main?");
        assert!(prompt.words.contains("The project folder is left alone."));
        assert!(
            prompt
                .words
                .ends_with("\n\n1 agent it started keeps running: Reviewer.")
        );

        let plain = sample_session(ID, "", "/work/notes", "running", live_terminal());
        let prompt = archive_prompt(&plain, Some("/work/notes"), false, &[]);
        assert_eq!(prompt.title, "Archive this session?");
        assert_eq!(
            prompt.words,
            "The agent ends for good and leaves the lists. Its messages stay readable. The project folder is left alone."
        );

        let ended = sample_session(ID, "Old", "/trees/old", "stopped", Value::Null);
        let prompt = archive_prompt(&ended, Some("/work/cards"), true, &[]);
        assert!(prompt.words.starts_with("The session ends for good"));
        assert!(
            prompt
                .words
                .contains("Its worktree is removed when nothing in it is unsaved")
        );
    }

    #[test]
    fn refusal_with_waiting_messages_asks_in_plain_words() {
        assert!(archive_refused_asks(false, "SessionArchiveRefused"));
        assert!(!archive_refused_asks(true, "SessionArchiveRefused"));
        assert!(!archive_refused_asks(false, "SessionBusy"));

        let singular = format!(
            "{ID} has 1 queued message it has not taken; archiving drops them:\n\nMessage from User\nCheck tests"
        );
        assert_eq!(
            waiting_messages_words(ID, &singular),
            "It has 1 waiting message it has not taken. Archiving drops it without telling its sender:\n\nMessage from User\nCheck tests"
        );

        let plural = format!(
            "{ID} has 2 queued messages it has not taken; archiving drops them:\n\nMessage from User\nOne\n\nMessage from User\nTwo"
        );
        assert!(waiting_messages_words(ID, &plural).starts_with(
            "It has 2 waiting messages it has not taken. Archiving drops them without telling their senders:"
        ));

        assert_eq!(
            waiting_messages_words(ID, "Still waiting on input"),
            "Still waiting on input\n\nArchiving drops them without telling their senders."
        );
    }

    #[test]
    fn outcome_notes_skip_routine_reasons_and_humanize_kept_worktrees_and_warnings() {
        let clean = answer("exited", "closed", "removed", &[]);
        assert_eq!(
            archive_note(ID, &clean, |_| None),
            ArchiveNote {
                warning: false,
                detail: None,
            }
        );

        let root = answer(
            "exited",
            "closed",
            "kept",
            &[
                "it was working: interrupted, then its terminal closed",
                "/work/cards is the project's own directory; nothing to remove",
            ],
        );
        assert_eq!(
            archive_note(ID, &root, |_| None),
            ArchiveNote {
                warning: false,
                detail: None,
            }
        );

        let dirty = answer("exited", "closed", "kept", &["worktree kept: uncommitted changes"]);
        assert_eq!(
            archive_note(ID, &dirty, |_| None),
            ArchiveNote {
                warning: false,
                detail: Some("Worktree kept: uncommitted changes.".into()),
            }
        );

        let shared = answer(
            "exited",
            "closed",
            "kept",
            &["worktree kept: session ses_000000000017FixtureFixture still works in it"],
        );
        assert_eq!(
            archive_note(ID, &shared, |id| (id == "ses_000000000017FixtureFixture")
                .then(|| "Reviewer".into())),
            ArchiveNote {
                warning: false,
                detail: Some("Worktree kept: Reviewer still works in it.".into()),
            }
        );

        let stuck = answer(
            "alive",
            "closed",
            "kept",
            &[
                &format!("process 42 of {ID} still runs after its terminal closed"),
                &format!("worktree kept: process 42 of {ID} still runs"),
            ],
        );
        assert_eq!(
            archive_note(ID, &stuck, |_| None),
            ArchiveNote {
                warning: true,
                detail: Some(
                    "Process 42 still runs after its terminal closed.\nWorktree kept: process 42 still runs.".into()
                ),
            }
        );

        let kept_pane = answer("unknown", "kept", "kept", &[]);
        assert_eq!(
            archive_note(ID, &kept_pane, |_| None),
            ArchiveNote {
                warning: true,
                detail: Some("Its terminal could not be closed.".into()),
            }
        );
    }

    #[test]
    fn error_message_strips_leading_session_id() {
        assert_eq!(
            archive_error_message(ID, &format!("{ID} is already being archived")),
            "It is already being archived"
        );
        assert_eq!(
            archive_error_message(ID, "environment mini is not connected"),
            "environment mini is not connected"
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
        sessions_read(&mut state, ENV, std::slice::from_ref(&live), &[]);
        read_ended(&mut state, ENV, List::Sessions, Ok(()));
        // Earlier not loaded yet: nothing counts as archived.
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
    }

    #[test]
    fn parses_session_pane_keys_only() {
        assert_eq!(session_of_pane(&format!("session:{ENV}:{ID}")), Some((ENV, ID)));
        assert_eq!(session_of_pane(&format!("terminal:{ENV}/t22")), None);
    }
}
