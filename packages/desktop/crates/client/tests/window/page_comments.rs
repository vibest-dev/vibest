//! Live HTML page comments in ReviewStore: state.json exclusion for older clients, non-destructive anchor updates,
//! and sending comments with PNG attachments.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use vibest_client::exec::{Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::saved::{self, FIRST, Keeper, Place as WindowPlace, Saved};
use vibest_client::store::{Event, Page, doc_review_key};
use vibest_state::comments::{
    Comment, LineAnchor, PageDrawing, PageElement, PagePoint, PageRect, PageShape, Passage, TextLines,
};
use vibest_state::composer::{Attached, Letter};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::comments::CommentBox;

use super::{fixture, store_running, until};

/// Mirrors an older client's `Review` schema without `Anchor::Page`.
#[derive(Debug, Serialize, Deserialize)]
#[serde(untagged)]
#[allow(dead_code)]
enum OlderAnchor {
    Lines(LineAnchor),
    TextLines(TextLines),
    Passage(Passage),
}

#[derive(Debug, Serialize, Deserialize)]
#[allow(dead_code)]
struct OlderComment {
    id: u64,
    #[serde(flatten)]
    anchor: OlderAnchor,
    text: String,
    sent: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
#[allow(dead_code)]
struct OlderReview {
    comments: Vec<OlderComment>,
    writing: Option<OlderComment>,
    #[serde(rename = "recipient")]
    agent: Option<RowId>,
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

fn temp_state_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "vibest-page-comments-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test]
async fn state_json_leaves_out_page_comments_while_keeping_other_reviews_compatible() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));

    let html_file = PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    };
    let mixed_file = PanelFile {
        path: "/work/site/mixed.html".into(),
        ..PanelFile::default()
    };
    let log_file = PanelFile {
        path: "/work/build.log".into(),
        ..PanelFile::default()
    };

    // Page-only review (with both a saved comment, an active draft, and a chosen recipient).
    let html_key = doc_review_key(&html_file);
    let mut page_only = Comment::on_page("index.html".into(), 1, [40.0, 50.0]);
    page_only.text = "Tighten the spacing.".into();
    store.write_comment(&html_key, page_only);
    store.keep_writing_comment(&html_key);
    store.choose_comment_agent(&html_key, RowId::session("here", "ses_1"));
    store.write_comment(&html_key, Comment::on_page("index.html".into(), 2, [80.0, 90.0]));

    // Mixed HTML file: one source-line comment plus one live-page comment.
    let mixed_key = doc_review_key(&mixed_file);
    let mut source_line = Comment::on_text_lines("mixed.html".into(), 1..=1, "<p>Hi</p>\n").unwrap();
    source_line.text = "Keep source comment.".into();
    store.write_comment(&mixed_key, source_line);
    store.keep_writing_comment(&mixed_key);
    let mut mixed_page = Comment::on_page("mixed.html".into(), 3, [20.0, 20.0]);
    mixed_page.text = "Drop page comment from state.json.".into();
    store.write_comment(&mixed_key, mixed_page);
    store.keep_writing_comment(&mixed_key);

    // Plain text file comment stays untouched.
    let log_key = doc_review_key(&log_file);
    let mut log_comment = Comment::on_text_lines("build.log".into(), 1..=1, "error: missing\n").unwrap();
    log_comment.text = "Fail fast.".into();
    store.write_comment(&log_key, log_comment);
    store.keep_writing_comment(&log_key);

    let saved = store.saved();
    let reviews_val = saved.get("reviews").expect("non-page reviews written");
    let older: BTreeMap<String, OlderReview> =
        serde_json::from_value(reviews_val.clone()).expect("older client must deserialize saved reviews");

    assert!(!older.contains_key(&html_key), "page-only review must be omitted");
    assert_eq!(older[&mixed_key].comments.len(), 1);
    assert_eq!(older[&mixed_key].comments[0].text, "Keep source comment.");
    assert!(older[&mixed_key].writing.is_none());
    assert_eq!(older[&log_key].comments.len(), 1);
    assert_eq!(older[&log_key].comments[0].text, "Fail fast.");

    // Live-page comments live under `"pageReviews"`, omitting empty brand-new drafts and non-page files.
    let page_reviews = saved
        .get("pageReviews")
        .and_then(Value::as_object)
        .expect("pageReviews written");
    assert!(page_reviews.contains_key(&html_key));
    assert!(page_reviews.contains_key(&mixed_key));
    assert!(!page_reviews.contains_key(&log_key));
    assert!(page_reviews[&html_key]["writing"].is_null());

    // When only page comments exist, `"reviews"` is omitted completely while `"pageReviews"` stays.
    store.remove_comment(&mixed_key, 1);
    store.remove_comment(&log_key, 1);
    let after = store.saved();
    assert!(!after.contains_key("reviews"));
    assert!(after.contains_key("pageReviews"));
}

