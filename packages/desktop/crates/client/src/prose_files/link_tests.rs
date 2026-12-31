#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "unit tests assert link-file probe and cache invariants directly"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use vibest_state::markdown_files::{LinkFileState, Machine, Scope};

use super::ProseFiles;
use super::tests::{settle, split_args, work};
use crate::exec::{Exec, Output};
use crate::fake::FakeVibestd;

#[tokio::test]
async fn link_files_distinguish_file_folder_missing_and_keep_failed_probe_unknown() {
    let vibestd = FakeVibestd::default();
    let exec = Exec::fake(|command| {
        assert_eq!(command.argv[3], "exists");
        let (_, candidates) = split_args(&command.argv);
        let out: String = candidates
            .iter()
            .map(|p| match p.as_str() {
                "/work/notes.md" => "1\n",
                "/work/src" => "d\n",
                _ => "0\n",
            })
            .collect();
        Output {
            code: Some(0),
            stdout: out.into_bytes(),
            ..Output::default()
        }
    });
    let (work, woken) = work();
    let client = vibestd.client();
    let mut files = ProseFiles::default();
    let scope = Scope {
        machine: Machine::Local,
        base: Some("/work".into()),
        roots: vec!["/work".into()],
        ..Scope::default()
    };
    let links = vec!["notes.md".into(), "src".into(), "old-notes.md".into()];
    assert!(
        files
            .lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &links)
            .is_empty()
    );
    settle(&mut files, &woken).await;
    let found = files.lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &links);
    assert_eq!(found.get("notes.md"), Some(&LinkFileState::File));
    assert_eq!(found.get("src"), Some(&LinkFileState::Folder));
    assert_eq!(found.get("old-notes.md"), Some(&LinkFileState::Missing));
    assert_eq!(
        files.cached_link_file_state(&scope, "old-notes.md"),
        LinkFileState::Missing
    );
    // Bare/code path lookup shares the same cache and accepts only regular files (not folders).
    let code = files.lookup_code_paths_with(&client, &exec, &work, &scope, "doc#1", &links);
    assert!(code.contains("notes.md") && !code.contains("src") && !code.contains("old-notes.md"));

    let failing = Exec::fake(|_| Output {
        code: Some(1),
        ..Output::default()
    });
    let mut files_err = ProseFiles::default();
    files_err.lookup_link_files_with(&client, &failing, &work, &scope, "doc#1", &["notes.md".into()]);
    settle(&mut files_err, &woken).await;
    assert_eq!(
        files_err.cached_link_file_state(&scope, "notes.md"),
        LinkFileState::Unknown
    );
}

#[tokio::test]
async fn heading_fragment_links_probe_the_file_path_not_the_fragment() {
    let vibestd = FakeVibestd::default();
    let exec = Exec::fake(|command| {
        let (_, candidates) = split_args(&command.argv);
        assert_eq!(candidates, ["/work/README.md"]);
        Output {
            code: Some(0),
            stdout: b"1\n".to_vec(),
            ..Output::default()
        }
    });
    let (work, woken) = work();
    let client = vibestd.client();
    let mut files = ProseFiles::default();
    let scope = Scope {
        machine: Machine::Local,
        base: Some("/work".into()),
        roots: vec!["/work".into()],
        ..Scope::default()
    };
    let links = vec!["README.md#setup".into()];
    files.lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &links);
    settle(&mut files, &woken).await;
    let found = files.lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &links);
    assert_eq!(found.get("README.md#setup"), Some(&LinkFileState::File));
    assert_eq!(
        files.cached_link_file_state(&scope, "README.md#setup"),
        LinkFileState::File
    );
}

#[tokio::test]
async fn missing_file_is_rechecked_on_new_document_or_project_change_without_reprobing_same_revision() {
    let vibestd = FakeVibestd::default();
    let exists_now = Arc::new(AtomicBool::new(false));
    let calls = Arc::new(AtomicUsize::new(0));
    let ex = exists_now.clone();
    let cnt = calls.clone();
    let exec = Exec::fake(move |_| {
        cnt.fetch_add(1, Ordering::SeqCst);
        let out = if ex.load(Ordering::SeqCst) { "1\n" } else { "0\n" };
        Output {
            code: Some(0),
            stdout: out.as_bytes().to_vec(),
            ..Output::default()
        }
    });
    let (work, woken) = work();
    let client = vibestd.client();
    let mut files = ProseFiles::default();
    let scope = Scope {
        machine: Machine::Local,
        base: Some("/work".into()),
        roots: vec!["/work".into()],
        ..Scope::default()
    };
    let links = vec!["draft.md".into()];

    // Reply 1: file does not exist yet; cached for reply 1 without re-probing on redraw.
    files.lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-1", &links);
    settle(&mut files, &woken).await;
    assert_eq!(
        files
            .lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-1", &links)
            .get("draft.md"),
        Some(&LinkFileState::Missing)
    );
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    // Reply 2 while still missing: probes once, then both reply 1 and reply 2 stay cached without looping.
    files.lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-2", &links);
    settle(&mut files, &woken).await;
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        files
            .lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-1", &links)
            .get("draft.md"),
        Some(&LinkFileState::Missing)
    );
    assert_eq!(
        files
            .lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-2", &links)
            .get("draft.md"),
        Some(&LinkFileState::Missing)
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);

    // Agent writes draft.md, then links it in reply 3 -> new revision probes again and sees it exists.
    exists_now.store(true, Ordering::SeqCst);
    files.lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-3", &links);
    settle(&mut files, &woken).await;
    assert_eq!(calls.load(Ordering::SeqCst), 3);
    assert_eq!(
        files
            .lookup_link_files_with(&client, &exec, &work, &scope, "ses:reply-3", &links)
            .get("draft.md"),
        Some(&LinkFileState::File)
    );

    // Separate missing file forgotten when the project's files change on disk: even the same revision re-probes.
    exists_now.store(false, Ordering::SeqCst);
    let second = vec!["later.md".into()];
    files.lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &second);
    settle(&mut files, &woken).await;
    assert_eq!(files.cached_link_file_state(&scope, "later.md"), LinkFileState::Missing);

    exists_now.store(true, Ordering::SeqCst);
    files.forget_missing_in(&Machine::Local, "/other");
    assert_eq!(files.cached_link_file_state(&scope, "later.md"), LinkFileState::Missing);

    files.forget_missing_in(&Machine::Local, "/work");
    assert_eq!(files.cached_link_file_state(&scope, "later.md"), LinkFileState::Unknown);
    files.lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &second);
    settle(&mut files, &woken).await;
    assert_eq!(
        files
            .lookup_link_files_with(&client, &exec, &work, &scope, "doc#1", &second)
            .get("later.md"),
        Some(&LinkFileState::File)
    );
}
