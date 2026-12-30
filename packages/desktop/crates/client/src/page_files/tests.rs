use std::fs;
use std::os::unix::fs::symlink;
use std::path::PathBuf;
use std::process::Command as Process;
use std::sync::atomic::{AtomicUsize, Ordering};

use vibest_state::panel_tabs::FileProject;

use super::*;
use crate::exec::Output;

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("vibest-page-files-{}-{n}-{name}", std::process::id()));
        if path.exists() {
            fs::remove_dir_all(&path).unwrap();
        }
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn run_script(script: &str, name: &str, root: &Path, args: &[&str]) -> std::process::Output {
    let mut cmd = Process::new("sh");
    cmd.args(["-c", script, name, root.to_str().unwrap()]);
    cmd.args(args);
    cmd.output().unwrap()
}

fn test_files(exec: Exec, root: &str, visible: bool) -> (PageFiles, Arc<Notify>) {
    let woken = Arc::new(Notify::new());
    let wake = {
        let woken = woken.clone();
        Arc::new(move || woken.notify_one())
    };
    let work = Work::new(tokio::runtime::Handle::current(), wake);
    let mut files = PageFiles {
        exec,
        work,
        on: None,
        root: root.into(),
        visible: false,
        was_hidden: !visible,
        queued: VecDeque::new(),
        reading: vec![],
        resolving: vec![],
        state: Arc::new(Mutex::new(WatchState::default())),
        wake_watch: Arc::new(Notify::new()),
        changes: None,
    };
    if visible {
        files.set_visible(true);
    }
    (files, woken)
}

#[test]
fn artifacts_root_comes_from_known_project_never_path_substring() {
    let artifact = PanelFile {
        path: "/home/me/.vibest/projects/prj_1/artifacts/pricing/index.html".into(),
        project: Some(FileProject {
            directory: "/home/me/.vibest/projects/prj_1".into(),
            label: "Shop".into(),
        }),
        ..PanelFile::default()
    };
    assert_eq!(
        folder_of(&artifact),
        ("/home/me/.vibest/projects/prj_1/artifacts/", "pricing/index.html")
    );
    let artifact_trailing = PanelFile {
        project: Some(FileProject {
            directory: "/home/me/.vibest/projects/prj_1/".into(),
            label: "Shop".into(),
        }),
        ..artifact
    };
    assert_eq!(
        folder_of(&artifact_trailing),
        ("/home/me/.vibest/projects/prj_1/artifacts/", "pricing/index.html")
    );
    let memory_html = PanelFile {
        path: "/home/me/.vibest/projects/prj_1/memory/notes/index.html".into(),
        project: Some(FileProject {
            directory: "/home/me/.vibest/projects/prj_1".into(),
            label: "Shop".into(),
        }),
        ..PanelFile::default()
    };
    assert_eq!(
        folder_of(&memory_html),
        ("/home/me/.vibest/projects/prj_1/memory/notes/", "index.html")
    );
    let repo_artifacts = PanelFile {
        path: "/work/repo/artifacts/pricing/index.html".into(),
        ..PanelFile::default()
    };
    assert_eq!(
        folder_of(&repo_artifacts),
        ("/work/repo/artifacts/pricing/", "index.html")
    );
    let root_file = PanelFile {
        path: "/index.html".into(),
        ..PanelFile::default()
    };
    assert_eq!(folder_of(&root_file), ("/", "index.html"));
}

#[test]
fn a_page_asks_for_nothing_hidden_or_outside() {
    assert!(is_inside("css/a.css"));
    for path in [
        "",
        ".",
        "..",
        ".env",
        "a/.git/config",
        "../b.html",
        "a//b",
        "/etc/passwd",
        "a/",
        "a\nb.html",
    ] {
        assert!(!is_inside(path), "{path}");
    }
}

#[test]
fn remote_rest_never_polls_faster_than_three_seconds() {
    assert_eq!(rest_for(true, Duration::from_millis(20)), Duration::from_secs(3));
    assert_eq!(rest_for(true, Duration::from_secs(2)), Duration::from_secs(10));
    assert_eq!(rest_for(true, Duration::from_secs(30)), Duration::from_secs(60));
}

#[test]
fn posix_cksum_matches_system_cksum() {
    let dir = TempDir::new("cksum");
    let binary: Vec<u8> = (0u8..=255).cycle().take(4099).collect();
    for (name, data) in [
        ("empty", &b""[..]),
        ("ascii", &b"body { margin: 0; }\n"[..]),
        ("utf8", "<h1>价格</h1>\n".as_bytes()),
        ("binary", &binary[..]),
    ] {
        let file = dir.0.join(name);
        fs::write(&file, data).unwrap();
        let out = Process::new("cksum").arg(&file).output().unwrap();
        assert!(out.status.success());
        let line = String::from_utf8(out.stdout).unwrap();
        let expected = line.split_whitespace().take(2).collect::<Vec<_>>().join(" ");
        assert_eq!(posix_cksum(data), expected, "mismatch for {name}");
    }
}

