//! Restart persistence for live HTML page comments: marks, drawn shapes, and bare mark pictures restored from
//! `state.json` and disk, removed cleanly when deleted or sent, and sent with composited PNGs from live or Source view.

#![allow(
    clippy::disallowed_methods,
    reason = "test reads and writes temporary mark picture files"
)]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, Tx, encode_png_rgba8};
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live as LiveClient;
use vibest_client::saved::{self, FIRST, Keeper, Place as WindowPlace, Saved};
use vibest_client::settings::files::{FILES, Files as FileSettings};
use vibest_client::store::{Page as StorePage, STORE, Store, doc_review_key};
use vibest_client::work::Work;
use vibest_kernel::App;
use vibest_state::comments::{Comment, PageDrawing, PageElement, PagePicture, PagePoint, PageRect, PageShape};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::marks::MarkShape;

use super::marks::PictureState;
use super::tests::{HELPER_B, focus_fixture, until};
use super::{WEB, sending};
use crate::preview::Target;

const RESTART_HTML: &str = "<!doctype html>\n<html><head><title>Pricing</title></head>\
<body>\
<h1 id=\"hero\" data-rect=\"20,20,200,60\">The open source alternative</h1>\
<p id=\"lead\" data-rect=\"20,160,220,60\">No card needed to start.</p>\
</body></html>\n";

fn page_exec() -> Exec {
    Exec::played(&json!([
        { "words": ["files", "/work/"], "stdout": "d\u{0000}site\u{0000}" },
        { "words": ["files", "/work"], "stdout": "d\u{0000}site\u{0000}" },
        { "words": ["files", "/work/site"], "stdout": "f\u{0000}index.html\u{0000}" },
        { "words": ["files", "/work/site/index.html"], "stdout": RESTART_HTML },
        { "words": ["page", "/work/site/", "index.html"], "stdout": RESTART_HTML },
        { "words": ["page-sums", "/work/site/"], "stdout": "98765 180 index.html\n" },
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

fn step(rt: &mut Runtime<App>, t: &mut f64) {
    for _ in 0..4 {
        *t += 1.0 / 60.0;
        rt.frame(*t);
        rt.settle_all();
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = chunk.get(1).copied().unwrap_or(0) as usize;
        let b2 = chunk.get(2).copied().unwrap_or(0) as usize;
        out.push(TABLE[b0 >> 2] as char);
        out.push(TABLE[((b0 & 3) << 4) | (b1 >> 4)] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((b1 & 0x0f) << 2) | (b2 >> 6)] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 { TABLE[b2 & 0x3f] as char } else { '=' });
    }
    out
}

fn default_place() -> WindowPlace {
    WindowPlace {
        x: 0.,
        y: 0.,
        width: FIRST.0,
        height: FIRST.1,
        full_screen: false,
        display: None,
    }
}

fn temp_state_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "vibest-web-persist-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn open_restored_tab(
    vibestd: &FakeVibestd,
    pictures_dir: PathBuf,
    saved: Option<Saved>,
    start_in_source: bool,
) -> (Runtime<App>, Arc<Notify>, PanelFile, Target) {
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    let waker: rune::Waker = Arc::new(move || wake.notify_one());
    let work = Work::new(Handle::current(), waker.clone());
    let (live_client, snapshots) = LiveClient::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let news = live_client.news();
    tokio::spawn(live_client.run());
    let files_settings = FileSettings::new(None, &work);
    let mut store = Store::new(snapshots, vibestd.client(), Cores::new(|_| None), page_exec(), work);
    store.follow_news(news);
    store.set_pictures_dir(Some(pictures_dir));
    if let Some(saved) = saved {
        store.restore(saved);
    }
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
    if start_in_source {
        until(&woken, || {
            t += 1.0 / 60.0;
            rt.frame(t);
            let page_id = rt.state[&crate::PAGE].visible().next();
            if let Some(pid) = page_id {
                let target = Target::Page(pid);
                if target.file(&rt.state).is_some() {
                    target.set_md_source(&mut rt.state, true);
                    return true;
                }
            }
            false
        })
        .await;
        step(&mut rt, &mut t);
        let pid = rt.state[&crate::PAGE].visible().next().expect("file page mounted");
        return (rt, woken, file, Target::Page(pid));
    }

    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.state[&WEB].live.values().any(|live| live.is_settled)
    })
    .await;
    let id = *rt.state[&WEB].live.keys().next().expect("live HTML target mounted");
    (rt, woken, file, id)
}

