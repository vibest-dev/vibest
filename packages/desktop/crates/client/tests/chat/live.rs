//! Live text settling when a page arrives with the reply before `session.text.ended`.

use super::*;

const REPLY: &str = "Verified the Mermaid diagram and HTML preview.";

#[tokio::test]
async fn a_reply_is_not_kept_live_when_the_page_arrives_before_the_end_event() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let live = format!("GET /api/event?sessionId={ID}");

    vibestd.stream(
        &live,
        &event("session.reasoning.started", json!({ "sessionId": ID, "ordinal": 0 })),
    );
    vibestd.stream(
        &live,
        &event("session.text.started", json!({ "sessionId": ID, "ordinal": 1 })),
    );
    vibestd.stream(
        &live,
        &event(
            "session.text.delta",
            json!({ "sessionId": ID, "ordinal": 1, "delta": "Verified" }),
        ),
    );
    shows(&mut store, &woken, |store| {
        store.chat_live(&pane).any(|w| w.text == "Verified")
    })
    .await;

    let mut next = page();
    let said = json!({
        "id": "c41:6000",
        "role": "assistant",
        "metadata": { "harness": "claude", "executionId": 5 },
        "parts": [{ "type": "text", "text": REPLY }],
    });
    next["data"].as_array_mut().unwrap().insert(0, said);
    next["data"].as_array_mut().unwrap().insert(0, end());
    next["cursor"]["previous"] = json!("newer:c41:6000");
    vibestd.data().answers.insert(since(), next);
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |store| messages(store, &pane) == 7).await;

    assert_eq!(
        store.chat_live(&pane).count(),
        0,
        "the page already has the reply and its thought before session.text.ended"
    );

    let read_route = format!("GET {CHAT}/message");
    let reads = vibestd.asked(&read_route).len();
    vibestd.stream(
        &live,
        &event(
            "session.text.delta",
            json!({ "sessionId": ID, "ordinal": 1, "delta": " the Mermaid diagram and HTML preview." }),
        ),
    );
    vibestd.stream(
        &live,
        &event("session.reasoning.ended", json!({ "sessionId": ID, "ordinal": 0 })),
    );
    vibestd.stream(
        &live,
        &event("session.text.ended", json!({ "sessionId": ID, "ordinal": 1 })),
    );
    vibestd.stream(
        &live,
        &event("session.text.started", json!({ "sessionId": ID, "ordinal": 2 })),
    );
    vibestd.stream(
        &live,
        &event(
            "session.text.delta",
            json!({ "sessionId": ID, "ordinal": 2, "delta": "Next." }),
        ),
    );
    shows(&mut store, &woken, |store| {
        store.chat_live(&pane).next().map(|w| w.text.as_str()) == Some("Next.")
    })
    .await;
    assert_eq!(
        vibestd.asked(&read_route).len(),
        reads,
        "no second page read is triggered for a reply already in the page"
    );
}
