#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "unit tests assert fixture and lookup invariants directly"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::markdown_files::{ImageFile, Machine, Scope, resolve_in};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FileProject, PanelFile};
use vibest_state::watch::{List, reading, why_unread};

use super::{ProseFiles, scope_document, scope_page_part};
use crate::cores::Cores;
use crate::exec::{Exec, Output};
use crate::fake::FakeVibestd;
use crate::files_page::FilesPage;
use crate::folder::Folder;
use crate::live::Live;
use crate::preview::Content;
use crate::pulls_page::Asked;
use crate::store::{Page, Store};
use crate::work::Work;

fn work() -> (Work, Arc<Notify>) {
    let woken = Arc::new(Notify::new());
    let wake = {
        let woken = woken.clone();
        Arc::new(move || woken.notify_one())
    };
    (Work::new(tokio::runtime::Handle::current(), wake), woken)
}

async fn settle(files: &mut ProseFiles, woken: &Notify) {
    while !files.ready() {
        if files.has_news() {
            files.poll();
        } else {
            woken.notified().await;
            files.poll();
        }
    }
}

fn split_args(argv: &[String]) -> (&[String], &[String]) {
    let rest = &argv[4..];
    let Some(sep) = rest.iter().position(|arg| arg == "--") else {
        panic!("missing -- separator");
    };
    (&rest[..sep], &rest[sep + 1..])
}

fn focus_fixture() -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/focus.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

async fn store_with(fixture: &Value) -> Store {
    store_with_exec(fixture, Exec::played(&json!([]))).await.0
}

async fn store_with_exec(fixture: &Value, exec: Exec) -> (Store, Arc<Notify>) {
    let vibestd = FakeVibestd::from_state_fixture(fixture);
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let (work, woken) = work();
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let news = live.news();
    tokio::spawn(live.run());
    let mut store = Store::new(snapshots, vibestd.client(), Cores::new(|_| None), exec, work);
    store.follow_news(news);
    let ready = async {
        loop {
            if store.has_news() {
                store.poll();
            }
            let state = &store.snapshot().state;
            let is_here = |on: &&str| state.local_environment_id.as_deref() == Some(*on);
            let mut unread = reading(state, &List::Earlier).filter(is_here);
            let has_read = unread.all(|on| why_unread(state, on, List::Sessions).is_some());
            if !store.groups().is_empty() && state.note.is_empty() && has_read {
                break;
            }
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), ready)
        .await
        .expect("store ready");
    (store, woken)
}

#[tokio::test]
async fn images_resolve_relative_to_document_and_project_folder() {
    let vibestd = FakeVibestd::from_state_fixture(&json!({
        "answers": {
            "GET /api/project/current": {
                "directory": "/home/me/.vibest/projects/prj_1",
                "preferences": "/home/me/.vibest/projects/prj_1/preferences.md",
                "notes": "/home/me/.vibest/projects/prj_1/notes.md",
                "memory": "/home/me/.vibest/projects/prj_1/memory",
                "artifacts": "/home/me/.vibest/projects/prj_1/artifacts"
            }
        }
    }));
    let exec = Exec::fake(|command| {
        assert_eq!(command.argv[3], "markdown-image");
        let (roots, candidates) = split_args(&command.argv);
        assert!(roots.iter().any(|r| r == "/work"));
        assert!(roots.iter().any(|r| r == "/home/me/.vibest/projects/prj_1"));
        for path in candidates {
            if matches!(
                path.as_str(),
                "/work/docs/chart.svg" | "/home/me/.vibest/projects/prj_1/artifacts/shot.png"
            ) {
                let mut out = path.as_bytes().to_vec();
                out.push(0);
                out.extend_from_slice(b"\x89PNG\0payload");
                return Output {
                    code: Some(0),
                    stdout: out,
                    ..Output::default()
                };
            }
        }
        Output {
            code: Some(3),
            ..Output::default()
        }
    });
    let (work, woken) = work();
    let client = vibestd.client();
    let mut files = ProseFiles::default();
    let scope = Scope {
        machine: Machine::Local,
        base: Some("/work/docs".into()),
        roots: vec!["/work".into()],
        vibest_project: Some(("env_1".into(), "prj_1".into(), "cards".into())),
        ..Scope::default()
    };

    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "chart.svg"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;

    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "chart.svg"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;

    let ImageFile::Ready { path, bytes, .. } =
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "chart.svg")
    else {
        panic!("expected ready chart.svg");
    };
    assert_eq!(path, "/work/docs/chart.svg");
    assert_eq!(&bytes[..], b"\x89PNG\0payload");

    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "artifacts/shot.png"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;

    let ImageFile::Ready { path, .. } =
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "artifacts/shot.png")
    else {
        panic!("expected ready project artifact");
    };
    assert_eq!(path, "/home/me/.vibest/projects/prj_1/artifacts/shot.png");

    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "missing.png"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "doc:1", "missing.png"),
        ImageFile::Missing
    ));
}

