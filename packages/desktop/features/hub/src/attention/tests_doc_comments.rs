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
async fn form_less_question_with_agent_link_draws_link_without_thumbnail() {
    let known_id = "att_000000000002FixtureFixture";
    let unknown_id = "att_000000000003FixtureFixture";
    let known_session = "ses_000000000021FixtureFixture";
    let unknown_session = "ses_999999999999FixtureFixture";
    let known_item = json!({
        "attentionId": known_id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": null, "issueId": null,
        "summary": format!("Ask [Finisher]({known_session})"),
        "ui": null, "createdAt": 20, "updatedAt": 20, "resolvedAt": null,
    });
    let unknown_item = json!({
        "attentionId": unknown_id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": null, "issueId": null,
        "summary": format!("Ask [Ghost]({unknown_session})"),
        "ui": null, "createdAt": 10, "updatedAt": 10, "resolvedAt": null,
    });
    let vibestd = focus();
    let (store, woken) = super::tests::asking(&vibestd, &json!([known_item, unknown_item])).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    step_frames(&mut rt, 2);

    assert!(has_el(&rt, &format!("attention-summary-{known_id}")));
    assert!(has_el(&rt, known_session));
    assert!(!has_el(&rt, "attention-switch"));

    tap(&mut rt, &format!("ask-{unknown_id}"));
    step_frames(&mut rt, 2);
    assert!(!has_el(&rt, &format!("attention-summary-{unknown_id}")));
    assert!(!has_el(&rt, unknown_session));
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
