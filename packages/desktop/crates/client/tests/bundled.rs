//! Bundled Vibest startup, version/install-method detection, and automatic coding-agent refresh.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test asserts on its fake host and snapshots"
)]

use std::collections::HashMap;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::sync::{Notify, watch};
use vibest_client::bundled::{InstallKind, LocalVibest, Probe, VibestHost};
use vibest_client::fake::{FakeVibestd, Stream, page};
use vibest_client::live::{Live, Problem, Snapshot};
use vibest_state::harness::{Availability, harness_view};
use vibest_state::watch::RECONNECTING;

const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
const NEVER: Duration = Duration::from_secs(3600);

fn event(kind: &str, data: Value) -> Value {
    json!({
        "type": kind,
        "eventId": "evt_000000000099FixtureFixture",
        "createdAt": 99,
        "environmentId": LOCAL,
        "data": data,
    })
}

fn connected(stream: &str) -> Value {
    event("server.connected", json!({ "stream": stream }))
}

fn local_machine(extra_answers: Value, stream: Option<Stream>) -> FakeVibestd {
    let empty = page(&json!([]));
    let mut answers = HashMap::from([
        (
            "GET /api/environment".into(),
            json!({
                "environmentId": LOCAL,
                "data": [],
                "cursor": {},
                "guests": [],
            }),
        ),
        (format!("GET /api/project {LOCAL}"), empty.clone()),
        (format!("GET /api/session {LOCAL}"), empty.clone()),
        (format!("GET /api/session/status {LOCAL}"), json!({})),
        (format!("GET /api/harness {LOCAL}"), empty.clone()),
        (format!("GET /api/attention {LOCAL}"), empty.clone()),
        (format!("GET /api/automation {LOCAL}"), empty.clone()),
        (format!("GET /api/issue {LOCAL}"), empty),
        ("GET /api/server/ping".into(), json!({ "version": "0.0.10" })),
    ]);
    if let Value::Object(extra) = extra_answers {
        answers.extend(extra);
    }
    let vibestd = FakeVibestd::default();
    {
        let mut data = vibestd.data();
        data.answers = answers;
        if let Some(stream) = stream {
            data.streams.push_back(stream);
        }
    }
    vibestd
}

async fn until(receiver: &mut watch::Receiver<Arc<Snapshot>>, done: impl Fn(&Snapshot) -> bool) -> Arc<Snapshot> {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let snapshot = receiver.borrow_and_update().clone();
            if done(&snapshot) {
                return snapshot;
            }
            receiver.changed().await.unwrap();
        }
    })
    .await
    .unwrap_or_else(|_| panic!("the snapshot never got there: {:?}", receiver.borrow()))
}

type InstallHook = Box<dyn FnOnce() -> Result<(), String> + Send>;

struct FakeHost {
    bundled: Option<String>,
    installed: Probe,
    installs: AtomicUsize,
    on_install: Mutex<Option<InstallHook>>,
}

impl FakeHost {
    fn new(bundled: Option<&str>, installed: Probe) -> Self {
        Self {
            bundled: bundled.map(String::from),
            installed,
            installs: AtomicUsize::new(0),
            on_install: Mutex::new(None),
        }
    }

    fn with_install(self, f: impl FnOnce() -> Result<(), String> + Send + 'static) -> Self {
        *self.on_install.lock().unwrap() = Some(Box::new(f));
        self
    }

    fn install_count(&self) -> usize {
        self.installs.load(Ordering::SeqCst)
    }
}

impl VibestHost for FakeHost {
    fn bundled_version(&self) -> Option<&str> {
        self.bundled.as_deref()
    }

    fn probe_installed(&self) -> Probe {
        self.installed.clone()
    }

    fn install_and_start(&self) -> Result<(), String> {
        self.installs.fetch_add(1, Ordering::SeqCst);
        match self.on_install.lock().unwrap().take() {
            Some(f) => f(),
            None => Ok(()),
        }
    }

