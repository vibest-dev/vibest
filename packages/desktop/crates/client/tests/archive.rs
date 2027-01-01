//! Archiving a session: local and remote requests, and removing an archived session from lists, tabs and away while
//! keeping tabs of stopped sessions open.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use serde_json::{Value, json};
use vibest_api::Target;
use vibest_api::types::SessionArchiveInput;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Event, Page};
use vibest_state::composer::Unsent;
use vibest_state::identity::{Field, ProjectKey, RowId};
use vibest_state::project_tabs::TabEntry;
use vibest_state::watch::List;

use playing::{store_running, until};

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const HELPER_A: &str = "ses_000000000015FixtureFixture";
const HELPER_B: &str = "ses_000000000016FixtureFixture";
const REVIEWER: &str = "ses_000000000017FixtureFixture";
const HELPER_D: &str = "ses_000000000018FixtureFixture";
const PROJECT_ID: &str = "prj_00000000000bFixtureFixture";

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn archive_answer(environment_id: &str, session_id: &str) -> Value {
    json!({
        "sessionId": session_id,
        "environmentId": environment_id,
        "processes": "exited",
        "pane": "closed",
        "workspace": "none",
        "worktree": "removed",
        "path": "/work",
        "branches": [],
        "reasons": [],
    })
}

#[tokio::test]
async fn archiving_removes_the_session_from_lists_tabs_and_put_away_while_stopping_keeps_its_tab() {
    let focus = fixture("focus");
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    until(&woken, || {
        store.poll();
        store.all_tabs(&ProjectKey::repository("h/cards")).count() == 3
    })
    .await;

    let helper_b_tab = RowId::session(LOCAL, HELPER_B);
    let helper_a_tab = RowId::session(LOCAL, HELPER_A);
    let helper_d_tab = RowId::session(LOCAL, HELPER_D);
    for draft in [
        Unsent {
            field: Field::Message {
                row: helper_b_tab.clone(),
            },
            words: "Draft for B".into(),
            files: vec![],
        },
        Unsent {
            field: Field::Message {
                row: helper_a_tab.clone(),
            },
            words: "Draft for A".into(),
            files: vec![],
        },
        Unsent {
            field: Field::Message {
                row: helper_d_tab.clone(),
            },
            words: "Draft for D".into(),
            files: vec![],
        },
    ] {
        store.keep_draft(draft);
    }
    store.select_tab(&ProjectKey::repository("h/cards"), &helper_b_tab);
    store.put_away(&ProjectKey::repository("h/cards"), &helper_a_tab);
    assert_eq!(store.tab().map(TabEntry::key), Some(helper_b_tab.clone()));
    assert_eq!(store.away(&ProjectKey::repository("h/cards")).count(), 1);
    store.take_events();

    let archive_b = format!("POST /api/session/{HELPER_B}/archive");
    let archive_a = format!("POST /api/session/{HELPER_A}/archive");
    let stop_d = format!("POST /api/session/{HELPER_D}/stop");
    let mut stopped_d = focus["steps"][2]["lists"]["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["sessionId"] == HELPER_D)
        .unwrap()
        .clone();
    stopped_d["state"] = json!("stopped");
    stopped_d["terminal"] = Value::Null;
    {
        let mut data = vibestd.data();
        data.answers.insert(archive_b.clone(), archive_answer(LOCAL, HELPER_B));
        data.answers.insert(archive_a.clone(), archive_answer(LOCAL, HELPER_A));
        data.answers
            .insert(stop_d.clone(), json!({ "sessionId": HELPER_D, "environmentId": LOCAL }));
        data.after.insert(
            archive_b.clone(),
            vec![json!({
                "type": "session.removed",
                "eventId": "evt_0000000000a1FixtureFixture",
                "createdAt": 1800000001000i64,
                "environmentId": LOCAL,
                "data": { "sessionId": HELPER_B, "projectId": PROJECT_ID },
            })],
        );
        data.after.insert(
            archive_a.clone(),
            vec![json!({
                "type": "session.removed",
                "eventId": "evt_0000000000a2FixtureFixture",
                "createdAt": 1800000002000i64,
                "environmentId": LOCAL,
                "data": { "sessionId": HELPER_A, "projectId": PROJECT_ID },
            })],
        );
        data.after.insert(
            stop_d.clone(),
            vec![json!({
                "type": "session.updated",
                "eventId": "evt_0000000000a3FixtureFixture",
                "createdAt": 1800000003000i64,
                "environmentId": LOCAL,
                "data": { "session": stopped_d },
            })],
        );
    }

    let input = SessionArchiveInput {
        keep_worktree: None,
        yes: None,
    };
    store
        .client()
        .session_archive(&Target::environment(LOCAL), HELPER_B, &input)
        .await
        .unwrap();
    until(&woken, || {
        store.poll();
        store.is_archived(LOCAL, HELPER_B)
    })
    .await;

    assert!(store.session_at(&helper_b_tab).is_none());
    assert!(store.unsent().iter().all(|draft| draft.field
        != Field::Message {
            row: helper_b_tab.clone()
        }));
    assert!(
        store
            .all_tabs(&ProjectKey::repository("h/cards"))
            .all(|tab| tab.key() != helper_b_tab)
    );
    assert!(
        store
            .take_events()
            .iter()
            .any(|event| matches!(event, Event::TerminalChosen))
    );
    // Reviewer was started by Helper B and keeps running on its own.
    let reviewer_tab = RowId::session(LOCAL, REVIEWER);
    assert!(store.session_at(&reviewer_tab).is_some());
    assert!(
        store
            .group_rows(&ProjectKey::repository("h/cards"))
            .iter()
            .any(|row| row.key() == reviewer_tab)
    );

    // Archiving a tab that was put away removes it from away too.
    let force_input = SessionArchiveInput {
        keep_worktree: None,
        yes: Some(true),
    };
    store
        .client()
        .session_archive(&Target::environment(LOCAL), HELPER_A, &force_input)
        .await
        .unwrap();
    until(&woken, || {
        store.poll();
        store.is_archived(LOCAL, HELPER_A)
    })
    .await;
    assert!(store.away(&ProjectKey::repository("h/cards")).next().is_none());
    assert_eq!(
        store.unsent(),
        [Unsent {
            field: Field::Message {
                row: helper_d_tab.clone(),
            },
            words: "Draft for D".into(),
            files: vec![],
        }]
    );
    assert_eq!(vibestd.asked(&archive_b)[0].body, Some(json!({})));
    assert_eq!(vibestd.asked(&archive_a)[0].body, Some(json!({ "yes": true })));

    // Stopping a session keeps it in Earlier and keeps its tab open.
    store
        .client()
        .session_stop(&Target::environment(LOCAL), HELPER_D)
        .await
        .unwrap();
    until(&woken, || {
        store.poll();
        store.has_ended(&helper_d_tab)
    })
    .await;
    assert!(!store.is_archived(LOCAL, HELPER_D));
    assert_eq!(store.unsent().len(), 1);
    assert_eq!(store.unsent()[0].words, "Draft for D");
    assert!(store.session_at(&helper_d_tab).is_some());
    assert!(
        store
            .all_tabs(&ProjectKey::repository("h/cards"))
            .any(|tab| tab.key() == helper_d_tab)
    );

    let cards = ProjectKey::repository("h/cards");
    store.select_tab(&cards, &helper_d_tab);
    assert!(store.close_shown().is_none());
    stopped_d["title"] = json!("Review complete");
    vibestd.say(&[json!({
        "type": "session.updated",
        "eventId": "evt_0000000000a4FixtureFixture",
        "createdAt": 1800000004000i64,
        "environmentId": LOCAL,
        "data": { "session": stopped_d },
    })]);
    until(&woken, || {
        store.poll();
        store
            .session_at(&helper_d_tab)
            .is_some_and(|s| s.session.title == "Review complete")
    })
    .await;
    assert_ne!(store.shown_key(), Some(helper_d_tab));
    assert!(store.away(&cards).next().is_none(), "another session had started it");
}

#[tokio::test]
async fn archiving_a_remote_session_targets_its_environment() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("machines"));
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    until(&woken, || {
        store.poll();
        store
            .group()
            .is_some_and(|group| group.sessions.iter().any(|session| !session.local))
    })
    .await;
    let remote = store
        .group()
        .unwrap()
        .sessions
        .iter()
        .find(|session| !session.local)
        .unwrap()
        .clone();
    let remote_env = remote.environment_id().to_string();
    let remote_id = remote.id().to_string();
    let project_id = remote.session.project_id.to_string();
    let route = format!("POST /api/session/{remote_id}/archive");
    {
        let mut data = vibestd.data();
        data.answers
            .insert(route.clone(), archive_answer(&remote_env, &remote_id));
        data.after.insert(
            route.clone(),
            vec![json!({
                "type": "session.removed",
                "eventId": "evt_0000000000a4FixtureFixture",
                "createdAt": 1800000004000i64,
                "environmentId": remote_env,
                "data": { "sessionId": remote_id, "projectId": project_id },
            })],
        );
    }

    let input = SessionArchiveInput {
        keep_worktree: None,
        yes: None,
    };
    store
        .client()
        .session_archive(&Target::environment(&remote_env), &remote_id, &input)
        .await
        .unwrap();
    until(&woken, || {
        store.poll();
        store.is_archived(&remote_env, &remote_id)
    })
    .await;

    let asked = vibestd.asked(&route);
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].target, Target::environment(&remote_env));
    let pane = RowId::session(&remote_env, &remote_id);
    assert!(store.session_at(&pane).is_none());
    assert!(
        store
            .all_tabs(&ProjectKey::repository("github.com/acme/vibest"))
            .all(|tab| tab.key() != pane)
    );
}

