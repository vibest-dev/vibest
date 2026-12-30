//! An agent started from the start page, over a vibestd played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, creates a temp bin dir, and ends where something is not as it should be"
)]

mod playing;

use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tokio::sync::Notify;
use vibest_client::cores::{Cores, Fix};
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live;
use vibest_client::store::{Event, Page, Store};
use vibest_state::composer::{Attached, Letter};
use vibest_state::identity::{Field, ProjectKey};
use vibest_state::panel_tabs::IssueRef;
use vibest_state::project_tabs::TabEntry;
use vibest_state::watch::{List, reading, why_unread};

use playing::{store_running, until};

/// A vibestd where Pi can start.
fn vibestd_with_pi() -> FakeVibestd {
    let fixture = include_str!("../../../../../packages/state/fixtures/focus.json");
    let vibestd = FakeVibestd::from_state_fixture(&serde_json::from_str(fixture).unwrap());
    let pi = json!({ "harnessId": "pi", "binary": "pi", "status": { "type": "available" },
        "listing": { "type": "pending" } });
    let harnesses = "GET /api/harness 00000000-0000-4000-8000-000000000001".to_string();
    let answer = json!({ "data": [pi], "cursor": {} });
    vibestd.data().answers.insert(harnesses, answer);
    vibestd
}

#[tokio::test]
async fn an_agent_started_on_an_issue_is_linked_to_it_and_its_tab_has_the_name_of_the_issue() {
    let vibestd = vibestd_with_pi();
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    until(&woken, || {
        store.poll();
        store.project().is_some_and(|project| !project.issues.is_empty())
    })
    .await;
    let issue = store.project().unwrap().issues[0].clone();
    let change = format!("PATCH /api/issue/{}", issue.issue_id.as_str());
    vibestd.data().answers.insert(change.clone(), json!(issue));
    // The new session is one that is listed already.
    let started = store.group().unwrap().tops[1].id().to_string();
    let launched = json!({
        "sessionId": started,
        "projectId": issue.project_id,
        "runtime": "hc",
        "terminal": { "address": "t99" },
        "location": "t99",
        "attach": null,
    });
    vibestd
        .data()
        .answers
        .insert("POST /api/session/launch".into(), launched);
    let at = IssueRef::of(&store.project().unwrap().member.place.environment_id, &issue);
    store.open_start_with("I-1 Cut the film".into(), "Work on I-1".into(), Some(at));
    let on = store.start().unwrap().environment_id.clone();
    until(&woken, || {
        store.poll();
        store.start_harness(&ProjectKey::repository("h/cards")).is_some()
    })
    .await;
    let words = store.take_task("Hurry.").unwrap();
    assert_eq!(words, "Hurry.\n\nWork on I-1");
    let letter = Letter {
        text: words,
        files: vec![],
    };
    store.send_chat(&store.start_field().unwrap(), letter).unwrap();
    until(&woken, || {
        store.poll();
        !vibestd.asked(&change).is_empty()
    })
    .await;
    assert_eq!(store.tab().map(TabEntry::label), Some("I-1 Cut the film"));
    let session = json!({ "environmentId": on, "sessionId": started });
    assert_eq!(
        vibestd.asked(&change)[0].body,
        Some(json!({ "addSessions": [session] }))
    );
}

/// Opens the start page and has its choices read. Answers what its field is kept under.
async fn open_start(store: &mut Store, woken: &Notify) -> Field {
    store.open_start(&ProjectKey::repository("h/cards"), None);
    let key = store.start_field().unwrap();
    until(woken, || {
        store.poll();
        if store.lacks_choices() {
            store.read_choices();
        }
        !store.roles(&ProjectKey::repository("h/cards")).is_empty()
            && store.runs(&key).is_some_and(|runs| runs.can_change)
    })
    .await;
    key
}

