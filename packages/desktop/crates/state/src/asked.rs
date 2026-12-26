//! What an agent waits for in its terminal, in words for the page Attention.

use vibest_api::types::{
    SessionAsked, SessionPermissionRequest, SessionQuestionRequest, SessionRequest, SessionStepKind,
};

use crate::file_meta::heading;
use crate::focus::is_asking;
use crate::model::{Session, failure};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Asked {
    /// It in a line: what is wanted, or the question itself.
    pub line: String,
    /// The reason the program gives for what it wants to do, when what would run does not say it already.
    pub why: Option<String>,
    /// What there is to read about it, as Markdown.
    pub more: Option<String>,
}

/// What a session waits for. `request` is what vibestd says that it asks: not every harness tells it.
pub fn asked(session: &Session, request: Option<&SessionRequest>) -> Asked {
    let mut why = None;
    let (line, more) = match request.map(|request| &request.asked) {
        _ if !is_asking(session) => (
            failure(session).unwrap_or("Stopped with an error").into(),
            String::new(),
        ),
        None => ("Waits for your answer".into(), String::new()),
        Some(SessionAsked::PermissionRequest(asked)) => {
            why = reason(asked, &session.session.directory);
            (wants(&session.session.title, asked), detail(asked))
        }
        Some(SessionAsked::QuestionRequest(asked)) => questions(asked),
        Some(SessionAsked::PlanRequest(asked)) => {
            let title = heading(&asked.plan);
            let line = title.map_or_else(|| "Plan".into(), |title| format!("Plan: {title}"));
            (line, asked.plan.clone())
        }
    };
    let more = Some(more).filter(|more| !more.trim().is_empty());
    Asked { line, why, more }
}

/// What the agent wants to do, in words. A tool that neither runs a command nor changes a file says its name.
fn wants(agent: &str, asked: &SessionPermissionRequest) -> String {
    let server = asked.tool_name.strip_prefix("mcp__");
    let tool = match server.and_then(|tool| tool.split_once("__")) {
        Some((server, tool)) => format!("{server}: {tool}").replace('_', " "),
        None => asked.tool_name.clone(),
    };
    match asked.kind {
        SessionStepKind::Command => format!("{agent} wants to run a command"),
        SessionStepKind::Edit => format!("{agent} wants to change a file"),
        _ => format!("{agent} wants to use {tool}"),
    }
}

/// The title of the step, unless it only repeats a part of what would run. A path is said from the session's folder on.
fn reason(asked: &SessionPermissionRequest, directory: &str) -> Option<String> {
    let title = asked.title.as_str();
    // A title that was cut short ends in an ellipsis.
    if title.is_empty() || asked.detail.contains(title.trim_end_matches('…')) {
        return None;
    }
    let local = title.strip_prefix(directory).and_then(|path| path.strip_prefix('/'));
    Some(local.unwrap_or(title).into())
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
