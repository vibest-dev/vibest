//! Focused tests for Attention page-comment drafts, in-page link navigation, `C` shortcut, `"Sent"` precedence, and
//! press-time hold guards.

#![allow(clippy::disallowed_methods, reason = "tests build fixture runtimes")]

use std::sync::{Arc, Mutex};

use rune::{Key, Mods, col};
use serde_json::json;
use vibest_client::exec::Exec;
use vibest_client::prose_files::FoundFile;
use vibest_client::store::{AskKey, STORE, attention_review_key};
use vibest_kernel::{App, Slot};
use vibest_state::comments::{Comment, PageElement};
use vibest_state::panel_tabs::PanelFile;

use super::state::{FileLookup, OpenTarget, Place};
use super::tests::{
    HERE, RESOLVE, ask, asking, asking_with_form, check_on, drawn, focus, focused_key, has_el, is_closed_known,
    make_runtime, page_test_view, press_key, selected, step_frames, tap, until, written,
};
use super::*;
use crate::Viewers;

#[derive(Default)]
struct StubViewerState {
    synced: Option<crate::StandaloneFile>,
    sync_log: Vec<Option<PanelFile>>,
    navigated: Option<(AskKey, PanelFile)>,
    marking: bool,
    revealed: Vec<(String, u64)>,
}

static STUB: Slot<Arc<Mutex<StubViewerState>>> = Slot::new();

fn stub_viewers() -> Viewers {
    Viewers {
        sync_file: |app, file| {
            let mut s = app[&STUB].lock().unwrap();
            if s.synced == file {
                return false;
            }
            s.sync_log.push(file.as_ref().map(|(_, f, _)| f.clone()));
            s.synced = file;
            true
        },
        take_navigated_file: |app| app[&STUB].lock().unwrap().navigated.take(),
        view_file: |_, _, _| col().key("stub-file-view").w_full().h_full(),
        file_comment_button: |_, _| None,
        flush_file_comments: |_| {},
        escape_file: |app, _| {
            let mut s = app[&STUB].lock().unwrap();
            if s.marking {
                s.marking = false;
                true
            } else {
                false
            }
        },
        file_on_key: |app, event, tx| {
            if event.mods != Mods::NONE || tx.text_focused() {
                return false;
            }
            let Key::Text(ch) = &event.key else {
                return false;
            };
            if !ch.eq_ignore_ascii_case("c") {
                return false;
            }
            let mut s = app[&STUB].lock().unwrap();
            if s.synced.is_none() {
                return false;
            }
            s.marking = !s.marking;
            true
        },
        file_captures_keys: |app| app[&STUB].lock().unwrap().marking,
        reveal_file_comment: |app, review_key, comment_id, _| {
            let mut s = app[&STUB].lock().unwrap();
            let current = s.synced.as_ref().map(|(ask, file, _)| attention_review_key(ask, file));
            if current.as_deref() != Some(review_key) {
                return false;
            }
            s.revealed.push((review_key.to_owned(), comment_id));
            true
        },
        reconcile_file_comments: |_| {},
        is_mark_gone: |_, _| false,
        comment_place: |_, _, _| None,
        loaded_text: |_, _| None,
        sync_pull: |_, _| false,
        view_pull: |_, _, _| col(),
        sync_issue: |_, _| {},
        view_issue: |_, _, _, _| col(),
    }
}

fn wire_stub(app: &mut App) -> Arc<Mutex<StubViewerState>> {
    let state = Arc::new(Mutex::new(StubViewerState::default()));
    app.put(&STUB, state.clone());
    app[&ATTENTION].viewers = Some(stub_viewers());
    state
}

