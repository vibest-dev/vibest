use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use rune::{Env, Runtime, el};
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::{Notify, watch};
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::{FakeVibestd, page};
use vibest_client::live::Snapshot;
use vibest_client::store::Store;
use vibest_client::work::Work;

use super::*;

const URL_1: &str = "vibest://connect?link=test-code-0001.secret-000000000000000.https%3A%2F%2Frelay.example.com%2F";
const URL_2: &str = "vibest://connect?link=test-code-0002.secret-000000000000000.https%3A%2F%2Frelay.example.com%2F";

fn device(id: &str, name: &str, connected: bool, used_at: Option<i64>) -> Device {
    let mut value = json!({
        "deviceId": id,
        "name": name,
        "connected": connected,
        "createdAt": 1_799_000_000_000_i64,
    });
    if let Some(used_at) = used_at {
        value["usedAt"] = json!(used_at);
    }
    serde_json::from_value(value).unwrap()
}

async fn until(woken: &Notify, mut tick: impl FnMut() -> bool) {
    let run = async {
        while !tick() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), run)
        .await
        .expect("condition never settled");
}

fn harness(vibestd: &FakeVibestd, base_ms: i64) -> (Runtime<App>, Arc<Notify>, watch::Sender<Arc<Snapshot>>) {
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    let (snapshots_tx, snapshots) = watch::channel(Arc::new(Snapshot::default()));
    let work = Work::new(Handle::current(), Arc::new(move || wake.notify_one()));
    let store = Store::new(
        snapshots,
        vibestd.client(),
        Cores::new(|_| None),
        Exec::played(&json!([])),
        work,
    );
    let mut app = App::new(&[vibest_ui::register, crate::register]);
    app.put(&STORE, store);
    let mut rt = Runtime::new(app, |_, _| el(), (1200.0, 760.0), Env::default());
    rt.poll = Some(App::poll);
    rt.set_wall_time(UNIX_EPOCH + Duration::from_millis(base_ms as u64));
    (rt, woken, snapshots_tx)
}

fn invite_answer(expires_at: i64, url: &str) -> Value {
    json!({
        "code": "vbi1_code",
        "name": "macbook",
        "expiresAt": expires_at,
        "url": url,
    })
}

#[test]
fn connected_by_code_matches_new_and_existing_phones_with_newer_used_at() {
    let made_at = 1_800_000_000_000;
    let computer = device("00000000-0000-4000-8000-000000000010", "m1", true, None);
    let old_phone = device(
        "00000000-0000-4000-8000-000000000011",
        "iPhone",
        true,
        Some(made_at - 1_000),
    );
    let same_ms = device("00000000-0000-4000-8000-000000000012", "iPad", true, Some(made_at));
    assert!(connected_by_code(&[computer.clone(), old_phone.clone(), same_ms], made_at).is_none());

    let reconnected = device(
        "00000000-0000-4000-8000-000000000011",
        "iPhone",
        true,
        Some(made_at + 500),
    );
    assert_eq!(
        connected_by_code(&[computer.clone(), reconnected], made_at).map(|d| d.name.as_str()),
        Some("iPhone")
    );

    let newer = device(
        "00000000-0000-4000-8000-000000000013",
        "Pixel 9",
        false,
        Some(made_at + 2_000),
    );
    assert_eq!(
        connected_by_code(&[computer, old_phone, newer], made_at).map(|d| d.name.as_str()),
        Some("Pixel 9")
    );
}

