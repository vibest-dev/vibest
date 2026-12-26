//! What stands on the page Attention, and in which words.

use serde_json::{Value, json};
use vibest_api::types::{AttentionInfo, SessionRequest};
use vibest_state::asked::{Asked, asked};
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

fn read(session: &Session, asks: Value, helper: Option<&str>) -> Asked {
    let mut request = json!({ "requestId": "r", "asked": asks });
    if let Some(helper) = helper {
        request["subagent"] = json!(helper);
    }
    let request: SessionRequest = serde_json::from_value(request).unwrap();
    asked(session, Some(&request))
}

fn words(session: &Session, asks: Value) -> (String, Option<String>, Option<String>) {
    let asked = read(session, asks, None);
    (asked.line, asked.why, asked.more)
}

#[test]
fn an_agent_says_what_it_asks() {
    let mut state = state(&[(json!("answer"), 1)]);
    let session = &mut state.sessions[0];
    let permission = |kind: &str, tool: &str, title: &str, detail: &str| {
        json!({ "type": "permission", "toolName": tool, "kind": kind, "title": title, "detail": detail,
            "facts": [], "options": [] })
    };
    let run = words(session, permission("command", "Bash", "Run the tests", "pnpm test"));
    let block = Some("```\npnpm test\n```".into());
    let wants = "Agent 1 wants to run a command".to_string();
    assert_eq!(run, (wants.clone(), Some("Run the tests".into()), block.clone()));
    // Without a reason of its own the title is the command, cut short where it is long: it stands once.
    for title in ["pnpm test", "pnpm…"] {
        let bare = words(session, permission("command", "Bash", title, "pnpm test"));
        assert_eq!(bare, (wants.clone(), None, block.clone()));
    }
    let edit = words(session, permission("edit", "Edit", "/work/src/a.md", "+```"));
    let more = Some("````diff\n+```\n````".into());
    assert_eq!(
        edit,
        ("Agent 1 wants to change a file".into(), Some("src/a.md".into()), more)
    );
    let other = words(session, permission("other", "mcp__github__create_issue", "Retry", ""));
    assert_eq!(
        other,
        (
            "Agent 1 wants to use github: create issue".into(),
            Some("Retry".into()),
            None
        )
    );

    let question = |words: &str| json!({ "question": words, "options": [{ "label": "Yes" }, { "label": "No" }], "multiple": false });
    let asks = json!({ "type": "question", "questions": [question("Tonight?"), question("To all?")] });
    let more = "- Yes\n- No\n\nTo all?\n\n- Yes\n- No";
    assert_eq!(words(session, asks), ("Tonight?".into(), None, Some(more.into())));
    let plan = json!({ "type": "plan", "plan": "# Wait\n\nLess.", "facts": [], "options": [] });
    assert_eq!(
        words(session, plan.clone()),
        ("Plan: Wait".into(), None, Some("# Wait\n\nLess.".into()))
    );
    // Under the plan's own heading the headline does not say it again.
    assert_eq!(read(session, plan, None).head, Some("Plan"));

    for (kind, wants) in [
        ("read", "read a file"),
        ("search", "search the files"),
        ("web", "use the web"),
        ("agent", "start a helper"),
    ] {
        let read = read(session, permission(kind, "Tool", "", ""), None);
        assert_eq!(read.line, format!("Agent 1 wants to {wants}"));
    }
    let mut outside = permission("command", "Bash", "", "ls");
    outside["facts"] = json!(["Runs outside the sandbox"]);
    let helped = read(session, outside, Some("Explore"));
    assert_eq!(helped.line, "A helper of Agent 1 (Explore) wants to run a command");
    assert_eq!(helped.facts, ["Runs outside the sandbox"]);
    assert!(helped.names_agent);

    assert_eq!(asked(session, None).line, "Waits for your answer");
    session.session.needs = Some(serde_json::from_value(json!("look")).unwrap());
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    session.status = AgentStatus::Idle;
    assert_eq!(asked(session, None).line, "usage limit reached");
}
