//! The files of a live HTML page: what it asks for is read as every file is, through the machine it is on, and it is told
//! when one that it has changes — only while the page is on screen.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use tokio::sync::Notify;
use vibest_state::panel_tabs::PanelFile;

use crate::exec::{Command, Exec};
use crate::store::Store;
use crate::watch_files::Watch;
use crate::work::{Job, StreamJob, Work};

/// Same 8 MiB ceiling as image previews and herdr-core's `machine.exec` stdout cap.
pub const MAX_PAGE_BYTES: usize = 8 * 1024 * 1024;
const MISSING: i32 = 3;
/// Remote machines are polled no faster than every 3 seconds, in one command for all files of the page.
const REMOTE_EVERY: Duration = Duration::from_secs(3);
/// Local folders are driven by OS filesystem events, debounced briefly so multi-file writes reload once.
const LOCAL_SETTLE: Duration = Duration::from_millis(300);
/// Fallback interval only when a local folder cannot be watched (such as a virtual fixture path).
const LOCAL_FALLBACK: Duration = Duration::from_secs(1);
const SLOW: Duration = Duration::from_millis(500);
const MAX_REST: Duration = Duration::from_secs(60);

/// Reads the file `$2` inside folder `$1`, following symlinks only when their real target stays inside `$1` and passes
/// through no hidden component below `$1`.
const READ: &str = r#"export LC_ALL=C
set -f
real_dir() { (cd -P -- "$1" 2>/dev/null && pwd -P); }
real_path() {
  p=$1; i=0
  while [ $i -lt 40 ]; do
    i=$((i + 1))
    case $p in -*) p="./$p" ;; esac
    d=$(dirname -- "$p")
    b=$(basename -- "$p")
    if [ "$b" = "/" ] || [ "$b" = "." ] || [ "$b" = ".." ]; then
      real_dir "$p"; return $?
    fi
    rd=$(real_dir "$d") || return 1
    case $rd in /) p="/$b" ;; *) p="$rd/$b" ;; esac
    if [ -L "$p" ]; then
      t=$(readlink "$p") || return 1
      case $t in /*) p=$t ;; *) p="$rd/$t" ;; esac
    else
      printf '%s\n' "$p"; return 0
    fi
  done
  return 1
}
root=$(real_dir "$1") || exit 3
case $root in /) target="/$2" ;; *) target="$root/$2" ;; esac
rp=$(real_path "$target") || exit 3
case $root in
  /) rel=${rp#/}; [ -n "$rel" ] || exit 3 ;;
  *) case $rp in "$root"/*) rel=${rp#"$root"/} ;; *) exit 3 ;; esac ;;
esac
case "/$rel" in */.*) exit 3 ;; esac
[ -f "$rp" ] && [ -r "$rp" ] || exit 3
cat -- "$rp""#;