#[test]
fn read_resolve_and_sums_share_confinement_and_track_missing_appearing() {
    let dir = TempDir::new("confined");
    let root = dir.0.join(".vibest/artifacts");
    let outside = dir.0.join("outside");
    fs::create_dir_all(root.join("pricing")).unwrap();
    fs::create_dir_all(root.join(".hidden")).unwrap();
    fs::create_dir_all(&outside).unwrap();

    fs::write(root.join("pricing/index.html"), "<h1>Hi</h1>").unwrap();
    fs::write(root.join("shared style.css"), "body{}").unwrap();
    fs::write(root.join(".env"), "SECRET=1").unwrap();
    fs::write(root.join(".hidden/token.txt"), "TOKEN=1").unwrap();
    fs::write(outside.join("secret.txt"), "OUTSIDE").unwrap();

    symlink(root.join("shared style.css"), root.join("pricing/local-link.css")).unwrap();
    symlink(outside.join("secret.txt"), root.join("pricing/escape.txt")).unwrap();
    symlink(&outside, root.join("pricing/escape-dir")).unwrap();
    symlink(root.join(".env"), root.join("pricing/hidden-link.txt")).unwrap();
    symlink(root.join(".hidden"), root.join("pricing/hidden-dir")).unwrap();

    // Allowed files succeed across READ and RESOLVE.
    let ok = run_script(READ, "page", &root, &["pricing/index.html"]);
    assert!(ok.status.success());
    assert_eq!(ok.stdout, b"<h1>Hi</h1>");
    let res = run_script(RESOLVE, "page-resolve", &root, &["pricing/local-link.css"]);
    assert!(res.status.success());
    assert_eq!(String::from_utf8_lossy(&res.stdout).trim(), "shared style.css");

    // Refused paths fail identically in READ and RESOLVE.
    let refused = [
        ".env",
        ".hidden/token.txt",
        "pricing/escape.txt",
        "pricing/escape-dir/secret.txt",
        "pricing/hidden-link.txt",
        "pricing/hidden-dir/token.txt",
        "missing.css",
    ];
    for path in refused {
        assert_eq!(run_script(READ, "page", &root, &[path]).status.code(), Some(MISSING));
        assert_eq!(
            run_script(RESOLVE, "page-resolve", &root, &[path]).status.code(),
            Some(MISSING)
        );
    }

    // SUMS refuses escaping/hidden symlinks (even when the outside target mutates) and tracks missing -> present.
    let all: BTreeSet<String> = [
        "pricing/index.html",
        "pricing/local-link.css",
        "pricing/escape.txt",
        "pricing/hidden-link.txt",
        "later.css",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    let rels: Vec<&str> = all.iter().map(String::as_str).collect();
    let first = run_script(SUMS, "page-sums", &root, &rels);
    assert!(first.status.success());
    let first_states = parse_sums(&String::from_utf8_lossy(&first.stdout), &all);
    assert_eq!(
        first_states["pricing/index.html"],
        FileState::Present(posix_cksum(b"<h1>Hi</h1>"))
    );
    assert_eq!(
        first_states["pricing/local-link.css"],
        FileState::Present(posix_cksum(b"body{}"))
    );
    assert_eq!(first_states["pricing/escape.txt"], FileState::Missing);
    assert_eq!(first_states["pricing/hidden-link.txt"], FileState::Missing);
    assert_eq!(first_states["later.css"], FileState::Missing);

    // Mutating the outside symlink target does not leak into SUMS; creating `later.css` transitions Missing -> Present.
    fs::write(outside.join("secret.txt"), "CHANGED OUTSIDE").unwrap();
    fs::write(root.join("later.css"), "p{color:red}").unwrap();
    let second = run_script(SUMS, "page-sums", &root, &rels);
    assert!(second.status.success());
    let second_states = parse_sums(&String::from_utf8_lossy(&second.stdout), &all);
    assert_eq!(second_states["pricing/escape.txt"], FileState::Missing);
    assert_eq!(
        second_states["later.css"],
        FileState::Present(posix_cksum(b"p{color:red}"))
    );
}

#[tokio::test]
async fn post_load_missing_and_present_files_trigger_reload() {
    let phase = Arc::new(AtomicUsize::new(0));
    let phase_exec = phase.clone();
    let index_bytes = b"<title>App</title>";
    let index_sum = posix_cksum(index_bytes);
    let late_bytes = b"{\"ok\":true}";
    let late_sum = posix_cksum(late_bytes);
    let exec = Exec::fake(move |cmd| match cmd.argv.get(3).map(String::as_str) {
        Some("page") => match cmd.argv.get(5).map(String::as_str) {
            Some("index.html") => Output {
                code: Some(0),
                stdout: index_bytes.to_vec(),
                ..Output::default()
            },
            Some("late.json") => Output {
                code: Some(MISSING),
                ..Output::default()
            },
            _ => Output {
                code: Some(MISSING),
                ..Output::default()
            },
        },
        Some("page-sums") => {
            let mut out = format!("{index_sum} index.html\n");
            if phase_exec.load(Ordering::SeqCst) >= 1 {
                out.push_str(&format!("{late_sum} late.json\n"));
            }
            Output {
                code: Some(0),
                stdout: out.into_bytes(),
                ..Output::default()
            }
        }
        _ => Output::default(),
    });
    let (mut files, woken) = test_files(exec, "/nonexistent-virtual-page-root/", true);
    files.read(0, "index.html".into());
    while files.take().is_empty() {
        woken.notified().await;
    }
    files.loaded();

    // File first requested AFTER loaded() does not exist yet -> Missing baseline recorded.
    files.read(1, "late.json".into());
    while files.take().is_empty() {
        woken.notified().await;
    }
    assert!(!files.have_changed());

    // Now `late.json` appears on disk -> watcher detects Missing -> Present and signals reload.
    phase.store(1, Ordering::SeqCst);
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if files.have_changed() {
                break;
            }
            woken.notified().await;
        }
    })
    .await
    .expect("missing post-load file appearing triggers reload");
}

