//! Integration tests for Piece 5 post-send page feedback: busy agent + two messages one after another, 9 s auto-clear
//! paused while hovering or while Before is on, and Piece 3 fallback for unconfirmed sessions.

use rune::{Key, KeyEvent, Mods, Runtime, Tx};
use serde_json::{Value, json};
use vibest_kernel::App;

use super::WEB;
use super::feedback::{self, BarFeedback};
use super::feedback_view;
use super::tests::{ENV, HELPER_B, focus_fixture, open_html_tab};
use crate::preview::Target;

fn step(rt: &mut Runtime<App>, t: &mut f64) {
    for _ in 0..4 {
        *t += 1.0 / 60.0;
        rt.frame(*t);
        rt.settle_all();
    }
}

async fn wait_for(woken: &tokio::sync::Notify, what: &str, mut done: impl FnMut() -> bool) {
    let wait = async {
        while !done() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(5), wait)
        .await
        .unwrap_or_else(|_| panic!("timed out waiting for: {what}"));
}

fn send_event_enqueued(session: &str, msg_id: i64, req_id: &str) -> Value {
    json!({
        "type": "session.inbox.enqueued",
        "eventId": format!("evt_000000000{msg_id:03}FixtureFixture"),
        "createdAt": 1799999990000_i64 + msg_id,
        "environmentId": ENV,
        "durable": { "aggregateId": session, "seq": msg_id, "version": 4 },
        "data": {
            "sessionId": session,
            "messageId": msg_id,
            "requestId": req_id,
            "sender": { "type": "user" },
            "text": "Comments",
            "delivery": "queue",
            "sourceEnvironmentId": ENV,
        }
    })
}

fn send_event_delivered(session: &str, msg_id: i64, exec_id: i64) -> Value {
    json!({
        "type": "session.inbox.delivered",
        "eventId": format!("evt_000000001{msg_id:03}FixtureFixture"),
        "createdAt": 1799999991000_i64 + msg_id,
        "environmentId": ENV,
        "durable": { "aggregateId": session, "seq": msg_id + 100, "version": 1 },
        "data": {
            "sessionId": session,
            "messageId": msg_id,
            "recipientExecutionId": exec_id,
        }
    })
}

fn send_event_completed(session: &str, exec_id: i64) -> Value {
    json!({
        "type": "session.execution.completed",
        "eventId": format!("evt_000000002{exec_id:03}FixtureFixture"),
        "createdAt": 1799999992000_i64 + exec_id,
        "environmentId": ENV,
        "durable": { "aggregateId": session, "seq": exec_id + 200, "version": 1 },
        "data": {
            "sessionId": session,
            "executionId": exec_id,
        }
    })
}

fn click_and_send(rt: &mut Runtime<App>, id: Target, t: &mut f64, words: &str) {
    rt.state[&WEB].live.get_mut(&id).expect("live").pointing = true;
    step(rt, t);
    let capture = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-marks-capture"))
        .expect("capture")
        .rect;
    rt.pointer_down(capture[0] + 40.0, capture[1] + 40.0);
    step(rt, t);
    rt.pointer_up(capture[0] + 40.0, capture[1] + 40.0);
    step(rt, t);
    id.comments_mut(&mut rt.state).words.replace_text(words);
    step(rt, t);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    step(rt, t);
}

