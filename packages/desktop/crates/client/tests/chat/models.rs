//! Harness model loading when a session's provider arrives late or after a reconnect.

use super::*;

#[tokio::test]
async fn models_are_read_again_when_provider_arrives_in_an_open_chat() {
    let mut fixture = fixture();
    fixture["steps"][2]["lists"]["harnesses"] = json!([{
        "harnessId": "pi",
        "binary": "pi",
        "status": { "type": "available" },
        "listing": { "type": "pending" },
        "switchModel": "session"
    }]);
    let session = &mut fixture["steps"][2]["lists"]["sessions"][0];
    session["harness"] = json!("pi");
    session["provider"] = Value::Null;
    session["model"] = Value::Null;
    session["variant"] = Value::Null;
    let updated = {
        let mut s = session.clone();
        s["provider"] = json!("local");
        s["model"] = json!("local");
        s["variant"] = json!("medium");
        s
    };
    fixture["answers"]["GET /api/harness/pi/model"] = json!({ "data": [], "cursor": {} });
    fixture["answers"]["GET /api/harness/pi/model?provider=local"] = json!({
        "data": [
            {
                "modelId": "local",
                "name": "Local",
                "default": true,
                "provider": "local",
                "variants": [{ "id": "low" }, { "id": "medium" }, { "id": "high" }]
            },
            {
                "modelId": "local-large",
                "name": "Local Large",
                "default": false,
                "provider": "local",
                "variants": [{ "id": "low" }, { "id": "medium" }, { "id": "high" }]
            }
        ],
        "cursor": {}
    });

    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    let field = Field::Message { row: pane.clone() };
    shows(&mut store, &woken, |_| {
        !vibestd.asked("GET /api/harness/pi/model").is_empty()
    })
    .await;
    assert_eq!(store.runs(&field).map(|runs| runs.can_change), Some(false));

    tell(
        &vibestd,
        &store,
        event("session.updated", json!({ "session": updated })),
    )
    .await;
    shows(&mut store, &woken, |store| {
        store.runs(&field).is_some_and(|runs| runs.can_change)
    })
    .await;
    let runs = store.runs(&field).unwrap();
    assert_eq!(runs.model.as_deref(), Some("Local"));
    assert_eq!(runs.effort.as_deref(), Some("Medium"));
    assert!(runs.can_change);
}

#[tokio::test]
async fn models_refresh_after_reconnect_in_chat_and_on_start_page() {
    let mut fixture = fixture();
    fixture["steps"][2]["lists"]["harnesses"] = json!([{
        "harnessId": "pi",
        "binary": "pi",
        "status": { "type": "available" },
        "listing": { "type": "pending" },
        "switchModel": "session"
    }]);
    let session = &mut fixture["steps"][2]["lists"]["sessions"][0];
    session["harness"] = json!("pi");
    session["provider"] = json!("local");
    session["model"] = json!("m");
    session["variant"] = Value::Null;
    let old = json!({
        "data": [{ "modelId": "m", "name": "m", "default": true, "provider": "local" }],
        "cursor": {}
    });
    fixture["answers"]["GET /api/harness/pi/model"] = old.clone();
    fixture["answers"]["GET /api/harness/pi/model?provider=local"] = old;

    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    let shop = ProjectKey::repository("github.com/me/shop");
    store.open_start(&shop, None);
    let start_field = store.start_field().unwrap();
    let chat_field = Field::Message { row: pane.clone() };
    until(&woken, || {
        store.poll();
        if store.lacks_choices() {
            store.read_choices();
        }
        store.runs(&start_field).and_then(|runs| runs.model).as_deref() == Some("m")
            && store.runs(&chat_field).and_then(|runs| runs.model).as_deref() == Some("m")
    })
    .await;

    let fresh = json!({
        "data": [
            { "modelId": "local", "name": "Local", "default": true, "provider": "local" },
            { "modelId": "local-large", "name": "Local Large", "default": false, "provider": "local" }
        ],
        "cursor": {}
    });
    {
        let mut data = vibestd.data();
        data.answers.insert("GET /api/harness/pi/model".into(), fresh.clone());
        data.answers
            .insert("GET /api/harness/pi/model?provider=local".into(), fresh);
    }

    tell(&vibestd, &store, event("server.connected", json!({ "stream": "s2" }))).await;
    until(&woken, || {
        store.poll();
        if store.lacks_choices() {
            store.read_choices();
        }
        let start_ok = store
            .runs(&start_field)
            .is_some_and(|runs| runs.model.as_deref() == Some("Local") && runs.can_change);
        let chat_ok = store
            .run_offers(&chat_field)
            .is_some_and(|offers| offers.models.len() == 2);
        start_ok && chat_ok
    })
    .await;
}