fn make_page_comment(file: &str, mark_id: u64, kind: &str, tag: &str, path: &str, words: &str, said: &str) -> Comment {
    let mut comment = Comment::on_page(file.into(), mark_id, [10.0, 10.0]);
    comment.text = said.into();
    comment.page_mut().unwrap().about = Some(PageElement {
        kind: kind.into(),
        tag: tag.into(),
        path: path.into(),
        text: words.into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    comment
}

#[tokio::test]
async fn unsent_writing_comment_keeps_question_closed_elsewhere_and_preserves_words() {
    let (first, second, third) = (
        "att_000000000001FixtureFixture",
        "att_000000000002FixtureFixture",
        "att_000000000003FixtureFixture",
    );
    let [k2, k3] = [second, third].map(|id| (HERE.to_owned(), id.to_owned()));
    let (before, after) = (focus(), focus());
    let (mut open, woken) = asking(&before, &json!([ask(first, 30), ask(second, 20), ask(third, 10)])).await;
    let (mut closed, _woken) = asking(&after, &json!([ask(first, 30), ask(third, 10)])).await;

    let file = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };
    let review_key = attention_review_key(&k2, &file);

    // An empty or whitespace-only comment in progress does not count as unsent.
    open.write_comment(&review_key, Comment::on_page("v1.html".into(), 1, [10.0, 10.0]));
    open.keep_comment_words(&review_key, "   ");
    assert_eq!(open.attention_comment_count(&k2), 0);
    assert!(!open.has_unsent_attention_comments(&k2));

    // Typing words without pressing Enter counts as unsent and keeps the question when closed elsewhere.
    let typed = "Wait, check the footer spacing";
    open.keep_comment_words(&review_key, typed);
    assert_eq!(open.attention_comment_count(&k2), 0);
    assert!(open.has_unsent_attention_comments(&k2));

    closed.write_comment(&review_key, Comment::on_page("v1.html".into(), 1, [10.0, 10.0]));
    closed.keep_comment_words(&review_key, typed);

    let mut shown = Attention::default();
    shown.scopes.entry(Place::Page).or_default().selected = Some(k2.clone());
    written(&mut shown, &open, &woken, &k2).await;
    assert!(shown.is_drafted(&open, &k2));

    shown.follow(&closed);
    assert!(is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k2));
    assert_eq!(
        closed.review(&review_key).unwrap().writing.as_ref().unwrap().text,
        typed
    );

    // Clearing the typed words lets the closed question drop and advance to its neighbor.
    closed.keep_comment_words(&review_key, "");
    assert!(!closed.has_unsent_attention_comments(&k2));
    assert!(shown.has_news(&closed));
    shown.follow(&closed);
    assert!(!is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k3));
}

#[tokio::test]
async fn next_question_comment_count_shows_ahead_of_sent_notice() {
    let (first, second) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let (k1, k2) = (
        (HERE.to_owned(), first.to_owned()),
        (HERE.to_owned(), second.to_owned()),
    );
    let vibestd = focus();
    let (mut store, woken) = asking(&vibestd, &json!([ask(first, 20), ask(second, 10)])).await;
    let file = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };
    let review_key = attention_review_key(&k2, &file);
    store.write_comment(
        &review_key,
        make_page_comment("v1.html", 1, "Heading", "h1", "h1", "Hero", "Tighter"),
    );
    store.keep_writing_comment(&review_key);

    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    step_frames(&mut rt, 2);
    assert_eq!(selected(&rt.state[&ATTENTION], &Place::Page), Some(&k1));

    // Dismiss k1 -> k2 moves in while "Dismissed" notice is active for 3s; k2's count shows instead of the notice.
    tap(&mut rt, "attention-dismiss");
    until(&woken, || {
        step_frames(&mut rt, 1);
        selected(&rt.state[&ATTENTION], &Place::Page) == Some(&k2)
    })
    .await;
    step_frames(&mut rt, 2);
    assert!(rt.state[&ATTENTION].said.is_some());
    assert!(has_el(&rt, "attention-card-comments"));
    assert!(!has_el(&rt, "attention-said"));
}

