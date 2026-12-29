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

/// What the list of a place has where there is no room beside it, and what stands there in its place.
fn alone(page: &Attention, place: &Place, store: &Store) -> (Vec<AskKey>, Option<AskKey>) {
    let (listed, shown) = page.listed(place, store, false);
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
    let field = written(&mut shown, &open, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
    assert!(!is_closed(&shown, &key));
    shown.follow(&closed);
    assert!(is_closed(&shown, &key) && shown.current() == Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
    shown.told(&key);
    shown.select(Place::Page, other.clone());
    shown.follow(&closed);
    assert!(!is_closed(&shown, &key) && !shown.forms.contains_key(&key));

    let mut shown = Attention::default();
    written(&mut shown, &open, &woken, &key).await;
    shown.follow(&closed);
    assert_eq!(shown.current(), Some(&other));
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
    shown.toggle_overview(project.clone(), key.clone());
    let field = written(&mut shown, &open, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
    shown.toggle_overview(project.clone(), key.clone());
    shown.follow(&closed);
    let both = vec![other.clone(), key.clone()];
    assert_eq!(alone(&shown, &overview, &closed), (both, None));

    // Neither another one nor the page Attention lets go of words that nobody saw were not sent.
    shown.toggle_overview(project.clone(), other.clone());
    shown.follow(&closed);
    closed.open(Page::Attention);
    shown.follow(&closed);
    closed.open(Page::Project(project.clone()));
    shown.follow(&closed);
    shown.toggle_overview(project.clone(), key.clone());
    shown.follow(&closed);
    assert_eq!(alone(&shown, &overview, &closed).1, Some(key.clone()));
    assert_eq!(reply(&shown, &key), "Use main.");

    shown.told(&key);
    shown.toggle_overview(project, key.clone());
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
    let field = written(&mut shown, &open, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");

    // It is closed while the person is on another page, so they are told once they are back.
    for selected in [key, other] {
        closed.open(Page::Home);
        shown.follow(&closed);
        closed.open(Page::Attention);
        shown.follow(&closed);
        assert_eq!(shown.current(), Some(&selected));
        shown.told(&selected);
    }
}

#[tokio::test]
async fn overview_shares_forms_with_the_page_stays_across_tabs_and_advances_when_answered() {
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
    let overview = Place::Overview(project.clone());
    assert!(shown.at.as_ref() == Some(&overview) && !shown.choices[&overview].is_open);

    // Opening in the question pane shows the draft written on the page; switching tabs keeps it open.
    shown.toggle_overview(project.clone(), key.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
    store.show_tab(PanelTab::Agents);
    shown.follow(&store);
    assert_eq!(shown.at.as_ref(), Some(&overview));
    assert_eq!(shown.current(), Some(&key));

    // Switching to another keeps the first draft; answering brings the next waiting item into the same place.
    shown.toggle_overview(project.clone(), other.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&other));
    shown.toggle_overview(project.clone(), key.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");

    shown.forms.remove(&key);
    store.answered(key);
    shown.follow(&store);
    assert_eq!(shown.current(), Some(&other));
    assert!(shown.choices[&overview].is_open);

    // Putting it away closes the question pane cleanly.
    shown.put_away(overview.clone());
    shown.follow(&store);
    assert_eq!(shown.current(), None);
    assert!(!shown.choices[&overview].is_open);
    assert_eq!(alone(&shown, &overview, &store), (vec![other], None));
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
    shown.toggle_overview(project.clone(), key.clone());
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
    let vibestd = focus();
    let (mut store, _woken) = asking(&vibestd, &json!([ask(first), ask(newer)])).await;
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project.clone());
    store.open(Page::Project(project.clone()));
    store.show_tab(PanelTab::Overview);

    let mut shown = Attention::default();
    shown.select(overview.clone(), key.clone());
    assert!(shown.close_in_panel.is_empty());

    // Switching from A to B queues closing what A opened in the panel.
    shown.select(overview.clone(), other.clone());
    assert_eq!(shown.close_in_panel, vec![(project.clone(), key)]);
    shown.close_in_panel.clear();

    // Putting away B queues closing what B opened in the panel.
    shown.put_away(overview);
    assert_eq!(shown.close_in_panel, vec![(project, other)]);
}
