//! A bot as the window has it: a page above the projects, and what the person says there.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_client::alerts::Alerts;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::settings::Settings;
use vibest_client::store::{Page, Store};
use vibest_state::composer::Letter;
use vibest_state::identity::{Field, ProjectKey, RowId};

use playing::{store_running, until};

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const ID: &str = "ses_2ab7c0b07001JunoJunoJunoJu";
const AGENT: &str = "ses_2ab7c0315001Qm4RtY8uIoPaSd";
const CHAT: &str = "/api/experimental/session/ses_2ab7c0b07001JunoJunoJunoJu";
const SEND: &str = "POST /api/session/ses_2ab7c0b07001JunoJunoJunoJu/send";
const SEEN: &str = "POST /api/session/ses_2ab7c0b07001JunoJunoJunoJu/mark-seen";
const RESOLVE: &str = "POST /api/attention/resolve";
const ASKED: &str = "GET /api/attention 00000000-0000-4000-8000-000000000001";

/// The store with the page of the bot open and its conversation read.
async fn opened(change: impl FnOnce(&mut Value)) -> (FakeVibestd, Store, Arc<Notify>, RowId) {
    let mut fixture = serde_json::from_str(include_str!("../../state/fixtures/bot.json")).unwrap();
    change(&mut fixture);
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open_session(LOCAL, ID);
    let pane = store.bot_pane().unwrap().clone();
    store.show_chat(&pane);
    shows(&mut store, &woken, |store| store.chat(&pane).is_some()).await;
    (vibestd, store, woken, pane)
}

/// The bot in vibestd's list of sessions.
fn bot_of(fixture: &mut Value) -> &mut Value {
    let steps = fixture["steps"].as_array_mut().unwrap();
    let lists = steps.iter_mut().find_map(|step| step.get_mut("lists")).unwrap();
    lists["sessions"].as_array_mut().unwrap().last_mut().unwrap()
}

async fn shows(store: &mut Store, woken: &Notify, shown: impl Fn(&Store) -> bool) {
    until(woken, || {
        store.poll();
        shown(store)
    })
    .await;
}

#[tokio::test]
async fn a_bot_has_a_page_and_stands_in_no_list_of_projects() {
    let (_, mut store, _, pane) = opened(|_| {}).await;
    assert_eq!(pane, RowId::session(LOCAL, ID));
    let names: Vec<&str> = store.groups().iter().map(|group| group.name.as_str()).collect();
    assert_eq!(names, ["shop"]);
    assert!(
        store.is_chat(&pane) && !store.has_chat(&pane),
        "there is no terminal to switch to"
    );
    assert!(store.group().is_none() && store.project().is_none(), "it has no panel");

    store.open(Page::Attention);
    assert!(store.leave_page());
    assert_eq!(store.bot_pane(), Some(&pane), "Attention leads back to it");
    store.open_session(LOCAL, AGENT);
    assert_eq!(store.group().unwrap().name, "shop");
}

#[tokio::test]
async fn what_the_person_writes_goes_into_the_turn_of_the_bot() {
    let (vibestd, mut store, woken, pane) = opened(|_| {}).await;
    let answer = json!({ "sessionId": ID });
    vibestd.data().answers.insert(SEND.into(), answer);
    let letter = Letter {
        text: "And the shop?".into(),
        files: vec![],
    };
    let count = store.chat(&pane).unwrap().messages.len();
    store.send_chat(&Field::Message { row: pane.clone() }, letter).unwrap();
    assert!(store.writes_back(&pane), "at once");
    assert_eq!(store.chat(&pane).unwrap().messages.len(), count + 1);
    until(&woken, || {
        store.poll();
        !vibestd.asked(SEND).is_empty()
    })
    .await;
    let sent = vibestd.asked(SEND).pop().unwrap().body.unwrap();
    assert_eq!(
        (&sent["text"], &sent["delivery"]),
        (&json!("And the shop?"), &json!("steer"))
    );
}