#[tokio::test]
async fn navigated_page_is_recorded_and_reopened_from_comment_list_with_distinct_names() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["body", "send"] },
            { "id": "body", "component": "Text",
              "text": "Open [first page](artifacts/v1/index.html) to inspect." },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Ship." } } },
            { "id": "label", "component": "Text", "text": "Ship" }
        ] } });
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    let file_a = PanelFile {
        path: "/home/project/artifacts/v1/index.html".into(),
        ..PanelFile::default()
    };
    let file_b = PanelFile {
        path: "/home/project/artifacts/v2/index.html".into(),
        ..PanelFile::default()
    };
    let key_a = attention_review_key(&key, &file_a);
    let key_b = attention_review_key(&key, &file_b);

    // Open v1/index.html via the question link and resolve its lookup.
    tap(&mut rt, "artifacts/v1/index.html");
    rt.state[&ATTENTION].file_lookup = Some(FileLookup {
        key: (key.clone(), "artifacts/v1/index.html".into()),
        job: None,
        result: Some(FoundFile::Ready(file_a.clone(), None)),
    });
    step_frames(&mut rt, 2);
    assert_eq!(stub.lock().unwrap().synced.as_ref().map(|(_, f, _)| f), Some(&file_a));

    // Keep comment #1 on v1/index.html.
    rt.state[&STORE].write_comment(
        &key_a,
        make_page_comment("index.html", 1, "Heading", "h1", "h1", "Page A", "Fix A"),
    );
    let c1_id = rt.state[&STORE].keep_writing_comment(&key_a).unwrap();

    // Follow an in-page link from v1/index.html to v2/index.html (which is not in the question's links).
    {
        let mut s = stub.lock().unwrap();
        s.synced = Some((key.clone(), file_b.clone(), None));
        s.navigated = Some((key.clone(), file_b.clone()));
    }
    step_frames(&mut rt, 2);
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .map(|o| &o.target),
        Some(&OpenTarget::File(file_b.clone()))
    );

    // Keep comment #2 on v2/index.html.
    rt.state[&STORE].write_comment(
        &key_b,
        make_page_comment("index.html", 2, "Button", "button", "#cta", "Go", "Fix B"),
    );
    let c2_id = rt.state[&STORE].keep_writing_comment(&key_b).unwrap();
    step_frames(&mut rt, 2);

    // Both comments appear in the list with disambiguated paths (v1/index.html, v2/index.html).
    let list = comments::items(&rt.state, &key);
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].subtitle, "v1/index.html · Heading “Page A”");
    assert_eq!(list[1].subtitle, "v2/index.html · Button “Go”");

    // Close the navigated page -> focus returns to the original v1/index.html link in the question.
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, "attention-stage"));
    assert_eq!(focused_key(&rt).as_deref(), Some("artifacts/v1/index.html"));

    // Open the comment list on the closed question and press comment #2 -> reopens v2/index.html and reveals it!
    tap(&mut rt, "attention-card-comments");
    assert!(has_el(&rt, "attention-comments-list"));
    tap(&mut rt, "attention-comment-open-2");
    step_frames(&mut rt, 2);
    assert_eq!(stub.lock().unwrap().synced.as_ref().map(|(_, f, _)| f), Some(&file_b));
    assert!(stub.lock().unwrap().revealed.contains(&(key_b.clone(), c2_id)));

    // Open the comment list on the stage and press comment #1 -> reopens v1/index.html and reveals it!
    tap(&mut rt, "attention-card-comments");
    tap(&mut rt, "attention-comment-open-1");
    rt.state[&ATTENTION].file_lookup = Some(FileLookup {
        key: (key.clone(), "artifacts/v1/index.html".into()),
        job: None,
        result: Some(FoundFile::Ready(file_a.clone(), None)),
    });
    step_frames(&mut rt, 2);
    assert_eq!(stub.lock().unwrap().synced.as_ref().map(|(_, f, _)| f), Some(&file_a));
    assert!(stub.lock().unwrap().revealed.contains(&(key_a, c1_id)));
}

#[tokio::test]
async fn c_shortcut_starts_comment_from_card_or_nowhere_but_not_in_text_field() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": { "note": "" }, "components": [
            { "id": "root", "component": "Column", "children": ["body", "note", "send"] },
            { "id": "body", "component": "Text",
              "text": "Open [first page](artifacts/v1.html)." },
            { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": { "@path": "/note" } } } },
            { "id": "label", "component": "Text", "text": "Send" }
        ] } });
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    let file = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };
    tap(&mut rt, "artifacts/v1.html");
    rt.state[&ATTENTION].file_lookup = Some(FileLookup {
        key: (key.clone(), "artifacts/v1.html".into()),
        job: None,
        result: Some(FoundFile::Ready(file, None)),
    });
    step_frames(&mut rt, 2);

    // Focus nowhere (after opening the link, no element holds focus): pressing C toggles commenting on, then off.
    assert_eq!(focused_key(&rt), None);
    press_key(&mut rt, Key::Text("c".into()));
    assert!(stub.lock().unwrap().marking);
    press_key(&mut rt, Key::Text("c".into()));
    assert!(!stub.lock().unwrap().marking);

    // Focus on the unfolded card handle: pressing C starts commenting and folds the card.
    tap(&mut rt, "attention-card-handle");
    assert!(has_el(&rt, &format!("attention-card-body-{id}")));
    press_key(&mut rt, Key::Text("c".into()));
    assert!(stub.lock().unwrap().marking);
    assert!(!has_el(&rt, &format!("attention-card-body-{id}")));
    press_key(&mut rt, Key::Text("c".into()));
    assert!(!stub.lock().unwrap().marking);

    // Focus inside a text field in the unfolded card: pressing C types 'c' and never starts commenting.
    tap(&mut rt, "attention-card-handle");
    let field_key = format!("att-{id}-note");
    tap(&mut rt, &field_key);
    press_key(&mut rt, Key::Text("c".into()));
    assert!(!stub.lock().unwrap().marking);
    assert_eq!(
        rt.state[&ATTENTION]
            .forms
            .get_mut(&key)
            .unwrap()
            .text("note")
            .unwrap()
            .text,
        "c"
    );
}