    fn update_and_restart(&self) -> Result<(), String> {
        Ok(())
    }
}

fn installed(kind: InstallKind, version: &str) -> Probe {
    Probe::Installed(LocalVibest {
        binary: "/home/bin/vibest".into(),
        kind,
        version: Some(version.into()),
    })
}

#[tokio::test]
async fn first_start_without_vibest_sets_up_from_bundle_and_connects() {
    let vibestd = local_machine(json!({}), None);
    let server = vibestd.clone();
    let setting_up_seen = Arc::new(Notify::new());
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let seen = setting_up_seen.clone();
    let host = Arc::new(FakeHost::new(Some("0.0.10"), Probe::Missing).with_install(move || {
        seen.notify_one();
        release_rx.recv().unwrap();
        server.data().streams.push_back(Stream::Events {
            events: vec![connected("s1")],
            open: true,
        });
        Ok(())
    }));

    let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, Arc::default());
    tokio::spawn(live.with_host(host.clone()).run());

    until(&mut snapshots, |s| s.problem == Some(Problem::SettingUp)).await;
    setting_up_seen.notified().await;
    release_tx.send(()).unwrap();

    let ready = until(&mut snapshots, |s| s.problem.is_none() && s.state.note.is_empty()).await;
    assert_eq!(ready.problem, None);
    assert_eq!(host.install_count(), 1);
}

#[tokio::test]
async fn failed_shell_probe_does_not_auto_install_a_second_copy() {
    let vibestd = local_machine(json!({}), None);
    let host = Arc::new(FakeHost::new(Some("0.0.10"), Probe::Unknown));
    let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, Arc::default());
    tokio::spawn(live.with_host(host.clone()).run());

    until(&mut snapshots, |s| s.problem == Some(Problem::NotRunning)).await;
    assert_eq!(host.install_count(), 0);
}

#[tokio::test]
async fn same_or_newer_vibest_is_left_alone() {
    let vibestd = local_machine(
        json!({
            "GET /api/server/ping": {
                "version": "0.0.11",
                "command": ["/Users/alice/.local/share/vibest/versions/0.0.11/bin/vibest"],
            }
        }),
        Some(Stream::Events {
            events: vec![connected("s1")],
            open: true,
        }),
    );
    let host = Arc::new(FakeHost::new(
        Some("0.0.10"),
        installed(InstallKind::InstallSh, "0.0.11"),
    ));
    let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, Arc::default());
    tokio::spawn(live.with_host(host.clone()).run());

    let ready = until(&mut snapshots, |s| s.state.note.is_empty()).await;
    assert_eq!((&ready.problem, ready.is_vibest_older), (&None, false));
    assert_eq!(host.install_count(), 0);
}

#[tokio::test]
async fn a_vibest_that_refuses_the_app_stays_too_old_until_the_new_one_answers() {
    let vibestd = local_machine(json!({}), None);
    vibestd.data().streams.push_back(Stream::Refused(json!({
        "_tag": "ProtocolRejected",
        "protocol": 74,
        "callerProtocol": "75",
        "message": "vibestd is older",
        "action": "vibest upgrade",
    })));
    let wake = Arc::new(Notify::new());
    // In the middle of an update there may be none.
    let host = Arc::new(FakeHost::new(Some("0.0.10"), Probe::Missing));
    let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, wake.clone());
    tokio::spawn(live.with_host(host.clone()).run());

    let is_too_old =
        |s: &Snapshot| s.problem == Some(Problem::VibestTooOld) && s.is_vibest_older && s.state.note == RECONNECTING;
    until(&mut snapshots, is_too_old).await;

    // vibestd is stopped, and nothing else is told or set up.
    wake.notify_one();
    snapshots.changed().await.unwrap();
    until(&mut snapshots, is_too_old).await;
    assert_eq!(host.install_count(), 0);

    vibestd.data().streams.push_back(Stream::Events {
        events: vec![connected("s1")],
        open: true,
    });
    wake.notify_one();
    let ready = until(&mut snapshots, |s| s.state.note.is_empty()).await;
    assert_eq!((&ready.problem, ready.is_vibest_older), (&None, false));
}

