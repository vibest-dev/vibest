//! Tests for Attention Markdown/code comments, exact-file reopening, relative-path answer disambiguation, in-page
//! thumbnail tracking, low-window comment list flipping, and agent-line issue thumbnails.

#![allow(clippy::disallowed_methods, reason = "tests build fixture runtimes")]

use rune::Key;
use serde_json::json;
use vibest_client::exec::Exec;
use vibest_client::prose_files::FoundFile;
use vibest_client::store::{STORE, attention_review_key};
use vibest_state::comments::Comment;
use vibest_state::panel_tabs::PanelFile;

use super::state::{FileLookup, Place};
use super::tests::{
    HERE, RESOLVE, ask, asking_with_form, focus, has_el, make_runtime, page_test_view, press_key, step_frames, tap,
    until,
};
use super::tests_comments::{make_page_comment, wire_stub};
use super::*;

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
    let stub = wire_stub(&mut rt.state);
    stub.lock()
        .unwrap()
        .loaded
        .insert(key_html.clone(), (html.into(), None));
    comments::record_navigated_page(&mut rt.state, &key, &html_file);
    comments::record_navigated_page(&mut rt.state, &key, &md_file);
    comments::record_navigated_page(&mut rt.state, &key, &code_file);

    let listed = comments::items(&rt.state, &key);
    assert_eq!(listed.len(), 3);
    assert_eq!(listed[0].subtitle, "v1.html · Heading “Draft”");
    assert_eq!(listed[1].subtitle, "plan.md · “Ship stage one first.”");
    assert_eq!(listed[2].subtitle, "app.rs · lines 2-3");

    let collected = comments::collect_for_answer(&mut rt.state, &key);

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
        s.synced = Some(vibest_client::store::StandaloneTarget::File {
            ask: key.clone(),
            file: file_c.clone(),
            mark: None,
        });
        s.navigated = Some(vibest_client::store::StandaloneNavigated::File {
            ask: key.clone(),
            file: file_c,
        });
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

