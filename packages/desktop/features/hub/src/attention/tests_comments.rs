//! Focused tests for Attention page-comment drafts, in-page link navigation, `C` shortcut, answered/dismissed
//! corner messages, and press-time hold guards.

#![allow(clippy::disallowed_methods, reason = "tests build fixture runtimes")]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use rune::{Cx, El, Key, Mods, TextEdit, col, row};
use serde_json::json;
use vibest_client::exec::Exec;
use vibest_client::prose_files::FoundFile;
use vibest_client::store::{AskKey, STORE, attention_review_key, attention_web_review_key};
use vibest_kernel::{App, Slot};
use vibest_state::comments::{Comment, PageElement, PageShape};
use vibest_state::panel_tabs::PanelFile;

use super::state::{FileLookup, OpenTarget, Place};
use super::tests::{
    HERE, RESOLVE, ask, asking, asking_with_form, check_on, drawn, focus, focused_key, has_el, is_closed_known,
    make_runtime, page_test_view, press_key, selected, step_frames, tap, until, written,
};
use super::*;
use crate::Viewers;

#[derive(Default)]
pub(super) struct StubViewerState {
    pub(super) synced: Option<vibest_client::store::StandaloneTarget>,
    pub(super) sync_log: Vec<Option<PanelFile>>,
    pub(super) navigated: Option<vibest_client::store::StandaloneNavigated>,
    pub(super) web_meta: Option<(String, Option<String>)>,
    pub(super) marking: bool,
    pub(super) drawing_ask: Option<AskKey>,
    pub(super) reconciled: Vec<AskKey>,
    pub(super) revealed: Vec<(String, u64)>,
    pub(super) loaded: HashMap<String, (String, Option<String>)>,
}

impl StubViewerState {
    pub(super) fn synced_file(&self) -> Option<&PanelFile> {
        match &self.synced {
            Some(vibest_client::store::StandaloneTarget::File { file, .. }) => Some(file),
            _ => None,
        }
    }

    pub(super) fn synced_web(&self) -> Option<&str> {
        match &self.synced {
            Some(vibest_client::store::StandaloneTarget::Web { url, .. }) => Some(url.as_str()),
            _ => None,
        }
    }
}

static STUB: Slot<Arc<Mutex<StubViewerState>>> = Slot::new();

fn stub_viewers() -> Viewers {
    Viewers {
        sync_file: |app, target| {
            let mut s = app[&STUB].lock().unwrap();
            if s.synced == target {
                return false;
            }
            s.sync_log.push(match &target {
                Some(vibest_client::store::StandaloneTarget::File { file, .. }) => Some(file.clone()),
                _ => None,
            });
            s.web_meta = match &target {
                Some(vibest_client::store::StandaloneTarget::Web { url, .. }) => Some((url.clone(), None)),
                _ => None,
            };
            s.synced = target;
            true
        },
        take_navigated_file: |app| app[&STUB].lock().unwrap().navigated.take(),
        web_meta: |app| app[&STUB].lock().unwrap().web_meta.clone(),
        view_file: |_, _, _| col().key("stub-file-view").w_full().h_full(),
        file_comment_button: |_, _| None,
        flush_file_comments: |_| {},
        sync_file_comment_words: |_| {},
        drawing_ask: |app| app[&STUB].lock().unwrap().drawing_ask.clone(),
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
            let current = match &s.synced {
                Some(vibest_client::store::StandaloneTarget::File { ask, file, .. }) => {
                    Some(attention_review_key(ask, file))
                }
                Some(vibest_client::store::StandaloneTarget::Web { ask, url }) => {
                    Some(attention_web_review_key(ask, url))
                }
                None => None,
            };
            if current.as_deref() != Some(review_key) {
                return false;
            }
            s.revealed.push((review_key.to_owned(), comment_id));
            true
        },
        reconcile_file_comments: |app, ask| {
            let mut s = app[&STUB].lock().unwrap();
            s.reconciled.push(ask.clone());
            if s.drawing_ask.as_ref() == Some(ask) {
                s.drawing_ask = None;
            }
        },
        is_mark_gone: |_, _| false,
        comment_place: |_, _, _| None,
        loaded_text: |app, review_key| app[&STUB].lock().unwrap().loaded.get(review_key).cloned(),
        sync_pull: |_, _| false,
        view_pull: |_, _, _| col(),
        sync_issue: |_, _| {},
        view_issue: |_, _, _, _| col(),
    }
}

