//! Taking back waiting messages when delivery is in flight, returns to the queue, or fails, and delivery events for
//! chats off screen.

use super::*;

#[tokio::test]
async fn a_refused_take_back_stays_when_vibestd_lists_the_message_again_and_can_be_taken_later() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let take_back = format!("DELETE {CHAT}/inbox/9");
    let refusal = json!({ "_tag": "InboxItemNotWaiting", "message": "message 9 is being delivered" });
    vibestd.data().answers.insert(take_back.clone(), refusal);
    store.take_events();
    let reads = store.chat_reads(&pane);
    store.take_back(&pane, 9);
    assert!(waiting(&store, &pane).is_empty(), "hidden while take-back is in flight");
    shows(&mut store, &woken, |store| store.chat_reads(&pane) > reads).await;
    assert!(store.take_events().is_empty(), "the refusal stays quiet");
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request."],
        "the queue still has it after the turn was interrupted"
    );
    assert!(store.chat(&pane).unwrap().is_delivered(9));
    assert!(!store.has_returned());

    // Once back in the queue, taking it back returns it to the field.
    {
        let mut data = vibestd.data();
        data.answers.insert(take_back.clone(), taken_back(json!([])));
        data.after.insert(
            take_back,
            vec![json!({ "answers": { format!("GET {CHAT}/inbox"): { "data": [], "cursor": {} } } })],
        );
    }
    store.take_back(&pane, 9);
    shows(&mut store, &woken, |store| store.has_returned()).await;
    assert_eq!(
        store.take_returned(),
        [(
            Field::Message { row: pane.clone() },
            letter("Then open a pull request.")
        )]
    );
    assert!(waiting(&store, &pane).is_empty());
}

#[tokio::test]
async fn a_refused_take_back_that_later_fails_shows_again_and_can_be_edited() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let take_back = format!("DELETE {CHAT}/inbox/9");
    let refusal = json!({ "_tag": "InboxItemNotWaiting", "message": "message 9 is being delivered" });
    let mut failed = waits(9, "Then open a pull request.");
    failed["failed"] = json!("Its terminal is gone");
    {
        let mut data = vibestd.data();
        data.answers.insert(take_back.clone(), refusal);
        data.after.insert(
            take_back.clone(),
            vec![json!({ "answers": { format!("GET {CHAT}/inbox"): { "data": [failed], "cursor": {} } } })],
        );
    }
    store.take_events();
    let reads = store.chat_reads(&pane);
    store.take_back(&pane, 9);
    shows(&mut store, &woken, |store| store.chat_reads(&pane) > reads).await;
    assert!(store.take_events().is_empty(), "the refusal stays quiet");
    let item = &store.chat(&pane).unwrap().waiting[0];
    assert_eq!(item.id, 9);
    assert_eq!(item.failed.as_deref(), Some("Its terminal is gone"));

    // Editing the failed message takes it back into the field.
    {
        let mut data = vibestd.data();
        data.answers.insert(take_back.clone(), taken_back(json!([])));
        data.after.insert(
            take_back,
            vec![json!({ "answers": { format!("GET {CHAT}/inbox"): { "data": [], "cursor": {} } } })],
        );
    }
    store.take_back(&pane, 9);
    shows(&mut store, &woken, |store| store.has_returned()).await;
    assert_eq!(
        store.take_returned(),
        [(
            Field::Message { row: pane.clone() },
            letter("Then open a pull request.")
        )]
    );
    assert!(waiting(&store, &pane).is_empty());
}

#[tokio::test]
async fn a_delivered_event_marks_a_chat_that_is_not_shown_without_reading_it() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let reads = || ["inbox", "message"].map(|what| vibestd.asked(&format!("GET {CHAT}/{what}")).len());
    assert_eq!(reads(), [1, 1]);
    assert!(!store.chat(&pane).unwrap().is_delivered(9));

    store.hide_chat(&pane);
    let delivered = durable("inbox.delivered", json!({ "messageId": 9, "recipientExecutionId": 5 }));
    tell(&vibestd, &store, delivered).await;
    shows(&mut store, &woken, |store| store.chat(&pane).unwrap().is_delivered(9)).await;
    assert_eq!(reads(), [1, 1], "a hidden chat is not read in the background");
}

#[tokio::test]
async fn send_now_marks_the_message_handed_over_without_waiting_for_delivered() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let now = format!("PATCH {CHAT}/inbox/9");
    let mut steered = waits(9, "Then open a pull request.");
    steered["delivery"] = json!("steer");
    {
        let mut data = vibestd.data();
        data.answers.insert(now.clone(), json!(""));
        data.after.insert(
            now,
            vec![json!({ "answers": { format!("GET {CHAT}/inbox"): { "data": [steered], "cursor": {} } } })],
        );
    }
    store.take_events();
    let reads = store.chat_reads(&pane);
    store.send_now(&pane, 9);
    shows(&mut store, &woken, |store| store.chat_reads(&pane) > reads).await;
    assert!(store.take_events().is_empty());
    assert_eq!(waiting(&store, &pane), ["Then open a pull request."]);
    assert!(store.chat(&pane).unwrap().is_delivered(9));
}

#[tokio::test]
async fn send_now_treats_not_waiting_as_handed_over_without_an_error() {
    let (vibestd, mut store, woken, pane) = store_over(&fixture()).await;
    let now = format!("PATCH {CHAT}/inbox/9");
    let refusal = json!({ "_tag": "InboxItemNotWaiting", "message": "message 9 is being delivered" });
    vibestd.data().answers.insert(now, refusal);
    store.take_events();
    let reads = store.chat_reads(&pane);
    store.send_now(&pane, 9);
    shows(&mut store, &woken, |store| store.chat_reads(&pane) > reads).await;
    assert!(store.take_events().is_empty());
    assert!(store.chat(&pane).unwrap().is_delivered(9));
}