#[tokio::test]
async fn an_agent_starts_in_its_role_with_its_model_the_words_and_the_files() {
    const LAUNCH: &str = "POST /api/session/launch";
    let role = json!({ "agentId": "reviewer", "description": "Reads a change", "plugin": "agents" });
    let model = |id: &str, is_own| json!({ "modelId": id, "name": id, "default": is_own });
    let models = json!({ "data": [model("glm", true), model("grok", false)], "cursor": {} });
    let answers = [
        ("GET /api/agent", json!({ "data": [role], "cursor": {}, "invalid": [] })),
        ("GET /api/harness/pi/model", models),
        (
            LAUNCH,
            json!({ "_tag": "SessionLaunchError", "message": "pi is not on PATH" }),
        ),
    ];
    let answers = answers.map(|(call, answer)| (call.to_string(), answer));
    let played = || {
        let vibestd = vibestd_with_pi();
        vibestd.data().answers.extend(answers.clone());
        vibestd
    };
    let (mut before, woken) = store_running(&played(), Exec::played(&json!([]))).await;
    let key = open_start(&mut before, &woken).await;
    assert_eq!(before.runs(&key).unwrap().model.as_deref(), Some("glm"));
    before.choose_role(&ProjectKey::repository("h/cards"), Some("reviewer"));
    let grok = before.run_offers(&key).unwrap().models.remove(1);
    before.switch_model(&key, grok.to);

    // Both are still chosen after a restart.
    let vibestd = played();
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    store.restore(before.saved());
    open_start(&mut store, &woken).await;
    assert_eq!(store.runs(&key).unwrap().model.as_deref(), Some("grok"));
    let letter = Letter {
        text: "Read this".into(),
        files: vec![Attached {
            name: "a.png".into(),
            bytes: b"png".as_slice().into(),
            path: None,
        }],
    };

    store.send_chat(&key, letter.clone()).unwrap();
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
    assert_eq!(
        store.start_refusal(&ProjectKey::repository("h/cards"), LOCAL),
        Some(("pi", "pi is not on PATH"))
    );
    assert_eq!(store.take_returned(), [(key.clone(), letter.clone())]);

    let launched = json!({
        "sessionId": "ses_000000000099FixtureFixture", "projectId": "prj_00000000000bFixtureFixture",
        "runtime": "hc", "terminal": { "address": "t99" }, "location": "t99", "attach": null,
    });
    vibestd.data().answers.insert(LAUNCH.into(), launched);
    store.send_chat(&key, letter).unwrap();
    until(&woken, || {
        store.poll();
        vibestd.asked(LAUNCH).len() == 2
    })
    .await;
    let asked = json!({ "harness": "pi", "model": "grok", "agent": "reviewer", "harnessSession": "new",
        "runtime": "hc", "focus": false, "prompt": "Read this", "files": [{ "name": "a.png", "content": "cG5n" }] });
    assert_eq!(vibestd.asked(LAUNCH)[1].body, Some(asked));
}

#[tokio::test]
async fn installing_herdr_core_clears_start_refusal_and_lets_next_start_proceed() {
    const LAUNCH: &str = "POST /api/session/launch";
    let vibestd = vibestd_with_pi();
    let missing = "the runtime hc is offline (no herdr-core answers at /tmp/core.sock (hc is not installed; install it with curl -fsSL https://releases.herdr.dev/core/install.sh | sh))";
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    vibestd.data().answers.insert(
        LAUNCH.into(),
        json!({ "_tag": "SessionLaunchError", "message": missing }),
    );
    let (work, woken) = playing::work();
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let news = live.news();
    tokio::spawn(live.run());
    let cores = Cores::new(|_| None).played(json!({ "herdr-core.fix": { "result": "0.1.22" } }));
    let mut store = Store::new(snapshots, vibestd.client(), cores, Exec::played(&json!([])), work);
    store.follow_news(news);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        let state = &store.snapshot().state;
        let is_here = |on: &&str| state.local_environment_id.as_deref() == Some(*on);
        let mut unread = reading(state, &List::Earlier).filter(is_here);
        let has_read = unread.all(|on| why_unread(state, on, List::Sessions).is_some());
        !store.groups().is_empty() && state.note.is_empty() && has_read
    })
    .await;

    let cards = ProjectKey::repository("h/cards");
    store.open_start(&cards, None);
    let key = store.start_field().unwrap();
    until(&woken, || {
        store.poll();
        store.start_harness(&cards).is_some()
    })
    .await;

    let letter = Letter {
        text: "Fix it".into(),
        files: vec![],
    };
    store.send_chat(&key, letter.clone()).unwrap();
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
    let (_, why) = store.start_refusal(&cards, LOCAL).expect("missing herdr-core refusal");
    assert_eq!(Fix::of_message(why), Some(Fix::Install));
    assert_eq!(store.take_returned(), [(key.clone(), letter.clone())]);
    store.take_events();

    assert!(store.cores().can_fix());
    assert!(store.fix_core(Fix::Install));
    assert_eq!(store.core_fixing(), Some(Fix::Install));
    assert!(!store.fix_core(Fix::Install));
    until(&woken, || {
        store.poll();
        store.core_fixing().is_none()
    })
    .await;
    assert_eq!(store.core_fixed_count(), 1);
    assert_eq!(store.start_refusal(&cards, LOCAL), None);
    let events = store.take_events();
    assert!(events.contains(&Event::TerminalChosen));
    assert!(events.contains(&Event::CoreFixed {
        fix: Fix::Install,
        result: Ok("0.1.22".into()),
    }));

    let launched = json!({
        "sessionId": "ses_000000000099FixtureFixture",
        "projectId": "prj_00000000000bFixtureFixture",
        "runtime": "hc",
        "terminal": { "address": "t99" },
        "location": "t99",
        "attach": null,
    });
    vibestd.data().answers.insert(LAUNCH.into(), launched);
    store.send_chat(&key, letter).unwrap();
    until(&woken, || {
        store.poll();
        vibestd.asked(LAUNCH).len() == 2
    })
    .await;
    assert_eq!(store.start_refusal(&cards, LOCAL), None);
}

