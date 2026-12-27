//! The chat of a session whose Vibest is older than the client and knows none of the calls of a chat, as 0.0.8 does.

use vibest_state::model::HERE_WITHIN;

use super::*;

const ELSEWHERE: &str = "00000000-0000-4000-8000-000000000002";

fn refusal(tag: &str) -> Value {
    json!({ "_tag": tag, "message": "No such call" })
}

/// The fixture with every call of a chat refused like this.
fn without_chat(tag: &str) -> Value {
    let mut old = fixture();
    let answers = old["answers"].as_object_mut().unwrap();
    for (_, answer) in answers.iter_mut().filter(|(call, _)| call.contains("/experimental/")) {
        *answer = refusal(tag);
    }
    old
}

/// How often the messages and what waits were asked for.
fn reads(vibestd: &FakeVibestd) -> [usize; 2] {
    ["message", "inbox"].map(|part| vibestd.asked(&format!("GET {CHAT}/{part}")).len())
}

#[tokio::test]
async fn an_old_vibest_is_asked_once_until_it_connects_again() {
    let (vibestd, mut store, woken, pane) = store_over(&without_chat("EndpointNotFound")).await;
    let needs = format!("Chat needs a newer Vibest on {HERE_WITHIN}.");
    assert_eq!(store.chat_needs(&pane), Some(needs));

    let theirs = json!({ "messageId": 10, "sender": { "type": "user" }, "text": "Go on", "delivery": "queue",
        "sourceEnvironmentId": LOCAL });
    tell(&vibestd, &store, durable("inbox.enqueued", theirs)).await;
    let taken = durable("inbox.delivered", json!({ "messageId": 10, "recipientExecutionId": 5 }));
    tell(&vibestd, &store, taken).await;
    let over = durable("execution.completed", json!({ "executionId": 5 }));
    tell(&vibestd, &store, over).await;

    // It is upgraded, and its stream begins again.
    let knows = fixture()["answers"].as_object().unwrap().clone();
    vibestd.data().answers.extend(knows);
    tell(&vibestd, &store, event("server.connected", json!({ "stream": "s2" }))).await;
    shows(&mut store, &woken, |store| messages(store, &pane) == 5).await;
    assert_eq!(store.chat_needs(&pane), None);
    assert_eq!(reads(&vibestd), [2, 2], "when it was opened, and when it connected");
    // The stream of everything, and twice that of the session.
    while vibestd.asked("GET /api/event").len() < 3 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn the_computer_with_the_old_vibest_is_named() {
    // The Vibest here says for another one that it does not know a call. When it is too old itself, it knows none.
    for (tag, machine) in [("EnvironmentIncompatible", "studio"), ("EndpointNotFound", HERE_WITHIN)] {
        let mut old = without_chat(tag);
        let studio = json!({ "name": "studio", "environmentId": LOCAL, "status": "connected",
            "target": { "type": "ssh", "destination": "me@studio" } });
        old["steps"][0]["inventory"] = json!({ "environmentId": ELSEWHERE, "data": [studio] });
        let mut here = event("server.connected", json!({ "stream": "s1" }));
        here["environmentId"] = json!(ELSEWHERE);
        old["steps"].as_array_mut().unwrap().push(json!({ "event": here }));
        old["answers"][format!("GET /api/event?sessionId={ID}")] = refusal(tag);
        let (_vibestd, store, _, pane) = store_over(&old).await;
        let needs = format!("Chat needs a newer Vibest on {machine}.");
        assert_eq!(store.chat_needs(&pane), Some(needs));
    }
}