#[tokio::test]
async fn busy_agent_and_two_messages_track_independently_and_pause_clear_on_hover() {
    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab(&vibestd).await;
    let key = vibest_client::store::doc_review_key(&file);
    let route = format!("POST /api/session/{HELPER_B}/send");
    let mut t = 1.0;

    // Message 1 sent while agent is busy in execution 4.
    click_and_send(&mut rt, id, &mut t, "First comment.");
    wait_for(&woken, "send 1 request", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        !vibestd.asked(&route).is_empty() && !rt.state[&vibest_client::store::STORE].is_sending_comments(&key)
    })
    .await;
    let req1 = vibestd.asked(&route)[0]
        .body
        .as_ref()
        .and_then(|b| b.get("requestId"))
        .and_then(Value::as_str)
        .expect("requestId 1")
        .to_owned();

    vibestd.say(&[
        send_event_enqueued(HELPER_B, 10, &req1),
        // Prior busy turn 4 ends: must NOT mark message 1 as Answered!
        send_event_completed(HELPER_B, 4),
    ]);
    wait_for(&woken, "batch 1 working", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        matches!(feedback::bar_state(&rt.state, &key), Some(BarFeedback::Working { .. }))
    })
    .await;
    assert!(
        matches!(
            feedback::bar_state(&rt.state, &key),
            Some(BarFeedback::Working { count: 1, .. })
        ),
        "finishing earlier busy turn must keep working state"
    );

    // Turn 5 picks up message 1.
    vibestd.say(&[send_event_delivered(HELPER_B, 10, 5)]);
    wait_for(&woken, "req1 delivered to turn 5", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        matches!(
            rt.state[&vibest_client::store::STORE].page_turn(&req1),
            Some(vibest_state::comments::TurnStage::Working { execution_id: 5, .. })
        )
    })
    .await;

    // Send message 2 while turn 5 is still running.
    click_and_send(&mut rt, id, &mut t, "Second comment.");
    wait_for(&woken, "send 2 request", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        vibestd.asked(&route).len() == 2 && !rt.state[&vibest_client::store::STORE].is_sending_comments(&key)
    })
    .await;
    let req2 = vibestd.asked(&route)[1]
        .body
        .as_ref()
        .and_then(|b| b.get("requestId"))
        .and_then(Value::as_str)
        .expect("requestId 2")
        .to_owned();
    vibestd.say(&[send_event_enqueued(HELPER_B, 11, &req2)]);
    wait_for(&woken, "req2 enqueued", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        matches!(
            rt.state[&vibest_client::store::STORE].page_turn(&req2),
            Some(vibest_state::comments::TurnStage::Waiting { message_id: 11 })
        )
    })
    .await;

    // Turn 5 finishes: message 2 is still Waiting so the bar MUST still show Working (for batch 2).
    vibestd.say(&[send_event_completed(HELPER_B, 5)]);
    wait_for(&woken, "req1 answered by turn 5", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        matches!(
            rt.state[&vibest_client::store::STORE].page_turn(&req1),
            Some(vibest_state::comments::TurnStage::Answered { execution_id: 5, .. })
        )
    })
    .await;
    assert!(matches!(
        feedback::bar_state(&rt.state, &key),
        Some(BarFeedback::Working { count: 1, .. })
    ));

    // Turn 6 takes message 2 and finishes -> bar becomes Answered.
    vibestd.say(&[send_event_delivered(HELPER_B, 11, 6), send_event_completed(HELPER_B, 6)]);
    wait_for(&woken, "batch 2 answered by turn 6", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        matches!(feedback::bar_state(&rt.state, &key), Some(BarFeedback::Answered { .. }))
    })
    .await;

    // Hovering the bar pauses the 9-second auto-clear.
    feedback::set_bar_hovered(&mut rt.state, id, true);
    t += 10.0;
    rt.frame(t);
    assert!(
        matches!(feedback::bar_state(&rt.state, &key), Some(BarFeedback::Answered { .. })),
        "hovering bar must postpone 9 s auto-clear"
    );

    // Before also pauses the 9-second auto-clear once hover leaves.
    feedback::set_bar_hovered(&mut rt.state, id, false);
    feedback_view::toggle_before(&mut rt.state, id, &mut Tx::default());
    t += 10.0;
    rt.frame(t);
    assert!(
        matches!(feedback::bar_state(&rt.state, &key), Some(BarFeedback::Answered { .. })),
        "Before mode must postpone 9 s auto-clear"
    );

    // Turning Before off lets the 9-second timer clear the answered overlay cleanly.
    feedback_view::toggle_before(&mut rt.state, id, &mut Tx::default());
    t += 10.0;
    rt.frame(t);
    assert!(
        feedback::bar_state(&rt.state, &key).is_none(),
        "answered overlay must clear after 9 s when unhovered and Before is off"
    );
}

#[tokio::test]
async fn unconfirmed_session_falls_back_to_sent_notice_and_clears_marks() {
    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab(&vibestd).await;
    let key = vibest_client::store::doc_review_key(&file);
    let route = format!("POST /api/session/{HELPER_B}/send");
    let mut t = 1.0;

    // Send with NO session.inbox.enqueued SSE event (simulating an older server / untracked session).
    click_and_send(&mut rt, id, &mut t, "Fallback check.");
    wait_for(&woken, "unconfirmed send request", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        !vibestd.asked(&route).is_empty()
    })
    .await;

    // Wait for the 350 ms confirmation grace timer -> falls back to "Sent to Helper B" and clears feedback.
    wait_for(&woken, "page-bar-sent fallback", || {
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.settle_all();
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-bar-sent"))
    })
    .await;
    assert!(feedback::bar_state(&rt.state, &key).is_none());
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("page-marks-sent-1")),
        "unconfirmed session must clear marks rather than showing a check"
    );
}