#[tokio::test]
async fn start_refusal_stays_tied_to_the_computer_that_refused() {
    const LAUNCH: &str = "POST /api/session/launch";
    const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
    const REMOTE: &str = "00000000-0000-4000-8000-000000000002";
    let fixture = include_str!("../../../../../packages/state/fixtures/machines.json");
    let vibestd = FakeVibestd::from_state_fixture(&serde_json::from_str(fixture).unwrap());
    let pi = json!({ "harnessId": "pi", "binary": "pi", "status": { "type": "available" },
        "listing": { "type": "pending" } });
    let answer = json!({ "data": [pi], "cursor": {} });
    let missing = "the runtime hc is offline (no herdr-core answers at /tmp/core.sock (hc is not installed; install it with curl -fsSL https://releases.herdr.dev/core/install.sh | sh))";
    for env in [LOCAL, REMOTE] {
        vibestd
            .data()
            .answers
            .insert(format!("GET /api/harness {env}"), answer.clone());
    }
    vibestd.data().answers.insert(
        LAUNCH.into(),
        json!({ "_tag": "SessionLaunchError", "message": missing }),
    );
    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    let vibest = ProjectKey::repository("github.com/acme/vibest");
    until(&woken, || {
        store.poll();
        store
            .group_of(&vibest)
            .is_some_and(|group| group.members.iter().any(|m| m.place.environment_id == REMOTE))
    })
    .await;
    store.open_start(&vibest, Some(REMOTE));
    assert_eq!(store.start().unwrap().environment_id, REMOTE);
    let key = store.start_field().unwrap();
    until(&woken, || {
        store.poll();
        store.start_harness(&vibest).is_some()
    })
    .await;

    let letter = Letter {
        text: "Run on mini".into(),
        files: vec![],
    };
    store.send_chat(&key, letter).unwrap();
    store.open_start(&vibest, Some(LOCAL));
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    assert_eq!(store.start().unwrap().environment_id, LOCAL);
    assert_eq!(store.start_refusal(&vibest, LOCAL), None);
    assert_eq!(store.start_refusal(&vibest, REMOTE), Some(("pi", missing)));
}

#[tokio::test]
async fn installing_herdr_core_offers_start_when_core_does_not_answer_yet() {
    use std::path::PathBuf;
    use std::sync::Mutex;

    const LAUNCH: &str = "POST /api/session/launch";
    const LOCAL: &str = "00000000-0000-4000-8000-000000000001";

    static RAN: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn bin_dir() -> PathBuf {
        std::env::temp_dir().join(format!("vibest-start-hc-install-{}", std::process::id()))
    }

    fn fake_shell(line: &str) -> Result<String, String> {
        let dir = bin_dir();
        if line.contains("vibest-path[") {
            return Ok(format!("vibest-path[{}]", dir.display()));
        }
        RAN.lock().unwrap().push(line.to_owned());
        if line.contains("releases.herdr.dev/core/install.sh") {
            std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
            std::fs::write(dir.join("hc"), "").map_err(|error| error.to_string())?;
        }
        Ok(String::new())
    }

    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    RAN.lock().unwrap().clear();
    let _cleanup = Cleanup(bin_dir());
    std::fs::remove_dir_all(bin_dir()).ok();

    let vibestd = vibestd_with_pi();
    let missing = "the runtime hc is offline (no herdr-core answers at /tmp/core.sock (hc is not installed; install it with curl -fsSL https://releases.herdr.dev/core/install.sh | sh))";
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    vibestd.data().answers.insert(
        LAUNCH.into(),
        json!({ "_tag": "SessionLaunchError", "message": missing }),
    );

    let (work, woken) = playing::work();
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let news = live.news();
    tokio::spawn(live.run());
    let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| "/nowhere/core.sock".into())).with_shell(fake_shell);
    let mut store = Store::new(snapshots, vibestd.client(), cores, Exec::played(&json!([])), work);
    store.follow_news(news);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        let state = &store.snapshot().state;
        let is_here = |on: &&str| state.local_environment_id.as_deref() == Some(*on);
        let mut unread = reading(state, &List::Earlier).filter(is_here);
        let has_read = unread.all(|on| why_unread(state, on, List::Sessions).is_some());
        !store.groups().is_empty() && state.note.is_empty() && has_read
    })
    .await;

    let cards = ProjectKey::repository("h/cards");
    store.open_start(&cards, None);
    let key = store.start_field().unwrap();
    until(&woken, || {
        store.poll();
        store.start_harness(&cards).is_some()
    })
    .await;

    let letter = Letter {
        text: "Check README.md".into(),
        files: vec![],
    };
    store.send_chat(&key, letter).unwrap();
    until(&woken, || {
        store.poll();
        store.has_returned()
    })
    .await;
    let (_, why) = store.start_refusal(&cards, LOCAL).expect("missing herdr-core refusal");
    assert_eq!(Fix::of_message(why), Some(Fix::Install));
    store.take_events();

    assert!(store.fix_core(Fix::Install));
    until(&woken, || {
        store.poll();
        store.core_fixing().is_none()
    })
    .await;

    let ran = RAN.lock().unwrap().clone();
    assert!(
        ran.iter().any(|line| line == Fix::Install.line()),
        "install should run {}, ran: {ran:?}",
        Fix::Install.line()
    );
    assert!(ran.iter().any(|line| line == "hc server start"));

    let (_, why) = store
        .start_refusal(&cards, LOCAL)
        .expect("start refusal stays until herdr-core runs");
    assert_eq!(Fix::of_message(why), Some(Fix::Start));

    let events = store.take_events();
    assert!(
        !events
            .iter()
            .any(|event| matches!(event, Event::CoreFixed { result: Err(_), .. })),
        "install succeeded so no failure notice should be emitted: {events:?}"
    );
}

