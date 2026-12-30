//! What an answer sends, over a fixture played from memory. How the page looks and what a person does on it is in scripts/.

#![allow(clippy::disallowed_methods, reason = "a test reads its fixture")]

use std::sync::Arc;
use std::time::Duration;

use rune::TextEdit;
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::a2ui::{Drawn, fields_of, split};
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::{FakeVibestd, page};
use vibest_client::live::Live;
use vibest_client::work::Work;

use vibest_state::evidence::Evidence;

use super::hub_slots::HubTarget;
use super::*;

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const RESOLVE: &str = "POST /api/attention/resolve";

/// Ticks as the window does, each time something wakes it, until `tick` says that it is done.
async fn until(woken: &Notify, mut tick: impl FnMut() -> bool) {
    let ticks = async {
        while !tick() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), ticks)
        .await
        .expect("it never came");
}

/// The page Attention over these requests, of which each has a form with one line to write that is sent as it stands,
/// once they are there; and what wakes it.
async fn asking(vibestd: &FakeVibestd, asks: &Value) -> (Store, Arc<Notify>) {
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": { "note": "" },
        "components": [
            { "id": "root", "component": "Column", "children": ["note", "send"] },
            { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
            { "id": "send", "component": "Button", "child": "label",
                "action": { "event": { "name": "reply", "userMessage": { "@path": "/note" } } } },
            { "id": "label", "component": "Text", "text": "Send" },
        ] } });
    for ask in asks.as_array().unwrap() {
        let id = ask["attentionId"].as_str().unwrap();
        let read = format!("GET /api/experimental/attention/{id}/ui");
        let ui = json!({ "type": "a2ui", "messages": [form] });
        vibestd.data().answers.insert(read, ui);
    }
    vibestd
        .data()
        .answers
        .insert(format!("GET /api/attention {HERE}"), page(asks));
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    let work = Work::new(Handle::current(), Arc::new(move || wake.notify_one()));
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    tokio::spawn(live.run());
    let exec = Exec::played(&json!([]));
    let mut store = Store::new(snapshots, vibestd.client(), Cores::new(|_| None), exec, work);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        !store.open_asks().is_empty()
    })
    .await;
    store.open(Page::Attention);
    (store, woken)
}

fn focus() -> FakeVibestd {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/focus.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    // None of its agents waits in its terminal.
    let statuses = format!("GET /api/session/status {HERE}");
    vibestd.data().answers.insert(statuses, json!({}));
    vibestd
}

fn ask(id: &str) -> Value {
    json!({
        "attentionId": id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": "ses_00000000001fFixtureFixture", "issueId": null, "summary": "Which branch?",
        "ui": { "type": "a2ui", "source": "" }, "createdAt": 1, "updatedAt": 1, "resolvedAt": null,
    })
}

/// The field of the form of this request, once it was read.
async fn written(shown: &mut Attention, store: &Store, woken: &Notify, key: &AskKey) -> String {
    until(woken, || {
        shown.follow(store);
        matches!(shown.forms.get(key), Some(Form::Filled(_)))
    })
    .await;
    match fields_of(&drawn(shown, key)).as_slice() {
        [field] => field.id.clone(),
        other => panic!("{other:?}"),
    }
}

fn drawn(shown: &Attention, key: &AskKey) -> Drawn {
    match shown.forms.get(key) {
        Some(Form::Filled(filled)) => filled.drawn(),
        _ => panic!("the form is not there"),
    }
}

/// What its button sends.
fn reply(shown: &Attention, key: &AskKey) -> String {
    let (_, dock) = split(drawn(shown, key));
    let dock = dock.expect("the form ends with its button");
    dock.buttons[0].reply.clone().unwrap()
}

fn is_closed(page: &Attention, key: &AskKey) -> bool {
    page.known.get(key).is_some_and(|known| known.is_closed)
}

/// What the list of a place has, and which of it is currently open.
fn alone(page: &Attention, place: &Place, store: &Store) -> (Vec<AskKey>, Option<AskKey>) {
    let (listed, shown) = page.listed(place, store);
    (
        listed.iter().map(waiting_key).collect(),
        shown.as_ref().map(waiting_key),
    )
}