#[test]
fn formats_device_status_dialog_words_and_remaining_minutes() {
    let now_ms = 1_800_000_000_000;
    let online_computer = device("00000000-0000-4000-8000-000000000010", "m1", true, None);
    let offline_computer = device("00000000-0000-4000-8000-000000000011", "m2", false, None);
    let online_phone = device(
        "00000000-0000-4000-8000-000000000012",
        "iPhone",
        true,
        Some(now_ms - 86_400_000),
    );
    let yesterday_phone = device(
        "00000000-0000-4000-8000-000000000013",
        "Pixel 9",
        false,
        Some(now_ms - 86_400_000),
    );
    assert_eq!(device_status(&online_computer, now_ms), "Connected");
    assert_eq!(device_status(&offline_computer, now_ms), "Not connected");
    assert_eq!(device_status(&online_phone, now_ms), "Connected");
    assert_eq!(device_status(&yesterday_phone, now_ms), "Last used yesterday");

    assert_eq!(
        format_dialog_words("this Mac", &[]),
        "Scan the code with the Vibest app. The phone can then read and steer your agents on this Mac."
    );
    assert_eq!(
        format_dialog_words("this Mac", &["mini"]),
        "Scan the code with the Vibest app. The phone can then read and steer your agents on this Mac and mini."
    );
    assert_eq!(
        format_dialog_words("this Mac", &["mini", "studio"]),
        "Scan the code with the Vibest app. The phone can then read and steer your agents on this Mac, mini and studio."
    );

    assert_eq!(minutes_from_ms(600_000), 10);
    assert_eq!(minutes_from_ms(540_001), 10);
    assert_eq!(minutes_from_ms(540_000), 9);
    assert_eq!(minutes_from_ms(60_000), 1);
    assert_eq!(minutes_from_ms(1), 1);
}

#[tokio::test]
async fn reads_device_list_only_while_environments_page_or_dialog_is_on_screen() {
    let base = 1_800_000_000_000;
    let vibestd = FakeVibestd::from_state_fixture(&json!({
        "answers": {
            "GET /api/device": page(&json!([])),
            "POST /api/environment/invite": invite_answer(base + 600_000, URL_1),
        }
    }));
    let (mut rt, woken, _snapshots) = harness(&vibestd, base);

    rt.frame(0.0);
    rt.frame(2.0);
    assert_eq!(vibestd.asked("GET /api/device").len(), 0);

    rt.update(|app, _| crate::show(app, 2));
    until(&woken, || {
        rt.frame(0.0);
        vibestd.asked("GET /api/device").len() == 1 && rt.state[&DEVICES].reading.is_none()
    })
    .await;

    rt.frame(0.5);
    assert_eq!(vibestd.asked("GET /api/device").len(), 1);

    rt.frame(0.6);
    until(&woken, || {
        rt.frame(0.0);
        vibestd.asked("GET /api/device").len() == 2 && rt.state[&DEVICES].reading.is_none()
    })
    .await;

    rt.update(|app, _| crate::show(app, 0));
    rt.frame(0.0);
    rt.frame(3.0);
    assert_eq!(vibestd.asked("GET /api/device").len(), 2);

    rt.update(|app, tx| open(app, tx));
    until(&woken, || {
        rt.frame(0.0);
        vibestd.asked("GET /api/device").len() == 3
            && matches!(rt.state[&DEVICES].invite, Invite::Ready(_))
            && rt.state[&DEVICES].reading.is_none()
    })
    .await;
    assert_eq!(vibestd.asked("POST /api/environment/invite").len(), 1);

    rt.frame(1.1);
    until(&woken, || {
        rt.frame(0.0);
        vibestd.asked("GET /api/device").len() == 4 && rt.state[&DEVICES].reading.is_none()
    })
    .await;

    rt.update(|app, _| close(app));
    rt.frame(0.0);
    rt.frame(3.0);
    assert_eq!(vibestd.asked("GET /api/device").len(), 4);

    rt.update(|app, tx| open(app, tx));
    rt.frame(0.0);
    assert_eq!(vibestd.asked("POST /api/environment/invite").len(), 1);
    assert!(matches!(&rt.state[&DEVICES].invite, Invite::Ready(code) if code.url == URL_1));
}

