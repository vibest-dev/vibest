//! What the agent asks: the lists that are read once, and the events that change them.

use super::*;

/// What the agent asks before it runs a command.
pub fn permission(id: &str) -> Value {
    json!({ "id": id, "action": "command", "title": "Push", "detail": "git push", "facts": [], "always": null })
}

/// That it was answered.
pub fn replied(id: &str) -> Value {
    event("permission.replied", json!({ "sessionId": ID, "requestId": id }))
}

#[tokio::test]
async fn what_an_agent_asks_is_read_once_and_then_comes_with_the_events() {
    let list = format!("GET {CHAT}/permission");
    let mut asks = fixture();
    asks["answers"][&list] = json!({ "data": [permission("req_1")], "cursor": {} });
    let (vibestd, mut store, woken, pane) = store_over(&asks).await;
    let ids = |store: &Store| -> Vec<String> { store.all_asked(&pane).iter().map(|ask| ask.id().into()).collect() };
    shows(&mut store, &woken, |store| ids(store) == ["req_1"]).await;

    let next = event(
        "permission.asked",
        json!({ "sessionId": ID, "permission": permission("req_2") }),
    );
    tell(&vibestd, &store, next).await;
    shows(&mut store, &woken, |store| ids(store) == ["req_1", "req_2"]).await;
    tell(&vibestd, &store, replied("req_1")).await;
    shows(&mut store, &woken, |store| ids(store) == ["req_2"]).await;
    assert_eq!(vibestd.asked(&list).len(), 1);

    vibestd
        .data()
        .answers
        .insert(list.clone(), json!({ "data": [], "cursor": {} }));
    tell(&vibestd, &store, event("server.connected", json!({ "stream": "s2" }))).await;
    shows(&mut store, &woken, |store| ids(store).is_empty()).await;
    assert_eq!(
        vibestd.asked(&list).len(),
        2,
        "what happened before it connected is not known"
    );
}