#[tokio::test]
async fn models_refresh_on_harness_updated_without_emptying_pickers() {
    let fixture = fixture();
    let claude = fixture["steps"][2]["lists"]["harnesses"][0].clone();
    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    let shop = ProjectKey::repository("github.com/me/shop");
    store.open_start(&shop, None);
    let start_field = store.start_field().unwrap();
    let chat_field = Field::Message { row: pane.clone() };
    until(&woken, || {
        store.poll();
        if store.lacks_choices() {
            store.read_choices();
        }
        store.runs(&start_field).and_then(|runs| runs.model).as_deref() == Some("Opus 5.6")
            && store
                .run_offers(&chat_field)
                .is_some_and(|offers| offers.models.len() == 3)
    })
    .await;

    let mut fresh = fixture["answers"]["GET /api/harness/claude/model"].clone();
    fresh["data"][0]["default"] = json!(false);
    fresh["data"][1]["default"] = json!(true);
    vibestd
        .data()
        .answers
        .insert("GET /api/harness/claude/model".into(), fresh);

    let before = vibestd.asked("GET /api/harness/claude/model").len();
    tell(&vibestd, &store, event("harness.updated", json!({ "harness": claude }))).await;
    let mut saw_reload = false;
    until(&woken, || {
        store.poll();
        if store.lacks_choices() {
            saw_reload = true;
            assert_eq!(store.run_offers(&start_field).unwrap().models.len(), 3);
            assert_eq!(store.run_offers(&chat_field).unwrap().models.len(), 3);
            store.read_choices();
        }
        assert_eq!(store.run_offers(&start_field).unwrap().models.len(), 3);
        assert_eq!(store.run_offers(&chat_field).unwrap().models.len(), 3);
        store
            .runs(&start_field)
            .is_some_and(|runs| runs.model.as_deref() == Some("Sonnet 5.6") && runs.can_change)
            && vibestd.asked("GET /api/harness/claude/model").len() > before
    })
    .await;
    assert!(saw_reload);
}

#[tokio::test]
async fn a_stopped_agent_offers_no_model_menu_until_it_runs_again() {
    let fixture = fixture();
    let running = fixture["steps"][2]["lists"]["sessions"][0].clone();
    let (vibestd, mut store, woken, pane) = store_over(&fixture).await;
    let shop = ProjectKey::repository("github.com/me/shop");
    store.open_start(&shop, None);
    let start_field = store.start_field().unwrap();
    let chat_field = Field::Message { row: pane.clone() };
    until(&woken, || {
        store.poll();
        if store.lacks_choices() {
            store.read_choices();
        }
        store
            .runs(&start_field)
            .is_some_and(|runs| runs.model.as_deref() == Some("Opus 5.6") && runs.can_change)
            && store
                .runs(&chat_field)
                .is_some_and(|runs| runs.model.as_deref() == Some("Opus 5.6") && runs.can_change)
    })
    .await;

    let mut stopped_known = running.clone();
    stopped_known["state"] = json!("stopped");
    stopped_known["terminal"] = Value::Null;
    tell(
        &vibestd,
        &store,
        event("session.updated", json!({ "session": &stopped_known })),
    )
    .await;
    shows(&mut store, &woken, |store| store.has_ended(&pane)).await;
    let known = store.runs(&chat_field).unwrap();
    assert_eq!(known.model.as_deref(), Some("Opus 5.6"));
    assert_eq!(known.effort.as_deref(), Some("High"));
    assert!(!known.can_change);
    assert!(store.runs(&start_field).unwrap().can_change);

    let mut stopped_unknown = stopped_known;
    stopped_unknown["model"] = Value::Null;
    stopped_unknown["variant"] = Value::Null;
    tell(
        &vibestd,
        &store,
        event("session.updated", json!({ "session": &stopped_unknown })),
    )
    .await;
    shows(&mut store, &woken, |store| {
        store.runs(&chat_field).is_some_and(|runs| runs.model.is_none())
    })
    .await;
    let unknown = store.runs(&chat_field).unwrap();
    assert_eq!(unknown.model, None);
    assert!(!unknown.can_change);

    let mut resumed = running;
    resumed["model"] = json!("claude-sonnet-5-6");
    resumed["variant"] = json!("medium");
    tell(
        &vibestd,
        &store,
        event("session.updated", json!({ "session": &resumed })),
    )
    .await;
    shows(&mut store, &woken, |store| !store.has_ended(&pane)).await;
    let back = store.runs(&chat_field).unwrap();
    assert_eq!(back.model.as_deref(), Some("Sonnet 5.6"));
    assert_eq!(back.effort.as_deref(), Some("Medium"));
    assert!(back.can_change);
}
