//! What git says of the folder the panel works in, over a fixture played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use serde_json::{Value, json};
use vibest_client::checkout::Checkout;
use vibest_client::exec::{Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Page, Store};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;

use playing::{store_running, until};

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Opens a project's Overview. The answer is whether git did, if there is one at once.
fn see(store: &mut Store, checkout: &mut Checkout, project: &str) -> Option<bool> {
    store.open(Page::Project(ProjectKey::repository(project)));
    store.open_item(PanelItem::Tab(PanelTab::Overview), true);
    checkout.poll(store);
    checkout.said(store).map(Result::is_ok)
}

#[tokio::test]
async fn a_hidden_window_reads_nothing() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    let exec = Exec::fake(move |command| {
        if command.argv.iter().any(|word| word == "status") {
            count.fetch_add(1, Ordering::Relaxed);
        }
        Output {
            code: Some(0),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.open_item(PanelItem::Tab(PanelTab::Overview), true);
    store.set_visible(false);
    let mut checkout = Checkout::default();
    checkout.poll(&store);
    assert!(!checkout.has_news(&store));
    assert_eq!(asked.load(Ordering::Relaxed), 0);
    store.set_visible(true);
    until(&woken, || {
        checkout.poll(&store);
        checkout.said(&store).is_some()
    })
    .await;
    assert_eq!(asked.load(Ordering::Relaxed), 1);
}

#[tokio::test]
async fn a_folder_seen_before_has_its_numbers_at_once() {
    const HERE: &str = "github.com/me/vibest";
    const MINI: &str = "h/tool";
    let vibestd = FakeVibestd::from_state_fixture(&fixture("machines"));
    let fails = Arc::new(AtomicBool::new(false));
    let is_failing = fails.clone();
    let exec = Exec::fake(move |_| Output {
        code: Some(if is_failing.load(Ordering::Relaxed) { 128 } else { 0 }),
        ..Output::default()
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    let mut checkout = Checkout::default();
    // Git is asked again each time, and what fails takes the place of the numbers and is not kept.
    for (does_fail, at_once) in [(false, None), (true, Some(true)), (false, None)] {
        fails.store(does_fail, Ordering::Relaxed);
        for project in [HERE, MINI] {
            assert_eq!(see(&mut store, &mut checkout, project), at_once);
            until(&woken, || {
                checkout.poll(&store);
                checkout.said(&store).is_some_and(|said| said.is_err() == does_fail)
            })
            .await;
        }
    }
    vibestd.say(&[json!({
        "type": "environment.updated",
        "data": { "environment": {
            "name": "mac-mini",
            "environmentId": "00000000-0000-4000-8000-000000000002",
            "target": { "type": "ssh", "destination": "mac-mini" },
            "status": "unreachable",
            "here": [{ "runtime": "hc", "visible": true, "as": "mini-hc" }],
        } },
        "eventId": "evt_00000000000aFixtureFixture",
        "createdAt": 10,
        "environmentId": "00000000-0000-4000-8000-000000000001",
    })]);
    until(&woken, || {
        store.poll();
        checkout.said(&store).is_none()
    })
    .await;
}