#[tokio::test]
async fn hold_starts_at_press_before_server_answer_arrives() {
    let (first, second) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let (k1, k2) = (
        (HERE.to_owned(), first.to_owned()),
        (HERE.to_owned(), second.to_owned()),
    );
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": { "keep": false }, "components": [
            { "id": "root", "component": "Column", "children": ["keep", "send"] },
            { "id": "keep", "component": "CheckBox", "label": "Keep", "value": { "@path": "/keep" } },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Ok." } } },
            { "id": "label", "component": "Text", "text": "Send" }
        ] } });
    let vibestd = focus();
    // Keep POST /api/attention/resolve open so the server's HTTP reply has not returned yet.
    vibestd.data().answers.insert(RESOLVE.into(), json!("data: "));
    let (store, woken) = asking_with_form(
        &vibestd,
        &json!([ask(first, 20), ask(second, 10)]),
        form,
        Exec::played(&json!([])),
    )
    .await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));

    // Preload k2's form so its checkbox is ready as soon as k2 takes k1's place.
    pick_question(&mut rt.state, Place::Page, k2.clone(), true);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&k2), Some(Form::Filled(_)))
    })
    .await;
    pick_question(&mut rt.state, Place::Page, k1.clone(), true);
    step_frames(&mut rt, 2);

    // Press Dismiss on k1: hold starts immediately at the press, before the HTTP reply completes.
    tap(&mut rt, "attention-dismiss");
    tokio::task::yield_now().await;
    assert!(rt.state[&ATTENTION].is_holding());
    assert_eq!(rt.state[&ATTENTION].sent.len(), 1);
    assert!(!rt.state[&ATTENTION].sent[0].job.is_ready());
    assert_eq!(vibestd.asked(RESOLVE).len(), 1);

    // Simulate a live update bringing k2 into k1's place BEFORE the server's HTTP reply arrives.
    rt.state[&STORE].answered(k1);
    step_frames(&mut rt, 2);
    assert_eq!(selected(&rt.state[&ATTENTION], &Place::Page), Some(&k2));

    // Clicks within 500 ms of the press are held off even though the server has not answered yet.
    let second_check = format!("att-{second}-keep");
    tap(&mut rt, "attention-dismiss");
    tap(&mut rt, &second_check);
    step_frames(&mut rt, 2);
    tokio::task::yield_now().await;
    assert_eq!(rt.state[&ATTENTION].sent.len(), 1);
    assert_eq!(vibestd.asked(RESOLVE).len(), 1);
    assert_eq!(check_on(&drawn(&rt.state[&ATTENTION], &k2), "keep"), Some(false));

    // Once 500 ms pass from the press, k2 becomes interactive.
    rt.step_headless(0.6);
    rt.settle_all();
    step_frames(&mut rt, 1);
    assert!(!rt.state[&ATTENTION].is_holding());
    tap(&mut rt, &second_check);
    assert_eq!(check_on(&drawn(&rt.state[&ATTENTION], &k2), "keep"), Some(true));
}