#[tokio::test]
async fn same_image_path_reads_fresh_bytes_on_next_revision() {
    let vibestd = FakeVibestd::default();
    let shot_calls = Arc::new(AtomicUsize::new(0));
    let later_calls = Arc::new(AtomicUsize::new(0));
    let shot_n = shot_calls.clone();
    let later_n = later_calls.clone();
    let exec = Exec::fake(move |command| {
        let (_, candidates) = split_args(&command.argv);
        if candidates.iter().any(|p| p == "/work/shot.png") {
            let n = shot_n.fetch_add(1, Ordering::SeqCst);
            let mut out = b"/work/shot.png\0".to_vec();
            out.extend_from_slice(if n == 0 { b"PNG_V1" } else { b"PNG_V2" });
            return Output {
                code: Some(0),
                stdout: out,
                ..Output::default()
            };
        }
        if candidates.iter().any(|p| p == "/work/later.png") {
            let n = later_n.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                return Output {
                    code: Some(3),
                    ..Output::default()
                };
            }
            let mut out = b"/work/later.png\0".to_vec();
            out.extend_from_slice(b"PNG_LATER");
            return Output {
                code: Some(0),
                stdout: out,
                ..Output::default()
            };
        }
        Output {
            code: Some(3),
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

    // First reply reads v1 and shares it across redraws of that reply.
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-1", "shot.png"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;
    let ImageFile::Ready { id: id1, bytes: b1, .. } =
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-1", "shot.png")
    else {
        panic!("expected reply 1 shot.png");
    };
    assert_eq!(&b1[..], b"PNG_V1");
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-1", "shot.png"),
        ImageFile::Ready { id, .. } if id == id1
    ));
    assert_eq!(shot_calls.load(Ordering::SeqCst), 1);

    // Next reply naming the same path reads fresh bytes (v2) with a new decode id.
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-2", "shot.png"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;
    let ImageFile::Ready { id: id2, bytes: b2, .. } =
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-2", "shot.png")
    else {
        panic!("expected reply 2 shot.png");
    };
    assert_eq!(&b2[..], b"PNG_V2");
    assert_ne!(id1, id2);
    assert_eq!(shot_calls.load(Ordering::SeqCst), 2);

    // A picture missing in reply 1 loads when written before reply 2.
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-1", "later.png"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-1", "later.png"),
        ImageFile::Missing
    ));
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-2", "later.png"),
        ImageFile::Loading
    ));
    settle(&mut files, &woken).await;
    let ImageFile::Ready { bytes: later_bytes, .. } =
        files.lookup_image_with(&client, &exec, &work, &scope, "ses_1:reply-2", "later.png")
    else {
        panic!("expected reply 2 later.png");
    };
    assert_eq!(&later_bytes[..], b"PNG_LATER");
}