#[tokio::test]
async fn words_answer_the_one_question_that_a_bot_waits_with() {
    let asks = |fixture: &mut Value| {
        let question = |id: &str, at: i64, resolved_at: Value| {
            json!({ "attentionId": id, "projectId": "prj_2ab7c0000002JunoJunoJunoJu", "sessionId": ID, "issueId": null,
                "summary": "Shall I merge it?", "ui": null, "createdAt": at, "updatedAt": at, "resolvedAt": resolved_at })
        };
        let open = question("att_000000000002FixtureFixture", 9, Value::Null);
        let over = question("att_000000000001FixtureFixture", 5, json!(6));
        fixture["answers"][ASKED] = json!({ "data": [open], "cursor": {} });
        fixture["answers"][format!("{ASKED} prj_2ab7c0000002JunoJunoJunoJu")] =
            json!({ "data": [open, over], "cursor": {} });
    };
    let (vibestd, mut store, woken, pane) = opened(asks).await;
    let open = |store: &Store| -> Vec<bool> { store.questions(&pane).iter().map(|each| each.is_open).collect() };
    shows(&mut store, &woken, |store| open(store) == [false, true]).await;

    let letter = Letter {
        text: "Not yet.".into(),
        files: vec![],
    };
    store.send_chat(&Field::Message { row: pane.clone() }, letter).unwrap();
    shows(&mut store, &woken, |store| open(store) == [false, false]).await;
    let sent = vibestd.asked(RESOLVE).pop().unwrap().body.unwrap();
    assert_eq!(
        (&sent["attentionId"], &sent["message"]),
        (&json!("att_000000000002FixtureFixture"), &json!("Not yet."))
    );
    assert!(vibestd.asked(SEND).is_empty(), "it goes once");
}

#[tokio::test]
async fn what_stands_beside_a_bot_is_opened_and_closed_for_itself() {
    let (_, mut store, _, _) = opened(|_| {}).await;
    assert!(!store.has_side(), "closed at first");
    store.toggle_side();
    assert!(store.has_side());
    store.open_session(LOCAL, AGENT);
    let project = store.has_side();
    store.toggle_side();
    assert_eq!(store.has_side(), !project);
    store.open_session(LOCAL, ID);
    assert!(store.has_side(), "as it was left");
    let saved = store.saved();
    let (_, mut again, _, _) = opened(|_| {}).await;
    again.restore(saved);
    assert!(again.has_side(), "also after a restart");
}

#[tokio::test]
async fn a_narrow_window_has_room_for_the_sidebar_or_the_right_side() {
    let (_, mut store, _, _) = opened(|_| {}).await;
    assert!(store.sidebar_open(900.));
    store.toggle_side();
    assert!(store.sidebar_open(1200.) && !store.sidebar_open(900.));
    store.toggle_sidebar(900.);
    assert!(store.sidebar_open(900.) && !store.has_side());
    store.toggle_sidebar(900.);
    assert!(!store.sidebar_open(900.) && !store.has_side());
}

#[tokio::test]
async fn a_message_that_got_no_answer_is_said_again() {
    let failed = |fixture: &mut Value| {
        let data = json!({ "outcome": "failed", "allocatedAt": 1, "endedAt": 2, "files": [],
            "commands": { "total": 0, "failed": 0 } });
        let end = json!({ "id": "idle:44", "role": "system", "metadata": { "harness": "claude", "executionId": 44 },
            "parts": [{ "type": "data-vibest-idle", "data": data }] });
        let page = &mut fixture["answers"][format!("GET {CHAT}/message")]["data"];
        page.as_array_mut().unwrap().insert(0, end);
    };
    let (vibestd, mut store, woken, pane) = opened(failed).await;
    vibestd.data().answers.insert(SEND.into(), json!({ "sessionId": ID }));
    assert!(!store.writes_back(&pane));
    store.say_again(&pane);
    until(&woken, || {
        store.poll();
        !vibestd.asked(SEND).is_empty()
    })
    .await;
    let sent = vibestd.asked(SEND).pop().unwrap().body.unwrap();
    assert_eq!(sent["text"], "Nice. Please start with the gift cards.");
}