pub(super) fn wire_stub(app: &mut App) -> Arc<Mutex<StubViewerState>> {
    let state = Arc::new(Mutex::new(StubViewerState::default()));
    app.put(&STUB, state.clone());
    app[&ATTENTION].viewers = Some(stub_viewers());
    state
}

pub(super) fn make_page_comment(
    file: &str,
    mark_id: u64,
    kind: &str,
    tag: &str,
    path: &str,
    words: &str,
    said: &str,
) -> Comment {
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

fn tick_all(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if app[&STORE].has_news() {
        app[&STORE].poll();
        changed = true;
    }
    changed | app.poll(now, tx)
}

#[tokio::test]
async fn answering_and_dismissing_show_corner_messages_and_keep_the_next_heading_clean() {
    let (first, second, third) = (
        "att_000000000003FixtureFixture",
        "att_000000000002FixtureFixture",
        "att_000000000004FixtureFixture",
    );
    let [k1, k2, k3] = [first, second, third].map(|id| (HERE.to_owned(), id.to_owned()));
    let plain = |id: &str, session: Option<&str>, summary: &str, at: i64| {
        json!({
            "attentionId": id, "projectId": "prj_00000000000cFixtureFixture",
            "sessionId": session, "issueId": null, "summary": summary,
            "ui": null, "createdAt": at, "updatedAt": at, "resolvedAt": null,
        })
    };
    let vibestd = focus();
    let (store, woken) = asking(
        &vibestd,
        &json!([
            plain(
                first,
                Some("ses_00000000001fFixtureFixture"),
                "Ship the mobile banner?",
                30
            ),
            plain(
                second,
                Some("ses_00000000001fFixtureFixture"),
                "Keep mobile sign-in for 30 days?",
                20
            ),
            plain(third, None, "Approve the release?", 10),
        ]),
    )
    .await;

    assert_eq!(
        notice_for(&store, &k3, false),
        ("Approve the release?".into(), "Sent".into())
    );
    assert_eq!(
        notice_for(&store, &k3, true),
        ("Approve the release?".into(), "Dismissed".into())
    );

    let mut rt = make_runtime(store, &woken, page_with_dialogs, (1000.0, 700.0));
    rt.poll = Some(tick_all);
    step_frames(&mut rt, 2);
    assert_eq!(selected(&rt.state[&ATTENTION], &Place::Page), Some(&k1));

    // Answer k1 -> k2 moves in with no note in its heading; bottom-right message-1 names k1 and its agent.
    rt.state[&ATTENTION].drafts.entry(k1.clone()).or_default().text = TextEdit::new("Yes, ship it.");
    step_frames(&mut rt, 1);
    tap(&mut rt, &format!("attention-send-{first}"));
    until(&woken, || {
        step_frames(&mut rt, 1);
        selected(&rt.state[&ATTENTION], &Place::Page) == Some(&k2)
    })
    .await;
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, "attention-said"));
    assert!(has_el(&rt, "message-1"));
    let first_msg: Vec<String> = rt
        .elements()
        .into_iter()
        .filter(|el| !el.exiting && el.path.contains("/message-1/"))
        .filter_map(|el| el.text)
        .collect();
    assert!(
        first_msg.iter().any(|t| t == "Ship the mobile banner?"),
        "{first_msg:?}"
    );
    assert!(first_msg.iter().any(|t| t == "Sent to Asker"), "{first_msg:?}");

    // Past the hold guard, dismiss k2 -> k3 moves in with no note in its heading; message-2 names k2 as dismissed.
    rt.step_headless(0.6);
    rt.settle_all();
    step_frames(&mut rt, 1);
    tap(&mut rt, "attention-dismiss");
    until(&woken, || {
        step_frames(&mut rt, 1);
        selected(&rt.state[&ATTENTION], &Place::Page) == Some(&k3)
    })
    .await;
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, "attention-said"));
    assert!(has_el(&rt, "message-2"));
    let second_msg: Vec<String> = rt
        .elements()
        .into_iter()
        .filter(|el| !el.exiting && el.path.contains("/message-2/"))
        .filter_map(|el| el.text)
        .collect();
    assert!(
        second_msg.iter().any(|t| t == "Keep mobile sign-in for 30 days?"),
        "{second_msg:?}"
    );
    assert!(second_msg.iter().any(|t| t == "Dismissed"), "{second_msg:?}");

    // Messages go away by themselves after their duration.
    rt.step_headless(5.2);
    rt.settle_all();
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, "message-1"));
    assert!(!has_el(&rt, "message-2"));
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
    assert_eq!(stub.lock().unwrap().synced_file(), Some(&file_a));

    // Keep comment #1 on v1/index.html.
    rt.state[&STORE].write_comment(
        &key_a,
        make_page_comment("index.html", 1, "Heading", "h1", "h1", "Page A", "Fix A"),
    );
    let c1_id = rt.state[&STORE].keep_writing_comment(&key_a).unwrap();

    // Follow an in-page link from v1/index.html to v2/index.html (which is not in the question's links).
    {
        let mut s = stub.lock().unwrap();
        s.synced = Some(vibest_client::store::StandaloneTarget::File {
            ask: key.clone(),
            file: file_b.clone(),
            mark: None,
        });
        s.navigated = Some(vibest_client::store::StandaloneNavigated::File {
            ask: key.clone(),
            file: file_b.clone(),
        });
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
    assert_eq!(stub.lock().unwrap().synced_file(), Some(&file_b));
    assert!(stub.lock().unwrap().revealed.contains(&(key_b.clone(), c2_id)));

    // Open the comment list on the stage and press comment #1 -> reopens v1/index.html directly and reveals it!
    tap(&mut rt, "attention-card-comments");
    tap(&mut rt, "attention-comment-open-1");
    step_frames(&mut rt, 2);
    assert_eq!(stub.lock().unwrap().synced_file(), Some(&file_a));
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

fn page_with_dialogs(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        cx.keyboard_focus_only();
        cx.no_focus_rescue();
        cx.press_on_return();
        col()
            .w_full()
            .h_full()
            .child(attention_view(app, cx, row().w_full().h(vibest_ui::style::SIZE_BAR)))
            .children(app.layers(cx))
    })
}

