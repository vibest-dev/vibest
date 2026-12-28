//! What stands on the page Attention, and in which words.

use serde_json::{Value, json};
use vibest_api::types::AttentionInfo;
use vibest_state::asked::{Ask, asked};
use vibest_state::focus::{Attention, OpenAsk, Waiting, waiting};
use vibest_state::groups::project_groups;
use vibest_state::watch::{empty_state, projects_read, sessions_read, with_inventory};
use vibest_state::{AgentStatus, Session, Watched};

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const PROJECT: &str = "prj_000000000001FixtureFixture";

fn id(number: u32) -> String {
    format!("ses_{number:012}FixtureFixture")
}

/// Sessions of one project, each with what it needs and when it was last active; all but the first are its helpers.
fn state(sessions: &[(Value, u32)]) -> Watched {
    let mut state = empty_state("");
    with_inventory(&mut state, HERE, &[]);
    let project = json!({ "projectId": PROJECT, "directory": "/work", "archivedAt": null, "repositories": [] });
    projects_read(&mut state, HERE, &[serde_json::from_value(project).unwrap()], 0);
    let sessions = (1..).zip(sessions).map(|(number, (needs, at))| {
        let parent = (number > 1).then(|| id(1));
        let info = json!({
            "sessionId": id(number), "environmentId": HERE, "projectId": PROJECT, "parentSessionId": parent,
            "title": format!("Agent {number}"), "agent": "general", "harness": "claude", "provider": null,
            "model": null, "runtime": "hc", "directory": "/work", "to": [], "task": null, "execution": null,
            "terminal": { "runtime": "hc", "target": { "address": "t1" } }, "state": "running", "needs": needs,
            "createdAt": 1, "activeAt": at,
        });
        serde_json::from_value(info).unwrap()
    });
    let sessions: Vec<_> = sessions.collect();
    sessions_read(&mut state, HERE, &sessions);
    state
}

fn item(session: &str, at: u32) -> AttentionInfo {
    let info = json!({
        "attentionId": "att_000000000001FixtureFixture", "projectId": PROJECT, "sessionId": session, "issueId": null,
        "summary": "Which branch?", "ui": null, "createdAt": 1, "updatedAt": at, "resolvedAt": null,
    });
    serde_json::from_value(info).unwrap()
}

#[test]
fn helpers_that_wait_stand_among_the_items_with_the_newest_first() {
    let (answer, look, nothing) = (json!("answer"), json!("look"), Value::Null);
    let state = state(&[
        (nothing, 9),
        (answer.clone(), 2),
        (answer.clone(), 4),
        (look, 8),
        (answer, 7),
    ]);
    let groups = project_groups(&state);
    // The last one waits with an item, which stands there for it.
    let info = item(&id(5), 3);
    let ask = Attention {
        info: &info,
        environment_id: HERE,
    };
    let asks = [OpenAsk { ask, group: &groups[0] }];
    let all = waiting(&state, &groups, &asks, |_| false);
    let names = all.iter().map(|each| match each {
        Waiting::Item(ask) => ask.ask.info.summary.to_string(),
        Waiting::Agent { session, .. } => session.session.title.clone(),
    });
    assert_eq!(names.collect::<Vec<_>>(), ["Agent 3", "Which branch?", "Agent 2"]);
}

#[test]
fn an_agent_with_an_item_that_also_asks_a_question_is_there_with_both() {
    let mut state = state(&[(json!("answer"), 2)]);
    let info = item(&id(1), 3);
    let ask = Attention {
        info: &info,
        environment_id: HERE,
    };
    let mut is_there_with_both = |status, has_question| {
        state.sessions[0].status = status;
        let groups = project_groups(&state);
        let asks = [OpenAsk { ask, group: &groups[0] }];
        let all = waiting(&state, &groups, &asks, |_| has_question);
        assert!(matches!(all[0], Waiting::Item(_)));
        matches!(all[1..], [Waiting::Agent { .. }])
    };
    assert!(is_there_with_both(AgentStatus::Blocked, false), "not read yet");
    assert!(is_there_with_both(AgentStatus::Working, true), "a helper of it asks");
    assert!(!is_there_with_both(AgentStatus::Working, false));
}

#[test]
fn an_agent_that_failed_waits_and_a_helper_that_failed_does_not() {
    let mut state = state(&[(json!("look"), 1), (json!("look"), 2), (json!("answer"), 3)]);
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    for session in &mut state.sessions {
        session.session.execution = serde_json::from_value(last.clone()).unwrap();
        session.status = AgentStatus::Idle;
    }
    let groups = project_groups(&state);
    let all = waiting(&state, &groups, &[], |_| false);
    let names = all.iter().map(|each| match each {
        Waiting::Item(_) => "an item",
        Waiting::Agent { session, .. } => session.session.title.as_str(),
    });
    // The helper that asks waits, whatever became of its last turn.
    assert_eq!(names.collect::<Vec<_>>(), ["Agent 3", "Agent 1"]);
}

