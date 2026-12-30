//! Live HTML page comments in ReviewStore: state.json exclusion for older clients, non-destructive anchor updates,
//! and sending comments with PNG attachments.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::json;
use vibest_client::exec::{Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::store::{Event, Page, doc_review_key};
use vibest_state::comments::{Comment, LineAnchor, PageElement, PagePoint, Passage, TextLines};
use vibest_state::composer::{Attached, Letter};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::comments::CommentBox;

use super::{fixture, store_running, until};

/// Mirrors an older client's `Review` schema without `Anchor::Page`.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
#[allow(dead_code)]
enum OlderAnchor {
    Lines(LineAnchor),
    TextLines(TextLines),
    Passage(Passage),
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct OlderComment {
    id: u64,
    #[serde(flatten)]
    anchor: OlderAnchor,
    text: String,
    sent: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
#[allow(dead_code)]
struct OlderReview {
    comments: Vec<OlderComment>,
    writing: Option<OlderComment>,
    #[serde(rename = "recipient")]
    agent: Option<RowId>,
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

    // When only page comments exist, `"reviews"` is omitted completely.
    store.remove_comment(&mixed_key, 1);
    store.remove_comment(&log_key, 1);
    assert!(!store.saved().contains_key("reviews"));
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