fn make_drawn_comment(mark_id: u64, shape: PageShape, part: (&str, &str, &str, &str), said: &str) -> Comment {
    let mut comment = make_page_comment("v1.html", mark_id, part.0, part.1, part.2, part.3, said);
    comment.page_mut().unwrap().shape = shape;
    comment
}

#[tokio::test]
async fn unfinished_drawing_counts_as_unsent_for_closed_elsewhere_and_dismiss() {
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

    // An unfinished drawn box (empty text) counts as unsent and keeps a question answered elsewhere.
    let drawn_box = make_drawn_comment(1, PageShape::Box, ("Heading", "h1", "#hero", "Hero"), "");
    open.write_comment(&review_key, drawn_box.clone());
    assert_eq!(open.attention_comment_count(&k2), 0);
    assert!(open.has_unsent_attention_comments(&k2));
    assert_eq!(open.unsent_attention_comment_count(&k2), 1);

    closed.write_comment(&review_key, drawn_box);
    let mut shown = Attention::default();
    shown.scopes.entry(Place::Page).or_default().selected = Some(k2.clone());
    written(&mut shown, &open, &woken, &k2).await;
    assert!(shown.is_drafted(&open, &k2));

    shown.follow(&closed);
    assert!(is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k2));

    // Dropping the unfinished drawing while an active mid-drag drawing is in progress still keeps the question.
    closed.stop_writing_comment(&review_key);
    assert!(!closed.has_unsent_attention_comments(&k2));
    shown.drawing_ask = Some(k2.clone());
    assert!(shown.is_drafted(&closed, &k2));
    shown.follow(&closed);
    assert!(is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k2));

    // Canceling the mid-drag drawing lets the closed question drop and advance to its neighbor.
    shown.drawing_ask = None;
    assert!(shown.has_news(&closed));
    shown.follow(&closed);
    assert!(!is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k3));

    // Dismissing with an unfinished drawn mark (no words typed yet) asks first and keeps it on Cancel.
    let vibestd = focus();
    let (mut store, woken2) = asking(&vibestd, &json!([ask(second, 20), ask(third, 10)])).await;
    let empty_arrow = make_drawn_comment(2, PageShape::Arrow, ("Button", "button", "#cta", "Go"), "");
    store.write_comment(&review_key, empty_arrow);
    let mut rt = make_runtime(store, &woken2, page_with_dialogs, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    step_frames(&mut rt, 2);

    tap(&mut rt, "attention-dismiss");
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "question-yes"));
    assert!(has_el(&rt, "question-no"));
    assert!(vibestd.asked(RESOLVE).is_empty());

    // Canceling Dismiss preserves the unfinished drawing.
    tap(&mut rt, "question-no");
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, "question-yes"));
    assert!(
        rt.state[&STORE]
            .review(&review_key)
            .and_then(|review| review.writing.as_ref())
            .is_some()
    );

    // Same for an active mid-drag drawing when no review entry exists yet.
    rt.state[&STORE].stop_writing_comment(&review_key);
    stub.lock().unwrap().drawing_ask = Some(k2.clone());
    step_frames(&mut rt, 2);
    assert!(rt.state[&ATTENTION].is_drafted(&rt.state[&STORE], &k2));
    tap(&mut rt, "attention-dismiss");
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "question-yes"));
    assert!(vibestd.asked(RESOLVE).is_empty());
    tap(&mut rt, "question-no");
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, "question-yes"));

    // Resolving k3 while a stroke is being drawn on k2 reconciles for k3 and leaves k2's stroke intact.
    resolve_dismiss(&mut rt.state, &k3, "prj_00000000000cFixtureFixture", &mut Tx::default());
    until(&woken2, || {
        step_frames(&mut rt, 1);
        stub.lock().unwrap().reconciled.contains(&k3)
    })
    .await;
    assert_eq!(stub.lock().unwrap().drawing_ask, Some(k2));
}

