//! What a person does with an issue, over a vibestd played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use serde_json::{Value, json};
use vibest_api::types::IssueStatus;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Event, Page};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_state::project_tabs::TabEntry;

use playing::{store_running, until};

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[tokio::test]
async fn an_issue_gets_another_status_and_another_title_or_says_why_not() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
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
    let at = IssueRef::of(&store.project().unwrap().member.place.environment_id, &issue);
    store.set_issue_status(at.clone(), IssueStatus::InReview);
    until(&woken, || vibestd.asked(&change).len() == 1).await;
    vibestd.data().answers.remove(&change);
    store.set_issue_title(at, "Cut the film".into());
    until(&woken, || {
        store.poll();
        store
            .take_events()
            .iter()
            .any(|event| matches!(event, Event::Failed { .. }))
    })
    .await;
    let bodies: Vec<Value> = vibestd
        .asked(&change)
        .into_iter()
        .filter_map(|asked| asked.body)
        .collect();
    assert_eq!(
        bodies,
        [json!({ "status": "in_review" }), json!({ "title": "Cut the film" })]
    );
}

#[tokio::test]
async fn a_new_issue_has_its_title_and_opens_its_page() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    until(&woken, || {
        store.poll();
        store.project().is_some_and(|project| !project.issues.is_empty())
    })
    .await;
    let mut made = json!(store.project().unwrap().issues[0]);
    let number = made["number"].as_u64();
    made["issueId"] = "iss_00000000000aFixtureFixture".into();
    vibestd.data().answers.insert("POST /api/issue".into(), made);
    store.create_issue("Cut the film".into());
    until(&woken, || {
        store.poll();
        store.panel().lists.open(PanelTab::Issues).is_some()
    })
    .await;
    assert_eq!(store.panel().focused().active(), &PanelItem::Tab(PanelTab::Issues));
    let page = store.panel().lists.open(PanelTab::Issues).unwrap();
    assert_eq!(page.path, "iss_00000000000aFixtureFixture");
    assert_eq!(page.issue.as_ref().map(|at| at.number), number);
    let asked = vibestd.asked("POST /api/issue");
    assert_eq!(asked[0].body, Some(json!({ "title": "Cut the film" })));
}

#[tokio::test]
async fn an_issue_stays_on_its_machine_whatever_conversation_is_in_front() {
    let (here, there) = (
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
    );
    let issue = json!({
        "issueId": "iss_000000000009FixtureFixture", "projectId": "prj_000000000002FixtureFixture", "number": 9,
        "title": "Answer on the watch", "status": "todo", "sessions": [], "artifacts": ["artifacts/plan.md"],
        "createdAt": 1, "updatedAt": 1
    });
    let mut machines = fixture("machines");
    machines["issues"][there] = json!([issue]);
    let vibestd = FakeVibestd::from_state_fixture(&machines);
    let change = "PATCH /api/issue/iss_000000000009FixtureFixture";
    vibestd.data().answers.insert(change.into(), issue);
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    let at = IssueRef {
        environment_id: there.into(),
        project_id: "prj_000000000002FixtureFixture".into(),
        issue_id: "iss_000000000009FixtureFixture".into(),
        number: 9,
    };
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    until(&woken, || {
        store.poll();
        store.open_session(here, "ses_000000000001FixtureFixture");
        store.issue(&at).is_some() && store.tab().map(TabEntry::environment_id) == Some(here)
    })
    .await;
    let data = store.project().unwrap();
    assert_eq!(
        (data.member.place.environment_id.as_str(), data.issues.len()),
        (here, 0)
    );
    store.set_issue_status(at.clone(), IssueStatus::InReview);
    store.open_artifact(&at, "plan.md");
    let folder = "GET /api/project/current";
    until(&woken, || {
        !vibestd.asked(change).is_empty() && !vibestd.asked(folder).is_empty()
    })
    .await;
    for call in [change, folder] {
        let target = vibestd.asked(call).remove(0).target;
        assert_eq!(target.environment_id.as_deref(), Some(there));
        assert_eq!(target.project_id, Some(at.project_id.clone()));
    }
    store.open_start_with("I-9".into(), "Work on it".into(), Some(at));
    assert_eq!(store.start().unwrap().environment_id, there);
}
