//! The Overview with workflows and the page of a run in each of its states, made up.

use serde_json::{Value, json};
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, WorkflowRef};
use vibest_state::workflow::Run;
use vibest_ui::stories::Story;

use crate::workflows::{UNFOLDED, Unfolded, WORKFLOWS};

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const CREATOR: &str = "ses_000000000016FixtureFixture";
const TITLE: &str = "Review five merged layout pull requests";
/// 07:17 on 26 December 2026, UTC.
const BEGAN: u64 = 1_798_269_420_000;

pub const STORIES: &[Story] = &[
    ("workflows", |app| {
        app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
        let runs: Vec<Run> = ["completed", "failed", "running", "completed", "stopped"]
            .into_iter()
            .enumerate()
            .map(|(at, status)| made(&format!("wfr_{at}"), status))
            .collect();
        // Whichever conversation of the project is in use has them.
        for last in ["5", "6", "7", "8"] {
            let session = format!("ses_00000000001{last}FixtureFixture");
            app[&WORKFLOWS].put(HERE, &session, runs.clone());
        }
    }),
    ("workflow-running", |app| {
        shows(app, made("wfr_running", "running"));
        app[&UNFOLDED].insert(Unfolded::Step("wfs_2".into()));
    }),
    ("workflow-done", |app| shows(app, made("wfr_done", "completed"))),
    ("workflow-failed", |app| shows(app, made("wfr_failed", "failed"))),
    ("workflow-stopped", |app| shows(app, made("wfr_stopped", "stopped"))),
];

fn made(id: &str, status: &str) -> Run {
    let step = |number: u64, title: &str, status: &str, session: &str, began: u64, took: u64| {
        let task =
            format!("{title} of vibest-dev/vibest. It is already merged. Fetch origin/main and read it with gh.");
        let mut step = json!({
            "workflowStepId": format!("wfs_{number}"),
            "sessionId": format!("ses_0000000000{session}FixtureFixture"),
            "title": title,
            "task": task,
            "status": status,
            "createdAt": BEGAN + began,
            "updatedAt": BEGAN + began + took,
        });
        if status == "completed" {
            step["output"] = json!({ "pr": 1727 + number, "bugs": [] });
        }
        if status == "failed" {
            step["error"] = json!(format!(
                "{title} (ses_000000000016FixtureFixture) exited before it submitted its output"
            ));
        }
        step
    };
    let is_running = status == "running";
    let other = |otherwise: &'static str| match status {
        "stopped" => "stopped",
        _ => otherwise,
    };
    let mut steps = vec![
        step(
            1,
            "Review #1728",
            other(if is_running { "running" } else { "completed" }),
            "15",
            0,
            581_000,
        ),
        step(2, "Review #1730", "completed", "16", 1_000, 288_000),
        step(
            3,
            "Review #1731",
            other(if is_running { "failed" } else { "completed" }),
            "17",
            1_000,
            551_000,
        ),
        step(
            4,
            "Review #1732",
            other(if is_running { "running" } else { "completed" }),
            "18",
            2_000,
            1_023_000,
        ),
    ];
    if is_running {
        steps.push(step(5, "Review #1734", "running", "99", 300_000, 0));
    } else {
        let merged = other(if status == "failed" { "failed" } else { "completed" });
        steps.push(step(6, "Merge findings", merged, "15", 1_020_000, 33_000));
    }
    let mut run = json!({
        "workflowRunId": id,
        "creatorSessionId": CREATOR,
        "title": TITLE,
        "status": status,
        "createdAt": BEGAN,
        "updatedAt": BEGAN + 1_057_000,
        "steps": steps,
    });
    if status == "completed" {
        run["output"] = result();
    }
    if status == "failed" {
        run["error"] =
            json!("Merge findings (ses_000000000016FixtureFixture) exited before it submitted its output (line 9)");
    }
    serde_json::from_value(run).unwrap_or_else(|error| panic!("a made-up run: {error}"))
}

fn result() -> Value {
    Value::String(
        [
            "| severity | pull request | file | line | what | how to see it |",
            "| --- | --- | --- | --- | --- | --- |",
            "| high | 1734 | apps/vibest-herdr-app-layout/src/mods/vibest-hub/index.ts | 571 | Clicking the issue line \
             opens the start page for a new agent when the asking session has stopped. | Let an agent ask about an issue, \
             stop it, then click the issue line in Attention. |",
        ]
        .join("\n"),
    )
}

fn shows(app: &mut App, run: Run) {
    app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
    let at = WorkflowRef {
        environment_id: HERE.into(),
        run_id: run.workflow_run_id.clone(),
        creator_session_id: CREATOR.into(),
        title: TITLE.into(),
    };
    let page = PanelFile {
        path: at.run_id.clone(),
        workflow: Some(at.into()),
        ..PanelFile::default()
    };
    app[&WORKFLOWS].put(HERE, CREATOR, vec![run]);
    app[&STORE].update_panel(&ProjectKey::repository("h/cards"), |panel| {
        panel.open_item(PanelItem::File(page), false)
    });
}