#[tokio::test]
async fn vibestd_hears_once_that_the_person_read_what_the_bot_wrote() {
    let unread = |fixture: &mut Value| bot_of(fixture)["needs"] = json!("look");
    let (vibestd, mut store, woken, pane) = opened(unread).await;
    vibestd.data().answers.insert(SEEN.into(), json!({ "sessionId": ID }));
    assert!(store.has_written(&pane));
    assert_eq!(store.unread_bot(), Some(&pane));
    store.read_bot(&pane);
    assert_eq!(store.unread_bot(), None);
    until(&woken, || !vibestd.asked(SEEN).is_empty()).await;
    store.open(Page::Project(ProjectKey::repository("github.com/me/shop")));
    assert_eq!(store.unread_bot(), None, "it is not on screen");
}

#[tokio::test]
async fn an_old_mark_that_comes_back_after_a_silent_turn_is_no_news() {
    let mut bot = Value::Null;
    let unread = |fixture: &mut Value| {
        bot_of(fixture)["needs"] = json!("look");
        bot = bot_of(fixture).clone();
    };
    let (vibestd, mut store, woken, pane) = opened(unread).await;
    let settings = Settings {
        sounds: false,
        ..Settings::default()
    };
    let mut alerts = Alerts::new(&store);
    let mut told = vec![];
    for (turn, says) in [(44, ""), (45, "The shop is open.")] {
        // vibestd takes the mark away while the bot works.
        for (outcome, summary, needs) in [(None, "", None), (Some("completed"), says, Some("look"))] {
            bot["needs"] = json!(needs);
            bot["execution"] = json!({ "executionId": turn, "outcome": outcome, "summary": summary, "endedAt": outcome.map(|_| turn) });
            vibestd.say(&[json!({
                "type": "session.updated", "eventId": format!("evt_{:012}FixtureFixture", told.len() + 1),
                "createdAt": turn, "environmentId": LOCAL, "data": { "session": bot },
            })]);
            shows(&mut store, &woken, |store| store.has_written(&pane) == needs.is_some()).await;
            told.push(alerts.follow(&store, &settings, false).len());
        }
    }
    assert_eq!(told, [0, 0, 0, 1], "only the turn that says something");
}

#[tokio::test]
async fn a_message_that_did_not_get_there_is_sent_again_as_the_same_one() {
    let (vibestd, mut store, woken, pane) = opened(|_| {}).await;
    let refused = json!({ "_tag": "SessionNotFound", "message": "Vibest is starting again" });
    vibestd.data().answers.insert(SEND.into(), refused);
    let letter = Letter {
        text: "And the shop?".into(),
        files: vec![],
    };
    store.send_chat(&Field::Message { row: pane.clone() }, letter).unwrap();
    let unsent = |store: &Store| {
        let mut waiting = store.chat(&pane)?.waiting.iter();
        waiting.find(|each| each.failed.is_some()).map(|each| each.id)
    };
    shows(&mut store, &woken, |store| unsent(store).is_some()).await;
    assert!(!store.writes_back(&pane), "nobody has it");

    vibestd.data().answers.insert(SEND.into(), json!({ "sessionId": ID }));
    let id = unsent(&store).unwrap();
    store.send_again(&pane, id);
    assert_eq!(unsent(&store), None);
    assert!(store.writes_back(&pane));
    shows(&mut store, &woken, |_| vibestd.asked(SEND).len() == 2).await;
    let sent = vibestd.asked(SEND).into_iter().map(|each| each.body.unwrap());
    let sent: Vec<Value> = sent.collect();
    assert_eq!(sent[0]["requestId"], sent[1]["requestId"]);
    assert_eq!(sent[1]["text"], "And the shop?");
}