#[tokio::test]
async fn code_paths_are_checked_in_one_batch() {
    let vibestd = FakeVibestd::default();
    let exec = Exec::fake(|command| {
        assert_eq!(command.argv[3], "exists");
        let (roots, candidates) = split_args(&command.argv);
        assert_eq!(roots, ["/work"]);
        let mut out = String::new();
        for path in candidates {
            out.push_str(if path == "/work/src/main.rs" { "1\n" } else { "0\n" });
        }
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
    let candidates = vec!["src/main.rs:12".into(), "src/nope.rs".into()];
    assert!(
        files
            .lookup_code_paths_with(&client, &exec, &work, &scope, &candidates)
            .is_empty()
    );
    settle(&mut files, &woken).await;
    let found = files.lookup_code_paths_with(&client, &exec, &work, &scope, &candidates);
    assert!(found.contains("src/main.rs:12"));
    assert!(!found.contains("src/nope.rs"));
}

#[tokio::test]
async fn unavailable_machine_and_escaping_paths_run_no_commands() {
    let vibestd = FakeVibestd::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    let exec = Exec::fake(move |_| {
        count.fetch_add(1, Ordering::SeqCst);
        Output::default()
    });
    let (work, _woken) = work();
    let client = vibestd.client();
    let files = ProseFiles::default();

    let away = Scope {
        machine: Machine::Unavailable,
        base: Some("/work".into()),
        roots: vec!["/work".into()],
        ..Scope::default()
    };
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &away, "doc:1", "chart.svg"),
        ImageFile::Missing
    ));
    assert!(
        files
            .lookup_code_paths_with(&client, &exec, &work, &away, &["src/main.rs".into()])
            .is_empty()
    );
    assert!(files.picture_file(&away, "/work/chart.svg").is_none());

    let local = Scope {
        machine: Machine::Local,
        base: Some("/work".into()),
        roots: vec!["/work".into()],
        ..Scope::default()
    };
    assert!(matches!(
        files.lookup_image_with(&client, &exec, &work, &local, "doc:1", "../secret.png"),
        ImageFile::Outside
    ));
    assert!(
        files
            .lookup_code_paths_with(
                &client,
                &exec,
                &work,
                &local,
                &["/etc/passwd".into(), "~/secret.rs".into(), "../outside.rs".into()],
            )
            .is_empty()
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn kept_file_scope_ignores_terminal_home_and_sibling_checkouts() {
    let mut focus = focus_fixture();
    let sessions = focus["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    for session in sessions.iter_mut() {
        if session["projectId"] == "prj_00000000000bFixtureFixture" {
            if session["title"] == "Helper D" {
                session["directory"] = json!("/work/trees/beta");
            } else {
                session["directory"] = json!("/work/trees/alpha");
            }
        }
    }
    let mut store = store_with(&focus).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));

    let kept = PanelFile {
        path: "/work/trees/alpha/docs/README.md".into(),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(kept.clone()), true);

    // Move a terminal of the same project to the home folder and focus it so work_place().wanted is /home/me.
    store.play_terminals(&json!([
        {
            "address": "t90",
            "state": "live",
            "created_ms": 1,
            "cwd": "/home/me",
            "title": "shell",
            "pid": 101,
            "labels": {
                "vibest.runtime": "hc",
                "vibest.project": "prj_00000000000bFixtureFixture"
            }
        }
    ]));
    store.poll();
    store.focus_terminal(&RowId::terminal("00000000-0000-4000-8000-000000000001", "t90"));
    assert_eq!(store.work_place().unwrap().wanted, "/home/me");

    // Kept README resolves only in its own checkout (/work/trees/alpha) and project's own folders,
    // never in the focused terminal's /home/me or the sibling checkout /work/trees/beta.
    let scope = scope_document(&store, &kept);
    assert_eq!(scope.machine, Machine::Local);
    assert_eq!(scope.base.as_deref(), Some("/work/trees/alpha/docs"));
    assert_eq!(scope.roots, vec!["/work/trees/alpha", "/work/cards"]);
    assert!(scope.vibest_project.is_some());
    let roots = scope.root_refs();
    assert_eq!(
        resolve_in(scope.base.as_deref(), &roots, "../shot.png"),
        vec!["/work/trees/alpha/shot.png"]
    );
    assert!(resolve_in(scope.base.as_deref(), &roots, "/home/me/secret.png").is_empty());
    assert!(resolve_in(scope.base.as_deref(), &roots, "../../../home/me/secret.png").is_empty());
    assert!(resolve_in(scope.base.as_deref(), &roots, "/work/trees/beta/shot.png").is_empty());

    // Switching to the sibling session leaves the kept file bound to its own owner.
    let sibling = store
        .group()
        .unwrap()
        .sessions
        .iter()
        .find(|s| s.session.title.as_str() == "Helper D")
        .unwrap()
        .clone();
    store.open_session(sibling.environment_id(), sibling.id());
    let kept_again = scope_document(&store, &kept);
    assert_eq!(kept_again.roots, vec!["/work/trees/alpha", "/work/cards"]);

    // A file inside a Vibest project folder uses its project folder and matching project directory.
    let artifact = PanelFile {
        path: "/home/me/.vibest/projects/prj_cards/artifacts/report.md".into(),
        project: Some(FileProject {
            directory: "/home/me/.vibest/projects/prj_cards".into(),
            label: store.group().unwrap().label.clone(),
        }),
        ..PanelFile::default()
    };
    let artifact_scope = scope_document(&store, &artifact);
    assert_eq!(
        artifact_scope.roots,
        vec!["/home/me/.vibest/projects/prj_cards", "/work/cards"]
    );

    // A stray file outside every known session and project fails closed with empty roots.
    let stray = PanelFile {
        path: "/home/me/notes.md".into(),
        ..PanelFile::default()
    };
    assert!(scope_document(&store, &stray).roots.is_empty());
}

