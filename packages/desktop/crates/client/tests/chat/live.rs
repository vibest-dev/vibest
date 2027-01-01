//! Live text and reasoning settling when a page arrives before the end event or before the stream replay.

use super::*;

const REPLY: &str = "Verified the Mermaid diagram and HTML preview.";

fn assistant_text(id: &str, execution_id: i64, text: &str) -> Value {
    json!({
        "id": id,
        "role": "assistant",
        "metadata": { "harness": "claude", "executionId": execution_id },
        "parts": [{ "type": "text", "text": text }],
    })
}

fn idle_turn(execution_id: i64) -> Value {
    let mut idle = end();
    idle["id"] = json!(format!("idle:{execution_id}"));
    idle["metadata"]["executionId"] = json!(execution_id);
    idle
}

#[tokio::test]
async fn a_reply_is_not_kept_live_when_the_page_arrives_before_the_end_event() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let live = format!("GET /api/event?sessionId={ID}");

    vibestd.stream(&live, &writes("started", json!({})));
    vibestd.stream(&live, &writes("delta", json!({ "delta": REPLY })));
    shows(&mut store, &woken, |store| {
        store.chat_live(&pane).next().map(|w| w.text.as_str()) == Some(REPLY)
    })
    .await;

    let mut next = page();
    next["data"]
        .as_array_mut()
        .unwrap()
        .insert(0, assistant_text("c41:6000", 5, REPLY));
    next["data"].as_array_mut().unwrap().insert(0, idle_turn(5));
    next["cursor"]["previous"] = json!("newer:c41:6000");
    vibestd.data().answers.insert(since(), next);
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |store| messages(store, &pane) == 7).await;

    assert_eq!(
        store.chat_live(&pane).count(),
        0,
        "the page already has the reply before session.text.ended"
    );

    let read_route = format!("GET {CHAT}/message");
    let reads = vibestd.asked(&read_route).len();
    let empty_newer = json!({ "data": [], "cursor": { "previous": "newer:c41:6000", "next": null } });
    vibestd
        .data()
        .answers
        .insert(format!("GET {CHAT}/message?cursor=newer%3Ac41%3A6000"), empty_newer);
    vibestd.stream(&live, &writes("ended", json!({})));
    vibestd.stream(
        &live,
        &event("session.text.started", json!({ "sessionId": ID, "ordinal": 1 })),
    );
    vibestd.stream(
        &live,
        &event(
            "session.text.delta",
            json!({ "sessionId": ID, "ordinal": 1, "delta": "Next." }),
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

#[tokio::test]
async fn a_reply_is_not_kept_live_when_the_page_arrives_before_the_stream_events() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let live = format!("GET /api/event?sessionId={ID}");

    let mut next = page();
    next["data"]
        .as_array_mut()
        .unwrap()
        .insert(0, assistant_text("c41:6000", 5, REPLY));
    next["data"].as_array_mut().unwrap().insert(0, idle_turn(5));
    next["cursor"]["previous"] = json!("newer:c41:6000");
    vibestd.data().answers.insert(since(), next);
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |store| messages(store, &pane) == 7).await;

    let empty_newer = json!({ "data": [], "cursor": { "previous": "newer:c41:6000", "next": null } });
    vibestd
        .data()
        .answers
        .insert(format!("GET {CHAT}/message?cursor=newer%3Ac41%3A6000"), empty_newer);
    let reads = store.chat_reads(&pane);
    vibestd.stream(&live, &writes("started", json!({})));
    vibestd.stream(&live, &writes("delta", json!({ "delta": REPLY })));
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |store| store.chat_reads(&pane) > reads).await;
    assert_eq!(
        store.chat_live(&pane).count(),
        0,
        "a late stream replay of an already-recorded reply does not duplicate it"
    );

    let reads = store.chat_reads(&pane);
    vibestd.stream(&live, &writes("ended", json!({})));
    vibestd.stream(&live, &changed());
    shows(&mut store, &woken, |store| store.chat_reads(&pane) > reads).await;
    assert_eq!(store.chat_live(&pane).count(), 0);
}
