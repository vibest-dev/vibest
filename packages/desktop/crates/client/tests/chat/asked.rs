//! What the agent of a conversation asks, and how it is answered.

use super::*;

#[tokio::test]
async fn a_conversation_is_read_with_its_whole_steps_and_what_is_asked() {
    let asked = json!({ "id": "req_2ab7c0315001Zx3CvB6nMqWeRt", "action": "command", "title": "Push",
        "detail": "git push", "facts": [], "always": null });
    let list = format!("GET {CHAT}/permission");
    let mut asks = fixture();
    asks["answers"][&list] = json!({ "data": [asked], "cursor": {} });
    let whole = message(&mut page(), "c41:612").clone();
    asks["answers"][format!("GET {CHAT}/message/c41%3A612")] = json!({ "data": whole });
    let (vibestd, mut store, woken, pane) = store_over(&asks).await;
    shows(&mut store, &woken, |store| !store.chat(&pane).unwrap().asks.is_empty()).await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 5);

    store.read_chat_part(&pane, "c41:2210");
    shows(&mut store, &woken, |store| store.chat_part(&pane, "c41:2210").is_some()).await;

    let reply = format!("POST {CHAT}/permission/req_2ab7c0315001Zx3CvB6nMqWeRt/reply");
    vibestd.data().answers.insert(reply.clone(), json!(""));
    vibestd.data().answers.insert(list, json!({ "data": [], "cursor": {} }));
    let yes = store.chat(&pane).unwrap().asks[0].offers().remove(0);
    let field = Field::Message { row: pane.clone() };
    store.reply(&field, "req_2ab7c0315001Zx3CvB6nMqWeRt", yes.reply(None));
    shows(&mut store, &woken, |store| store.chat(&pane).unwrap().asks.is_empty()).await;
    assert_eq!(vibestd.asked(&reply)[0].body, Some(json!({ "decision": "once" })));

    // The page Attention can have words for the same request. They were not sent.
    let attention = Field::Answer { row: pane };
    let sent = [&field, &attention].map(|field| store.replied(field, "req_2ab7c0315001Zx3CvB6nMqWeRt"));
    assert_eq!(sent, [Some(true), None]);
}
