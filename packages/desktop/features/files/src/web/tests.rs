//! Lifecycle tests for live HTML page tabs: closing a tab safely without panicking, draining pending screenshots
//! while off-screen after switching projects, and preventing overlapping sends while one is in flight.

use std::sync::Arc;
use std::time::Duration;

use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, Tx};
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live as LiveClient;
use vibest_client::settings::files::{FILES, Files as FileSettings};
use vibest_client::store::{Page as StorePage, STORE, Store, doc_review_key};
use vibest_client::work::{Watch, Work};
use vibest_kernel::App;
use vibest_state::comments::{Comment, PageElement};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::marks::{MarkShape, Tool, is_drawing};

use super::marks::{PendingPicture, PictureSnapshot, PictureState, open_comment};
use super::{WEB, field, sending};
use crate::PAGE;
use crate::preview::Target;

pub(super) const ENV: &str = "00000000-0000-4000-8000-000000000001";
const HELPER_A: &str = "ses_000000000015FixtureFixture";
pub(super) const HELPER_B: &str = "ses_000000000016FixtureFixture";
const HTML: &str = "<!doctype html>\n<html><head><title>Pricing</title></head>\
<body><p id=\"lead\" data-rect=\"20,20,200,80\">No card needed to start.</p></body></html>\n";

pub(super) fn focus_fixture() -> FakeVibestd {
    let raw = include_str!("../../../../../state/fixtures/focus.json");
    let fixture: Value = serde_json::from_str(raw).expect("parse focus fixture");
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    vibestd
        .data()
        .answers
        .insert(format!("GET /api/session/status {ENV}"), json!({}));
    for session_id in [HELPER_A, HELPER_B] {
        vibestd.data().answers.insert(
            format!("POST /api/session/{session_id}/send"),
            json!({ "sessionId": session_id, "environmentId": ENV }),
        );
    }
    vibestd
}

fn page_exec_with(html: &str) -> Exec {
    Exec::played(&json!([
        { "words": ["files", "/work/"], "stdout": "d\u{0000}site\u{0000}" },
        { "words": ["files", "/work"], "stdout": "d\u{0000}site\u{0000}" },
        { "words": ["files", "/work/site"], "stdout": "f\u{0000}index.html\u{0000}" },
        { "words": ["files", "/work/site/index.html"], "stdout": html },
        { "words": ["page", "/work/site/", "index.html"], "stdout": html },
        { "words": ["page-sums", "/work/site/"], "stdout": "12345 140 index.html\n" },
        { "words": ["rev-parse", "--show-toplevel"], "stdout": "/work\n" },
        { "words": ["status", "--untracked-files=all"], "stdout": "" },
        { "words": ["ls-files"], "stdout": "site/index.html\u{0000}" }
    ]))
}

fn test_view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        let active = app[&STORE].panel().focused().active().clone();
        crate::view(app, cx, &active)
    })
}

fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if app[&STORE].has_news() {
        app[&STORE].poll();
        changed = true;
    }
    changed | crate::poll(app, now, tx)
}

pub(super) async fn until(woken: &Notify, mut done: impl FnMut() -> bool) {
    let wait = async {
        while !done() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), wait)
        .await
        .expect("timed out waiting for condition");
}

pub(super) async fn open_html_tab(vibestd: &FakeVibestd) -> (Runtime<App>, Arc<Notify>, PanelFile, Target) {
    open_html_tab_with(vibestd, HTML).await
}