#[tokio::test]
async fn launch_from_menu_hides_socket_paths_and_only_offers_local_core_fix() {
    const LAUNCH: &str = "POST /api/session/launch";
    const LOCAL: &str = "00000000-0000-4000-8000-000000000001";
    const REMOTE: &str = "00000000-0000-4000-8000-000000000002";

    let fixture = include_str!("../../../../../packages/state/fixtures/machines.json");
    let vibestd = FakeVibestd::from_state_fixture(&serde_json::from_str(fixture).unwrap());
    let missing = "the runtime hc is offline (no herdr-core answers at /tmp/core.sock (hc is not installed; install it with curl -fsSL https://releases.herdr.dev/core/install.sh | sh))";
    let stopped =
        "the runtime hc is offline (no herdr-core answers at /tmp/core.sock (start one with hc server start))";
    vibestd.data().answers.insert(
        LAUNCH.into(),
        json!({ "_tag": "SessionLaunchError", "message": missing }),
    );

    let (mut store, woken) = store_running(&vibestd, Exec::played(&json!([]))).await;
    let vibest = ProjectKey::repository("github.com/acme/vibest");
    until(&woken, || {
        store.poll();
        store
            .group_of(&vibest)
            .is_some_and(|group| group.members.iter().any(|m| m.place.environment_id == REMOTE))
    })
    .await;
    store.take_events();

    let failed_on = async |store: &mut Store, on: &str| {
        store.launch_from_menu(&vibest, on, "pi", None, "Couldn't start Pi".into());
        let mut found = None;
        until(&woken, || {
            store.poll();
            found = store.take_events().into_iter().find_map(|event| match event {
                Event::Failed { title, refusal } => Some((title, refusal)),
                _ => None,
            });
            found.is_some()
        })
        .await;
        found.unwrap()
    };

    let (title, local_missing) = failed_on(&mut store, LOCAL).await;
    assert_eq!(title, "Couldn't start Pi");
    assert_eq!(local_missing.why, "herdr-core is not installed on this computer.");
    assert!(!local_missing.why.contains(".sock"));
    assert_eq!(Fix::of(&local_missing), Some(Fix::Install));

    let (title, remote_missing) = failed_on(&mut store, REMOTE).await;
    assert_eq!(title, "Couldn't start Pi");
    assert_eq!(remote_missing.why, "herdr-core is not installed.");
    assert!(!remote_missing.why.contains(".sock"));
    assert!(!remote_missing.why.contains("curl"));
    assert_eq!(Fix::of(&remote_missing), None);

    vibestd.data().answers.insert(
        LAUNCH.into(),
        json!({ "_tag": "SessionLaunchError", "message": stopped }),
    );
    let (_, local_stopped) = failed_on(&mut store, LOCAL).await;
    assert_eq!(local_stopped.why, "herdr-core is not running on this computer.");
    assert_eq!(Fix::of(&local_stopped), Some(Fix::Start));

    let (_, remote_stopped) = failed_on(&mut store, REMOTE).await;
    assert_eq!(remote_stopped.why, "herdr-core is not running.");
    assert_eq!(Fix::of(&remote_stopped), None);
}
