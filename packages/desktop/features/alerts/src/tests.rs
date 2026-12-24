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
use vibest_state::watch::List;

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

fn told(before: &Watched, after: &Watched, looking: &[&str]) -> Vec<News> {
    let news = news(before, after, looking).into_iter();
    news.map(|(news, _)| news).collect()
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
    assert_eq!(told(&works, &asks, &[]), [News::NeedsYou]);
    assert_eq!(told(&works, &finished, &[]), [News::Finished]);
    let mut failed = finished.clone();
    let session = failed.sessions.iter_mut().find(|session| is_main(session)).unwrap();
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    assert_eq!(told(&works, &failed, &[]), [News::NeedsYou]);
    assert_eq!(told(&asks, &works, &[]), []);

    let agent = listed.sessions.iter().find(|session| is_main(session)).unwrap();
    let pane = session_tab_key(agent.environment_id(), agent.id());
    assert_eq!(told(&works, &asks, &[&pane]), []);
    assert_eq!(told(&works, &finished, &[&pane]), []);
}

/// A vibestd up to 0.0.5 says nothing of what a session needs; crates/client/src/live.rs adds what can be known.
#[tokio::test]
async fn the_end_of_a_turn_and_a_question_are_told_where_vibestd_does_not_say_what_a_session_needs() {
    let mut listed = listed().await;
    let environment_id = listed.sessions.iter().find(|session| is_main(session)).unwrap();
    let environment_id = environment_id.environment_id().to_string();
    listed.lists.remove(&(environment_id.clone(), List::Attention));
    let with = |status: AgentStatus, needs: Option<Option<SessionNeeds>>| {
        let mut state = listed.clone();
        let session = state.sessions.iter_mut().find(|session| is_main(session)).unwrap();
        (session.status, session.session.needs) = (status, needs);
        state
    };
    let mut works = with(AgentStatus::Working, None);
    let done = with(AgentStatus::Done, Some(None));
    let asks = with(AgentStatus::Working, Some(Some(SessionNeeds::Answer)));
    assert_eq!(told(&works, &done, &[]), [News::Finished]);
    assert_eq!(told(&done, &done, &[]), []);
    assert_eq!(
        told(&works, &asks, &[]),
        [],
        "the questions that were open before are no news"
    );
    works.lists.insert((environment_id, List::Attention), Ok(()));
    assert_eq!(told(&works, &asks, &[]), [News::NeedsYou]);

    // One that says it is believed: its word comes a moment after the terminal's.
    let works = with(AgentStatus::Working, Some(None));
    assert_eq!(told(&works, &done, &[]), []);
}