#[tokio::test]
async fn a_commented_page_is_found_in_the_worktree_of_another_session() {
    let mut focus = focus_fixture();
    let sessions = focus["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    for session in sessions.iter_mut() {
        if session["projectId"] == "prj_00000000000bFixtureFixture" {
            let is_in_worktree = session["title"] == "Helper D";
            session["directory"] = json!(if is_in_worktree {
                "/work/trees/beta"
            } else {
                "/work/trees/alpha"
            });
        }
    }
    let mut store = store_with(&focus).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let main = store
        .group()
        .unwrap()
        .sessions
        .iter()
        .find(|s| s.session.title.as_str() != "Helper D")
        .unwrap();
    let pane = main.key();

    let scope = scope_page_part(&store, &pane, "/work/trees/beta/site/index.html");
    assert_eq!(
        scope.roots,
        vec!["/work/trees/alpha", "/work/cards", "/work/trees/beta"]
    );
    let elsewhere = scope_page_part(&store, &pane, "/home/me/index.html");
    assert_eq!(elsewhere.roots, vec!["/work/trees/alpha", "/work/cards"]);
}

async fn poll_page_until(
    page: &mut FilesPage,
    store: &Store,
    item: &PanelItem,
    woken: &Notify,
    mut done: impl FnMut(&FilesPage) -> bool,
) {
    let wait = async {
        loop {
            if page.has_news(store, Some(item)) {
                page.poll(store, Some(item));
                continue;
            }
            if done(page) && !page.preview().is_reading() {
                break;
            }
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), wait)
        .await
        .expect("files page settled");
}

async fn load_image(
    cache: &mut ProseFiles,
    store: &Store,
    scope: &Scope,
    revision: &str,
    src: &str,
    woken: &Notify,
) -> (u64, Arc<[u8]>) {
    for _ in 0..3 {
        match cache.lookup_image(store, scope, revision, src) {
            ImageFile::Loading => settle(cache, woken).await,
            ImageFile::Ready { id, bytes, .. } => return (id, bytes),
            other => panic!("expected image {src}, got {other:?}"),
        }
    }
    panic!("image {src} did not settle");
}

