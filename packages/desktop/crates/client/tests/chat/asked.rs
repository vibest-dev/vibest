//! What the agent of a conversation asks: the lists that are read once, the events that change them, and the answers.

use super::*;

/// What the agent asks before it runs a command.
fn permission(id: &str) -> Value {
    json!({ "id": id, "action": "command", "title": "Push", "detail": "git push", "facts": [], "always": null })
}

/// That it was answered.
fn replied(id: &str) -> Value {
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

#[tokio::test]
async fn a_question_stands_in_attention_beside_the_item_of_its_agent_while_that_one_works() {
    let list = format!("GET {CHAT}/permission");
    let mut asks = fixture();
    asks["answers"][&list] = json!({ "data": [permission("req_1")], "cursor": {} });
    let mut steps = asks["steps"].as_array_mut().unwrap().iter_mut();
    let lists = steps.find(|step| step.get("lists").is_some()).unwrap();
    let session = &mut lists["lists"]["sessions"][0];
    session["needs"] = json!("answer");
    let item = json!({
        "attentionId": "att_000000000001FixtureFixture", "projectId": session["projectId"], "sessionId": ID,
        "issueId": null, "summary": "Which branch?", "ui": null, "createdAt": 1, "updatedAt": 1, "resolvedAt": null,
    });
    asks["attention"][LOCAL] = json!([item]);
    let (vibestd, mut store, woken, pane) = store_over(&asks).await;
    let stands = |store: &Store| (store.attention_count(), store.still_asked(&pane).len());
    shows(&mut store, &woken, |store| stands(store) == (2, 1)).await;

    tell(&vibestd, &store, replied("req_1")).await;
    shows(&mut store, &woken, |store| stands(store) == (1, 0)).await;
    let asked = event(
        "permission.asked",
        json!({ "sessionId": ID, "permission": permission("req_2") }),
    );
    tell(&vibestd, &store, asked).await;
    shows(&mut store, &woken, |store| stands(store) == (2, 1)).await;
    assert_eq!(vibestd.asked(&list).len(), 1);
}

#[tokio::test]
async fn a_conversation_is_read_with_its_whole_steps_and_what_is_asked() {
    let mut asks = fixture();
    asks["answers"][format!("GET {CHAT}/permission")] = json!({ "data": [permission("req_1")], "cursor": {} });
    let whole = message(&mut page(), "c41:612").clone();
    asks["answers"][format!("GET {CHAT}/message/c41%3A612")] = json!({ "data": whole });
    let (vibestd, mut store, woken, pane) = store_over(&asks).await;
    shows(&mut store, &woken, |store| store.asked(&pane).is_some()).await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 5);

    store.read_chat_part(&pane, "c41:2210");
    shows(&mut store, &woken, |store| store.chat_part(&pane, "c41:2210").is_some()).await;

    let reply = format!("POST {CHAT}/permission/req_1/reply");
    vibestd.data().answers.insert(reply.clone(), json!(""));
    vibestd.data().after.insert(reply.clone(), vec![replied("req_1")]);
    let yes = store.asked(&pane).unwrap().offers().remove(0);
    let field = Field::Message { row: pane.clone() };
    store.reply(&field, "req_1", yes.reply(None));
    let is_through = |store: &Store| store.replied(&field, "req_1") == Some(true);
    shows(&mut store, &woken, |store| {
        is_through(store) && store.asked(&pane).is_none()
    })
    .await;
    assert_eq!(vibestd.asked(&reply)[0].body, Some(json!({ "decision": "once" })));

    // The page Attention can have words for the same request. They were not sent.
    let attention = Field::Answer { row: pane };
    assert_eq!(store.replied(&attention, "req_1"), None);
}