#[tokio::test]
async fn same_name_subpage_reopens_exact_file_disambiguates_answer_and_issue_button_keeps_thumbs() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let mut item = ask(id, 10);
    item["issueId"] = json!("iss_000000000004FixtureFixture");
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["body", "send"] },
            { "id": "body", "component": "Text",
              "text": "See [I-4](I-4), [plan](plan.md), [demo](artifacts/demo/index.html), [client](client/index.ts), and [server](server/index.ts)." },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Checked." } } },
            { "id": "label", "component": "Text", "text": "Send" }
        ] } });
    let client_src = "export const port = 3000;\n";
    let demo_plan_src = "# Demo\n\nOnly inside demo.\n";
    let exec = Exec::played(&json!([
        { "words": ["files", "/home/project/artifacts/demo/plan.md"], "stdout": demo_plan_src },
        { "words": ["files", "/home/project/client/index.ts"], "stdout": client_src }
    ]));
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([item]), form, exec).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    // Agent-line issue button keeps thumbnails and Left/Right when the question links that issue.
    tap(&mut rt, "attention-issue-link");
    step_frames(&mut rt, 2);
    assert!(has_el(&rt, "attention-switch"));
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .and_then(|o| o.among_link.as_ref())
            .and_then(|l| l.number),
        Some(4)
    );
    press_key(&mut rt, Key::Right);
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .and_then(|o| o.among_link.as_ref())
            .map(|l| l.target.as_str()),
        Some("plan.md")
    );
    press_key(&mut rt, Key::Escape);

    // Open artifacts/demo/index.html, follow in-page link to artifacts/demo/plan.md (same basename as plan.md!).
    let demo_index = PanelFile {
        path: "/home/project/artifacts/demo/index.html".into(),
        ..PanelFile::default()
    };
    let demo_plan = PanelFile {
        path: "/home/project/artifacts/demo/plan.md".into(),
        ..PanelFile::default()
    };
    let client_ts = PanelFile {
        path: "/home/project/client/index.ts".into(),
        ..PanelFile::default()
    };
    tap(&mut rt, "artifacts/demo/index.html");
    rt.state[&ATTENTION].file_lookup = Some(FileLookup {
        key: (key.clone(), "artifacts/demo/index.html".into()),
        job: None,
        result: Some(FoundFile::Ready(demo_index, None)),
    });
    step_frames(&mut rt, 2);
    {
        let mut s = stub.lock().unwrap();
        s.synced = Some(vibest_client::store::StandaloneTarget::File {
            ask: key.clone(),
            file: demo_plan.clone(),
            mark: None,
        });
        s.navigated = Some(vibest_client::store::StandaloneNavigated::File {
            ask: key.clone(),
            file: demo_plan.clone(),
        });
    }
    step_frames(&mut rt, 2);
    // Must NOT suffix-match plan.md: thumbnail stays on artifacts/demo/index.html.
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .and_then(|o| o.among_link.as_ref())
            .map(|l| l.target.as_str()),
        Some("artifacts/demo/index.html")
    );

    // Keep comments on artifacts/demo/plan.md and client/index.ts (without commenting on server/index.ts or plan.md).
    let key_demo = attention_review_key(&key, &demo_plan);
    let mut passage = Comment::on_passage("plan.md".into(), "Only inside demo.".into(), 8..25, demo_plan_src).unwrap();
    passage.text = "Demo note.".into();
    rt.state[&STORE].write_comment(&key_demo, passage);
    let c_demo = rt.state[&STORE].keep_writing_comment(&key_demo).unwrap();

    let key_client = attention_review_key(&key, &client_ts);
    let mut line = Comment::on_text_lines("index.ts".into(), 1..=1, client_src).unwrap();
    line.text = "Use env port.".into();
    rt.state[&STORE].write_comment(&key_client, line);
    rt.state[&STORE].keep_writing_comment(&key_client);
    comments::record_navigated_page(&mut rt.state, &key, &client_ts);

    // Close stage, reopen comment #1 -> must open exact /home/project/artifacts/demo/plan.md, never plan.md.
    press_key(&mut rt, Key::Escape);
    tap(&mut rt, "attention-card-comments");
    tap(&mut rt, "attention-comment-open-1");
    step_frames(&mut rt, 2);
    assert_eq!(stub.lock().unwrap().synced_file(), Some(&demo_plan));
    assert!(stub.lock().unwrap().revealed.contains(&(key_demo, c_demo)));

    // Sending answer names both files by relative path because plan.md and server/index.ts share those basenames.
    let collected = comments::collect_for_answer(&mut rt.state, &key);
    let mut shown = Attention::default();
    shown.send(
        &rt.state[&STORE],
        &key,
        "prj_00000000000cFixtureFixture",
        Some("Checked.".into()),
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
            "message": "Checked.\n\n\
                artifacts/demo/plan.md:\n\
                > Only inside demo.\n\
                Demo note.\n\n\
                client/index.ts, line 1:\n\
                > export const port = 3000;\n\
                Use env port."
        }))]
    );
}

#[tokio::test]
async fn no_agent_item_hides_open_session_and_omits_plain_repeated_summary() {
    let plain_id = "att_000000000002FixtureFixture";
    let linked_id = "att_000000000003FixtureFixture";
    let multi_id = "att_000000000004FixtureFixture";
    let plain_item = json!({
        "attentionId": plain_id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": null, "issueId": null, "summary": "Approve the release?",
        "ui": null, "createdAt": 30, "updatedAt": 30, "resolvedAt": null,
    });
    let linked_item = json!({
        "attentionId": linked_id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": null, "issueId": null, "summary": "Check [plan](plan.md) first?",
        "ui": null, "createdAt": 20, "updatedAt": 20, "resolvedAt": null,
    });
    let multi_item = json!({
        "attentionId": multi_id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": null, "issueId": null, "summary": "Approve the release?\nIncludes desktop fixes.",
        "ui": null, "createdAt": 10, "updatedAt": 10, "resolvedAt": null,
    });
    let vibestd = focus();
    let (store, woken) = super::tests::asking(&vibestd, &json!([plain_item, linked_item, multi_item])).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    step_frames(&mut rt, 2);

    // One-line plain summary with no session: no Open session button, no repeated summary text.
    assert!(!has_el(&rt, &format!("attention-open-{plain_id}")));
    assert!(!has_el(&rt, &format!("attention-summary-{plain_id}")));

    // Summary with a link still renders the body Markdown (and still no Open session button).
    tap(&mut rt, &format!("ask-{linked_id}"));
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, &format!("attention-open-{linked_id}")));
    assert!(has_el(&rt, &format!("attention-summary-{linked_id}")));

    // Multi-line summary still renders the body Markdown (and still no Open session button).
    tap(&mut rt, &format!("ask-{multi_id}"));
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, &format!("attention-open-{multi_id}")));
    assert!(has_el(&rt, &format!("attention-summary-{multi_id}")));
}