fn words(session: &Session, ask: &Ask) -> (String, Option<String>, Option<String>) {
    let asked = asked(session, Some(ask));
    (asked.line, asked.why, asked.more)
}

fn permission(action: &str, title: &str, detail: &str) -> Ask {
    let asked = json!({ "id": "r", "action": action, "title": title, "detail": detail, "facts": [], "always": null });
    Ask::Permission(serde_json::from_value(asked).unwrap())
}

fn form(kind: &str, description: Option<&str>, fields: Value) -> Ask {
    let mut form =
        json!({ "id": "r", "title": "Questions", "metadata": { "kind": kind }, "facts": [], "fields": fields });
    if let Some(description) = description {
        form["description"] = description.into();
    }
    Ask::Form(serde_json::from_value(form).unwrap())
}

#[test]
fn an_agent_says_what_it_asks() {
    let mut state = state(&[(json!("answer"), 1)]);
    let session = &mut state.sessions[0];
    let run = words(session, &permission("command", "Run the tests", "pnpm test"));
    let block = Some("```\npnpm test\n```".into());
    let wants = "Agent 1 wants to run a command".to_string();
    assert_eq!(run, (wants.clone(), Some("Run the tests".into()), block.clone()));
    // Without a reason of its own the title is the command, cut short where it is long: it stands once.
    for title in ["pnpm test", "pnpm…"] {
        let bare = words(session, &permission("command", title, "pnpm test"));
        assert_eq!(bare, (wants.clone(), None, block.clone()));
    }
    let change = "Agent 1 wants to change a file".to_string();
    let patch = "--- /work/src/a.md\n+++ /work/src/a.md\n@@ -0,0 +1,1 @@\n+```";
    let edit = words(session, &permission("edit", "/work/src/a.md", patch));
    let shown = format!("````diff\n{patch}\n````");
    assert_eq!(edit, (change.clone(), None, Some(shown)), "the patch names its file");
    let write = words(session, &permission("edit", "/work/src/a.md", "- one\n+ two"));
    let shown = "```\n- one\n+ two\n```".into();
    assert_eq!(
        write,
        (change, Some("src/a.md".into()), Some(shown)),
        "what was there is not known"
    );
    // The server's title of such a tool is its name, and what it is about when its input says that.
    let input = "{\n  \"title\": \"Retry\"\n}";
    let shown = format!("```\n{input}\n```");
    for (title, why) in [
        ("github: create issue", None),
        ("github: create issue · Retry", None),
        ("github: create issue · Ask again later", Some("Ask again later".into())),
    ] {
        let other = words(session, &permission("mcp__github__create_issue", title, input));
        let wants = "Agent 1 wants to use github: create issue".into();
        assert_eq!(other, (wants, why, Some(shown.clone())));
    }

    let options = ["Yes", "No"].map(|label| json!({ "value": label, "label": label }));
    let question =
        |key: &str, words: &str| json!({ "key": key, "type": "string", "description": words, "options": options });
    let asks = form(
        "question",
        None,
        json!([question("q0", "Tonight?"), question("q1", "To all?")]),
    );
    let more = "- Yes\n- No\n\nTo all?\n\n- Yes\n- No";
    assert_eq!(words(session, &asks), ("Tonight?".into(), None, Some(more.into())));
    let plan = form("plan", Some("# Wait\n\nLess."), json!([]));
    assert_eq!(
        words(session, &plan),
        ("Plan: Wait".into(), None, Some("# Wait\n\nLess.".into()))
    );
    // Under the plan's own heading the headline does not say it again.
    assert_eq!(asked(session, Some(&plan)).head, Some("Plan"));

    for (kind, wants) in [
        ("read", "read a file"),
        ("search", "search the files"),
        ("web", "use the web"),
        ("agent", "start a subagent"),
    ] {
        let read = asked(session, Some(&permission(kind, "", "")));
        assert_eq!(read.line, format!("Agent 1 wants to {wants}"));
    }
    let outside = json!({ "id": "r", "action": "command", "title": "", "detail": "ls",
        "facts": ["Runs outside the sandbox"], "always": null, "subagent": "Explore" });
    let outside = Ask::Permission(serde_json::from_value(outside).unwrap());
    let helped = asked(session, Some(&outside));
    assert_eq!(helped.line, "A subagent of Agent 1 (Explore) wants to run a command");
    assert_eq!(helped.facts, ["Runs outside the sandbox"]);
    assert!(helped.names_agent);

    assert_eq!(asked(session, None).line, "Waits for your answer");
    session.session.needs = Some(serde_json::from_value(json!("look")).unwrap());
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    session.status = AgentStatus::Idle;
    assert_eq!(asked(session, None).line, "usage limit reached");
}