pub(super) async fn open_html_tab_with(
    vibestd: &FakeVibestd,
    html: &str,
) -> (Runtime<App>, Arc<Notify>, PanelFile, Target) {
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    let waker: rune::Waker = Arc::new(move || wake.notify_one());
    let work = Work::new(Handle::current(), waker.clone());
    let (live_client, snapshots) = LiveClient::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let news = live_client.news();
    tokio::spawn(live_client.run());
    let files_settings = FileSettings::new(None, &work);
    let mut store = Store::new(
        snapshots,
        vibestd.client(),
        Cores::new(|_| None),
        page_exec_with(html),
        work,
    );
    store.follow_news(news);
    store.set_visible(true);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        !store.groups().is_empty()
    })
    .await;
    store.open(StorePage::Project(ProjectKey::repository("h/cards")));

    let file = PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(file.clone()), true);

    let mut app = App::new(&[vibest_ui::register, crate::register]);
    app.put(&STORE, store);
    app.put(&FILES, files_settings);
    app.start(waker);

    let mut rt = Runtime::new(app, test_view, (800.0, 600.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    rt.poll = Some(tick);

    let mut t = 0.0;
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.state[&WEB].live.values().any(|live| live.is_settled)
    })
    .await;

    let id = *rt.state[&WEB].live.keys().next().expect("live HTML target mounted");
    (rt, woken, file, id)
}

fn page_comment(mark_id: u64, text: &str) -> Comment {
    let mut comment = Comment::on_page("index.html".into(), mark_id, [40.0, 40.0]);
    comment.page_mut().expect("page anchor").about = Some(PageElement {
        path: "#lead".into(),
        tag: "p".into(),
        nth: 0,
        count: 1,
        text: "No card needed to start.".into(),
        kind: "Text".into(),
        name: "Text “No card needed to start.”".into(),
    });
    comment.text = text.into();
    comment
}

#[tokio::test]
async fn closing_an_html_tab_does_not_panic_without_or_with_a_draft() {
    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab(&vibestd).await;
    let item = PanelItem::File(file.clone());
    let key = doc_review_key(&file);

    // Closing an HTML tab back to Overview without any comment draft must not panic.
    rt.state[&STORE].change_panel(|panel| panel.close_item(&item));
    rt.frame(1.0);
    rt.frame(1.1);
    assert!(rt.state[&WEB].live.is_empty());
    assert!(matches!(id, Target::Page(page_id) if !rt.state[&PAGE].contains(page_id)));

    // Reopen the HTML tab, start typing a draft comment, and close the tab directly without pressing Add.
    rt.state[&STORE].open_item(item.clone(), true);
    let mut t = 2.0;
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.state[&WEB].live.values().any(|live| live.is_settled)
    })
    .await;
    let reopened = *rt.state[&WEB].live.keys().next().expect("reopened HTML target");
    rt.state[&STORE].write_comment(&key, page_comment(77, ""));
    rt.frame(t + 0.1);
    reopened
        .comments_mut(&mut rt.state)
        .words
        .replace_text("Keep this draft when closing");
    rt.state[&STORE].change_panel(|panel| panel.close_item(&item));
    rt.frame(t + 0.2);
    rt.frame(t + 0.3);

    assert!(rt.state[&WEB].live.is_empty());
    let review = rt.state[&STORE].review(&key).expect("draft kept on tab close");
    assert!(review.writing.is_none());
    assert_eq!(review.comments.len(), 1);
    assert_eq!(review.comments[0].text, "Keep this draft when closing");
}

