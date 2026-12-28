use serde_json::json;
use vibest_state::model::{AgentStatus, Session};
use vibest_state::workflow::{
    Piece, Row, Run, RunWords as _, Status, StepState, StepWords as _, counts, groups, pieces, plain_error, records,
    sort, summary,
};

fn run(id: &str, status: &str, created_at: u64) -> Run {
    let step = |id: &str, at: u64| {
        json!({ "workflowStepId": id, "title": "Review #1731", "status": "failed", "createdAt": at, "updatedAt": at,
            "error": "Review #1731 (ses_000000000016FixtureFixture) exited before it submitted its output" })
    };
    serde_json::from_value(json!({
        "workflowRunId": id, "creatorSessionId": "ses_000000000016FixtureFixture", "title": null, "status": status,
        "createdAt": created_at, "updatedAt": created_at + 292_000,
        "steps": [step("a", 1000), step("b", 3000), step("c", 300_000)],
    }))
    .unwrap()
}

#[test]
fn running_runs_come_first_then_the_newest() {
    let mut runs = [
        run("old", "completed", 1),
        run("running", "running", 2),
        run("new", "failed", 3),
    ];
    sort(&mut runs);
    let order: Vec<&str> = runs.iter().map(|run| run.workflow_run_id.as_str()).collect();
    assert_eq!(order, ["running", "new", "old"]);
}

#[test]
fn says_how_a_run_and_its_steps_went() {
    let run = run("a", "completed", 1);
    assert_eq!(run.took(0), "4m 52s");
    assert_eq!(groups(&run.steps), [0..2, 2..3]);
    assert_eq!(
        run.steps[0].problem().as_deref(),
        Some("Exited before it submitted its output")
    );
    assert_eq!(plain_error("boom (line 12)"), "boom");
    let said = counts(&[StepState::Working, StepState::Done, StepState::Working]);
    let said: Vec<&str> = said.iter().map(|(_, words)| words.as_str()).collect();
    assert_eq!(said, ["1 done", "2 working"]);
}

#[test]
fn a_step_whose_agent_is_queued_waits() {
    let info = json!({
        "environmentId": "00000000-0000-4000-8000-000000000001", "sessionId": "ses_000000000015FixtureFixture",
        "projectId": "prj_000000000001FixtureFixture", "parentSessionId": null, "title": "Agent", "agent": "general",
        "harness": "pi", "provider": null, "model": null, "runtime": "hc", "directory": "/work", "terminal": null,
        "to": [], "task": null, "execution": null, "state": "queued", "createdAt": 0, "activeAt": 0
    });
    let agent = Session {
        session: serde_json::from_value(info).unwrap(),
        limit: None,
        local: true,
        parent: None,
        address: None,
        status: AgentStatus::Unknown,
        branch: String::new(),
        away: false,
        is_starting: false,
    };
    let mut step = run("a", "running", 1).steps.remove(0);
    step.status = Status::Running;
    assert_eq!(StepState::of(&step, Some(&agent)), StepState::Waiting);
    let mut away = agent.clone();
    away.session.state = vibest_api::types::SessionState::Running;
    away.status = AgentStatus::Blocked;
    away.away = true;
    let stands = StepState::of(&step, Some(&away));
    assert_eq!(stands, StepState::Away);
    assert_eq!(counts(&[stands]), []);
}

#[test]
fn an_output_reads_as_names_and_values() {
    let output = json!({ "pr": 1734, "bugs": [{ "line": 571 }] });
    assert_eq!(summary(&output), "bugs: 1 · pr: 1734");
    let row = |depth, name: &str, value: &str| Row {
        depth,
        name: name.into(),
        value: value.into(),
    };
    assert_eq!(
        records(&output),
        [[row(0, "bugs", "1"), row(1, "line", "571"), row(0, "pr", "1734")]]
    );
    assert_eq!(summary(&json!({ "pr": 1, "bugs": [] })), "bugs: none · pr: 1");
}

#[test]
fn a_table_is_taken_out_of_the_words_around_it() {
    let text = "Found one:\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nThat is all.";
    assert_eq!(
        pieces(text),
        [
            Piece::Words("Found one:\n".into()),
            Piece::Table("| a | b |\n| --- | --- |\n| 1 | 2 |".into()),
            Piece::Words("\nThat is all.".into()),
        ]
    );
}