#[tokio::test]
async fn colon_line_links_disambiguate_answer_and_repo_worktree_labels_stay_distinct() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["body", "send"] },
            { "id": "body", "component": "Text",
              "text": "Compare [client](client/index.ts:8) and [server](server/index.ts:8)." },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Checked." } } },
            { "id": "label", "component": "Text", "text": "Send" }
        ] } });
    let src = "export const port = 3000;\n";
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let _stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    // Comment only on client/index.ts while the question links client/index.ts:8 and server/index.ts:8.
    let client_file = PanelFile {
        path: "/home/project/client/index.ts".into(),
        ..PanelFile::default()
    };
    let client_link = vibest_state::attention_links::attention_link("client/index.ts:8").unwrap();
    comments::record_opened_page(&mut rt.state, &key, &client_file, &client_link);
    let key_client = attention_review_key(&key, &client_file);
    let mut line = Comment::on_text_lines("index.ts".into(), 1..=1, src).unwrap();
    line.text = "Use env port.".into();
    rt.state[&STORE].write_comment(&key_client, line);
    rt.state[&STORE].keep_writing_comment(&key_client);

    // Also comment on the same relative path in two different roots (repository + worktree):
    // their already-distinct labels must never be collapsed to the same relative path.
    let repo_app = PanelFile {
        path: "/home/project/src/app.rs".into(),
        ..PanelFile::default()
    };
    let wt_app = PanelFile {
        path: "/work/src/app.rs".into(),
        ..PanelFile::default()
    };
    for (file, note) in [(&repo_app, "In repo"), (&wt_app, "In worktree")] {
        comments::record_navigated_page(&mut rt.state, &key, file);
        let rkey = attention_review_key(&key, file);
        let mut c = Comment::on_text_lines("app.rs".into(), 1..=1, src).unwrap();
        c.text = note.into();
        rt.state[&STORE].write_comment(&rkey, c);
        rt.state[&STORE].keep_writing_comment(&rkey);
    }

    let collected = comments::collect_for_answer(&mut rt.state, &key);
    let labels: Vec<&str> = collected.iter().map(|page| page.label.as_str()).collect();
    assert_eq!(labels, ["client/index.ts", "project/src/app.rs", "work/src/app.rs"]);
}

fn temp_attention_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "vibest-att-comments-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn default_window_place() -> vibest_client::saved::Place {
    vibest_client::saved::Place {
        x: 0.,
        y: 0.,
        width: vibest_client::saved::FIRST.0,
        height: vibest_client::saved::FIRST.1,
        full_screen: false,
        display: None,
    }
}

