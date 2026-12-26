//! What an agent waits for in its terminal, in words for the page Attention.

use vibest_api::types::{
    SessionAsked, SessionPermissionRequest, SessionQuestionRequest, SessionRequest, SessionStepKind,
};

use crate::file_meta::heading;
use crate::model::{AgentStatus, Session, failure, shown_status};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Asked {
    /// It in a line.
    pub line: String,
    /// What there is to read about it, as Markdown.
    pub more: Option<String>,
}

/// What a session waits for. `request` is what vibestd says that it asks: not every harness tells it.
pub fn asked(session: &Session, request: Option<&SessionRequest>) -> Asked {
    let (line, more) = match request.map(|request| &request.asked) {
        _ if shown_status(session) != AgentStatus::Blocked => (
            failure(session).unwrap_or("Stopped with an error").into(),
            String::new(),
        ),
        None => ("Waits for your answer".into(), String::new()),
        Some(SessionAsked::PermissionRequest(asked)) => (permission(asked, &session.session.directory), detail(asked)),
        Some(SessionAsked::QuestionRequest(asked)) => questions(asked),
        Some(SessionAsked::PlanRequest(asked)) => {
            let title = heading(&asked.plan);
            let line = title.map_or_else(|| "Plan".into(), |title| format!("Plan: {title}"));
            (line, asked.plan.clone())
        }
    };
    let more = Some(more).filter(|more| !more.trim().is_empty());
    Asked { line, more }
}

/// A path is said from the session's folder on. A tool of no kind we know says its name too.
fn permission(asked: &SessionPermissionRequest, directory: &str) -> String {
    let title = asked.title.as_str();
    let local = title.strip_prefix(directory).and_then(|path| path.strip_prefix('/'));
    let title = local.unwrap_or(title);
    let server = asked.tool_name.strip_prefix("mcp__");
    let tool = match server.and_then(|tool| tool.split_once("__")) {
        Some((server, tool)) => format!("{server}: {tool}").replace('_', " "),
        None => asked.tool_name.clone(),
    };
    match (asked.kind, title) {
        (_, "") => tool,
        (SessionStepKind::Other, title) => format!("{tool} · {title}"),
        (_, title) => title.into(),
    }
}

/// What would run, as a block of code whose fence is longer than any in it.
fn detail(asked: &SessionPermissionRequest) -> String {
    let detail = asked.detail.trim_end();
    if detail.is_empty() {
        return String::new();
    }
    let mut fence = String::from("```");
    while detail.contains(&fence) {
        fence.push('`');
    }
    let language = if asked.kind == SessionStepKind::Edit {
        "diff"
    } else {
        ""
    };
    format!("{fence}{language}\n{detail}\n{fence}")
}

/// The first question, and under it its choices and the other questions with theirs.
fn questions(asked: &SessionQuestionRequest) -> (String, String) {
    let parts = asked.questions.iter().enumerate().flat_map(|(at, question)| {
        let words = (at > 0).then(|| question.question.clone());
        let choices = question.options.iter().map(|option| format!("- {}", option.label));
        let choices = choices.collect::<Vec<_>>().join("\n");
        words
            .into_iter()
            .chain(Some(choices).filter(|choices| !choices.is_empty()))
    });
    let more = parts.collect::<Vec<_>>().join("\n\n");
    let first = asked.questions.first().map(|question| question.question.clone());
    (first.unwrap_or_else(|| "Question".into()), more)
}
