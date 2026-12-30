//! State logic for Attention over a fixture played from memory. Visual layout and interactions are checked in scripts/.

#![allow(clippy::disallowed_methods, reason = "a test reads its fixture")]

use std::sync::Arc;
use std::time::Duration;

use rune::TextEdit;
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::a2ui::{Drawn, fields_of};
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::{FakeVibestd, page};
use vibest_client::live::Live;
use vibest_client::prose_files::{FoundFile, find_confined_file, scope_attention};
use vibest_client::store::attention_review_key;
use vibest_client::work::Work;
use vibest_state::attention_links::{AttentionLinkKind, attention_link, attention_links};
use vibest_state::comments::{Comment, PageElement};
use vibest_state::panel_tabs::PanelFile;

use super::state::{Flyout, OpenTarget, OpenThing, Place};
use super::*;

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const RESOLVE: &str = "POST /api/attention/resolve";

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

async fn asking(vibestd: &FakeVibestd, asks: &Value) -> (Store, Arc<Notify>) {
    asking_with_exec(vibestd, asks, Exec::played(&json!([]))).await
}

async fn asking_with_exec(vibestd: &FakeVibestd, asks: &Value, exec: Exec) -> (Store, Arc<Notify>) {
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
    let statuses = format!("GET /api/session/status {HERE}");
    vibestd.data().answers.insert(statuses, json!({}));
    vibestd
}

fn ask(id: &str, at: i64) -> Value {
    json!({
        "attentionId": id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": "ses_00000000001fFixtureFixture", "issueId": null, "summary": "Which branch?",
        "ui": { "type": "a2ui", "source": "" }, "createdAt": at, "updatedAt": at, "resolvedAt": null,
    })
}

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

fn first_reply(node: &Drawn) -> Option<String> {
    match node {
        Drawn::Button(button) => button.reply.clone(),
        Drawn::Card { child, .. } => first_reply(child),
        Drawn::Stack { children, .. } => children.iter().find_map(first_reply),
        _ => None,
    }
}

fn reply(shown: &Attention, key: &AskKey) -> String {
    first_reply(&drawn(shown, key)).expect("form has a reply button")
}

fn selected<'a>(shown: &'a Attention, place: &Place) -> Option<&'a AskKey> {
    shown.scopes.get(place).and_then(|s| s.selected.as_ref())
}

fn is_closed_known(shown: &Attention, key: &AskKey) -> bool {
    shown.known.get(key).is_some_and(|known| known.is_closed)
}

#[tokio::test]
async fn a_form_answers_the_session_that_asks_whether_it_runs_or_not() {
    let stopped = focus();
    let none = page(&json!([]));
    stopped.data().answers.insert(format!("GET /api/session {HERE}"), none);
    for vibestd in [focus(), stopped] {
        let id = "att_000000000002FixtureFixture";
        let (store, woken) = asking(&vibestd, &json!([ask(id, 10)])).await;
        let (mut shown, key) = (Attention::default(), (HERE.to_owned(), id.to_owned()));
        let field = written(&mut shown, &store, &woken, &key).await;
        *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
        let message = reply(&shown, &key);
        shown.send(
            &store,
            &key,
            "prj_00000000000cFixtureFixture",
            Some(message),
            vec![],
            false,
            "Sent".into(),
        );
        until(&woken, || shown.sent[0].job.is_ready()).await;
        let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
        assert_eq!(sent, [Some(json!({ "attentionId": id, "message": "Use main." }))]);
    }
}

#[tokio::test]
async fn a_newer_request_leaves_the_form_that_is_being_filled_in() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let vibestd = focus();
    let (store, woken) = asking(&vibestd, &json!([ask(first, 10)])).await;
    let (mut shown, key) = (Attention::default(), (HERE.to_owned(), first.to_owned()));
    let field = written(&mut shown, &store, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
    assert!(shown.is_drafted(&store, &key));

    let vibestd = focus();
    let (store, _woken) = asking(&vibestd, &json!([ask(newer, 20), ask(first, 10)])).await;
    shown.follow(&store);
    assert_eq!(selected(&shown, &Place::Page), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
}

#[tokio::test]
async fn a_request_closed_elsewhere_stays_with_unsent_words_and_auto_advances_without() {
    let (first, second, third) = (
        "att_000000000001FixtureFixture",
        "att_000000000002FixtureFixture",
        "att_000000000003FixtureFixture",
    );
    let [k1, k2, k3] = [first, second, third].map(|id| (HERE.to_owned(), id.to_owned()));
    let (before, after) = (focus(), focus());
    let (open, woken) = asking(&before, &json!([ask(first, 30), ask(second, 20), ask(third, 10)])).await;
    let (closed, _woken) = asking(&after, &json!([ask(first, 30), ask(third, 10)])).await;

    // With unsent text in k2, it stays visible until told and switched away.
    let mut shown = Attention::default();
    shown.scopes.entry(Place::Page).or_default().selected = Some(k2.clone());
    let field = written(&mut shown, &open, &woken, &k2).await;
    *shown.forms.get_mut(&k2).unwrap().text(&field).unwrap() = TextEdit::new("Keep this.");
    shown.follow(&closed);
    assert!(is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k2));
    shown.told(&k2);
    shown.scopes.entry(Place::Page).or_default().selected = Some(k3.clone());
    shown.leave();
    shown.follow(&closed);
    assert!(!is_closed_known(&shown, &k2));
    assert!(!shown.forms.contains_key(&k2));

    // Without unsent text in k2, removing k2 advances to its next neighbor k3.
    let mut shown = Attention::default();
    shown.scopes.entry(Place::Page).or_default().selected = Some(k2.clone());
    written(&mut shown, &open, &woken, &k2).await;
    shown.follow(&closed);
    assert_eq!(selected(&shown, &Place::Page), Some(&k3));
    assert_ne!(selected(&shown, &Place::Page), Some(&k1));
}

