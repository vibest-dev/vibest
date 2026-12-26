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
    sessions_read(&mut state, HERE, &sessions, &[]);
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
    let all = waiting(&state, &groups, &asks);
    let names = all.iter().map(|each| match each {
        Waiting::Item(ask) => ask.ask.info.summary.to_string(),
        Waiting::Agent { session, .. } => session.session.title.clone(),
    });
    assert_eq!(names.collect::<Vec<_>>(), ["Agent 3", "Which branch?", "Agent 2"]);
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
    let all = waiting(&state, &groups, &[]);
    let names = all.iter().map(|each| match each {
        Waiting::Item(_) => "an item",
        Waiting::Agent { session, .. } => session.session.title.as_str(),
    });
    // The helper that asks waits, whatever became of its last turn.
    assert_eq!(names.collect::<Vec<_>>(), ["Agent 3", "Agent 1"]);
}

fn words(session: &Session, ask: &Ask) -> (String, Option<String>) {
    let asked = asked(session, Some(ask));
    (asked.line, asked.more)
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
    assert_eq!(run, ("Run the tests".into(), Some("```\npnpm test\n```".into())));
    let patch = "--- /work/src/a.md\n+++ /work/src/a.md\n@@ -0,0 +1,1 @@\n+```";
    let edit = words(session, &permission("edit", "/work/src/a.md", patch));
    let shown = format!("````diff\n{patch}\n````");
    assert_eq!(edit, ("src/a.md".into(), Some(shown)));
    let (_, write) = words(session, &permission("edit", "/work/src/a.md", "- one\n+ two"));
    assert_eq!(
        write.as_deref(),
        Some("```\n- one\n+ two\n```"),
        "what was there is not known"
    );
    let other = words(
        session,
        &permission("mcp__github__create_issue", "github: create issue", ""),
    );
    assert_eq!(other, ("github: create issue".into(), None));

    let options = ["Yes", "No"].map(|label| json!({ "value": label, "label": label }));
    let question =
        |key: &str, words: &str| json!({ "key": key, "type": "string", "description": words, "options": options });
    let asks = form(
        "question",
        None,
        json!([question("q0", "Tonight?"), question("q1", "To all?")]),
    );
    let more = "- Yes\n- No\n\nTo all?\n\n- Yes\n- No";
    assert_eq!(words(session, &asks), ("Tonight?".into(), Some(more.into())));
    let plan = form("plan", Some("# Wait\n\nLess."), json!([]));
    assert_eq!(
        words(session, &plan),
        ("Plan: Wait".into(), Some("# Wait\n\nLess.".into()))
    );

    assert_eq!(asked(session, None).line, "Waits for your answer");
    session.session.needs = Some(serde_json::from_value(json!("look")).unwrap());
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    session.status = AgentStatus::Idle;
    assert_eq!(asked(session, None).line, "usage limit reached");
}
