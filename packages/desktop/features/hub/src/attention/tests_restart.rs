//! Restart persistence tests for Attention comments: saving text-only under `"pageReviews"`, settling half-written
//! comments on restore, keeping `FileProject` when reopening a page from a comment, sending once with the answer, and
//! dropping gone questions only after their computer answers with its list.

#![allow(
    clippy::disallowed_methods,
    reason = "tests build fixture runtimes and temp state files"
)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use rune::Key;
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::{FakeVibestd, page as fake_page};
use vibest_client::live::Live;
use vibest_client::page_files;
use vibest_client::saved::{self, Keeper};
use vibest_client::store::{STORE, attention_review_key};
use vibest_client::work::Work;
use vibest_state::comments::{Comment, PageDrawing, PageRect, PageShape};
use vibest_state::panel_tabs::{FileProject, PanelFile};

use super::tests::{
    HERE, RESOLVE, ask, asking, asking_with_form, focus, make_runtime, page_test_view, press_key, step_frames, tap,
    until,
};
use super::tests_comments::{make_page_comment, wire_stub};
use super::*;

fn temp_attention_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "vibest-att-restart-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn default_window_place() -> saved::Place {
    saved::Place {
        x: 0.,
        y: 0.,
        width: saved::FIRST.0,
        height: saved::FIRST.1,
        full_screen: false,
        display: None,
    }
}

fn restored_store(vibestd: &FakeVibestd, exec: Exec, state_file: &Path) -> (Store, Arc<Notify>) {
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    let work = Work::new(Handle::current(), Arc::new(move || wake.notify_one()));
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    tokio::spawn(live.run());
    let mut store = Store::new(snapshots, vibestd.client(), Cores::new(|_| None), exec, work);
    store.set_pictures_dir(Some(saved::pictures_dir(state_file)));
    store.restore(saved::read(state_file));
    (store, woken)
}

async fn restart_attention_store(
    vibestd: &FakeVibestd,
    asks: &Value,
    form: Option<Value>,
    exec: Exec,
    state_file: &Path,
) -> (Store, Arc<Notify>) {
    if let Some(form) = form {
        for item in asks.as_array().unwrap() {
            let id = item["attentionId"].as_str().unwrap();
            vibestd.data().answers.insert(
                format!("GET /api/experimental/attention/{id}/ui"),
                json!({ "type": "a2ui", "messages": [form] }),
            );
        }
    }
    vibestd
        .data()
        .answers
        .insert(format!("GET /api/attention {HERE}"), fake_page(asks));
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    restored_store(vibestd, exec, state_file)
}