#[test]
fn neighbor_after_removal_picks_next_then_previous() {
    let key = |id: &str| (HERE.to_owned(), id.to_owned());
    let (a, b, c) = (key("a"), key("b"), key("c"));
    assert_eq!(
        neighbor_after_removal(&[a.clone(), b.clone(), c.clone()], &[a.clone(), c.clone()], &b),
        Some(c.clone())
    );
    assert_eq!(
        neighbor_after_removal(&[a.clone(), b.clone(), c.clone()], &[a.clone(), b.clone()], &c),
        Some(b.clone())
    );
    assert_eq!(neighbor_after_removal(std::slice::from_ref(&a), &[], &a), None);
}

#[test]
fn drafts_and_open_state_follow_opening_folding_and_escape_order() {
    let key = (HERE.to_owned(), "att_1".to_owned());
    let project = ProjectKey::repository("h/focus");
    let overview = Place::Overview(project);
    let link = attention_link("artifacts/first-screen.html").unwrap();

    let mut shown = Attention::default();
    shown.drafts.entry(key.clone()).or_default().text = TextEdit::new("Use the first draft.");
    assert!(shown.is_text_drafted(&key));

    let scope = shown.scopes.entry(overview.clone()).or_default();
    scope.inside = true;
    scope.selected = Some(key.clone());
    scope.flyout = Flyout::Held;
    scope.open = Some(OpenThing {
        target: OpenTarget::Link(link),
        unfolded: true,
    });

    // Escape step 1: close flyout.
    assert!(scope.flyout.is_open());
    scope.close_flyout();
    assert!(!scope.flyout.is_open());
    assert!(scope.open.as_ref().unwrap().unfolded);

    // Escape step 2: fold card.
    scope.open.as_mut().unwrap().unfolded = false;
    assert!(scope.open.is_some());

    // Escape step 3: close open thing.
    scope.open = None;
    assert!(scope.inside);

    // Escape step 4: return to Overview landing, keeping draft intact.
    scope.inside = false;
    assert!(shown.is_text_drafted(&key));
}

#[test]
fn in_place_links_filter_out_web_addresses_and_keep_order() {
    let links: Vec<_> = attention_links([
        "See [v1](artifacts/first-screen.html), [docs](https://example.com/install), [phone](artifacts/phone.png), and [PR](https://github.com/acme/vibest/pull/218).",
    ])
    .into_iter()
    .filter(|link| link.kind != AttentionLinkKind::Web)
    .collect();
    assert_eq!(
        links.iter().map(|l| l.kind).collect::<Vec<_>>(),
        [
            AttentionLinkKind::Page,
            AttentionLinkKind::Picture,
            AttentionLinkKind::Pull,
        ]
    );
}

#[tokio::test]
async fn file_lookup_searches_project_folder_before_session_worktree() {
    let id = "att_000000000002FixtureFixture";
    let vibestd = focus();
    vibestd.data().answers.insert(
        "GET /api/project/current".into(),
        json!({
            "directory": "/home/project",
            "preferences": "/home/project/preferences.md",
            "notes": "/home/project/notes.md",
            "memory": "/home/project/memory",
            "artifacts": "/home/project/artifacts"
        }),
    );
    let exec = Exec::played(&json!([
        {
            "words": ["markdown-link", "/home/project", "--", "/home/project/artifacts/notes.md"],
            "stdout": "1\u{0000}text\u{0000}/home/project/artifacts/notes.md"
        }
    ]));
    let (store, woken) = asking_with_exec(&vibestd, &json!([ask(id, 10)]), exec).await;
    let waiting = store.waiting().into_iter().next().unwrap();
    let (env, proj, session) = super::state::context_of(&waiting);
    let scope = scope_attention(&store, env, proj, session);
    assert!(scope.prefer_project_base);

    let mut job = find_confined_file(&store, scope, "artifacts/notes.md".into());
    until(&woken, || job.is_ready()).await;
    match job.take().unwrap() {
        FoundFile::Ready(file, None) => {
            assert_eq!(file.path, "/home/project/artifacts/notes.md");
            assert_eq!(
                file.project.as_ref().map(|p| p.directory.as_str()),
                Some("/home/project")
            );
        }
        other => panic!("expected FoundFile::Ready, got {other:?}"),
    }
}