#[tokio::test]
async fn switching_to_another_project_still_drains_pending_pictures_and_finishes_send() {
    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab(&vibestd).await;
    let key = doc_review_key(&file);

    let mark_id = 42;
    let comment = page_comment(mark_id, "Finish after project switch.");
    let about = comment.page().and_then(|p| p.about.clone());
    rt.state[&STORE].write_comment(&key, comment);
    rt.state[&STORE].keep_writing_comment(&key);
    rt.state[&WEB].marks.pictures.insert(
        mark_id,
        Watch::new(PictureSnapshot {
            about,
            picture: PictureState::Pending,
        }),
    );
    if let Some(live) = rt.state[&WEB].live.get_mut(&id) {
        live.tracked.insert(mark_id);
        live.pictured.push_back(PendingPicture {
            mark_id,
            rect: [20.0, 20.0, 200.0, 80.0],
            shape: MarkShape::Point,
            scroll: [0.0, 0.0],
        });
    }

    // Start Send while the screenshot is still pending, then switch to another project before it arrives.
    sending::send_comments(&mut rt.state, id);
    assert!(rt.state[&STORE].is_sending_comments(&key));
    rt.state[&STORE].open(StorePage::Project(ProjectKey::repository("h/focus")));
    rt.frame(1.0);
    assert_eq!(rt.state[&WEB].mounted.get(&id).copied().unwrap_or(0), 0);
    assert!(rt.state[&WEB].live.contains_key(&id));
    assert!(rt.state[&STORE].is_sending_comments(&key));

    // Deliver an Event::Asked (reload) alongside the screenshot while the HTML page is off-screen.
    let page = &rt.state[&WEB].live.get(&id).expect("live page kept").page;
    page.reload();
    page.picture();
    let mut t = 1.1;
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        !rt.state[&STORE].is_sending_comments(&key)
    })
    .await;

    assert!(rt.state[&STORE].review_send_succeeded(&key));
    assert!(rt.state[&STORE].review(&key).is_none());
    let sent = vibestd.asked(&format!("POST /api/session/{HELPER_B}/send"));
    assert_eq!(sent.len(), 1);
    let body = sent[0].body.as_ref().expect("send payload");
    let files = body["files"].as_array().expect("attachments");
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["name"], "comment-1.png");

    // Returning to the project replays the deferred Asked event so the reload completes instead of stalling.
    assert!(!rt.state[&WEB].live.get(&id).expect("live page").page.stand_in().loaded);
    rt.state[&STORE].open(StorePage::Project(ProjectKey::repository("h/cards")));
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.state[&WEB].live.get(&id).is_some_and(|l| l.page.stand_in().loaded)
    })
    .await;
}

#[tokio::test]
async fn second_send_while_sending_waits_without_queueing_unsubmitted_words() {
    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab(&vibestd).await;
    let key = doc_review_key(&file);

    // Keep first comment with a pending picture so its send stays in flight.
    let mark_id = 101;
    let first = page_comment(mark_id, "First batch note.");
    let about = first.page().and_then(|p| p.about.clone());
    rt.state[&STORE].write_comment(&key, first);
    rt.state[&STORE].keep_writing_comment(&key);
    rt.state[&WEB].marks.pictures.insert(
        mark_id,
        Watch::new(PictureSnapshot {
            about: about.clone(),
            picture: PictureState::Pending,
        }),
    );
    if let Some(live) = rt.state[&WEB].live.get_mut(&id) {
        live.tracked.insert(mark_id);
        live.pictured.push_back(PendingPicture {
            mark_id,
            rect: [20.0, 20.0, 200.0, 80.0],
            shape: MarkShape::Point,
            scroll: [0.0, 0.0],
        });
    }

    sending::send_comments(&mut rt.state, id);
    assert!(rt.state[&STORE].is_sending_comments(&key));

    // While the first send is in flight, add another kept comment, open a draft, switch recipient, and try Send again.
    rt.state[&STORE].write_comment(&key, page_comment(102, "Second kept note."));
    rt.state[&STORE].keep_writing_comment(&key);
    rt.state[&STORE].write_comment(&key, page_comment(103, "Unsubmitted words."));
    rt.state[&STORE].choose_comment_agent(&key, RowId::session(ENV, HELPER_A));
    rt.state[&WEB].marks.rects.insert(
        103,
        Some(vibest_state::comments::PageRect::from_array([20.0, 20.0, 200.0, 80.0])),
    );
    if let Some(live) = rt.state[&WEB].live.get_mut(&id) {
        live.pointing = true;
    }
    rt.frame(1.0);
    assert!(
        rt.elements()
            .into_iter()
            .any(|el| el.key.as_deref() == Some("page-field-send") && el.disabled),
        "field Send button must be disabled while another send is in flight"
    );
    assert!(
        rt.elements()
            .into_iter()
            .any(|el| el.key.as_deref() == Some("page-bar-send") && el.disabled),
        "bar Send button must be disabled while another send is in flight"
    );

    // Trying to invoke send_all or send_comments directly while sending must do nothing.
    field::send_all(&mut rt.state, id, &mut Tx::default());
    sending::send_comments(&mut rt.state, id);

    // Finish the first send's screenshot and let it complete.
    rt.state[&WEB].live.get(&id).expect("live page").page.picture();
    let mut t = 1.1;
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        !rt.state[&STORE].is_sending_comments(&key)
    })
    .await;

    let sent_b = vibestd.asked(&format!("POST /api/session/{HELPER_B}/send"));
    let sent_a = vibestd.asked(&format!("POST /api/session/{HELPER_A}/send"));
    assert_eq!(sent_b.len(), 1);
    assert!(sent_a.is_empty(), "second send must not be queued or auto-sent");
    let sent_text = sent_b[0].body.as_ref().expect("body")["text"].as_str().expect("text");
    assert!(sent_text.contains("First batch note."));
    assert!(!sent_text.contains("Second kept note."));
    assert!(!sent_text.contains("Unsubmitted words."));

    // New comments written during the first send remain safely in ReviewStore for the user to send next.
    let review = rt.state[&STORE].review(&key).expect("new comments kept");
    assert_eq!(review.comments.len(), 1);
    assert_eq!(review.comments[0].text, "Second kept note.");
    assert_eq!(
        review.writing.as_ref().map(|w| w.text.as_str()),
        Some("Unsubmitted words.")
    );
}