#[tokio::test]
async fn an_older_vibest_that_understands_the_app_is_told_over_a_working_app() {
    let vibestd = local_machine(
        json!({ "GET /api/server/ping": { "version": "0.0.9" } }),
        Some(Stream::Events {
            events: vec![connected("s1")],
            open: true,
        }),
    );
    let host = Arc::new(FakeHost::new(Some("0.0.10"), installed(InstallKind::Other, "0.0.9")));
    let wake = Arc::new(Notify::new());
    let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, wake.clone());
    tokio::spawn(live.with_host(host).run());

    let loaded = until(&mut snapshots, |s| s.is_vibest_older && s.state.lists.len() >= 6).await;
    assert_eq!((&loaded.problem, loaded.state.note.as_str()), (&None, ""));

    // Updated, by the app or in a terminal, it is not older any more.
    {
        let mut data = vibestd.data();
        let ping = json!({ "version": "0.0.10" });
        data.answers.insert("GET /api/server/ping".into(), ping);
        data.streams.push_back(Stream::Events {
            events: vec![connected("s2")],
            open: true,
        });
    }
    vibestd.hang_up();
    wake.notify_one();
    until(&mut snapshots, |s| !s.is_vibest_older && s.state.note.is_empty()).await;
}

#[tokio::test]
async fn a_stopped_older_vibest_is_told_however_it_was_installed() {
    for kind in [InstallKind::InstallSh, InstallKind::Other] {
        let vibestd = local_machine(json!({}), None);
        let host = Arc::new(FakeHost::new(Some("0.0.10"), installed(kind, "0.0.9")));
        let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, Arc::default());
        tokio::spawn(live.with_host(host.clone()).run());

        until(&mut snapshots, |s| {
            s.problem == Some(Problem::NotRunning) && s.is_vibest_older && s.state.note == RECONNECTING
        })
        .await;
        assert_eq!(host.install_count(), 0);
    }
}

#[tokio::test]
async fn missing_coding_agents_refresh_automatically_when_one_is_installed() {
    let missing_pi = json!({
        "harnessId": "pi",
        "binary": "pi",
        "status": { "type": "missing", "message": "pi is not on PATH" },
        "listing": { "type": "pending" },
    });
    let vibestd = local_machine(
        json!({
            format!("GET /api/harness {LOCAL}"): page(&json!([missing_pi])),
            format!("GET /api/harness/pi {LOCAL}"): missing_pi,
        }),
        Some(Stream::Events {
            events: vec![connected("s1")],
            open: true,
        }),
    );
    let (live, mut snapshots) = Live::new(vibestd.client(), NEVER, Arc::default());
    let live = live.with_harness_poll(Duration::from_millis(25));
    tokio::spawn(live.run());

    until(&mut snapshots, |s| {
        let view = harness_view(&s.state, LOCAL);
        !view.loading && view.harnesses.len() == 1 && view.harnesses[0].availability == Availability::Missing
    })
    .await;

    vibestd.data().answers.insert(
        format!("GET /api/harness/pi {LOCAL}"),
        json!({
            "harnessId": "pi",
            "binary": "pi",
            "version": "1.0.0",
            "status": { "type": "available" },
            "listing": { "type": "pending" },
        }),
    );

    let ready = until(&mut snapshots, |s| {
        harness_view(&s.state, LOCAL)
            .harnesses
            .iter()
            .any(|h| h.id == "pi" && h.availability == Availability::Available)
    })
    .await;
    assert_eq!(
        harness_view(&ready.state, LOCAL).harnesses[0].availability,
        Availability::Available
    );
}
