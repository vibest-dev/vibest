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
    /// `line` says who asks, so the agent is not named under it again.
    pub names_agent: bool,
    /// What a yes allows beyond what is shown, in the server's words.
    pub facts: Vec<String>,
    /// The headline over `more` where that says `line` itself.
    pub head: Option<&'static str>,
    /// The reason the program gives for what it wants to do, when what would run does not say it already.
    pub why: Option<String>,
    /// What there is to read about it, as Markdown.
    pub more: Option<String>,
}

/// What a session waits for. `request` is what vibestd says that it asks: not every harness tells it.
pub fn asked(session: &Session, request: Option<&SessionRequest>) -> Asked {
    let (mut why, mut head, mut facts, mut names_agent) = (None, None, vec![], false);
    let helper = request.and_then(|request| request.subagent.as_deref());
    let (line, more) = match request.map(|request| &request.asked) {
        _ if !is_asking(session) => (
            failure(session).unwrap_or("Stopped with an error").into(),
            String::new(),
        ),
        None => ("Waits for your answer".into(), String::new()),
        Some(SessionAsked::PermissionRequest(asked)) => {
            why = reason(asked, &session.session.directory);
            facts.clone_from(&asked.facts);
            names_agent = true;
            let title = &session.session.title;
            let who = helper.map_or_else(|| title.to_string(), |helper| format!("A helper of {title} ({helper})"));
            (wants(&who, asked), detail(asked))
        }
        Some(SessionAsked::QuestionRequest(asked)) => {
            why = helper.map(asked_by_helper);
            questions(asked)
        }
        Some(SessionAsked::PlanRequest(asked)) => {
            why = helper.map(asked_by_helper);
            facts.clone_from(&asked.facts);
            let title = heading(&asked.plan);
            head = title.map(|_| "Plan");
            let line = title.map_or_else(|| "Plan".into(), |title| format!("Plan: {title}"));
            (line, asked.plan.clone())
        }
    };
    let more = Some(more).filter(|more| !more.trim().is_empty());
    Asked {
        line,
        names_agent,
        facts,
        head,
        why,
        more,
    }
}

fn asked_by_helper(helper: &str) -> String {
    format!("Asked by its {helper} helper")
}

/// What the agent wants to do, in words. A tool of no kind we know says its name.
fn wants(agent: &str, asked: &SessionPermissionRequest) -> String {
    let server = asked.tool_name.strip_prefix("mcp__");
    let tool = match server.and_then(|tool| tool.split_once("__")) {
        Some((server, tool)) => format!("{server}: {tool}").replace('_', " "),
        None => asked.tool_name.clone(),
    };
    match asked.kind {
        SessionStepKind::Command => format!("{agent} wants to run a command"),
        SessionStepKind::Edit => format!("{agent} wants to change a file"),
        SessionStepKind::Read => format!("{agent} wants to read a file"),
        SessionStepKind::Search => format!("{agent} wants to search the files"),
        SessionStepKind::Web => format!("{agent} wants to use the web"),
        SessionStepKind::Agent => format!("{agent} wants to start a helper"),
        SessionStepKind::Other => format!("{agent} wants to use {tool}"),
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