#[tokio::test]
async fn wheel_scroll_clears_hover_until_next_pointer_move() {
    let vibestd = focus_fixture();
    let (mut rt, _woken, _file, id) = open_html_tab(&vibestd).await;

    fn step(rt: &mut Runtime<App>, t: &mut f64) {
        for _ in 0..3 {
            *t += 1.0 / 60.0;
            rt.frame(*t);
            rt.settle_all();
        }
    }

    let mut t = 1.0;
    rt.state[&WEB].live.get_mut(&id).expect("live page").pointing = true;
    step(&mut rt, &mut t);

    let capture = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-marks-capture"))
        .expect("capture surface")
        .rect;

    rt.pointer_move(capture[0] + 60.0, capture[1] + 50.0);
    step(&mut rt, &mut t);
    assert!(rt.state[&WEB].live.get(&id).expect("live").over.is_some());
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-hover"))
    );
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-tag"))
    );

    // First wheel scroll clears hover outline and tag without re-probing.
    rt.wheel_xy(capture[0] + 60.0, capture[1] + 50.0, 0.0, -10.0);
    step(&mut rt, &mut t);
    assert!(rt.state[&WEB].live.get(&id).expect("live").over.is_none());
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("page-marks-hover"))
    );
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("page-marks-tag"))
    );
    assert_eq!(
        rt.state[&WEB].live.get(&id).expect("live").page.stand_in().scroll[1],
        10.0
    );

    // Continued wheel scrolling keeps hover cleared.
    rt.wheel_xy(capture[0] + 60.0, capture[1] + 50.0, 0.0, -10.0);
    step(&mut rt, &mut t);
    assert!(rt.state[&WEB].live.get(&id).expect("live").over.is_none());
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("page-marks-hover"))
    );
    assert_eq!(
        rt.state[&WEB].live.get(&id).expect("live").page.stand_in().scroll[1],
        20.0
    );

    // Next pointer move brings hover outline and tag back.
    rt.pointer_move(capture[0] + 65.0, capture[1] + 40.0);
    step(&mut rt, &mut t);
    assert!(rt.state[&WEB].live.get(&id).expect("live").over.is_some());
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-hover"))
    );
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-tag"))
    );
}