#[tokio::test]
async fn restored_page_comments_shapes_and_pictures_survive_restart_and_send_with_composited_png() {
    let dir = temp_state_dir("restart-roundtrip");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_place();

    // First session: mark #hero (click) and draw a Box over #lead, keep both, save to disk.
    let vibestd1 = focus_fixture();
    let (mut rt1, woken1, file, id1) = open_restored_tab(&vibestd1, pics_dir.clone(), None, false).await;
    let key = doc_review_key(&file);
    let mut t = 1.0;

    rt1.state[&WEB].live.get_mut(&id1).expect("live").pointing = true;
    step(&mut rt1, &mut t);
    let capture = rt1
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("page-marks-capture"))
        .expect("capture")
        .rect;

    // 1. Click #hero (20, 20, 200, 60)
    rt1.pointer_down(capture[0] + 60.0, capture[1] + 45.0);
    step(&mut rt1, &mut t);
    rt1.pointer_up(capture[0] + 60.0, capture[1] + 45.0);
    step(&mut rt1, &mut t);
    id1.comments_mut(&mut rt1.state).words.replace_text("Tighter headline.");
    step(&mut rt1, &mut t);
    rt1.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::CMD,
    });
    step(&mut rt1, &mut t);

    // 2. Drag Box over #lead (20, 160, 220, 60)
    rt1.pointer_down(capture[0] + 16.0, capture[1] + 156.0);
    step(&mut rt1, &mut t);
    rt1.pointer_move(capture[0] + 244.0, capture[1] + 224.0);
    step(&mut rt1, &mut t);
    rt1.pointer_up(capture[0] + 244.0, capture[1] + 224.0);
    step(&mut rt1, &mut t);
    id1.comments_mut(&mut rt1.state)
        .words
        .replace_text("More room around lead.");
    step(&mut rt1, &mut t);
    rt1.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::CMD,
    });
    step(&mut rt1, &mut t);

    // Wait for both mark screenshots to finish and register in Store.
    until(&woken1, || {
        t += 1.0 / 60.0;
        rt1.frame(t);
        !super::has_pending_pictures(&rt1.state)
            && rt1.state[&STORE].review(&key).is_some_and(|review| {
                review.comments.len() == 2
                    && review
                        .comments
                        .iter()
                        .all(|c| c.page().is_some_and(|p| p.picture.is_some()))
            })
    })
    .await;

    let mut keeper1 = Keeper::new(state_file.clone(), false, &Saved::new());
    keeper1.write(&rt1.state[&STORE], &place);

    let saved_files: Vec<String> = rt1.state[&STORE]
        .review(&key)
        .unwrap()
        .comments
        .iter()
        .map(|c| c.page().unwrap().picture.as_ref().unwrap().file.clone())
        .collect();
    assert_eq!(saved_files.len(), 2);
    for name in &saved_files {
        assert!(pics_dir.join(name).exists(), "missing persisted PNG {name}");
    }
    let bare_box_png = std::fs::read(pics_dir.join(&saved_files[1])).unwrap();
    drop(rt1);

    // Second session (after restart): restore from `state.json` and `pictures_dir`.
    let vibestd2 = focus_fixture();
    let (mut rt2, woken2, _, id2) =
        open_restored_tab(&vibestd2, pics_dir.clone(), Some(saved::read(&state_file)), false).await;
    let mut t2 = 1.0;
    until(&woken2, || {
        t2 += 1.0 / 60.0;
        rt2.frame(t2);
        !super::has_pending_pictures(&rt2.state)
            && rt2
                .elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("page-marks-mark-1"))
            && rt2
                .elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("page-marks-mark-2"))
            && rt2
                .elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("page-marks-outline-2"))
    })
    .await;

    assert!(
        rt2.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("page-bar-count") && el.label.as_deref() == Some("2 comments")),
        "floating bar should show 2 restored comments"
    );
    let review2 = rt2.state[&STORE].review(&key).unwrap().clone();
    assert_eq!(review2.comments.len(), 2);
    let mark1_id = review2.comments[0].page().unwrap().mark_id;
    let mark2_id = review2.comments[1].page().unwrap().mark_id;
    assert!(matches!(
        rt2.state[&WEB].marks.shapes.get(&mark2_id),
        Some(MarkShape::Box { .. })
    ));
    assert!(
        rt2.state[&WEB]
            .marks
            .pictures
            .get(&mark2_id)
            .is_some_and(|w| w.with(|s| matches!(s.picture, PictureState::Ready(_)))),
        "restored mark #2 picture must hydrate from disk"
    );

    // Removing mark #1 deletes its PNG while keeping mark #2 and its PNG intact.
    let mut keeper2 = Keeper::new(state_file.clone(), false, &saved::read(&state_file));
    rt2.state[&STORE].remove_comment(&key, review2.comments[0].id);
    step(&mut rt2, &mut t2);
    keeper2.write(&rt2.state[&STORE], &place);
    assert!(!pics_dir.join(&saved_files[0]).exists());
    assert!(pics_dir.join(&saved_files[1]).exists());
    assert!(!rt2.state[&WEB].marks.pictures.contains_key(&mark1_id));

    // Sending restored mark #2 composites the restored Box shape + badge #1 onto the disk PNG and deletes it on disk.
    sending::send_comments(&mut rt2.state, id2);
    until(&woken2, || {
        t2 += 1.0 / 60.0;
        rt2.frame(t2);
        !rt2.state[&STORE].is_sending_comments(&key)
    })
    .await;

    assert!(rt2.state[&STORE].review_send_succeeded(&key));
    let sent = vibestd2.asked(&format!("POST /api/session/{HELPER_B}/send"));
    assert_eq!(sent.len(), 1);
    let body = sent[0].body.as_ref().expect("send payload");
    let text = body["text"].as_str().expect("text");
    assert!(text.contains("box around #lead, comment-1.png:"), "got:\n{text}");
    assert!(text.contains("More room around lead."));
    let files = body["files"].as_array().expect("attachments");
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["name"], "comment-1.png");
    let encoded = files[0]["content"].as_str().expect("base64 content");
    assert!(!encoded.is_empty());
    // Decoded composited PNG must differ from the bare saved PNG because the Box + #1 badge were drawn onto it.
    let bare_b64 = encode_base64(&bare_box_png);
    assert_ne!(encoded, bare_b64, "sent attachment should have shape and badge drawn");

    keeper2.write(&rt2.state[&STORE], &place);
    assert!(!pics_dir.join(&saved_files[1]).exists());
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn sending_restored_page_comment_from_source_view_attaches_saved_picture_from_disk() {
    let dir = temp_state_dir("source-send");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    std::fs::create_dir_all(&pics_dir).unwrap();

    let mut rgba = Vec::with_capacity(240 * 160 * 4);
    for _ in 0..(240 * 160) {
        rgba.extend_from_slice(&[245, 245, 245, 255]);
    }
    let bare_png = encode_png_rgba8(240, 160, &rgba).expect("encode bare png");
    let pic_name = "mark-1-1.png";
    std::fs::write(pics_dir.join(pic_name), &bare_png).unwrap();

    let key = doc_review_key(&PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    });
    let mut comment = Comment::on_page_shape("index.html".into(), 5, PageShape::Box, [24.0, 24.0]);
    comment.id = 1;
    comment.text = "Sent straight from Source view.".into();
    let page = comment.page_mut().unwrap();
    page.about = Some(PageElement {
        path: "#lead".into(),
        tag: "p".into(),
        nth: 0,
        count: 1,
        text: "No card needed to start.".into(),
        kind: "Text".into(),
        name: "Text “No card needed to start.”".into(),
    });
    page.drawing = Some(PageDrawing::Box {
        rect: PageRect::from_array([0.0, 0.0, 120.0, 40.0]),
    });
    page.picture = Some(PagePicture {
        file: pic_name.into(),
        rect: PageRect::from_array([20.0, 20.0, 120.0, 40.0]),
        scroll: PagePoint::new(0.0, 0.0),
        size: PagePoint::new(240.0, 160.0),
        dark: false,
    });
    let saved_val: Value = json!({
        "pageReviews": {
            key.clone(): {
                "comments": [comment],
                "writing": null,
                "recipient": null
            }
        }
    });
    let saved: Saved = serde_json::from_value(saved_val).unwrap();

    let vibestd = focus_fixture();
    let (mut rt, woken, _, id) = open_restored_tab(&vibestd, pics_dir.clone(), Some(saved), true).await;
    assert!(
        rt.state[&WEB].live.is_empty(),
        "live page must not be mounted in Source view"
    );
    assert!(
        rt.state[&WEB].marks.pictures.is_empty(),
        "pictures must be read from disk via fallback without mounting live view"
    );

    sending::send_comments(&mut rt.state, id);
    let mut t = 1.0;
    until(&woken, || {
        t += 1.0 / 60.0;
        rt.frame(t);
        !rt.state[&STORE].is_sending_comments(&key)
    })
    .await;

    assert!(rt.state[&STORE].review_send_succeeded(&key));
    let sent = vibestd.asked(&format!("POST /api/session/{HELPER_B}/send"));
    assert_eq!(sent.len(), 1);
    let body = sent[0].body.as_ref().expect("send payload");
    let text = body["text"].as_str().expect("text");
    assert!(text.contains("box around #lead, comment-1.png:"), "got:\n{text}");
    let files = body["files"].as_array().expect("attachments");
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["name"], "comment-1.png");
    let bare_b64 = encode_base64(&bare_png);
    assert_ne!(files[0]["content"].as_str().unwrap(), bare_b64);

    std::fs::remove_dir_all(dir).ok();
}