#[tokio::test]
async fn attention_comments_outlive_restart_reopen_with_project_and_send_once() {
    let dir = temp_attention_dir("restart-all");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_window_place();

    let id = "att_000000000003FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let project = FileProject {
        directory: "/home/project".into(),
        label: "cards".into(),
    };
    let html_file = PanelFile {
        path: "/home/project/artifacts/v1/index.html".into(),
        project: Some(project.clone()),
        ..PanelFile::default()
    };
    let md_file = PanelFile {
        path: "/home/project/artifacts/plan.md".into(),
        project: Some(project.clone()),
        ..PanelFile::default()
    };
    let html = "<!doctype html>\n<html>\n<body>\n<h1 id=\"hero\">Draft</h1>\n</body>\n</html>\n";
    let md_body = "# Plan\n\nShip stage one first.\n";
    let raw_md = format!("---\ntitle: Plan\n---\n\n{md_body}");
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": {}, "components": [
        { "id": "root", "component": "Column", "children": ["text", "build"] },
        { "id": "text", "component": "Text",
          "text": "Review [first screen](artifacts/v1/index.html) and [plan](artifacts/plan.md)." },
        { "id": "build", "component": "Button", "child": "label",
          "action": { "event": { "name": "reply", "userMessage": "Build the screens." } } },
        { "id": "label", "component": "Text", "text": "Build it" }
    ] } });

    // First run: one kept drawn page comment plus one half-written Markdown comment still in `review.writing`.
    let vibestd1 = focus();
    let (mut before, _) =
        asking_with_form(&vibestd1, &json!([ask(id, 20)]), form.clone(), Exec::played(&json!([]))).await;
    let rk_html = attention_review_key(&key, &html_file);
    let rk_md = attention_review_key(&key, &md_file);

    let mut page_comment = make_page_comment("index.html", 1, "Heading", "h1", "#hero", "Draft", "Tighter heading");
    let page = page_comment.page_mut().unwrap();
    page.shape = PageShape::Box;
    page.drawing = Some(PageDrawing::Box {
        rect: PageRect::from_array([0.0, 0.0, 200.0, 48.0]),
    });
    before.write_comment(&rk_html, page_comment);
    before.note_comment_project(&rk_html, html_file.project.clone());
    before.keep_writing_comment(&rk_html);

    let start = md_body.find("Ship stage one first.").unwrap();
    let end = start + "Ship stage one first.".len();
    let passage = Comment::on_passage("plan.md".into(), "Ship stage one first.".into(), start..end, md_body).unwrap();
    before.write_comment(&rk_md, passage);
    before.note_comment_project(&rk_md, md_file.project.clone());
    before.keep_comment_words(&rk_md, "Half-written plan note.");

    let mut keeper1 = Keeper::new(state_file.clone(), false, &saved::Saved::new());
    keeper1.write(&before, &place);
    let saved_on_disk = saved::read(&state_file);
    assert!(!saved_on_disk.contains_key("reviews"));
    let page_reviews = saved_on_disk
        .get("pageReviews")
        .and_then(Value::as_object)
        .expect("Attention comments live under \"pageReviews\"");
    assert!(page_reviews.contains_key(&rk_html) && page_reviews.contains_key(&rk_md));
    assert!(!pics_dir.exists(), "Attention comments take no pictures");

    // Second run (restart): half-written comment is kept once, nothing auto-sends, card shows "2 comments".
    let vibestd2 = focus();
    let exec2 = Exec::played(&json!([
        { "words": ["files", "/home/project/artifacts/v1/index.html"], "stdout": html },
        { "words": ["files", "/home/project/artifacts/plan.md"], "stdout": raw_md }
    ]));
    let (mut after, woken) =
        restart_attention_store(&vibestd2, &json!([ask(id, 20)]), Some(form), exec2, &state_file).await;
    assert!(after.review(&rk_md).unwrap().writing.is_none());
    assert_eq!(after.attention_comment_count(&key), 2);

    until(&woken, || {
        if after.has_news() {
            after.poll();
        }
        !after.open_asks().is_empty()
    })
    .await;
    after.open(Page::Attention);

    let mut rt = make_runtime(after, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    assert!(vibestd2.asked(RESOLVE).is_empty());
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("attention-card-comments") && el.label.as_deref() == Some("2 comments"))
    );

    // Reopening the page from the restored comment keeps its `FileProject` so `../style.css` resolves under artifacts/.
    tap(&mut rt, "attention-card-comments");
    step_frames(&mut rt, 2);
    tap(&mut rt, "attention-comment-open-2");
    step_frames(&mut rt, 2);
    let reopened = stub
        .lock()
        .unwrap()
        .synced_file()
        .cloned()
        .expect("clicking restored comment reopens its file");
    assert_eq!(reopened.path, "/home/project/artifacts/v1/index.html");
    assert_eq!(reopened.project, Some(project));
    assert_eq!(
        page_files::folder_of(&reopened),
        ("/home/project/artifacts/", "v1/index.html")
    );

    // Close the opened page and answer: both comments go once with the same labels as without a restart.
    press_key(&mut rt, Key::Escape);
    step_frames(&mut rt, 2);
    tap(&mut rt, &format!("att-{id}-build"));
    until(&woken, || {
        step_frames(&mut rt, 1);
        !vibestd2.asked(RESOLVE).is_empty() && rt.state[&STORE].attention_comment_count(&key) == 0
    })
    .await;
    let sent: Vec<_> = vibestd2.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
    assert_eq!(
        sent,
        [Some(json!({
            "attentionId": id,
            "message": "Build the screens.\n\n\
                index.html, line 4, box around #hero:\n\
                > Draft\n\
                Tighter heading\n\n\
                plan.md:\n\
                > Ship stage one first.\n\
                Half-written plan note."
        }))]
    );

    let mut keeper2 = Keeper::new(state_file.clone(), false, &saved::read(&state_file));
    keeper2.write(&rt.state[&STORE], &place);
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn restored_attention_comment_stays_offline_and_drops_once_computer_answers() {
    let dir = temp_attention_dir("offline-and-closed");
    let state_file = dir.join("state.json");
    let place = default_window_place();

    let closed_id = "att_000000000003FixtureFixture";
    let open_id = "att_000000000002FixtureFixture";
    let k_closed = (HERE.to_owned(), closed_id.to_owned());
    let k_open = (HERE.to_owned(), open_id.to_owned());
    let file = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };

    let vibestd1 = focus();
    let (mut before, _) = asking(&vibestd1, &json!([ask(closed_id, 20), ask(open_id, 10)])).await;
    let rk_closed = attention_review_key(&k_closed, &file);
    let rk_open = attention_review_key(&k_open, &file);
    before.write_comment(
        &rk_closed,
        make_page_comment("v1.html", 1, "Heading", "h1", "#hero", "Draft", "Already answered"),
    );
    before.keep_writing_comment(&rk_closed);
    before.write_comment(
        &rk_open,
        make_page_comment("v1.html", 2, "Heading", "h1", "#hero", "Draft", "Still waiting"),
    );
    before.keep_writing_comment(&rk_open);

    let mut keeper1 = Keeper::new(state_file.clone(), false, &saved::Saved::new());
    keeper1.write(&before, &place);

    // Offline start (no vibestd connection): restored comments stay untouched.
    let offline_vibestd = FakeVibestd::default();
    let (mut offline, offline_woken) = restored_store(&offline_vibestd, Exec::played(&json!([])), &state_file);
    until(&offline_woken, || {
        if offline.has_news() {
            offline.poll();
        }
        offline.snapshot().problem.is_some()
    })
    .await;
    assert_eq!(offline.attention_comment_count(&k_closed), 1);
    assert_eq!(offline.attention_comment_count(&k_open), 1);

    // Once that computer answers with its list containing only `open_id`, `closed_id` is dropped while `open_id` stays.
    let vibestd2 = focus();
    let (mut after, woken) = restart_attention_store(
        &vibestd2,
        &json!([ask(open_id, 10)]),
        None,
        Exec::played(&json!([])),
        &state_file,
    )
    .await;
    until(&woken, || {
        if after.has_news() {
            after.poll();
        }
        !after.open_asks().is_empty() && after.attention_comment_count(&k_closed) == 0
    })
    .await;
    assert_eq!(after.attention_comment_count(&k_closed), 0);
    assert_eq!(after.attention_comment_count(&k_open), 1);

    // Dismissing the remaining question clears `pageReviews` completely.
    let mut keeper2 = Keeper::new(state_file.clone(), false, &saved::read(&state_file));
    after.clear_attention_comments(&k_open);
    keeper2.write(&after, &place);
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}