#[tokio::test]
async fn drawing_box_arrow_and_pen_marks_sets_tool_and_sends_exact_prefixes() {
    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab(&vibestd).await;
    let key = doc_review_key(&file);

    fn step(rt: &mut Runtime<App>, t: &mut f64) {
        for _ in 0..4 {
            *t += 1.0 / 60.0;
            rt.frame(*t);
            rt.settle_all();
        }
    }

    let mut t = 1.0;
    let comment_btn = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-comment"))
        .expect("Comment button")
        .rect;
    rt.pointer_down(
        comment_btn[0] + comment_btn[2] / 2.0,
        comment_btn[1] + comment_btn[3] / 2.0,
    );
    rt.pointer_up(
        comment_btn[0] + comment_btn[2] / 2.0,
        comment_btn[1] + comment_btn[3] / 2.0,
    );
    step(&mut rt, &mut t);

    let capture = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-marks-capture"))
        .expect("capture surface")
        .rect;
    let draft_key = rt.state[&WEB].live.get(&id).expect("live").draft_key.clone();

    // Bar shows all three tool buttons and updates the hint as real keyboard shortcuts switch tools.
    for tool_key in ["page-bar-tool-point", "page-bar-tool-arrow", "page-bar-tool-pen"] {
        assert!(
            rt.elements().iter().any(|el| el.key.as_deref() == Some(tool_key)),
            "missing {tool_key}"
        );
    }
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-bar-hint") && el.text.as_deref() == Some("Click a part, or drag"))
    );
    rt.key(KeyEvent {
        key: Key::Text("a".into()),
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    assert_eq!(rt.state[&WEB].live.get(&id).expect("live").tool, Tool::Arrow);
    assert!(rt.elements().iter().any(|el| {
        el.key.as_deref() == Some("page-bar-hint") && el.text.as_deref() == Some("Drag to where it points")
    }));
    rt.key(KeyEvent {
        key: Key::Text("p".into()),
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    assert_eq!(rt.state[&WEB].live.get(&id).expect("live").tool, Tool::Pen);
    assert!(rt.elements().iter().any(|el| {
        el.key.as_deref() == Some("page-bar-hint") && el.text.as_deref() == Some("Circle it or cross it out")
    }));
    rt.key(KeyEvent {
        key: Key::Text("v".into()),
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    assert_eq!(rt.state[&WEB].live.get(&id).expect("live").tool, Tool::Point);

    // Small movement (<= 5 px) stays a click at the starting point; Escape drops the empty draft.
    rt.pointer_down(capture[0] + 40.0, capture[1] + 40.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 43.0, capture[1] + 42.0);
    step(&mut rt, &mut t);
    rt.pointer_up(capture[0] + 43.0, capture[1] + 42.0);
    step(&mut rt, &mut t);
    assert!(rt.elements().iter().any(|el| {
        el.key.as_deref() == Some("page-marks-tag-name")
            && el.text.as_deref() == Some("Text “No card needed to start.”")
    }));
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    assert!(rt.state[&STORE].review(&key).is_none());

    // Box smaller than 8x8 px (6x6, diagonal > 5 px) enters drawing state mid-drag and is rejected on release.
    rt.pointer_down(capture[0] + 100.0, capture[1] + 100.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 106.0, capture[1] + 106.0);
    step(&mut rt, &mut t);
    assert!(is_drawing(&rt.state, &draft_key));
    rt.pointer_up(capture[0] + 106.0, capture[1] + 106.0);
    step(&mut rt, &mut t);
    assert!(!is_drawing(&rt.state, &draft_key));
    assert!(rt.state[&STORE].review(&key).is_none());

    // 1. Default tool is Point: drag a box >= 8x8 px around #lead (data-rect 20,20,200,80).
    rt.pointer_down(capture[0] + 16.0, capture[1] + 16.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 224.0, capture[1] + 104.0);
    step(&mut rt, &mut t);
    assert!(is_drawing(&rt.state, &draft_key));
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-draft")),
        "mid-drag box preview should be rendered"
    );
    rt.pointer_up(capture[0] + 224.0, capture[1] + 104.0);
    step(&mut rt, &mut t);
    assert!(!is_drawing(&rt.state, &draft_key));
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-tag-name") && el.text.as_deref() == Some("Box around text")),
        "box mark should name Box around text"
    );
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some("page-marks-tag-widen")),
        "drawn box must not offer widen"
    );
    id.comments_mut(&mut rt.state)
        .words
        .replace_text("Tighter spacing inside this area.");
    step(&mut rt, &mut t);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::CMD,
    });
    step(&mut rt, &mut t);
    rt.key(KeyEvent {
        key: Key::Text("a".into()),
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    assert_eq!(rt.state[&WEB].live.get(&id).expect("live").tool, Tool::Arrow);

    // 2. Arrow tool: drag from empty space into #lead.
    rt.pointer_down(capture[0] + 320.0, capture[1] + 160.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 140.0, capture[1] + 60.0);
    step(&mut rt, &mut t);
    rt.pointer_up(capture[0] + 140.0, capture[1] + 60.0);
    step(&mut rt, &mut t);
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-tag-name") && el.text.as_deref() == Some("Arrow to text")),
        "arrow mark should name Arrow to text"
    );
    id.comments_mut(&mut rt.state)
        .words
        .replace_text("Point here specifically.");
    step(&mut rt, &mut t);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::CMD,
    });
    step(&mut rt, &mut t);
    rt.key(KeyEvent {
        key: Key::Text("p".into()),
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    assert_eq!(rt.state[&WEB].live.get(&id).expect("live").tool, Tool::Pen);

    // 3. Pen tool: freehand curved stroke over #lead.
    rt.pointer_down(capture[0] + 30.0, capture[1] + 55.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 110.0, capture[1] + 30.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 200.0, capture[1] + 65.0);
    step(&mut rt, &mut t);
    rt.pointer_up(capture[0] + 180.0, capture[1] + 90.0);
    step(&mut rt, &mut t);
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-marks-tag-name") && el.text.as_deref() == Some("Line at text")),
        "pen mark should name Line at text"
    );
    id.comments_mut(&mut rt.state)
        .words
        .replace_text("Rewrite this whole phrase.");
    step(&mut rt, &mut t);

    // Press Enter in the field to send all three drawn comments and verify exact message prefixes and attachments.
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        !rt.state[&STORE].is_sending_comments(&key)
    })
    .await;

    assert!(rt.state[&STORE].review_send_succeeded(&key));
    assert_eq!(rt.state[&WEB].live.get(&id).expect("live").tool, Tool::Point);
    let sent = vibestd.asked(&format!("POST /api/session/{HELPER_B}/send"));
    assert_eq!(sent.len(), 1);
    let body = sent[0].body.as_ref().expect("send payload");
    let text = body["text"].as_str().expect("message text");
    assert!(text.contains("box around #lead, comment-1.png:"), "got:\n{text}");
    assert!(text.contains("arrow to #lead, comment-2.png:"), "got:\n{text}");
    assert!(text.contains("free line at #lead, comment-3.png:"), "got:\n{text}");
    let files = body["files"].as_array().expect("attachments");
    assert_eq!(files.len(), 3);
}

