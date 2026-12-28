//! What the person is told, from the test of the present client, apps/vibest-desktop/crates/app/tests/ui/settings.rs at
//! aa0908a79. How a message looks and what a press on it does is in scripts/.

#![allow(clippy::disallowed_methods, reason = "a test reads its fixture")]

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use vibest_api::types::SessionNeeds;
use vibest_client::alerts::{News, news, sound_of};
use vibest_client::fake::FakeVibestd;
use vibest_client::live::{Live, Snapshot};
use vibest_state::identity::RowId;
use vibest_state::model::{AgentStatus, Session};

/// What the client knows once the sessions of the fixture are listed.
async fn listed() -> Snapshot {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/machines.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let (live, mut snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    tokio::spawn(live.run());
    let listed = snapshots.wait_for(|snapshot| !snapshot.state.sessions.is_empty());
    let listed = tokio::time::timeout(Duration::from_secs(5), listed).await.unwrap();
    Snapshot::clone(&listed.unwrap())
}

fn is_main(session: &Session) -> bool {
    !session.is_helper()
}

fn told(before: &Snapshot, after: &Snapshot, looking: &[&RowId]) -> Vec<News> {
    let news = news(before, after, looking).into_iter();
    news.map(|(news, _)| news).collect()
}

#[tokio::test]
async fn an_agent_that_waits_or_has_finished_is_told_unless_it_is_in_front() {
    let listed = listed().await;
    let with = |needs: Option<SessionNeeds>| {
        let mut snapshot = listed.clone();
        let session = snapshot
            .state
            .sessions
            .iter_mut()
            .find(|session| is_main(session))
            .unwrap();
        session.session.needs = Some(needs);
        session.status = AgentStatus::Idle;
        snapshot
    };
    let works = with(None);
    let asks = with(Some(SessionNeeds::Answer));
    let finished = with(Some(SessionNeeds::Look));
    assert_eq!(told(&works, &asks, &[]), [News::NeedsYou]);
    assert_eq!(told(&works, &finished, &[]), [News::Finished]);
    let mut failed = finished.clone();
    let session = failed
        .state
        .sessions
        .iter_mut()
        .find(|session| is_main(session))
        .unwrap();
    let last = json!({ "executionId": 1, "outcome": "failed", "summary": "usage limit reached", "endedAt": 1 });
    session.session.execution = serde_json::from_value(last).unwrap();
    session.status = AgentStatus::Working;
    assert_eq!(told(&works, &failed, &[]), [News::NeedsYou]);
    let before = failed.clone();
    let session = failed
        .state
        .sessions
        .iter_mut()
        .find(|session| is_main(session))
        .unwrap();
    session.status = AgentStatus::Error;
    assert_eq!(told(&before, &failed, &[]), [], "its terminal says it too");
    assert_eq!(told(&asks, &works, &[]), []);

    let agent = listed.state.sessions.iter().find(|session| is_main(session)).unwrap();
    let pane = agent.key();
    assert_eq!(told(&works, &asks, &[&pane]), []);
    assert_eq!(told(&works, &finished, &[&pane]), []);
}

#[tokio::test]
async fn a_turn_that_says_nothing_ends_without_a_sound_and_of_a_bot_without_a_word() {
    let listed = listed().await;
    let with = |needs: Option<SessionNeeds>, runtime: &str, outcome: &str, summary: &str| {
        let mut snapshot = listed.clone();
        let mut sessions = snapshot.state.sessions.iter_mut();
        let session = sessions.find(|session| is_main(session)).unwrap();
        session.session.needs = Some(needs);
        session.status = AgentStatus::Idle;
        session.session.runtime = runtime.into();
        let last = json!({ "executionId": 1, "outcome": outcome, "summary": summary, "endedAt": 1 });
        session.session.execution = serde_json::from_value(last).unwrap();
        snapshot
    };
    let ended = |runtime, outcome, summary| {
        let (before, after) = (
            with(None, runtime, outcome, summary),
            with(Some(SessionNeeds::Look), runtime, outcome, summary),
        );
        let news = news(&before, &after, &[]);
        (news.first().map(|(news, _)| *news), sound_of(&news))
    };
    let (finished, needs_you) = (Some(News::Finished), Some(News::NeedsYou));
    assert_eq!(ended("hc", "completed", "Done."), (finished, finished));
    assert_eq!(ended("hc", "completed", ""), (finished, None));
    assert_eq!(ended("none", "completed", "Done."), (finished, finished));
    assert_eq!(ended("none", "completed", ""), (None, None));
    assert_eq!(ended("none", "failed", ""), (needs_you, needs_you));
}

#[tokio::test]
async fn a_status_that_comes_after_its_session_is_no_news() {
    let listed = listed().await;
    let with = |status: AgentStatus| {
        let mut snapshot = listed.clone();
        let mut sessions = snapshot.state.sessions.iter_mut();
        let session = sessions.find(|session| is_main(session)).unwrap();
        // Its vibestd does not keep what it needs.
        session.session.needs = None;
        session.status = status;
        snapshot
    };
    let (unread, works, asks) = (AgentStatus::Unknown, AgentStatus::Working, AgentStatus::Blocked);
    assert_eq!(told(&with(unread), &with(asks), &[]), []);
    assert_eq!(told(&with(works), &with(asks), &[]), [News::NeedsYou]);
}

#[tokio::test]
async fn a_helper_is_told_when_it_asks_and_not_when_it_ends() {
    let listed = listed().await;
    let with = |needs: Option<SessionNeeds>, outcome: &str| {
        let mut snapshot = listed.clone();
        let mut sessions = snapshot.state.sessions.iter_mut();
        let session = sessions.find(|session| is_main(session)).unwrap();
        session.parent = Some("ses_000000000099FixtureFixture".into());
        session.session.needs = Some(needs);
        session.status = AgentStatus::Idle;
        let last = json!({ "executionId": 1, "outcome": outcome, "summary": "", "endedAt": 1 });
        session.session.execution = serde_json::from_value(last).unwrap();
        snapshot
    };
    let works = with(None, "completed");
    let asks = with(Some(SessionNeeds::Answer), "completed");
    assert_eq!(told(&works, &asks, &[]), [News::NeedsYou]);
    assert_eq!(told(&asks, &works, &[]), []);
    assert_eq!(told(&works, &with(Some(SessionNeeds::Look), "completed"), &[]), []);
    assert_eq!(told(&works, &with(Some(SessionNeeds::Look), "failed"), &[]), []);
}

#[tokio::test]
async fn each_question_of_an_agent_is_told_once() {
    let listed = listed().await;
    let agent = listed.state.sessions.iter().find(|session| is_main(session)).unwrap();
    let (on, id) = (agent.environment_id().to_owned(), agent.id().to_owned());
    let project = agent.session.project_id.clone();
    let with = |needs: Option<SessionNeeds>, items: &[&str]| {
        let mut snapshot = listed.clone();
        let mut sessions = snapshot.state.sessions.iter_mut();
        let session = sessions.find(|session| session.is(&on, &id)).unwrap();
        session.session.needs = Some(needs);
        session.status = AgentStatus::Idle;
        let item = |item: &&str| {
            let info = json!({
                "attentionId": item, "projectId": project, "sessionId": id, "issueId": null, "summary": "Which one?",
                "ui": null, "createdAt": 1, "updatedAt": 1, "resolvedAt": null,
            });
            serde_json::from_value(info).unwrap()
        };
        snapshot.attention.insert(on.clone(), items.iter().map(item).collect());
        snapshot
    };
    let (first, second) = ("att_000000000001FixtureFixture", "att_000000000002FixtureFixture");
    let answer = Some(SessionNeeds::Answer);
    let (works, asks) = (with(None, &[]), with(answer, &[first]));
    // The first question changes what the session needs, and the two come one after the other.
    assert_eq!(told(&works, &asks, &[]), [News::NeedsYou]);
    assert_eq!(told(&with(answer, &[]), &asks, &[]), []);
    assert_eq!(told(&works, &with(None, &[first]), &[]), []);

    let asks_more = with(answer, &[second, first]);
    assert_eq!(told(&asks, &asks_more, &[]), [News::NeedsYou]);
    assert_eq!(told(&asks_more, &asks_more, &[]), []);
    assert_eq!(told(&asks_more, &asks, &[]), []);
    assert_eq!(told(&asks, &asks_more, &[&RowId::session(&on, &id)]), []);
}