async fn restart_attention_store(
    vibestd: &vibest_client::fake::FakeVibestd,
    asks: &serde_json::Value,
    form: Option<serde_json::Value>,
    exec: Exec,
    state_file: &std::path::Path,
) -> (Store, std::sync::Arc<tokio::sync::Notify>) {
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::runtime::Handle;
    use tokio::sync::Notify;
    use vibest_client::cores::Cores;
    use vibest_client::fake::page as fake_page;
    use vibest_client::live::Live;
    use vibest_client::saved;
    use vibest_client::work::Work;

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

#[tokio::test]
async fn attention_page_comment_outlives_restart_shows_count_and_sends_with_answer() {
    use vibest_client::saved::{self, Keeper};
    use vibest_state::comments::{PageDrawing, PageRect, PageShape};

    let dir = temp_attention_dir("restart-send");
    let state_file = dir.join("state.json");
    let pics_dir = saved::pictures_dir(&state_file);
    let place = default_window_place();

    let id = "att_000000000003FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let html_file = PanelFile {
        path: "/home/project/artifacts/v1.html".into(),
        ..PanelFile::default()
    };
    let html = "<!doctype html>\n<html>\n<body>\n<h1 id=\"hero\">Draft</h1>\n</body>\n</html>\n";
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": {}, "components": [
        { "id": "root", "component": "Column", "children": ["text", "build"] },
        { "id": "text", "component": "Text", "text": "Review [first screen](artifacts/v1.html)." },
        { "id": "build", "component": "Button", "child": "label",
          "action": { "event": { "name": "reply", "userMessage": "Build the screens." } } },
        { "id": "label", "component": "Text", "text": "Build it" }
    ] } });

    // First run: write a drawn page comment inside the Attention question and save `state.json`.
    let vibestd1 = focus();
    let (mut before, _) =
        asking_with_form(&vibestd1, &json!([ask(id, 20)]), form.clone(), Exec::played(&json!([]))).await;
    let review_key = attention_review_key(&key, &html_file);
    let mut comment = make_page_comment("v1.html", 1, "Heading", "h1", "#hero", "Draft", "Tighter heading");
    let page = comment.page_mut().unwrap();
    page.shape = PageShape::Box;
    page.drawing = Some(PageDrawing::Box {
        rect: PageRect::from_array([0.0, 0.0, 200.0, 48.0]),
    });
    before.write_comment(&review_key, comment);
    before.keep_writing_comment(&review_key);

    let mut keeper1 = Keeper::new(state_file.clone(), false, &saved::Saved::new());
    keeper1.write(&before, &place);
    let saved_on_disk = saved::read(&state_file);
    assert!(saved_on_disk.contains_key("pageReviews"));
    assert!(!saved_on_disk.contains_key("reviews"));
    assert!(!pics_dir.exists(), "Attention comments take no pictures");

    // Second run (restart): restore from `state.json` before Attention finishes loading.
    let vibestd2 = focus();
    let exec2 = Exec::played(&json!([
        { "words": ["files", "/home/project/artifacts/v1.html"], "stdout": html }
    ]));
    let (mut after, woken) =
        restart_attention_store(&vibestd2, &json!([ask(id, 20)]), Some(form), exec2, &state_file).await;
    until(&woken, || {
        if after.has_news() {
            after.poll();
        }
        !after.open_asks().is_empty()
    })
    .await;
    after.open(Page::Attention);

    let mut rt = make_runtime(after, &woken, page_test_view, (1000.0, 700.0));
    let _stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    // Card shows "1 comment" right after restart without needing to reopen the page.
    assert!(
        rt.elements()
            .iter()
            .any(|el| el.key.as_deref() == Some("attention-card-comments") && el.label.as_deref() == Some("1 comment"))
    );

    // Answering sends the restored comment along below the button's message and clears it from `state.json`.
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
                v1.html, line 4, box around #hero:\n\
                > Draft\n\
                Tighter heading"
        }))]
    );

    let mut keeper2 = Keeper::new(state_file.clone(), false, &saved::read(&state_file));
    keeper2.write(&rt.state[&STORE], &place);
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test]
async fn restored_attention_comment_drops_when_question_closed_elsewhere_before_restart() {
    use vibest_client::saved::{self, Keeper};

    let dir = temp_attention_dir("closed-elsewhere");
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
    let (mut before, _) = super::tests::asking(&vibestd1, &json!([ask(closed_id, 20), ask(open_id, 10)])).await;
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

    // Restart with only `open_id` returned by `GET /api/attention` (`closed_id` was answered elsewhere).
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

    let mut keeper2 = Keeper::new(state_file.clone(), false, &saved::read(&state_file));
    keeper2.write(&after, &place);
    let kept_map = saved::read(&state_file)
        .get("pageReviews")
        .and_then(|v| v.as_object())
        .cloned()
        .expect("still-open question stays in pageReviews");
    assert!(!kept_map.contains_key(&rk_closed));
    assert!(kept_map.contains_key(&rk_open));

    // Dismissing the remaining question removes its comments from `state.json` too.
    after.clear_attention_comments(&k_open);
    keeper2.write(&after, &place);
    assert!(!saved::read(&state_file).contains_key("pageReviews"));

    std::fs::remove_dir_all(dir).ok();
}