#[tokio::test]
async fn document_reload_reopen_and_pull_switch_refresh_cached_pictures() {
    let shot_version = Arc::new(AtomicUsize::new(1));
    let image_reads = Arc::new(AtomicUsize::new(0));
    let file_reads = Arc::new(AtomicUsize::new(0));
    let sv = shot_version.clone();
    let ir = image_reads.clone();
    let fr = file_reads.clone();
    let exec = Exec::fake(move |command| match command.argv.get(3).map(String::as_str) {
        Some("files") => match command.argv.get(4).map(String::as_str) {
            Some("/work/cards/report.md") => {
                fr.fetch_add(1, Ordering::SeqCst);
                Output {
                    code: Some(0),
                    stdout: b"# Report\n\n![Results](shot.png)\n".to_vec(),
                    ..Output::default()
                }
            }
            Some("/work" | "/work/" | "/work/cards" | "/work/cards/") => Output {
                code: Some(0),
                stdout: b"f\0report.md\0f\0shot.png\0".to_vec(),
                ..Output::default()
            },
            _ => Output {
                code: Some(3),
                ..Output::default()
            },
        },
        Some("markdown-image") => {
            ir.fetch_add(1, Ordering::SeqCst);
            let mut out = b"/work/cards/shot.png\0".to_vec();
            out.extend_from_slice(format!("PNG_V{}", sv.load(Ordering::SeqCst)).as_bytes());
            Output {
                code: Some(0),
                stdout: out,
                ..Output::default()
            }
        }
        _ => Output {
            code: Some(1),
            ..Output::default()
        },
    });
    let (mut store, woken) = store_with_exec(&focus_fixture(), exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let report = PanelFile {
        path: "/work/cards/report.md".into(),
        ..PanelFile::default()
    };
    let item = PanelItem::File(report.clone());
    let scope = scope_document(&store, &report);
    let mut cache = ProseFiles::default();

    // Initial open reads report.md and loads shot.png (v1).
    let mut page = FilesPage::default();
    poll_page_until(&mut page, &store, &item, &woken, |page| {
        matches!(page.preview().content(), Content::Text { document: Some(_), .. })
            && page.folder().is_some_and(|folder| folder.entries("").is_some())
    })
    .await;
    let v1 = page.preview().pictures_version();
    let rev1 = format!("file:{}#{v1}", report.path);
    let (id1, b1) = load_image(&mut cache, &store, &scope, &rev1, "shot.png", &woken).await;
    assert_eq!(&b1[..], b"PNG_V1");
    assert_eq!(image_reads.load(Ordering::SeqCst), 1);

    // An unchanged periodic folder refresh re-reads report.md (equal Markdown) without invalidating pictures.
    let reads_before = file_reads.load(Ordering::SeqCst);
    page.change_folder(Folder::refresh);
    poll_page_until(&mut page, &store, &item, &woken, |_| {
        file_reads.load(Ordering::SeqCst) > reads_before
    })
    .await;
    assert_eq!(page.preview().pictures_version(), v1);
    assert!(matches!(
        cache.lookup_image(&store, &scope, &rev1, "shot.png"),
        ImageFile::Ready { id, .. } if id == id1
    ));
    assert_eq!(image_reads.load(Ordering::SeqCst), 1);

    // Overwrite only shot.png and trigger Reload: Markdown text and preview version stay equal, picture refreshes.
    shot_version.store(2, Ordering::SeqCst);
    let version_before = page.preview().version();
    let reads_before = file_reads.load(Ordering::SeqCst);
    page.refresh(&store);
    poll_page_until(&mut page, &store, &item, &woken, |_| {
        file_reads.load(Ordering::SeqCst) > reads_before
    })
    .await;
    let v2 = page.preview().pictures_version();
    assert_eq!(page.preview().version(), version_before);
    assert_ne!(v2, v1);
    let rev2 = format!("file:{}#{v2}", report.path);
    let (id2, b2) = load_image(&mut cache, &store, &scope, &rev2, "shot.png", &woken).await;
    assert_eq!(&b2[..], b"PNG_V2");
    assert_ne!(id2, id1);
    assert_eq!(image_reads.load(Ordering::SeqCst), 2);

    // Hide the page (e.g. switch Library -> Issues), overwrite only shot.png while hidden, and return to the page.
    page.poll(&store, None);
    shot_version.store(3, Ordering::SeqCst);
    let version_before = page.preview().version();
    let reads_before = file_reads.load(Ordering::SeqCst);
    poll_page_until(&mut page, &store, &item, &woken, |_| {
        file_reads.load(Ordering::SeqCst) > reads_before
    })
    .await;
    let v_shown = page.preview().pictures_version();
    assert_eq!(page.preview().version(), version_before);
    assert_ne!(v_shown, v2);
    let rev_shown = format!("file:{}#{v_shown}", report.path);
    let (_, b_shown) = load_image(&mut cache, &store, &scope, &rev_shown, "shot.png", &woken).await;
    assert_eq!(&b_shown[..], b"PNG_V3");
    assert_eq!(image_reads.load(Ordering::SeqCst), 3);

    // Close the page and reopen report.md in a fresh FilesPage::default(): survives page-counter reset.
    drop(page);
    shot_version.store(4, Ordering::SeqCst);
    let mut reopened = FilesPage::default();
    poll_page_until(&mut reopened, &store, &item, &woken, |page| {
        matches!(page.preview().content(), Content::Text { document: Some(_), .. })
            && page.folder().is_some_and(|folder| folder.entries("").is_some())
    })
    .await;
    let v3 = reopened.preview().pictures_version();
    assert_ne!(v3, v1);
    assert_ne!(v3, v2);
    assert_ne!(v3, v_shown);
    let rev3 = format!("file:{}#{v3}", report.path);
    let (_, b3) = load_image(&mut cache, &store, &scope, &rev3, "shot.png", &woken).await;
    assert_eq!(&b3[..], b"PNG_V4");
    assert_eq!(image_reads.load(Ordering::SeqCst), 4);

    // Restoring a kept sheet re-reads report.md and refreshes shot.png even when Markdown is unchanged.
    shot_version.store(5, Ordering::SeqCst);
    let sheet = reopened.sheet();
    drop(reopened);
    let mut restored = FilesPage::default();
    restored.put(sheet);
    let reads_before = file_reads.load(Ordering::SeqCst);
    poll_page_until(&mut restored, &store, &item, &woken, |_| {
        file_reads.load(Ordering::SeqCst) > reads_before
    })
    .await;
    let v4 = restored.preview().pictures_version();
    assert_ne!(v4, v3);
    let rev4 = format!("file:{}#{v4}", report.path);
    let (_, b4) = load_image(&mut cache, &store, &scope, &rev4, "shot.png", &woken).await;
    assert_eq!(&b4[..], b"PNG_V5");
    assert_eq!(image_reads.load(Ordering::SeqCst), 5);

    // Selecting PR A -> B -> A resets PullPage::default(), yet Asked::version never collides with earlier A.
    let mut pr_a1 = Asked::<String>::default();
    pr_a1.answered(Ok("PR A".into()));
    let mut pr_b = Asked::<String>::default();
    pr_b.answered(Ok("PR B".into()));
    let mut pr_a2 = Asked::<String>::default();
    pr_a2.answered(Ok("PR A".into()));
    assert_ne!(pr_a1.version, pr_a2.version);
    assert!(pr_a1.version < pr_b.version && pr_b.version < pr_a2.version);
}

#[tokio::test]
async fn link_files_distinguish_file_folder_missing_and_keep_failed_probe_unknown() {
    use vibest_state::markdown_files::LinkFileState;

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
            .lookup_link_files_with(&client, &exec, &work, &scope, &links)
            .is_empty()
    );
    settle(&mut files, &woken).await;
    let found = files.lookup_link_files_with(&client, &exec, &work, &scope, &links);
    assert_eq!(found.get("notes.md"), Some(&LinkFileState::File));
    assert_eq!(found.get("src"), Some(&LinkFileState::Folder));
    assert_eq!(found.get("old-notes.md"), Some(&LinkFileState::Missing));
    assert_eq!(
        files.cached_link_file_state(&scope, "old-notes.md"),
        LinkFileState::Missing
    );
    // Bare/code path lookup shares the same cache and accepts only regular files (not folders).
    let code = files.lookup_code_paths_with(&client, &exec, &work, &scope, &links);
    assert!(code.contains("notes.md") && !code.contains("src") && !code.contains("old-notes.md"));

    let failing = Exec::fake(|_| Output {
        code: Some(1),
        ..Output::default()
    });
    let mut files_err = ProseFiles::default();
    files_err.lookup_link_files_with(&client, &failing, &work, &scope, &["notes.md".into()]);
    settle(&mut files_err, &woken).await;
    assert_eq!(
        files_err.cached_link_file_state(&scope, "notes.md"),
        LinkFileState::Unknown
    );
}
