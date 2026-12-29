//! An agent started from the start page, over a vibestd played from memory.

#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use serde_json::json;
use tokio::sync::Notify;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Page, Store};
use vibest_state::composer::{Attached, Letter};
use vibest_state::identity::{Field, ProjectKey};
use vibest_state::panel_tabs::IssueRef;
use vibest_state::project_tabs::TabEntry;

use playing::{store_running, until};

/// A vibestd where Pi can start.
fn vibestd_with_pi() -> FakeVibestd {
    let fixture = include_str!("../../../../../packages/state/fixtures/focus.json");
    let vibestd = FakeVibestd::from_state_fixture(&serde_json::from_str(fixture).unwrap());
    let pi = json!({ "harnessId": "pi", "binary": "pi", "status": { "type": "available" },
        "listing": { "type": "pending" } });
    let harnesses = "GET /api/harness 00000000-0000-4000-8000-000000000001".to_string();
    let answer = json!({ "data": [pi], "cursor": {} });
    vibestd.data().answers.insert(harnesses, answer);
    vibestd
}

#[tokio::test]
async fn an_agent_started_on_an_issue_is_linked_to_it_and_its_tab_has_the_name_of_the_issue() {
    let vibestd = vibestd_with_pi();
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    until(&woken, || {
        store.poll();
        store.project().is_some_and(|project| !project.issues.is_empty())
    })
    .await;
    let issue = store.project().unwrap().issues[0].clone();
    let change = format!("PATCH /api/issue/{}", issue.issue_id.as_str());
    vibestd.data().answers.insert(change.clone(), json!(issue));
    // The new session is one that is listed already.
    let started = store.group().unwrap().tops[1].id().to_string();
    let launched = json!({
        "sessionId": started,
        "projectId": issue.project_id,
        "runtime": "hc",
        "terminal": { "address": "t99" },
        "location": "t99",
        "attach": null,
    });
    vibestd
        .data()
        .answers
        .insert("POST /api/session/launch".into(), launched);
    let at = IssueRef::of(&store.project().unwrap().member.place.environment_id, &issue);
    store.open_start_with("I-1 Cut the film".into(), "Work on I-1".into(), Some(at));
    let on = store.start().unwrap().environment_id.clone();
    until(&woken, || {
        store.poll();
        store.start_harness(&ProjectKey::repository("h/cards")).is_some()
    })
    .await;
    let words = store.take_task("Hurry.").unwrap();
    assert_eq!(words, "Hurry.\n\nWork on I-1");
    let letter = Letter {
        text: words,
        files: vec![],
    };
    store.send_chat(&store.start_field().unwrap(), letter).unwrap();
    until(&woken, || {
        store.poll();
        !vibestd.asked(&change).is_empty()
    })
    .await;
    assert_eq!(store.tab().map(TabEntry::label), Some("I-1 Cut the film"));
    let session = json!({ "environmentId": on, "sessionId": started });
    assert_eq!(
        vibestd.asked(&change)[0].body,
        Some(json!({ "addSessions": [session] }))
    );
}

/// Opens the start page and has its choices read. Answers what its field is kept under.
async fn open_start(store: &mut Store, woken: &Notify) -> Field {
    store.open_start(&ProjectKey::repository("h/cards"), None);
    let key = store.start_field().unwrap();
    until(woken, || {
        store.poll();
        if store.lacks_choices() {
            store.read_choices();
        }
        !store.roles(&ProjectKey::repository("h/cards")).is_empty()
            && store.runs(&key).is_some_and(|runs| runs.can_change)
    })
    .await;
    key
}

#[tokio::test]
async fn an_agent_starts_in_its_role_with_its_model_the_words_and_the_files() {
    const LAUNCH: &str = "POST /api/session/launch";
    let role = json!({ "agentId": "reviewer", "description": "Reads a change", "plugin": "agents" });
    let model = |id: &str, is_own| json!({ "modelId": id, "name": id, "default": is_own });
    let models = json!({ "data": [model("glm", true), model("grok", false)], "cursor": {} });
    let answers = [
        ("GET /api/agent", json!({ "data": [role], "cursor": {}, "invalid": [] })),
        ("GET /api/harness/pi/model", models),
        (
            LAUNCH,
            json!({ "_tag": "SessionLaunchError", "message": "pi is not on PATH" }),
        ),
    ];
    let answers = answers.map(|(call, answer)| (call.to_string(), answer));
    let played = || {
        let vibestd = vibestd_with_pi();
        vibestd.data().answers.extend(answers.clone());
        vibestd
    };
    let (mut before, woken) = store_running(&played(), Exec::played(&json!([]))).await;
    let key = open_start(&mut before, &woken).await;
    assert_eq!(before.runs(&key).unwrap().model.as_deref(), Some("glm"));
    before.choose_role(&ProjectKey::repository("h/cards"), Some("reviewer"));
    let grok = before.run_offers(&key).unwrap().models.remove(1);
    before.switch_model(&key, grok.to);

    // Both are still chosen after a restart.
    let vibestd = played();
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.restore(before.saved());
    open_start(&mut store, &woken).await;
    assert_eq!(store.runs(&key).unwrap().model.as_deref(), Some("grok"));
    let letter = Letter {
        text: "Read this".into(),
        files: vec![Attached {
            name: "a.png".into(),
            bytes: b"png".as_slice().into(),
            path: None,
        }],
    };

    store.send_chat(&key, letter.clone()).unwrap();
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    assert_eq!(
        store.start_refusal(&ProjectKey::repository("h/cards")),
        Some(("pi", "pi is not on PATH"))
    );
    assert_eq!(store.take_returned(), [(key.clone(), letter.clone())]);

    let launched = json!({
        "sessionId": "ses_000000000099FixtureFixture", "projectId": "prj_00000000000bFixtureFixture",
        "runtime": "hc", "terminal": { "address": "t99" }, "location": "t99", "attach": null,
    });
    vibestd.data().answers.insert(LAUNCH.into(), launched);
    store.send_chat(&key, letter).unwrap();
    until(&woken, || {
        store.poll();
        vibestd.asked(LAUNCH).len() == 2
    })
    .await;
    let asked = json!({ "harness": "pi", "model": "grok", "agent": "reviewer", "harnessSession": "new",
        "runtime": "hc", "focus": false, "prompt": "Read this", "files": [{ "name": "a.png", "content": "cG5n" }] });
    assert_eq!(vibestd.asked(LAUNCH)[1].body, Some(asked));
}