#[tokio::test]
async fn a_form_answers_the_session_that_asks_whether_it_runs_or_not() {
    let stopped = focus();
    let none = page(&json!([]));
    stopped.data().answers.insert(format!("GET /api/session {HERE}"), none);
    for vibestd in [focus(), stopped] {
        let id = "att_000000000002FixtureFixture";
        let (store, woken) = asking(&vibestd, &json!([ask(id)])).await;
        let (mut shown, key) = (Attention::default(), (HERE.to_owned(), id.to_owned()));
        shown.select(Place::Page, key.clone());
        let field = written(&mut shown, &store, &woken, &key).await;
        *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
        let message = reply(&shown, &key);
        shown.send(&store, &key, "prj_00000000000cFixtureFixture", Some(message));
        until(&woken, || shown.sent[0].job.is_ready()).await;
        let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
        assert_eq!(sent, [Some(json!({ "attentionId": id, "message": "Use main." }))]);
    }
}

#[tokio::test]
async fn a_newer_request_leaves_the_form_that_is_being_filled_in() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let vibestd = focus();
    let (store, woken) = asking(&vibestd, &json!([ask(first)])).await;
    let (mut shown, key) = (Attention::default(), (HERE.to_owned(), first.to_owned()));
    shown.select(Place::Page, key.clone());
    let field = written(&mut shown, &store, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");

    let vibestd = focus();
    let (store, _woken) = asking(&vibestd, &json!([ask(newer), ask(first)])).await;
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
}