#[tokio::test]
async fn opening_a_drawn_mark_reveals_the_drawing_before_and_after_reload() {
    const TALL_HTML: &str = "<!doctype html>\n<html><head><title>Long</title></head>\
<body><section id=\"long\" data-rect=\"10,20,380,1600\">Tall section</section></body></html>\n";

    let vibestd = focus_fixture();
    let (mut rt, woken, file, id) = open_html_tab_with(&vibestd, TALL_HTML).await;
    let key = doc_review_key(&file);

    fn step(rt: &mut Runtime<App>, t: &mut f64) {
        for _ in 0..4 {
            *t += 1.0 / 60.0;
            rt.frame(*t);
            rt.settle_all();
        }
    }

    let mut t = 1.0;
    rt.state[&WEB].live.get_mut(&id).expect("live").pointing = true;
    // Scroll down to y = 950 and draw a box near y = 1100 inside #long.
    rt.state[&WEB]
        .live
        .get(&id)
        .expect("live")
        .page
        .run("vibest.restore(0, 950)");
    step(&mut rt, &mut t);

    let capture = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-marks-capture"))
        .expect("capture surface")
        .rect;

    rt.pointer_down(capture[0] + 40.0, capture[1] + 150.0);
    step(&mut rt, &mut t);
    rt.pointer_move(capture[0] + 180.0, capture[1] + 190.0);
    step(&mut rt, &mut t);
    rt.pointer_up(capture[0] + 180.0, capture[1] + 190.0);
    step(&mut rt, &mut t);
    id.comments_mut(&mut rt.state).words.replace_text("Deep down note.");
    step(&mut rt, &mut t);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::CMD,
    });
    step(&mut rt, &mut t);

    let comment_id = rt.state[&STORE].review(&key).expect("review").comments[0].id;

    // Scroll back to top, then open the comment: it must scroll to the drawing near y = 1100, not top of #long.
    rt.state[&WEB]
        .live
        .get(&id)
        .expect("live")
        .page
        .run("vibest.restore(0, 0)");
    step(&mut rt, &mut t);
    assert_eq!(
        rt.state[&WEB].live.get(&id).expect("live").page.stand_in().scroll[1],
        0.0
    );

    open_comment(&mut rt.state, id, comment_id, &mut Tx::default());
    step(&mut rt, &mut t);
    let sy_before = rt.state[&WEB].live.get(&id).expect("live").page.stand_in().scroll[1];
    assert!(
        sy_before >= 700.0,
        "opening drawing should scroll to y~1100, got scrollY={sy_before}"
    );

    // Close the field, reload the page, restore to top, and open the comment again: it must still reveal the drawing.
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    });
    step(&mut rt, &mut t);
    rt.state[&WEB].live.get(&id).expect("live").page.reload();
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.state[&WEB].live.get(&id).is_some_and(|l| l.page.stand_in().loaded)
    })
    .await;
    rt.state[&WEB]
        .live
        .get(&id)
        .expect("live")
        .page
        .run("vibest.restore(0, 0)");
    step(&mut rt, &mut t);

    open_comment(&mut rt.state, id, comment_id, &mut Tx::default());
    step(&mut rt, &mut t);
    let sy_after = rt.state[&WEB].live.get(&id).expect("live").page.stand_in().scroll[1];
    assert!(
        sy_after >= 700.0,
        "opening drawing after reload should still scroll to y~1100, got scrollY={sy_after}"
    );
}

#[tokio::test]
async fn a_live_page_is_off_the_window_while_a_picture_is_open() {
    let vibestd = focus_fixture();
    let (mut rt, _woken, _file, id) = open_html_tab(&vibestd).await;
    let place = |rt: &mut Runtime<App>| {
        rt.elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("page-standin"))
            .map(|el| el.rect)
    };
    rt.frame(1.0);
    let before = place(&mut rt);
    assert!(before.is_some());

    let image = vibest_ui::tile::rgba_image(&rt.state, 1, 1, 1, vec![255; 4].into()).expect("image");
    vibest_ui::picture::open(&mut rt.state, image);
    rt.frame(1.1);
    assert!(place(&mut rt).is_none());

    vibest_ui::picture::close(&mut rt.state);
    rt.frame(1.2);
    assert_eq!(place(&mut rt), before);
    assert_eq!(rt.state[&WEB].live[&id].page.stand_in().reloads, 0);
}