#[tokio::test]
async fn archiving_a_target_drops_its_automation_from_the_sidebar_count() {
    let focus = fixture("focus");
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let archive_b = format!("POST /api/session/{HELPER_B}/archive");
    let automation = |id: &str, name: &str, target: &str, status: &str| {
        json!({
            "automationId": id,
            "name": name,
            "projectId": PROJECT_ID,
            "actor": { "type": "user" },
            "trigger": { "type": "every", "every": "5m" },
            "timeZone": "UTC",
            "action": { "type": "prompt", "prompt": "Check." },
            "target": { "type": "send", "sessionId": target },
            "status": status,
            "runCount": 0,
            "failures": 0,
            "createdAt": 1,
            "updatedAt": 1,
        })
    };
    {
        let mut data = vibestd.data();
        data.answers.insert(
            format!("GET /api/automation {LOCAL}"),
            json!({
                "data": [
                    automation("aut_000000000001FixtureFixture", "Live", HELPER_B, "active"),
                    automation(
                        "aut_000000000002FixtureFixture",
                        "Archived",
                        "ses_000000000099FixtureFixture",
                        "active",
                    ),
                    automation("aut_000000000003FixtureFixture", "Paused", HELPER_B, "paused"),
                ],
                "cursor": {},
            }),
        );
        data.answers.insert(archive_b.clone(), archive_answer(LOCAL, HELPER_B));
        data.after.insert(
            archive_b.clone(),
            vec![json!({
                "type": "session.removed",
                "eventId": "evt_0000000000a5FixtureFixture",
                "createdAt": 1800000005000i64,
                "environmentId": LOCAL,
                "data": { "sessionId": HELPER_B, "projectId": PROJECT_ID },
            })],
        );
    }
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    until(&woken, || {
        store.poll();
        let lists = &store.snapshot().state.lists;
        [List::Sessions, List::Earlier, List::Automations]
            .into_iter()
            .all(|list| matches!(lists.get(&(LOCAL.into(), list)), Some(Ok(()))))
    })
    .await;
    assert_eq!(store.automation_count(), 1);

    let input = SessionArchiveInput {
        keep_worktree: None,
        yes: None,
    };
    store
        .client()
        .session_archive(&Target::environment(LOCAL), HELPER_B, &input)
        .await
        .unwrap();
    until(&woken, || {
        store.poll();
        store.is_archived(LOCAL, HELPER_B)
    })
    .await;
    assert_eq!(store.automation_count(), 0);
}