#[tokio::test]
async fn answering_appends_kept_page_comments_from_multiple_pages_once_and_dismiss_omits_them() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let file_a = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };
    let file_b = PanelFile {
        path: "/home/project/artifacts/v2.html".into(),
        ..PanelFile::default()
    };
    let html_a = "<!doctype html>\n<html>\n<body>\n<h1>First screen</h1>\n</body>\n</html>\n";
    let html_b = "<!doctype html>\n<html>\n<body>\n<button id=\"cta\">Start</button>\n</body>\n</html>\n";
    let exec = Exec::played(&json!([
        { "words": ["files", "/home/project/artifacts/v2.html"], "stdout": html_b }
    ]));
    let vibestd = focus();
    let (mut store, woken) = asking_with_exec(&vibestd, &json!([ask(id, 10)]), exec).await;

    let mut c1 = Comment::on_page("v1.html".into(), 11, [10.0, 10.0]);
    c1.text = "Tighter heading".into();
    c1.page_mut().unwrap().about = Some(PageElement {
        kind: "Heading".into(),
        tag: "h1".into(),
        path: "h1".into(),
        text: "First screen".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let mut c2 = Comment::on_page("v2.html".into(), 12, [10.0, 10.0]);
    c2.text = "Keep solid".into();
    c2.page_mut().unwrap().about = Some(PageElement {
        kind: "Button".into(),
        tag: "button".into(),
        path: "#cta".into(),
        text: "Start".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });

    let key_a = attention_review_key(&key, &file_a);
    let key_b = attention_review_key(&key, &file_b);
    store.write_comment(&key_a, c1);
    store.keep_writing_comment(&key_a);
    store.write_comment(&key_b, c2);
    store.keep_writing_comment(&key_b);
    assert_eq!(store.attention_comment_count(&key), 2);

    let collected = vec![
        comments::CollectedPage {
            review_key: key_a.clone(),
            file: file_a.clone(),
            loaded_html: Some(html_a.into()),
            comments: store
                .review(&key_a)
                .unwrap()
                .unsent()
                .into_iter()
                .map(|c| (c, false))
                .collect(),
        },
        comments::CollectedPage {
            review_key: key_b.clone(),
            file: file_b.clone(),
            loaded_html: None,
            comments: store
                .review(&key_b)
                .unwrap()
                .unsent()
                .into_iter()
                .map(|c| (c, false))
                .collect(),
        },
    ];

    let mut shown = Attention::default();
    assert!(shown.is_drafted(&store, &key));
    shown.send(
        &store,
        &key,
        "prj_00000000000cFixtureFixture",
        Some("Build Apple Pay.".into()),
        collected,
        false,
        "Sent".into(),
    );
    until(&woken, || shown.sent[0].job.is_ready()).await;
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
    assert_eq!(
        sent,
        [Some(json!({
            "attentionId": id,
            "message": "Build Apple Pay.\n\nv1.html, line 4, element h1:\n> First screen\nTighter heading\n\nv2.html, line 4, element #cta:\n> Start\nKeep solid"
        }))]
    );

    let sent_comments = shown.sent.remove(0).sent_comments;
    store.mark_attention_comments_sent(&sent_comments);
    assert_eq!(store.attention_comment_count(&key), 0);

    // Dismissing with comments kept sends no message and clears kept comments.
    let vibestd2 = focus();
    let (mut store2, woken2) = asking(&vibestd2, &json!([ask(id, 10)])).await;
    store2.write_comment(&key_a, Comment::on_page("v1.html".into(), 14, [10.0, 10.0]));
    store2.keep_comment_words(&key_a, "Dropped");
    store2.keep_writing_comment(&key_a);
    assert_eq!(store2.attention_comment_count(&key), 1);

    let mut shown2 = Attention::default();
    shown2.send(
        &store2,
        &key,
        "prj_00000000000cFixtureFixture",
        None,
        vec![],
        true,
        "Dismissed".into(),
    );
    until(&woken2, || shown2.sent[0].job.is_ready()).await;
    let dismissed: Vec<_> = vibestd2.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
    assert_eq!(dismissed, [Some(json!({ "attentionId": id }))]);
    store2.clear_attention_comments(&key);
    assert_eq!(store2.attention_comment_count(&key), 0);
}