#[tokio::test]
async fn drawn_attention_comments_label_disambiguate_and_send_without_pictures() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let html = "<!doctype html>\n<html>\n<body>\n<h1 id=\"hero\">Hero</h1>\n<button id=\"cta\">Start</button>\n<p id=\"lead\">Details</p>\n</body>\n</html>\n";
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["body", "send"] },
            { "id": "body", "component": "Text",
              "text": "Compare [v1](artifacts/v1/index.html) and [v2](artifacts/v2/index.html)." },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Build it." } } },
            { "id": "label", "component": "Text", "text": "Build it" }
        ] } });
    let file = PanelFile {
        path: "/home/project/artifacts/v1/index.html".into(),
        ..PanelFile::default()
    };
    let review_key = attention_review_key(&key, &file);
    let vibestd = focus();
    let (mut store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    for comment in [
        make_drawn_comment(1, PageShape::Box, ("Heading", "h1", "#hero", "Hero"), "More padding"),
        make_drawn_comment(
            2,
            PageShape::Arrow,
            ("Button", "button", "#cta", "Start"),
            "Make primary",
        ),
        make_drawn_comment(3, PageShape::Pen, ("Text", "p", "#lead", "Details"), "Shorten copy"),
    ] {
        store.write_comment(&review_key, comment);
        store.keep_writing_comment(&review_key);
    }

    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);
    tap(&mut rt, "artifacts/v1/index.html");
    rt.state[&ATTENTION].file_lookup = Some(FileLookup {
        key: (key.clone(), "artifacts/v1/index.html".into()),
        job: None,
        result: Some(FoundFile::Ready(file, None)),
    });
    stub.lock()
        .unwrap()
        .loaded
        .insert(review_key.clone(), (html.into(), None));
    step_frames(&mut rt, 2);

    let list = comments::items(&rt.state, &key);
    assert_eq!(list.len(), 3);
    assert_eq!(list[0].subtitle, "Box around heading");
    assert_eq!(list[1].subtitle, "Arrow to button");
    assert_eq!(list[2].subtitle, "Line at text");

    let collected = comments::collect_for_answer(&mut rt.state, &key);
    let mut shown = Attention::default();
    shown.send(
        &rt.state[&STORE],
        &key,
        "prj_00000000000cFixtureFixture",
        Some("Build it.".into()),
        collected,
        false,
        None,
    );
    until(&woken, || shown.sent[0].job.is_ready()).await;
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
    assert_eq!(
        sent,
        [Some(json!({
            "attentionId": id,
            "message": "Build it.\n\nartifacts/v1/index.html, line 4, box around #hero:\n> Hero\nMore padding\n\nartifacts/v1/index.html, line 5, arrow to #cta:\n> Start\nMake primary\n\nartifacts/v1/index.html, line 6, free line at #lead:\n> Details\nShorten copy"
        }))]
    );
}