#[tokio::test]
async fn set_page_anchor_updates_element_without_clobbering_typed_words() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    let key = doc_review_key(&PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    });

    store.write_comment(&key, Comment::on_page("index.html".into(), 11, [40.0, 90.0]));
    let mut comment_box = CommentBox::default();
    comment_box.poll(&mut store, &key);
    comment_box.words.replace_text("Already typing");

    let turn_before = store.review_turn();
    assert!(store.set_page_anchor(
        &key,
        11,
        PagePoint::new(20.0, 10.0),
        PageElement {
            path: "#team".into(),
            tag: "article".into(),
            nth: 0,
            count: 1,
            text: "Team $10".into(),
            ..PageElement::default()
        },
        None,
    ));
    assert_eq!(store.review_turn(), turn_before);

    comment_box.poll(&mut store, &key);
    assert_eq!(comment_box.words(), "Already typing");
    assert_eq!(
        store.review(&key).unwrap().writing.as_ref().unwrap().text,
        "Already typing"
    );
    assert_eq!(
        store
            .review(&key)
            .unwrap()
            .writing
            .as_ref()
            .unwrap()
            .page()
            .unwrap()
            .about
            .as_ref()
            .unwrap()
            .path,
        "#team"
    );
}

#[tokio::test]
async fn send_comments_with_files_attaches_pngs_and_keeps_comments_on_error() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let agent = store.group().unwrap().sessions[0].clone();
    let send = format!("POST /api/session/{}/send", agent.id());
    vibestd.data().answers.insert(
        send.clone(),
        json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() }),
    );

    let file = PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    };
    let key = doc_review_key(&file);
    let mut comment = Comment::on_page("index.html".into(), 9, [20.0, 30.0]);
    comment.text = "Say how many people it is for.".into();
    store.write_comment(&key, comment);
    store.keep_writing_comment(&key);
    assert_eq!(store.unsent_comments_on(&file), 1);

    // Simulated over-limit refusal keeps the comment unsent and sends nothing to vibestd.
    let _ = store.take_events();
    store.send_comments_with_files(key.clone(), &agent, async {
        Err("With comment-1.png the files are larger than 25 MB together".into())
    });
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;
    assert_eq!(store.unsent_comments_on(&file), 1);
    assert!(!store.review_send_succeeded(&key));
    assert!(vibestd.asked(&send).is_empty());
    assert!(matches!(
        store.take_events().as_slice(),
        [Event::Failed { title, refusal }] if title == "Couldn't send the comments" && refusal.why.contains("25 MB")
    ));

    // Sending with a PNG attachment forwards base64 file content and marks the comment sent.
    let went = store.review(&key).unwrap().unsent();
    let png_bytes: Arc<[u8]> = b"\x89PNG\r\n\x1a\nfake".as_slice().into();
    store.send_comments_with_files(key.clone(), &agent, async move {
        Ok((
            went,
            Letter {
                text: "Please go through these comments on /work/site/index.html.\n".into(),
                files: vec![Attached {
                    name: "comment-1.png".into(),
                    bytes: png_bytes,
                    path: None,
                }],
            },
        ))
    });
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;

    assert_eq!(store.unsent_comments_on(&file), 0);
    assert!(store.review_send_succeeded(&key));
    assert!(
        store.review(&key).is_none(),
        "sent page comments should leave the store"
    );
    let asked = vibestd.asked(&send);
    assert_eq!(asked.len(), 1);
    let body = asked[0].body.as_ref().unwrap();
    let files = body["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["name"], "comment-1.png");
    assert!(!files[0]["content"].as_str().unwrap().is_empty());
}