#[tokio::test]
async fn a_request_closed_elsewhere_stays_while_its_form_is_filled_in() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let (before, after) = (focus(), focus());
    let (open, woken) = asking(&before, &json!([ask(first)])).await;
    let (closed, _woken) = asking(&after, &json!([ask(newer)])).await;

    let mut shown = Attention::default();
    shown.select(Place::Page, key.clone());
    let field = written(&mut shown, &open, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
    assert!(!is_closed(&shown, &key));
    shown.follow(&closed);
    assert!(is_closed(&shown, &key) && shown.current() == Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
    shown.told(&key);
    shown.select(Place::Page, other);
    shown.follow(&closed);
    assert!(!is_closed(&shown, &key) && !shown.forms.contains_key(&key));

    let mut shown = Attention::default();
    shown.select(Place::Page, key.clone());
    written(&mut shown, &open, &woken, &key).await;
    shown.follow(&closed);
    assert_eq!(shown.current(), None);
}

#[tokio::test]
async fn a_request_closed_after_folding_in_overview_stays_until_it_was_said() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let (before, after) = (focus(), focus());
    let (mut open, woken) = asking(&before, &json!([ask(first), ask(newer)])).await;
    let (mut closed, _woken) = asking(&after, &json!([ask(newer)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    for store in [&mut open, &mut closed] {
        store.open(Page::Project(project.clone()));
        store.show_tab(PanelTab::Overview);
    }
    let mut shown = Attention::default();
    shown.toggle(overview.clone(), key.clone());
    let field = written(&mut shown, &open, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
    shown.toggle(overview.clone(), key.clone());
    shown.follow(&closed);
    let both = vec![other.clone(), key.clone()];
    assert_eq!(alone(&shown, &overview, &closed), (both, None));

    // Neither another one nor the page Attention lets go of words that nobody saw were not sent.
    shown.toggle(overview.clone(), other.clone());
    shown.follow(&closed);
    closed.open(Page::Attention);
    shown.follow(&closed);
    closed.open(Page::Project(project));
    shown.follow(&closed);
    shown.toggle(overview.clone(), key.clone());
    shown.follow(&closed);
    assert_eq!(alone(&shown, &overview, &closed).1, Some(key.clone()));
    assert_eq!(reply(&shown, &key), "Use main.");

    shown.told(&key);
    shown.toggle(overview.clone(), key.clone());
    shown.follow(&closed);
    assert_eq!(alone(&shown, &overview, &closed), (vec![other], None));
    assert!(!shown.forms.contains_key(&key));
}

#[tokio::test]
async fn leaving_the_page_lets_go_of_a_request_it_said_was_closed() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let (before, after) = (focus(), focus());
    let (open, woken) = asking(&before, &json!([ask(first)])).await;
    let (mut closed, _woken) = asking(&after, &json!([ask(newer)])).await;
    let mut shown = Attention::default();
    shown.select(Place::Page, key.clone());
    let field = written(&mut shown, &open, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");

    // It is closed while the person is on another page, so they are told once they are back; leaving again drops it
    // without unfolding the next item.
    closed.open(Page::Home);
    shown.follow(&closed);
    closed.open(Page::Attention);
    shown.follow(&closed);
    assert_eq!(shown.current(), Some(&key));
    shown.told(&key);
    closed.open(Page::Home);
    shown.follow(&closed);
    closed.open(Page::Attention);
    shown.follow(&closed);
    assert_eq!(shown.current(), None);
    assert_eq!(alone(&shown, &Place::Page, &closed), (vec![other], None));
}

#[tokio::test]
async fn overview_shares_forms_with_the_page_stays_across_tabs_and_does_not_auto_unfold_next() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let vibestd = focus();
    let (mut store, woken) = asking(&vibestd, &json!([ask(first), ask(newer)])).await;
    let mut shown = Attention::default();
    shown.select(Place::Page, key.clone());
    let field = written(&mut shown, &store, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");

    let project = ProjectKey::repository("h/focus");
    store.open(Page::Project(project.clone()));
    store.show_tab(PanelTab::Overview);
    shown.follow(&store);
    let overview = Place::Overview(project);
    assert!(shown.at.as_ref() == Some(&overview) && !shown.choices[&overview].is_open);

    // Unfolding in Overview shows the draft written on the page; switching tabs keeps it unfolded.
    shown.toggle(overview.clone(), key.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
    store.show_tab(PanelTab::Agents);
    shown.follow(&store);
    assert_eq!(shown.at.as_ref(), Some(&overview));
    assert_eq!(shown.current(), Some(&key));

    // Switching to another keeps the first draft; answering leaves the next question folded.
    shown.toggle(overview.clone(), other.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&other));
    shown.toggle(overview.clone(), key.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");

    shown.forms.remove(&key);
    store.answered(key);
    shown.follow(&store);
    assert_eq!(shown.current(), None);
    assert!(!shown.choices[&overview].is_open);
    assert_eq!(alone(&shown, &overview, &store), (vec![other.clone()], None));

    // Unfolding and folding the remaining item works cleanly in both Overview and Page; entering Page unfolds none.
    shown.toggle(overview.clone(), other.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&other));
    shown.toggle(overview.clone(), other.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), None);
    assert_eq!(alone(&shown, &overview, &store), (vec![other.clone()], None));
    store.open(Page::Attention);
    shown.follow(&store);
    assert_eq!(shown.current(), None);
    shown.toggle(Place::Page, other.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&other));
    shown.toggle(Place::Page, other);
    shown.follow(&store);
    assert_eq!(shown.current(), None);
}

#[tokio::test]
async fn overview_count_falls_back_to_section_after_open_item_was_answered_on_the_page() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let vibestd = focus();
    let (mut store, woken) = asking(&vibestd, &json!([ask(first), ask(newer)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    store.open(Page::Project(project.clone()));
    store.show_tab(PanelTab::Overview);
    let mut shown = Attention::default();
    shown.toggle(overview.clone(), key.clone());
    written(&mut shown, &store, &woken, &key).await;

    // Answer the item on the sidebar Attention page while Overview still remembers it as open.
    store.open(Page::Attention);
    shown.follow(&store);
    shown.forms.remove(&key);
    store.answered(key);

    // Before Overview's follow runs, listed() already sees that the remembered item is gone.
    store.open(Page::Project(project));
    assert_eq!(alone(&shown, &overview, &store), (vec![other], None));
}

#[tokio::test]
async fn switching_or_putting_away_project_question_queues_closing_its_panel_evidence() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let [ev_key, ev_other] = [&key, &other].map(item_evidence_key);
    let vibestd = focus();
    let (mut store, _woken) = asking(&vibestd, &json!([ask(first), ask(newer)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    store.open(Page::Project(project.clone()));
    store.show_tab(PanelTab::Overview);

    let mut shown = Attention::default();
    shown.select(overview.clone(), key);
    shown.follow(&store);
    assert!(shown.close_in_panel.is_empty());
    shown.select(overview.clone(), other.clone());
    assert_eq!(shown.close_in_panel, vec![(project.clone(), ev_key)]);
    shown.close_in_panel.clear();
    shown.follow(&store);
    shown.toggle(overview, other);
    assert_eq!(shown.close_in_panel, vec![(project, ev_other)]);
}

#[tokio::test]
async fn answering_first_request_of_an_agent_clears_its_evidence_before_second_request() {
    const AGENT: &str = "ses_000000000020FixtureFixture";
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/focus.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let permission = |id: &str| {
        json!({
            "id": id,
            "action": "command",
            "title": format!("Run {id}"),
            "detail": format!("cat artifacts/{id}.md"),
            "facts": [],
            "always": null,
        })
    };
    let fixture = &fixture;
    let make_store = |perms: Value| async move {
        let vibestd = FakeVibestd::from_state_fixture(fixture);
        vibestd
            .data()
            .answers
            .insert(format!("GET /api/attention {HERE}"), page(&json!([])));
        vibestd.data().answers.insert(
            format!("GET /api/experimental/session/{AGENT}/permission"),
            json!({ "data": perms, "cursor": {} }),
        );
        vibestd.data().answers.insert(
            format!("GET /api/experimental/session/{AGENT}/form"),
            json!({ "data": [], "cursor": {} }),
        );
        vibestd.data().otherwise = Some(json!({ "data": [], "cursor": {} }));
        let woken = Arc::new(Notify::new());
        let wake = woken.clone();
        let work = Work::new(Handle::current(), Arc::new(move || wake.notify_one()));
        let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
        tokio::spawn(live.run());
        let mut store = Store::new(
            snapshots,
            vibestd.client(),
            Cores::new(|_| None),
            Exec::played(&json!([])),
            work,
        );
        let pane = vibest_state::identity::RowId::session(HERE, AGENT);
        until(&woken, || {
            if store.has_news() {
                store.poll();
            }
            if store.has_unread_asked() {
                store.read_asked();
            }
            !store.still_asked(&pane).is_empty()
        })
        .await;
        (vibestd, store)
    };

    let (_before_srv, mut before) = make_store(json!([permission("req_1"), permission("req_2")])).await;
    let (_after_srv, mut after) = make_store(json!([permission("req_2")])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    let agent_key = (HERE.to_owned(), AGENT.to_owned());
    let ev1 = (HERE.to_owned(), AGENT.to_owned(), Some("req_1".to_owned()));
    let ev2 = (HERE.to_owned(), AGENT.to_owned(), Some("req_2".to_owned()));

    // In Overview, opening a report for req_1 closes it when req_1 is answered and req_2 takes its place.
    before.open(Page::Project(project.clone()));
    after.open(Page::Project(project.clone()));
    let mut shown = Attention::default();
    shown.select(overview.clone(), agent_key.clone());
    shown.follow(&before);
    assert_eq!(shown.current_evidence(), Some(&ev1));
    let report = vibest_state::panel_state::PanelItem::File(vibest_state::panel_tabs::PanelFile {
        path: "/home/project/artifacts/req_1.md".into(),
        ..Default::default()
    });
    evidence::open_panel_item_for(
        &mut shown,
        &mut before,
        &ev1,
        evidence::OpenedChip::Evidence(vibest_state::evidence::EvidenceKind::Document {
            path: "artifacts/req_1.md".into(),
            artifact: true,
        }),
        report.clone(),
        false,
    );
    assert!(before.panel().shows_item(&report));

    shown.follow(&after);
    assert_eq!(shown.current_evidence(), Some(&ev2));
    assert_eq!(shown.close_in_panel, vec![(project.clone(), ev1.clone())]);
    for (proj, owner) in std::mem::take(&mut shown.close_in_panel) {
        evidence::close_panel_opened_in(&mut shown, &mut before, &proj, &owner);
    }
    assert!(!before.panel().shows_item(&report));

    // On the page Attention, req_1's opened report clears when req_2 becomes the active request.
    before.open(Page::Attention);
    after.open(Page::Attention);
    shown.select(Place::Page, agent_key);
    shown.follow(&before);
    assert_eq!(shown.current_evidence(), Some(&ev1));
    shown.hub_evidence.insert(
        ev1.clone(),
        HubEvidence {
            front: Some(HubTarget::Evidence {
                evidence: Evidence {
                    id: "doc-req_1.md".into(),
                    label: "req_1.md".into(),
                    detail: "artifacts/req_1.md".into(),
                    kind: vibest_state::evidence::EvidenceKind::Document {
                        path: "artifacts/req_1.md".into(),
                        artifact: true,
                    },
                    issue: None,
                },
                environment_id: HERE.to_owned(),
                project_id: "prj_00000000000cFixtureFixture".into(),
            }),
            right: None,
        },
    );

    shown.follow(&after);
    assert_eq!(shown.current_evidence(), Some(&ev2));
    assert!(!shown.hub_evidence.contains_key(&ev1));
}

#[tokio::test]
async fn open_to_right_on_already_kept_split_tab_never_closes_or_replaces_it() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let [ev_key, ev_other] = [&key, &other].map(item_evidence_key);
    let vibestd = focus();
    let (mut store, _woken) = asking(&vibestd, &json!([ask(first), ask(newer)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    store.open(Page::Project(project));
    store.show_tab(PanelTab::Overview);

    let kept_item = vibest_state::panel_state::PanelItem::File(vibest_state::panel_tabs::PanelFile {
        path: "/home/project/artifacts/after.svg".into(),
        ..Default::default()
    });
    let kept_chip = evidence::OpenedChip::Evidence(vibest_state::evidence::EvidenceKind::Picture {
        path: "artifacts/after.svg".into(),
        artifact: true,
    });
    let own_item = vibest_state::panel_state::PanelItem::File(vibest_state::panel_tabs::PanelFile {
        path: "/home/project/artifacts/prices.md".into(),
        ..Default::default()
    });
    let own_chip = evidence::OpenedChip::Evidence(vibest_state::evidence::EvidenceKind::Document {
        path: "artifacts/prices.md".into(),
        artifact: true,
    });

    // User already has after.svg open in a kept split tab before opening the question.
    store.open_item_right(kept_item.clone(), None);
    assert!(store.panel().is_kept_tab(&kept_item));
    assert!(store.panel().shows_item(&kept_item));

    let mut shown = Attention::default();
    shown.select(overview.clone(), key);
    shown.follow(&store);

    // "Open to the right" on the already-kept tab selects it without taking ownership.
    evidence::open_panel_item_for(
        &mut shown,
        &mut store,
        &ev_key,
        kept_chip.clone(),
        kept_item.clone(),
        true,
    );
    assert!(shown.panel_opened[&ev_key].right.as_ref().is_some_and(|o| !o.owned));
    assert!(store.panel().shows_item(&kept_item));
    // Opening another report to the right creates its own split instead of replacing the user's kept tab.
    evidence::open_panel_item_for(&mut shown, &mut store, &ev_key, own_chip, own_item.clone(), true);
    assert!(shown.panel_opened[&ev_key].right.as_ref().is_some_and(|o| o.owned));
    assert!(store.panel().shows_item(&own_item) && store.panel().shows_item(&kept_item));

    // Switching to the next question closes only what the question itself opened; the kept split tab stays.
    shown.select(overview.clone(), other.clone());
    for (proj, owner) in std::mem::take(&mut shown.close_in_panel) {
        evidence::close_panel_opened_in(&mut shown, &mut store, &proj, &owner);
    }
    assert!(!store.panel().shows_item(&own_item));
    assert!(store.panel().shows_item(&kept_item));

    // Folding while pointing at the already-kept tab also leaves the kept split tab intact.
    shown.follow(&store);
    evidence::open_panel_item_for(&mut shown, &mut store, &ev_other, kept_chip, kept_item.clone(), true);
    shown.toggle(overview, other);
    for (proj, owner) in std::mem::take(&mut shown.close_in_panel) {
        evidence::close_panel_opened_in(&mut shown, &mut store, &proj, &owner);
    }
    assert!(store.panel().shows_item(&kept_item));
}

#[tokio::test]
async fn plain_click_on_kept_pull_library_or_issue_focuses_kept_tab_lights_chip_and_closes_nothing() {
    use vibest_state::evidence::EvidenceKind;
    use vibest_state::panel_state::PanelItem;
    use vibest_state::panel_tabs::{FileProject, FilePull, IssueRef, PanelFile};
    use vibest_state::pulls::PullState;

    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let [key, other] = [first, newer].map(|id| (HERE.to_owned(), id.to_owned()));
    let [ev_key, _ev_other] = [&key, &other].map(item_evidence_key);
    let vibestd = focus();
    let (mut store, _woken) = asking(&vibestd, &json!([ask(first), ask(newer)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    store.open(Page::Project(project.clone()));
    store.show_tab(PanelTab::Overview);

    let kept_pull = PanelItem::File(PanelFile {
        path: "https://github.com/h/focus/pull/42".into(),
        pull: Some(Box::new(FilePull::new(42, PullState::Open))),
        ..PanelFile::default()
    });
    let owned_pull = PanelItem::File(PanelFile {
        path: "https://github.com/h/focus/pull/43".into(),
        pull: Some(Box::new(FilePull::new(43, PullState::Open))),
        ..PanelFile::default()
    });
    let kept_doc = PanelItem::File(PanelFile {
        path: "/home/project/artifacts/prices.md".into(),
        project: Some(FileProject {
            directory: "/home/project".into(),
            label: "focus".into(),
        }),
        ..PanelFile::default()
    });
    let kept_issue = PanelItem::File(PanelFile {
        path: "iss_000000000004FixtureFixture".into(),
        issue: Some(Box::new(IssueRef {
            environment_id: HERE.into(),
            project_id: "prj_00000000000cFixtureFixture".into(),
            issue_id: "iss_000000000004FixtureFixture".into(),
            number: 8,
        })),
        ..PanelFile::default()
    });

    let cases = [
        (
            kept_pull.clone(),
            evidence::OpenedChip::Evidence(EvidenceKind::Pull {
                repository: "h/focus".into(),
                number: 42,
                url: "https://github.com/h/focus/pull/42".into(),
            }),
            PanelTab::Prs,
        ),
        (
            kept_doc,
            evidence::OpenedChip::Evidence(EvidenceKind::Document {
                path: "artifacts/prices.md".into(),
                artifact: true,
            }),
            PanelTab::Library,
        ),
        (
            kept_issue,
            evidence::OpenedChip::Issue(IssueRef {
                environment_id: HERE.into(),
                project_id: "prj_00000000000cFixtureFixture".into(),
                issue_id: "iss_000000000004FixtureFixture".into(),
                number: 8,
            }),
            PanelTab::Issues,
        ),
    ];

    for (kept_item, kept_chip, list_tab) in cases {
        // User already has this item kept in its own tab, then returns to Overview.
        store.open_item(kept_item.clone(), true);
        store.show_tab(PanelTab::Overview);
        assert!(store.panel().is_kept_tab(&kept_item));
        assert!(!store.panel().shows_item(&kept_item));

        let mut shown = Attention::default();
        shown.select(overview.clone(), key.clone());
        shown.follow(&store);

        // If the question previously owned an ordinary preview tab for another PR, switching to a kept PR closes it.
        if list_tab == PanelTab::Prs {
            let owned_chip = evidence::OpenedChip::Evidence(EvidenceKind::Pull {
                repository: "h/focus".into(),
                number: 43,
                url: "https://github.com/h/focus/pull/43".into(),
            });
            evidence::open_panel_item_for(&mut shown, &mut store, &ev_key, owned_chip, owned_pull.clone(), false);
            assert!(store.panel().shows_item(&owned_pull));
            assert_eq!(store.panel().lists.open(PanelTab::Prs), None);
        }

        // Plain click on the kept item's chip focuses its kept tab and opens no second preview inside its list tab.
        evidence::open_panel_item_for(
            &mut shown,
            &mut store,
            &ev_key,
            kept_chip.clone(),
            kept_item.clone(),
            false,
        );
        if list_tab == PanelTab::Prs {
            assert!(!store.panel().shows_item(&owned_pull));
        }
        assert_eq!(store.panel().lists.open(list_tab), None);
        assert!(store.panel().shows_item(&kept_item));
        assert!(
            shown.panel_opened[&ev_key]
                .front
                .as_ref()
                .is_some_and(|opened| !opened.owned && opened.chip == kept_chip)
        );

        // Switching to another tab turns the chip off without closing the kept tab.
        store.show_tab(PanelTab::Overview);
        assert!(!store.panel().shows_item(&kept_item));
        assert!(store.panel().is_kept_tab(&kept_item));

        // Selecting the kept tab again lights it back up; moving to the next question closes nothing.
        store.open_item(kept_item.clone(), false);
        assert!(store.panel().shows_item(&kept_item));
        shown.select(overview.clone(), other.clone());
        for (proj, owner) in std::mem::take(&mut shown.close_in_panel) {
            evidence::close_panel_opened_in(&mut shown, &mut store, &proj, &owner);
        }
        assert!(store.panel().is_kept_tab(&kept_item));
        assert!(store.panel().shows_item(&kept_item));
        assert_eq!(store.panel().lists.open(list_tab), None);
    }
}

#[tokio::test]
async fn saved_open_question_restores_unfolded_in_overview_after_restart() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let vibestd = focus();
    let (mut store, _woken) = asking(&vibestd, &json!([ask(id)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    store.open(Page::Project(project.clone()));
    store.update_panel(&project, |panel| panel.open_question = Some(key.clone()));

    let mut shown = Attention::default();
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&key));
    assert!(shown.choices[&overview].is_open);

    // A saved question that is no longer waiting clears cleanly.
    store.answered(key);
    let mut fresh = Attention::default();
    fresh.follow(&store);
    assert_eq!(fresh.current(), None);
    assert!(!fresh.choices[&overview].is_open);
}

#[tokio::test]
async fn evidence_opens_in_other_pane_when_split_without_adding_a_pane_and_closes_with_question() {
    use vibest_state::evidence::EvidenceKind;
    use vibest_state::panel_state::{FIRST, PanelItem, TabDrop};
    use vibest_state::panel_tabs::PanelFile;
    use vibest_state::split_layout::Side;

    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let ev_key = item_evidence_key(&key);
    let vibestd = focus();
    let (mut store, _woken) = asking(&vibestd, &json!([ask(id)])).await;
    let project = ProjectKey::repository("h/focus");
    store.open(Page::Project(project.clone()));
    store.update_panel(&project, |panel| {
        panel
            .layout
            .move_tab(&PanelItem::Tab(PanelTab::Agents), FIRST, TabDrop::Edge(Side::Down));
    });
    assert_eq!(store.panel().layout.tree.shown().len(), 2);

    let overview = Place::Overview(project);
    let mut shown = Attention::default();
    shown.toggle(overview.clone(), key.clone());
    shown.follow(&store);

    let doc = PanelItem::File(PanelFile {
        path: "/home/project/artifacts/prices.md".into(),
        ..Default::default()
    });
    let chip = evidence::OpenedChip::Evidence(EvidenceKind::Document {
        path: "artifacts/prices.md".into(),
        artifact: true,
    });
    evidence::open_panel_item_for(&mut shown, &mut store, &ev_key, chip, doc.clone(), false);

    assert_eq!(store.panel().layout.tree.shown().len(), 2);
    assert!(store.panel().shows_item(&PanelItem::Tab(PanelTab::Overview)));
    assert!(store.panel().shows_item(&doc));
    assert_ne!(store.panel().layout.place_of(&doc), Some(FIRST));

    shown.toggle(overview, key);
    for (proj, owner) in std::mem::take(&mut shown.close_in_panel) {
        evidence::close_panel_opened_in(&mut shown, &mut store, &proj, &owner);
    }
    assert_eq!(store.panel().layout.tree.shown().len(), 2);
    assert!(!store.panel().shows_item(&doc));
    assert!(store.panel().shows_item(&PanelItem::Tab(PanelTab::Overview)));
    assert!(store.panel().shows_item(&PanelItem::Tab(PanelTab::Agents)));
}