/// Checksums every file the page holds in one `cksum` process under folder `$1`.
const SUMS: &str = r#"cd -- "$1" || exit 1
shift
[ $# -gt 0 ] || exit 0
cksum -- "$@" 2>/dev/null
exit 0"#;

type Sums = BTreeMap<String, String>;

/// Result of reading one file requested by a live page.
#[derive(Debug, PartialEq, Eq)]
pub enum ReadResult {
    Ready(Vec<u8>),
    TooLarge,
    Missing,
    Unread(String),
}

/// One file on its way to the page.
struct Reading {
    id: u64,
    path: String,
    job: Job<ReadResult>,
}

#[derive(Default)]
struct WatchState {
    /// Files requested by the current load of the page.
    given: BTreeSet<String>,
    /// Last seen checksum per relative path.
    before: Sums,
    /// True once the page has finished loading (or failed its entry read) so baseline checksums can run.
    loaded: bool,
}

pub struct PageFiles {
    exec: Exec,
    work: Work,
    on: Option<String>,
    root: String,
    reading: Vec<Reading>,
    state: Arc<Mutex<WatchState>>,
    wake_watch: Arc<Notify>,
    changes: Option<StreamJob<()>>,
}

/// The folder whose files a page may read, and the page's path inside it: for a page inside the project's known
/// `artifacts/` folder that whole folder, else only the folder the page stands in.
pub fn folder_of(file: &PanelFile) -> (&str, &str) {
    if let Some(project) = &file.project {
        let base = project.directory.trim_end_matches('/');
        if let Some(after_base) = file.path.strip_prefix(base)
            && let Some(rel) = after_base.strip_prefix("/artifacts/")
            && !rel.is_empty()
        {
            let at = file.path.len() - rel.len();
            return (&file.path[..at], rel);
        }
    }
    let at = file.path.rfind('/').map_or(0, |at| at + 1);
    (&file.path[..at], &file.path[at..])
}

/// Whether the page may ask for `path`: no hidden component and nothing leaving its folder.
pub fn is_inside(path: &str) -> bool {
    !path.is_empty() && path.split('/').all(|part| !part.is_empty() && !part.starts_with('.'))
}

impl PageFiles {
    pub fn new(store: &Store, file: &PanelFile) -> Self {
        let mut files = Self {
            exec: store.exec().clone(),
            work: store.work().clone(),
            on: file.on.clone(),
            root: folder_of(file).0.to_string(),
            reading: vec![],
            state: Arc::new(Mutex::new(WatchState::default())),
            wake_watch: Arc::new(Notify::new()),
            changes: None,
        };
        files.set_visible(true);
        files
    }

    /// Starts or stops watching for file changes so off-screen tabs run no shell or remote commands.
    pub fn set_visible(&mut self, visible: bool) {
        if visible == self.changes.is_some() {
            return;
        }
        if !visible {
            self.changes = None;
            return;
        }
        let (exec, on, root, state, wake_watch) = (
            self.exec.clone(),
            self.on.clone(),
            self.root.clone(),
            self.state.clone(),
            self.wake_watch.clone(),
        );
        self.changes = Some(self.work.stream(move |found| async move {
            let watch = on.is_none().then(|| Watch::new(Path::new(&root))).flatten();
            let is_remote = on.is_some();
            loop {
                let paths = loop {
                    let ready = {
                        let guard = state.lock().unwrap_or_else(PoisonError::into_inner);
                        (guard.loaded && !guard.given.is_empty()).then(|| guard.given.clone())
                    };
                    if let Some(paths) = ready {
                        break paths;
                    }
                    wake_watch.notified().await;
                };
                let start = Instant::now();
                if let Some(now) = sums(&exec, on.as_deref(), &root, &paths).await {
                    let changed = {
                        let mut guard = state.lock().unwrap_or_else(PoisonError::into_inner);
                        guard.before.retain(|path, _| paths.contains(path));
                        let changed = guard.before.iter().any(|(path, sum)| now.get(path) != Some(sum));
                        guard.before = now;
                        changed
                    };
                    if changed && !found.send(()) {
                        return;
                    }
                }
                let took = start.elapsed().max(Duration::from_millis(1));
                wait_due(watch.as_ref(), is_remote, took).await;
            }
        }));
    }

    /// Signals that the current page load has settled and its requested files may be checksummed.
    pub fn loaded(&self) {
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.loaded = true;
        drop(guard);
        self.wake_watch.notify_one();
    }

    /// Clears the previous load's file list before reloading so dropped assets stop being watched.
    pub fn reloading(&mut self) {
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.given.clear();
        guard.loaded = false;
    }

    /// Reads a file for the page. `take` returns the outcome once finished.
    pub fn read(&mut self, id: u64, path: String) {
        let allowed = is_inside(&path);
        let command = allowed.then(|| {
            let argv = ["sh", "-c", READ, "page", self.root.as_str(), path.as_str()];
            self.exec.run(Command::new(self.on.as_deref(), None, &argv))
        });
        if allowed {
            self.state
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .given
                .insert(path.clone());
        }
        let job = self.work.start(async move {
            let Some(command) = command else {
                return ReadResult::Missing;
            };
            match command.await {
                Ok(output) if output.ok() && (output.truncated || output.stdout.len() >= MAX_PAGE_BYTES) => {
                    ReadResult::TooLarge
                }
                Ok(output) if output.ok() => ReadResult::Ready(output.stdout),
                Ok(output) if output.code == Some(MISSING) => ReadResult::Missing,
                Ok(output) => {
                    let why = output.stderr.trim();
                    ReadResult::Unread(if why.is_empty() {
                        "Cannot preview this file (it cannot be read)".into()
                    } else {
                        why.to_owned()
                    })
                }
                Err(why) => ReadResult::Unread(why),
            }
        });
        self.reading.push(Reading { id, path, job });
    }

    pub fn has_news(&self) -> bool {
        self.changes.as_ref().is_some_and(StreamJob::has_news)
            || self.reading.iter().any(|reading| reading.job.is_ready())
    }

    /// The files that finished reading since the last call.
    pub fn take(&mut self) -> Vec<(u64, String, ReadResult)> {
        let mut read = vec![];
        self.reading.retain_mut(|reading| {
            let Some(result) = reading.job.take() else { return true };
            read.push((reading.id, std::mem::take(&mut reading.path), result));
            false
        });
        read
    }

    /// Whether any file the page holds changed since the last check.
    pub fn have_changed(&mut self) -> bool {
        self.changes.as_mut().is_some_and(|changes| !changes.drain().is_empty())
    }
}

fn rest_for(is_remote: bool, took: Duration) -> Duration {
    let base = if is_remote { REMOTE_EVERY } else { LOCAL_FALLBACK };
    (took * 5).clamp(base, MAX_REST)
}

async fn wait_due(watch: Option<&Watch>, is_remote: bool, took: Duration) {
    match watch {
        Some(watch) => {
            let settle = if took > SLOW {
                (took * 5).clamp(LOCAL_SETTLE, MAX_REST)
            } else {
                LOCAL_SETTLE
            };
            tokio::time::sleep(settle).await;
            watch.changed().await;
        }
        None => tokio::time::sleep(rest_for(is_remote, took)).await,
    }
}

/// None when checksums could not be read (leaving the last known baseline intact).
async fn sums(exec: &Exec, on: Option<&str>, root: &str, paths: &BTreeSet<String>) -> Option<Sums> {
    let paths: Vec<&str> = paths
        .iter()
        .filter(|path| is_inside(path))
        .map(String::as_str)
        .collect();
    if paths.is_empty() {
        return Some(Sums::new());
    }
    let argv: Vec<&str> = ["sh", "-c", SUMS, "page-sums", root].into_iter().chain(paths).collect();
    let output = exec.run(Command::new(on, None, &argv)).await.ok()?;
    if !output.ok() {
        return None;
    }
    let text = output.text();
    let line = |line: &str| {
        let (sum, path) = line.match_indices(' ').nth(1).map(|(at, _)| line.split_at(at))?;
        Some((path.trim_start().to_string(), sum.to_string()))
    };
    Some(text.lines().filter_map(line).collect())
}

#[cfg(test)]
mod tests {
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

    fn run_read(root: &Path, rel: &str) -> std::process::Output {
        Process::new("sh")
            .args(["-c", READ, "page", root.to_str().unwrap(), rel])
            .output()
            .unwrap()
    }

    fn run_sums(root: &Path, rels: &[&str]) -> std::process::Output {
        let mut cmd = Process::new("sh");
        cmd.args(["-c", SUMS, "page-sums", root.to_str().unwrap()]);
        cmd.args(rels);
        cmd.output().unwrap()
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

        // A project file outside artifacts/ stays confined to its own folder.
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

        // A repository directory merely named `artifacts` is not the project's artifacts folder.
        let repo_artifacts = PanelFile {
            path: "/work/repo/artifacts/pricing/index.html".into(),
            ..PanelFile::default()
        };
        assert_eq!(
            folder_of(&repo_artifacts),
            ("/work/repo/artifacts/pricing/", "index.html")
        );

        let regular = PanelFile {
            path: "/work/site/index.html".into(),
            ..PanelFile::default()
        };
        assert_eq!(folder_of(&regular), ("/work/site/", "index.html"));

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
    fn read_script_enforces_confinement_with_real_files_and_symlinks() {
        let dir = TempDir::new("read");
        // Include a hidden ancestor directory (like ~/.vibest/projects/prj_1/artifacts) to ensure only
        // components below `root` are rejected as hidden.
        let root = dir.0.join(".vibest/artifacts");
        let outside = dir.0.join("outside");
        fs::create_dir_all(root.join("pricing")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::create_dir_all(&outside).unwrap();

        fs::write(root.join("pricing/index.html"), "<h1>Hi</h1>").unwrap();
        fs::write(root.join("shared.css"), "body{}").unwrap();
        fs::write(root.join(".env"), "SECRET=1").unwrap();
        fs::write(root.join(".hidden/token.txt"), "TOKEN=1").unwrap();
        fs::write(outside.join("secret.txt"), "OUTSIDE").unwrap();

        // Symlinks inside root: one valid, three escapes/hidden targets.
        symlink(root.join("shared.css"), root.join("pricing/local-link.css")).unwrap();
        symlink(outside.join("secret.txt"), root.join("pricing/escape.txt")).unwrap();
        symlink(&outside, root.join("pricing/escape-dir")).unwrap();
        symlink(root.join(".env"), root.join("pricing/hidden-link.txt")).unwrap();
        symlink(root.join(".hidden"), root.join("pricing/hidden-dir")).unwrap();

        let ok = run_read(&root, "pricing/index.html");
        assert!(ok.status.success(), "{ok:?}");
        assert_eq!(ok.stdout, b"<h1>Hi</h1>");

        let ok_link = run_read(&root, "pricing/local-link.css");
        assert!(ok_link.status.success(), "{ok_link:?}");
        assert_eq!(ok_link.stdout, b"body{}");

        for refused in [
            ".env",
            ".hidden/token.txt",
            "pricing/escape.txt",
            "pricing/escape-dir/secret.txt",
            "pricing/hidden-link.txt",
            "pricing/hidden-dir/token.txt",
            "missing.css",
        ] {
            let out = run_read(&root, refused);
            assert_eq!(
                out.status.code(),
                Some(MISSING),
                "expected refusal for {refused}: {out:?}"
            );
        }
    }

    #[test]
    fn sums_script_checks_all_files_in_one_command_and_detects_changes() {
        let dir = TempDir::new("sums");
        fs::create_dir_all(dir.0.join("sub")).unwrap();
        fs::write(dir.0.join("index.html"), "<p>one</p>").unwrap();
        fs::write(dir.0.join("sub/my style.css"), "body{color:red}").unwrap();

        let first = run_sums(&dir.0, &["index.html", "missing.js", "sub/my style.css"]);
        assert!(first.status.success(), "{first:?}");
        let first_text = String::from_utf8_lossy(&first.stdout);
        assert!(first_text.contains("index.html"));
        assert!(first_text.contains("sub/my style.css"));

        fs::write(dir.0.join("sub/my style.css"), "body{color:blue}").unwrap();
        let second = run_sums(&dir.0, &["index.html", "missing.js", "sub/my style.css"]);
        assert!(second.status.success());
        assert_ne!(first.stdout, second.stdout);
    }

    #[tokio::test]
    async fn hidden_page_runs_no_sums_and_visible_page_detects_change() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_exec = calls.clone();
        let exec = Exec::fake(move |cmd| {
            if cmd.argv.get(3).map(String::as_str) == Some("page-sums") {
                let n = calls_exec.fetch_add(1, Ordering::SeqCst);
                let sum = if n == 0 {
                    "100 10 index.html\n"
                } else {
                    "200 12 index.html\n"
                };
                return Output {
                    code: Some(0),
                    stdout: sum.as_bytes().to_vec(),
                    ..Output::default()
                };
            }
            Output {
                code: Some(0),
                stdout: b"<title>Demo</title>".to_vec(),
                ..Output::default()
            }
        });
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
            root: "/nonexistent-virtual-page-root/".into(),
            reading: vec![],
            state: Arc::new(Mutex::new(WatchState::default())),
            wake_watch: Arc::new(Notify::new()),
            changes: None,
        };
        files.read(0, "index.html".into());
        while files.take().is_empty() {
            woken.notified().await;
        }
        files.loaded();

        // While hidden, no sums command runs at all.
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // Turning visible captures baseline (call 1), then detects change on next check (call 2).
        files.set_visible(true);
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
        assert!(calls.load(Ordering::SeqCst) >= 2);

        // Hiding stops all further polling.
        files.set_visible(false);
        let count_after_hide = calls.load(Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert_eq!(calls.load(Ordering::SeqCst), count_after_hide);
    }
}