#[tokio::test]
async fn starting_with_old_state_json_without_page_reviews_restores_cleanly() {
    let dir = temp_state_dir("old-state");
    let state_file = dir.join("state.json");
    let log_file = PanelFile {
        path: "/work/build.log".into(),
        ..PanelFile::default()
    };
    let log_key = doc_review_key(&log_file);
    let mut log_comment = Comment::on_text_lines("build.log".into(), 1..=1, "error: missing\n").unwrap();
    log_comment.id = 1;
    log_comment.text = "Fail fast.".into();
    let old_state = json!({
        "reviews": {
            log_key.clone(): {
                "comments": [log_comment],
                "writing": null,
                "recipient": null
            }
        }
    });
    std::fs::write(&state_file, serde_json::to_vec_pretty(&old_state).unwrap()).unwrap();

    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    store.set_pictures_dir(Some(saved::pictures_dir(&state_file)));
    store.restore(saved::read(&state_file));

    let review = store.review(&log_key).expect("old review restored");
    assert_eq!(review.comments.len(), 1);
    assert_eq!(review.comments[0].text, "Fail fast.");
    assert!(!store.saved().contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn older_client_reading_and_writing_new_state_json_keeps_page_reviews_and_merges_collisions() {
    let dir = temp_state_dir("older-roundtrip");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_place();

    let mixed_file = PanelFile {
        path: "/work/site/mixed.html".into(),
        ..PanelFile::default()
    };
    let mixed_key = doc_review_key(&mixed_file);
    let page_file = PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    };
    let page_key = doc_review_key(&page_file);
    let png_bytes: Arc<[u8]> = b"\x89PNG\r\n\x1a\npersisted-box".as_slice().into();

    // New client saves mixed comments (source line + drawn live-page comment with picture) and a page-only comment.
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut before, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    before.set_pictures_dir(Some(pics_dir.clone()));

    let mut source = Comment::on_text_lines("mixed.html".into(), 1..=1, "<p>One</p>\n<p>Two</p>\n").unwrap();
    source.text = "Line one note.".into();
    before.write_comment(&mixed_key, source);
    before.keep_writing_comment(&mixed_key);

    let mark_id = before.next_mark_id();
    let mut mixed_page = Comment::on_page_shape("mixed.html".into(), mark_id, PageShape::Box, [12.0, 14.0]);
    mixed_page.text = "Boxed page note.".into();
    before.write_comment(&mixed_key, mixed_page);
    before.set_page_anchor(
        &mixed_key,
        mark_id,
        PagePoint::new(4.0, 6.0),
        PageElement {
            path: "#lead".into(),
            tag: "p".into(),
            nth: 0,
            count: 1,
            text: "One".into(),
            kind: "Text".into(),
            name: "Text “One”".into(),
        },
        Some(PageDrawing::Box {
            rect: PageRect::from_array([0.0, 0.0, 120.0, 40.0]),
        }),
    );
    let pic_name = before
        .set_page_picture(
            &mixed_key,
            mark_id,
            PageRect::from_array([20.0, 30.0, 120.0, 40.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            png_bytes.clone(),
        )
        .expect("picture file recorded");
    before.keep_writing_comment(&mixed_key);

    let mark2 = before.next_mark_id();
    let mut page_only = Comment::on_page("index.html".into(), mark2, [30.0, 40.0]);
    page_only.text = "Half-written draft.".into();
    before.write_comment(&page_key, page_only);

    let mut keeper = Keeper::new(state_file.clone(), false, &Saved::new());
    keeper.write(&before, &place);
    assert!(pics_dir.join(&pic_name).exists());

    // Simulate an older client: preserves unknown top-level keys (`"pageReviews"`), deserializes `"reviews"` into
    // `OlderReview`, adds a second source comment with id 2 (colliding with the saved page comment id), and writes back.
    let mut older_saved: Saved = saved::read(&state_file);
    let mut older_reviews: BTreeMap<String, OlderReview> =
        serde_json::from_value(older_saved.remove("reviews").expect("reviews present")).unwrap();
    let line2 = Comment::on_text_lines("mixed.html".into(), 2..=2, "<p>One</p>\n<p>Two</p>\n").unwrap();
    let line2_anchor = match line2.anchor {
        vibest_state::comments::Anchor::TextLines(t) => OlderAnchor::TextLines(t),
        _ => unreachable!(),
    };
    older_reviews.get_mut(&mixed_key).unwrap().comments.push(OlderComment {
        id: 2,
        anchor: line2_anchor,
        text: "Added by older client.".into(),
        sent: None,
    });
    older_saved.insert("reviews".into(), json!(older_reviews));
    std::fs::write(&state_file, serde_json::to_vec_pretty(&older_saved).unwrap()).unwrap();

    // New client starts again from that file: `"pageReviews"` and PNG are intact and colliding ids merge cleanly.
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut after, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    after.set_pictures_dir(Some(pics_dir.clone()));
    after.restore(saved::read(&state_file));

    assert!(after.next_mark_id() > mark2);
    let mixed = after.review(&mixed_key).expect("mixed review restored");
    assert_eq!(mixed.comments.len(), 3);
    let ids: std::collections::HashSet<u64> = mixed.comments.iter().map(|c| c.id).collect();
    assert_eq!(ids.len(), 3, "colliding ids from older client must be reassigned");
    let restored_page = mixed
        .comments
        .iter()
        .find(|c| c.page().is_some())
        .expect("page comment survived older client");
    assert_eq!(restored_page.text, "Boxed page note.");
    assert!(matches!(
        restored_page.page().unwrap().drawing,
        Some(PageDrawing::Box { .. })
    ));
    assert_eq!(
        restored_page.page().unwrap().picture.as_ref().map(|p| p.file.as_str()),
        Some(pic_name.as_str())
    );
    assert_eq!(
        vibest_client::store::read_page_picture(&pics_dir, &pic_name).as_deref(),
        Some(png_bytes.as_ref())
    );
    let restored_draft = after.review(&page_key).expect("page draft restored");
    assert_eq!(
        restored_draft.writing.as_ref().map(|w| w.text.as_str()),
        Some("Half-written draft.")
    );

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn page_pictures_are_written_only_for_kept_comments_and_deleted_on_replace_remove_clear_and_send() {
    let dir = temp_state_dir("picture-lifecycle");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_place();

    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    store.set_pictures_dir(Some(pics_dir.clone()));
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let agent = store.group().unwrap().sessions[0].clone();
    let send = format!("POST /api/session/{}/send", agent.id());
    vibestd.data().answers.insert(
        send.clone(),
        json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() }),
    );

    let key = doc_review_key(&PanelFile {
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    });
    let mut keeper = Keeper::new(state_file.clone(), false, &Saved::new());

    // 1. Clicking a part without typing writes neither `"pageReviews"` nor any PNG file.
    let m1 = store.next_mark_id();
    store.write_comment(&key, Comment::on_page("index.html".into(), m1, [10.0, 20.0]));
    let pic1 = store
        .set_page_picture(
            &key,
            m1,
            PageRect::from_array([10.0, 20.0, 100.0, 30.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            Arc::from(b"png-1".as_slice()),
        )
        .unwrap();
    keeper.write(&store, &place);
    assert!(!saved::read(&state_file).contains_key("pageReviews"));
    assert!(!pics_dir.join(&pic1).exists());

    // 2. Typing and keeping writes the PNG beside `state.json`.
    store.keep_comment_words(&key, "Tighter heading.");
    let c1 = store.keep_writing_comment(&key).unwrap();
    keeper.write(&store, &place);
    assert!(pics_dir.join(&pic1).exists());

    // 3. Replacing a mark's picture (widen/narrow) writes the new PNG and removes the old one.
    let pic1_wide = store
        .set_page_picture(
            &key,
            m1,
            PageRect::from_array([0.0, 0.0, 300.0, 90.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            Arc::from(b"png-1-wide".as_slice()),
        )
        .unwrap();
    keeper.write(&store, &place);
    assert!(pics_dir.join(&pic1_wide).exists());
    assert!(!pics_dir.join(&pic1).exists());

    // 4. Adding a second comment and removing the first deletes only the first's PNG.
    let m2 = store.next_mark_id();
    let mut second = Comment::on_page("index.html".into(), m2, [10.0, 80.0]);
    second.text = "Second note.".into();
    store.write_comment(&key, second);
    let pic2 = store
        .set_page_picture(
            &key,
            m2,
            PageRect::from_array([10.0, 80.0, 100.0, 30.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            Arc::from(b"png-2".as_slice()),
        )
        .unwrap();
    let c2 = store.keep_writing_comment(&key).unwrap();
    keeper.write(&store, &place);
    assert!(pics_dir.join(&pic2).exists());

    store.remove_comment(&key, c1);
    keeper.write(&store, &place);
    assert!(!pics_dir.join(&pic1_wide).exists());
    assert!(pics_dir.join(&pic2).exists());

    // 5. Clearing a kept page comment's words removes both the comment and its PNG (and the empty folder).
    store.edit_comment(&key, c2);
    store.keep_comment_words(&key, "   ");
    store.keep_writing_comment(&key);
    keeper.write(&store, &place);
    assert!(!pics_dir.join(&pic2).exists());
    assert!(!pics_dir.exists());

    // 6. Sending a kept comment deletes its PNG and leaves no `"pageReviews"` in `state.json`.
    let m3 = store.next_mark_id();
    let mut third = Comment::on_page("index.html".into(), m3, [10.0, 120.0]);
    third.text = "Send me.".into();
    store.write_comment(&key, third);
    let pic3 = store
        .set_page_picture(
            &key,
            m3,
            PageRect::from_array([10.0, 120.0, 100.0, 30.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            Arc::from(b"png-3".as_slice()),
        )
        .unwrap();
    store.keep_writing_comment(&key);
    keeper.write(&store, &place);
    assert!(pics_dir.join(&pic3).exists());

    let went = store.review(&key).unwrap().unsent();
    store.send_comments_with_files(key.clone(), &agent, async move {
        Ok((
            went,
            Letter {
                text: "Please go through these comments.\n".into(),
                files: vec![],
            },
        ))
    });
    until(&woken, || {
        store.poll();
        !store.is_sending_comments(&key)
    })
    .await;
    keeper.write(&store, &place);
    assert!(!pics_dir.join(&pic3).exists());
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn archiving_session_or_project_drops_unsent_comments_and_pictures_while_stopping_keeps_them() {
    const ENV: &str = "00000000-0000-4000-8000-000000000001";
    const HELPER_A: &str = "ses_000000000015FixtureFixture";
    const HELPER_B: &str = "ses_000000000016FixtureFixture";

    let dir = temp_state_dir("archive-cleanup");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_place();

    let key_a = doc_review_key(&PanelFile {
        path: "/work/cards/a.html".into(),
        ..PanelFile::default()
    });
    let key_b = doc_review_key(&PanelFile {
        path: "/work/cards/b.html".into(),
        ..PanelFile::default()
    });

    // Save one comment owned by Helper A and one owned by Helper B, each with a picture on disk.
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut before, _) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    before.set_pictures_dir(Some(pics_dir.clone()));

    let mut ca = Comment::on_page("a.html".into(), 1, [10.0, 10.0]);
    ca.text = "Helper A note".into();
    before.write_comment(&key_a, ca);
    before.note_comment_session(&key_a, Some(RowId::session(ENV, HELPER_A)));
    let pic_a = before
        .set_page_picture(
            &key_a,
            1,
            PageRect::from_array([0.0, 0.0, 80.0, 20.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            Arc::from(b"png-a".as_slice()),
        )
        .unwrap();
    before.keep_writing_comment(&key_a);

    let mut cb = Comment::on_page("b.html".into(), 2, [10.0, 40.0]);
    cb.text = "Helper B note".into();
    before.write_comment(&key_b, cb);
    before.note_comment_session(&key_b, Some(RowId::session(ENV, HELPER_B)));
    let pic_b = before
        .set_page_picture(
            &key_b,
            2,
            PageRect::from_array([0.0, 40.0, 80.0, 20.0]),
            PagePoint::new(0.0, 0.0),
            PagePoint::new(800.0, 600.0),
            false,
            Arc::from(b"png-b".as_slice()),
        )
        .unwrap();
    before.keep_writing_comment(&key_b);

    let mut keeper = Keeper::new(state_file.clone(), false, &Saved::new());
    keeper.write(&before, &place);
    assert!(pics_dir.join(&pic_a).exists());
    assert!(pics_dir.join(&pic_b).exists());

    // Restart with Helper A archived (removed from session list) and Helper B stopped (still in list as stopped).
    let mut after_fixture = fixture("focus");
    let sessions = after_fixture["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    sessions.retain(|s| s["sessionId"] != HELPER_A);
    let helper_b = sessions.iter_mut().find(|s| s["sessionId"] == HELPER_B).unwrap();
    helper_b["state"] = json!("stopped");
    helper_b["terminal"] = Value::Null;

    let vibestd_clean = FakeVibestd::from_state_fixture(&after_fixture);
    let (mut fresh, woken_fresh) = {
        let (work, woken) = super::work();
        let (live, snapshots) = vibest_client::live::Live::new(
            vibestd_clean.client(),
            std::time::Duration::from_secs(3600),
            Arc::default(),
        );
        tokio::spawn(live.run());
        let mut s = vibest_client::store::Store::new(
            snapshots,
            vibestd_clean.client(),
            vibest_client::cores::Cores::new(|_| None),
            Exec::fake(|_| Output::default()),
            work,
        );
        s.set_pictures_dir(Some(pics_dir.clone()));
        s.restore(saved::read(&state_file));
        (s, woken)
    };
    let mut keeper_after = Keeper::new(state_file.clone(), false, &saved::read(&state_file));
    until(&woken_fresh, || {
        fresh.poll();
        fresh.is_archived(ENV, HELPER_A) && fresh.review(&key_a).is_none()
    })
    .await;
    assert!(!fresh.is_archived(ENV, HELPER_B));
    keeper_after.write(&fresh, &place);
    assert!(fresh.review(&key_a).is_none(), "archived Helper A's comment dropped");
    assert!(!pics_dir.join(&pic_a).exists(), "archived Helper A's PNG deleted");
    assert!(fresh.review(&key_b).is_some(), "stopped Helper B's comment kept");
    assert!(pics_dir.join(&pic_b).exists(), "stopped Helper B's PNG kept");

    // Archiving the project drops Helper B's remaining comment and its PNG too.
    fresh.project_archived(&ProjectKey::repository("h/cards"));
    keeper_after.write(&fresh, &place);
    assert!(fresh.review(&key_b).is_none());
    assert!(!pics_dir.join(&pic_b).exists());
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn archiving_a_project_leaves_same_path_comments_on_another_computer_untouched() {
    let mut machines = fixture("machines");
    for step in machines["steps"].as_array_mut().unwrap() {
        let Some(lists) = step.get_mut("lists") else { continue };
        let env = lists["environmentId"].as_str().unwrap().to_owned();
        let mut project_dirs = std::collections::HashMap::new();
        for proj in lists["projects"].as_array_mut().unwrap() {
            if env == "00000000-0000-4000-8000-000000000001" && proj["projectId"] == "prj_000000000003FixtureFixture" {
                proj["directory"] = json!("/work");
            }
            if env == "00000000-0000-4000-8000-000000000002" && proj["projectId"] == "prj_000000000006FixtureFixture" {
                proj["directory"] = json!("/work/site");
            }
            project_dirs.insert(
                proj["projectId"].as_str().unwrap().to_owned(),
                proj["directory"].as_str().unwrap().to_owned(),
            );
        }
        // Keep each fixture session inside its own project folder instead of sharing the fixture's `/work` placeholder.
        for session in lists["sessions"].as_array_mut().unwrap() {
            if let Some(dir) = session["projectId"].as_str().and_then(|id| project_dirs.get(id)) {
                session["directory"] = json!(dir);
            }
        }
    }
    let dir = temp_state_dir("cross-machine-archive");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_place();

    let vibestd = FakeVibestd::from_state_fixture(&machines);
    let (mut store, woken) = store_running(&vibestd, Exec::fake(|_| Output::default())).await;
    store.set_pictures_dir(Some(pics_dir.clone()));
    let local_project = ProjectKey::repository("github.com/me/vibest");
    let remote_project = ProjectKey::repository("h/tool");
    until(&woken, || {
        store.poll();
        store.group_of(&local_project).is_some() && store.group_of(&remote_project).is_some()
    })
    .await;
    let remote_machine = store.group_of(&remote_project).unwrap().members[0]
        .place
        .machine
        .clone()
        .expect("remote machine label");

    let local_key = doc_review_key(&PanelFile {
        on: None,
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    });
    let remote_key = doc_review_key(&PanelFile {
        on: Some(remote_machine),
        path: "/work/site/index.html".into(),
        ..PanelFile::default()
    });
    let rect = PageRect::from_array([0.0, 0.0, 100.0, 30.0]);
    let zero = PagePoint::new(0.0, 0.0);
    let size = PagePoint::new(800.0, 600.0);
    let add_pic = |store: &mut vibest_client::store::Store, key: &str, id: u64, note: &str, bytes: &[u8]| {
        let mut c = Comment::on_page("index.html".into(), id, [10.0, 10.0]);
        c.text = note.into();
        store.write_comment(key, c);
        let pic = store
            .set_page_picture(key, id, rect, zero, size, false, Arc::from(bytes))
            .unwrap();
        store.keep_writing_comment(key);
        pic
    };
    let local_pic = add_pic(&mut store, &local_key, 1, "Local note", b"png-local");
    let remote_pic = add_pic(&mut store, &remote_key, 2, "Remote note", b"png-remote");

    let mut keeper = Keeper::new(state_file.clone(), false, &Saved::new());
    keeper.write(&store, &place);
    assert!(pics_dir.join(&local_pic).exists() && pics_dir.join(&remote_pic).exists());

    // Archiving local `/work` deletes only local `/work/site/index.html`, leaving the remote machine's file.
    store.project_archived(&local_project);
    keeper.write(&store, &place);
    assert!(store.review(&local_key).is_none() && !pics_dir.join(&local_pic).exists());
    assert!(store.review(&remote_key).is_some() && pics_dir.join(&remote_pic).exists());

    std::fs::remove_dir_all(dir).ok();
}