#[tokio::test]
async fn markdown_and_code_comments_collect_list_and_send_with_answer() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let md_file = PanelFile {
        path: "/home/project/artifacts/plan.md".into(),
        ..PanelFile::default()
    };
    let code_file = PanelFile {
        path: "/home/project/src/app.rs".into(),
        ..PanelFile::default()
    };
    let html_file = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };
    let md_body = "# Plan\n\nShip stage one first.\n";
    let raw_md = format!("---\ntitle: Plan\n---\n\n{md_body}");
    let code_before = "fn run() {\n    step_one();\n    step_two();\n}\n";
    let code_shifted = "// header\nfn run() {\n    step_one();\n    step_two();\n}\n";
    let html = "<!doctype html>\n<html>\n<body>\n<h1>Draft</h1>\n</body>\n</html>\n";
    let exec = Exec::played(&json!([
        { "words": ["files", "/home/project/artifacts/plan.md"], "stdout": raw_md },
        { "words": ["files", "/home/project/src/app.rs"], "stdout": code_shifted }
    ]));
    let vibestd = focus();
    let (mut store, woken) = asking_with_form(
        &vibestd,
        &json!([ask(id, 10)]),
        json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["send"] },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Approved." } } },
            { "id": "label", "component": "Text", "text": "Approve" }
        ] } }),
        exec,
    )
    .await;

    let key_html = attention_review_key(&key, &html_file);
    let key_md = attention_review_key(&key, &md_file);
    let key_code = attention_review_key(&key, &code_file);

    store.write_comment(
        &key_html,
        make_page_comment("v1.html", 1, "Heading", "h1", "h1", "Draft", "Shorter title"),
    );
    store.keep_writing_comment(&key_html);

    let start = md_body.find("Ship stage one first.").unwrap();
    let end = start + "Ship stage one first.".len();
    let mut passage =
        Comment::on_passage("plan.md".into(), "Ship stage one first.".into(), start..end, md_body).unwrap();
    passage.text = "Keep stage two behind a flag.".into();
    store.write_comment(&key_md, passage);
    store.keep_writing_comment(&key_md);

    let mut lines = Comment::on_text_lines("app.rs".into(), 2..=3, code_before).unwrap();
    lines.text = "Check error before step_two.".into();
    store.write_comment(&key_code, lines);
    store.keep_writing_comment(&key_code);

    assert_eq!(store.attention_comment_count(&key), 3);

    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    comments::record_navigated_page(&mut rt.state, &key, &html_file);
    comments::record_navigated_page(&mut rt.state, &key, &md_file);
    comments::record_navigated_page(&mut rt.state, &key, &code_file);

    let listed = comments::items(&rt.state, &key);
    assert_eq!(listed.len(), 3);
    assert_eq!(listed[0].subtitle, "v1.html · Heading “Draft”");
    assert_eq!(listed[1].subtitle, "plan.md · “Ship stage one first.”");
    assert_eq!(listed[2].subtitle, "app.rs · lines 2-3");

    let collected = vec![
        comments::CollectedPage {
            review_key: key_html.clone(),
            file: html_file,
            loaded_text: Some((html.into(), None)),
            comments: rt.state[&STORE]
                .review(&key_html)
                .unwrap()
                .unsent()
                .into_iter()
                .map(|c| (c, false))
                .collect(),
        },
        comments::CollectedPage {
            review_key: key_md.clone(),
            file: md_file,
            loaded_text: None,
            comments: rt.state[&STORE]
                .review(&key_md)
                .unwrap()
                .unsent()
                .into_iter()
                .map(|c| (c, false))
                .collect(),
        },
        comments::CollectedPage {
            review_key: key_code.clone(),
            file: code_file,
            loaded_text: None,
            comments: rt.state[&STORE]
                .review(&key_code)
                .unwrap()
                .unsent()
                .into_iter()
                .map(|c| (c, false))
                .collect(),
        },
    ];

    let mut shown = Attention::default();
    shown.send(
        &rt.state[&STORE],
        &key,
        "prj_00000000000cFixtureFixture",
        Some("Approved.".into()),
        collected,
        false,
        "Sent".into(),
        None,
    );
    until(&woken, || shown.sent[0].job.is_ready()).await;
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
    assert_eq!(
        sent,
        [Some(json!({
            "attentionId": id,
            "message": "Approved.\n\n\
                v1.html, line 4, element h1:\n\
                > Draft\n\
                Shorter title\n\n\
                plan.md:\n\
                > Ship stage one first.\n\
                Keep stage two behind a flag.\n\n\
                app.rs, lines 3-4:\n\
                >     step_one();\n\
                >     step_two();\n\
                Check error before step_two."
        }))]
    );

    let sent_comments = shown.sent.remove(0).sent_comments;
    rt.state[&STORE].mark_attention_comments_sent(&sent_comments);
    assert_eq!(rt.state[&STORE].attention_comment_count(&key), 0);
    assert!(rt.state[&STORE].attention_reviews(&key).is_empty());
}

