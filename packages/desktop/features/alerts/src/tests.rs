//! What the person is told, from the test of the present client, apps/vibest-desktop/crates/app/tests/ui/settings.rs at
//! aa0908a79. How a message looks and what a press on it does is in scripts/.

#![allow(clippy::disallowed_methods, reason = "a test reads its fixture")]

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use vibest_api::types::SessionNeeds;
use vibest_client::alerts::{News, news};
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live;
use vibest_state::model::{AgentStatus, Session, Watched};
use vibest_state::project_tabs::session_tab_key;

/// What the client knows once the sessions of the fixture are listed.
async fn listed() -> Watched {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/machines.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let (live, mut snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    tokio::spawn(live.run());
    let listed = snapshots.wait_for(|snapshot| !snapshot.state.sessions.is_empty());
    let listed = tokio::time::timeout(Duration::from_secs(5), listed).await.unwrap();
    listed.unwrap().state.clone()
}

fn is_main(session: &Session) -> bool {
    session.parent.is_none()
}

#[tokio::test]
async fn an_agent_that_waits_or_has_finished_is_told_unless_it_is_in_front() {
    let listed = listed().await;
    let with = |needs: Option<SessionNeeds>| {
        let mut state = listed.clone();
        let session = state.sessions.iter_mut().find(|session| is_main(session)).unwrap();
        session.session.needs = Some(needs);
        session.status = AgentStatus::Idle;
        state
    };
    let works = with(None);
    let asks = with(Some(SessionNeeds::Answer));
    let finished = with(Some(SessionNeeds::Look));
    let told = |before: &Watched, after: &Watched, looking: &[&str]| -> Vec<News> {
        let news = news(before, after, looking).into_iter();
        news.map(|(news, _)| news).collect()
    };
    assert_eq!(told(&works, &asks, &[]), [News::NeedsYou]);
    assert_eq!(told(&works, &finished, &[]), [News::Finished]);
    let mut failed = finished.clone();
    let session = failed.sessions.iter_mut().find(|session| is_main(session)).unwrap();
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    session.status = AgentStatus::Working;
    assert_eq!(told(&works, &failed, &[]), [News::NeedsYou]);
    let before = failed.clone();
    let session = failed.sessions.iter_mut().find(|session| is_main(session)).unwrap();
    session.status = AgentStatus::Error;
    assert_eq!(told(&before, &failed, &[]), [], "its terminal says it too");
    assert_eq!(told(&asks, &works, &[]), []);

    let agent = listed.sessions.iter().find(|session| is_main(session)).unwrap();
    let pane = session_tab_key(agent.environment_id(), agent.id());
    assert_eq!(told(&works, &asks, &[&pane]), []);
    assert_eq!(told(&works, &finished, &[&pane]), []);
}