#[tokio::test]
async fn closes_dialog_when_device_list_shows_a_newer_used_at_and_requests_new_code_next_time() {
    let base = 1_800_000_000_000;
    let existing = json!({
        "deviceId": "00000000-0000-4000-8000-000000000011",
        "name": "iPhone",
        "connected": true,
        "createdAt": base - 100_000,
        "usedAt": base - 50_000,
    });
    let vibestd = FakeVibestd::from_state_fixture(&json!({
        "answers": {
            "GET /api/device": page(&json!([existing])),
            "POST /api/environment/invite": invite_answer(base + 600_000, URL_1),
        }
    }));
    let (mut rt, woken, _snapshots) = harness(&vibestd, base);

    rt.update(|app, tx| open(app, tx));
    until(&woken, || {
        rt.frame(0.0);
        matches!(rt.state[&DEVICES].invite, Invite::Ready(_)) && rt.state[&DEVICES].reading.is_none()
    })
    .await;
    assert!(rt.state[&DEVICES].dialog_open);

    let paired = json!({
        "deviceId": "00000000-0000-4000-8000-000000000011",
        "name": "iPhone",
        "connected": true,
        "createdAt": base - 100_000,
        "usedAt": base + 5_000,
    });
    {
        let mut data = vibestd.data();
        data.answers.insert("GET /api/device".into(), page(&json!([paired])));
        data.answers.insert(
            "POST /api/environment/invite".into(),
            invite_answer(base + 700_000, URL_2),
        );
    }

    rt.frame(1.1);
    until(&woken, || {
        rt.frame(0.0);
        !rt.state[&DEVICES].dialog_open
    })
    .await;
    assert!(matches!(rt.state[&DEVICES].invite, Invite::None));

    rt.update(|app, tx| open(app, tx));
    until(&woken, || {
        rt.frame(0.0);
        matches!(&rt.state[&DEVICES].invite, Invite::Ready(code) if code.url == URL_2)
    })
    .await;
    assert_eq!(vibestd.asked("POST /api/environment/invite").len(), 2);
}

#[tokio::test]
async fn hides_devices_and_stops_polling_on_an_older_server() {
    let base = 1_800_000_000_000;
    let vibestd = FakeVibestd::from_state_fixture(&json!({
        "answers": {
            "GET /api/device": { "_tag": "EndpointNotFound", "message": "No GET /api/device" },
        }
    }));
    let (mut rt, woken, _snapshots) = harness(&vibestd, base);

    rt.update(|app, _| crate::show(app, 2));
    until(&woken, || {
        rt.frame(0.0);
        rt.state[&DEVICES].unsupported
    })
    .await;

    rt.frame(3.0);
    assert_eq!(vibestd.asked("GET /api/device").len(), 1);
}

#[tokio::test]
async fn expires_code_when_time_reaches_expires_at() {
    let base = 1_800_000_000_000;
    let vibestd = FakeVibestd::from_state_fixture(&json!({
        "answers": {
            "GET /api/device": page(&json!([])),
            "POST /api/environment/invite": invite_answer(base + 5_000, URL_1),
        }
    }));
    let (mut rt, woken, _snapshots) = harness(&vibestd, base);

    rt.update(|app, tx| open(app, tx));
    until(&woken, || {
        rt.frame(0.0);
        matches!(rt.state[&DEVICES].invite, Invite::Ready(_)) && rt.state[&DEVICES].reading.is_none()
    })
    .await;
    assert!(matches!(&rt.state[&DEVICES].invite, Invite::Ready(code) if code.minutes_left == 1));

    rt.frame(5.1);
    assert!(matches!(rt.state[&DEVICES].invite, Invite::Expired));

    vibestd.data().answers.insert(
        "POST /api/environment/invite".into(),
        invite_answer(base + 605_000, URL_2),
    );
    rt.update(|app, _| new_code(app));
    until(&woken, || {
        rt.frame(0.0);
        matches!(&rt.state[&DEVICES].invite, Invite::Ready(code) if code.url == URL_2)
    })
    .await;
    assert!(matches!(&rt.state[&DEVICES].invite, Invite::Ready(code) if code.minutes_left == 10));
}