#[tokio::test]
async fn in_page_navigation_keeps_thumbnails_takes_linked_place_and_low_window_flips_list_below_count() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let long_body = (1..=14)
        .map(|n| format!("Paragraph {n}: detailed context for the unfolded question card in a low window."))
        .collect::<Vec<_>>()
        .join("\n\n");
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["intro", "body", "send"] },
            { "id": "intro", "component": "Text",
              "text": "Compare [first screen](artifacts/a.html) and [second screen](artifacts/b.html)." },
            { "id": "body", "component": "Text", "text": long_body },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Ship." } } },
            { "id": "label", "component": "Text", "text": "Ship" }
        ] } });
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    // Low window height so the unfolded card leaves no room above for the comment list.
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 380.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    let file_a = PanelFile {
        path: "/home/project/artifacts/a.html".into(),
        ..PanelFile::default()
    };
    let file_b = PanelFile {
        path: "/home/project/artifacts/b.html".into(),
        ..PanelFile::default()
    };
    let file_c = PanelFile {
        path: "/home/project/artifacts/detail.html".into(),
        ..PanelFile::default()
    };

    // Open a.html from the question -> thumbnails appear with thumb 0 selected.
    tap(&mut rt, "artifacts/a.html");
    rt.state[&ATTENTION].file_lookup = Some(FileLookup {
        key: (key.clone(), "artifacts/a.html".into()),
        job: None,
        result: Some(FoundFile::Ready(file_a.clone(), None)),
    });
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "attention-switch"));

    // Navigate from a.html to b.html (which the question also links, never clicked directly yet):
    // thumbnails stay visible, thumb 1 (b.html) becomes selected, and Left steps back to a.html.
    {
        let mut s = stub.lock().unwrap();
        s.synced = Some((key.clone(), file_b.clone(), None));
        s.navigated = Some((key.clone(), file_b.clone()));
    }
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "attention-switch"));
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .and_then(|o| o.among_link.as_ref())
            .map(|l| l.target.as_str()),
        Some("artifacts/b.html")
    );

    // Following an unlinked subpage detail.html keeps thumbnails visible at b.html's place.
    {
        let mut s = stub.lock().unwrap();
        s.synced = Some((key.clone(), file_c.clone(), None));
        s.navigated = Some((key.clone(), file_c));
    }
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "attention-switch"));
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .and_then(|o| o.among_link.as_ref())
            .map(|l| l.target.as_str()),
        Some("artifacts/b.html")
    );

    // Left steps from b.html's place back to a.html.
    press_key(&mut rt, Key::Left);
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .and_then(|o| o.among_link.as_ref())
            .map(|l| l.target.as_str()),
        Some("artifacts/a.html")
    );

    // Keep a comment on a.html, unfold the tall card in this low window, and open the comment list:
    // the list must open below the count button (never overlapping it) so a second press closes the list.
    let key_a = attention_review_key(&key, &file_a);
    rt.state[&STORE].write_comment(
        &key_a,
        make_page_comment("a.html", 1, "Heading", "h1", "h1", "Hero", "Tighter"),
    );
    rt.state[&STORE].keep_writing_comment(&key_a);
    step_frames(&mut rt, 2);
    tap(&mut rt, "attention-card-handle");
    step_frames(&mut rt, 2);
    tap(&mut rt, "attention-card-comments");
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "attention-comments-list"));
    let count_rect = rt
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.key.as_deref() == Some("attention-card-comments"))
        .unwrap()
        .rect;
    let list_rect = rt
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.key.as_deref() == Some("attention-comments-list"))
        .unwrap()
        .rect;
    assert!(
        list_rect[1] >= count_rect[1] + count_rect[3],
        "expected list below count in low window: list={list_rect:?}, count={count_rect:?}"
    );
    // Second press on the count button closes the list rather than hitting a comment row.
    tap(&mut rt, "attention-card-comments");
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, "attention-comments-list"));
}