#[tokio::test]
async fn concurrent_reads_are_capped_at_eight() {
    let in_flight = Arc::new(AtomicUsize::new(0));
    let max_seen = Arc::new(AtomicUsize::new(0));
    let (in_f, max_s) = (in_flight.clone(), max_seen.clone());
    let exec = Exec::fake(move |_| {
        let cur = in_f.fetch_add(1, Ordering::SeqCst) + 1;
        max_s.fetch_max(cur, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(20));
        in_f.fetch_sub(1, Ordering::SeqCst);
        Output {
            code: Some(0),
            stdout: b"ok".to_vec(),
            ..Output::default()
        }
    });
    let (mut files, woken) = test_files(exec, "/nonexistent-virtual-page-root/", true);
    for i in 0..20u64 {
        files.read(i, format!("asset-{i}.js"));
    }
    assert_eq!(files.reading.len(), MAX_CONCURRENT_READS);
    let mut completed = 0;
    tokio::time::timeout(Duration::from_secs(5), async {
        while completed < 20 {
            completed += files.take().len();
            if completed < 20 {
                woken.notified().await;
            }
        }
    })
    .await
    .expect("all 20 queued reads complete");
    assert!(max_seen.load(Ordering::SeqCst) <= MAX_CONCURRENT_READS);
}

#[tokio::test]
async fn hidden_page_runs_no_sums_or_reads_and_visible_page_detects_change() {
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_exec = calls.clone();
    let exec = Exec::fake(move |cmd| {
        if cmd.argv.get(3).map(String::as_str) == Some("page-sums") {
            calls_exec.fetch_add(1, Ordering::SeqCst);
            return Output {
                code: Some(0),
                stdout: b"200 12 index.html\n".to_vec(),
                ..Output::default()
            };
        }
        Output {
            code: Some(0),
            stdout: b"<title>Demo</title>".to_vec(),
            ..Output::default()
        }
    });
    let (mut files, woken) = test_files(exec, "/nonexistent-virtual-page-root/", false);
    files.read(0, "index.html".into());
    // While hidden, neither queued reads nor checksums run.
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert!(files.reading.is_empty());
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    // Becoming visible starts the queued read, then detects the change immediately once loaded.
    files.set_visible(true);
    while files.take().is_empty() {
        woken.notified().await;
    }
    files.loaded();
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if files.have_changed() {
                break;
            }
            woken.notified().await;
        }
    })
    .await
    .expect("visible page detects file change");
    assert!(calls.load(Ordering::SeqCst) >= 1);

    // Hiding stops all further polling.
    files.set_visible(false);
    let count_after_hide = calls.load(Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert_eq!(calls.load(Ordering::SeqCst), count_after_hide);
}
