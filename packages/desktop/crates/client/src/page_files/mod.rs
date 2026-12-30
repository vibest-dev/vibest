//! The files of a live HTML page: what it asks for is read as every file is, through the machine it is on, and it is told
//! when one that it has changes — only while the page is on screen.

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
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
/// Upper bound on concurrent file reads per page, capping OS thread creation in `Exec`.
const MAX_CONCURRENT_READS: usize = 8;
const MISSING: i32 = 3;
/// Remote machines are polled no faster than every 3 seconds, in one command for all files of the page.
const REMOTE_EVERY: Duration = Duration::from_secs(3);
/// Local folders are driven by OS filesystem events, debounced briefly so multi-file writes reload once.
const LOCAL_SETTLE: Duration = Duration::from_millis(300);
/// Fallback interval only when a local folder cannot be watched (such as a virtual fixture path).
const LOCAL_FALLBACK: Duration = Duration::from_secs(1);
const SLOW: Duration = Duration::from_millis(500);
const MAX_REST: Duration = Duration::from_secs(60);

/// Builds a shell script sharing the single confinement check (`confined_file`): resolves symlinks up to 40 hops, keeps
/// the canonical target strictly inside canonical `root`, and rejects hidden path components below `root`.
macro_rules! page_script {
    ($body:literal) => {
        concat!(
            r#"export LC_ALL=C
set -f
LAST_D=
LAST_RD=
resolve_dir() {
  if [ "$1" = "$LAST_D" ] && [ -n "$LAST_RD" ]; then
    RD=$LAST_RD; return 0
  fi
  RD=$(cd -P -- "$1" 2>/dev/null && pwd -P) || return 1
  LAST_D=$1; LAST_RD=$RD
}
resolve_path() {
  p=$1; i=0
  while [ $i -lt 40 ]; do
    i=$((i + 1))
    while [ "$p" != "/" ] && [ "${p%/}" != "$p" ]; do p=${p%/}; done
    if [ "$p" = "/" ]; then RP=/; return 0; fi
    b=${p##*/}
    d=${p%/*}; [ -n "$d" ] || d=/
    if [ "$b" = "." ] || [ "$b" = ".." ]; then
      resolve_dir "$p" || return 1
      RP=$RD; return 0
    fi
    resolve_dir "$d" || return 1
    case $RD in /) p="/$b" ;; *) p="$RD/$b" ;; esac
    if [ -L "$p" ]; then
      t=$(readlink "$p") || return 1
      case $t in /*) p=$t ;; *) case $RD in /) p="/$t" ;; *) p="$RD/$t" ;; esac ;; esac
    else
      RP=$p; return 0
    fi
  done
  return 1
}
confined_file() {
  case "/$2/" in */./*|*/../*|*//*) return 1 ;; esac
  case "/$2" in */.*) return 1 ;; esac
  case $1 in /) target="/$2" ;; *) target="$1/$2" ;; esac
  resolve_path "$target" || return 1
  CONFINED_PATH=$RP
  case $1 in
    /) CONFINED_REL=${CONFINED_PATH#/}; [ -n "$CONFINED_REL" ] || return 1 ;;
    *) case $CONFINED_PATH in "$1"/*) CONFINED_REL=${CONFINED_PATH#"$1"/} ;; *) return 1 ;; esac ;;
  esac
  case "/$CONFINED_REL" in */.*) return 1 ;; esac
  [ -f "$CONFINED_PATH" ] && [ -r "$CONFINED_PATH" ]
}
"#,
            $body
        )
    };
}

/// Reads `$2` inside folder `$1` after verifying confinement.
const READ: &str = page_script!(
    r#"resolve_dir "$1" || exit 3
root=$RD
confined_file "$root" "$2" || exit 3
cat -- "$CONFINED_PATH""#
);

/// Resolves a clicked link target `$2` inside folder `$1` and prints its canonical relative path below `$1`.
const RESOLVE: &str = page_script!(
    r#"resolve_dir "$1" || exit 3
root=$RD
confined_file "$root" "$2" || exit 3
printf '%s\n' "$CONFINED_REL""#
);

/// Checksums every allowed file the page holds in one `cksum` process under folder `$1`, refusing symlinks outside `$1`
/// or hidden paths below `$1` using the same `confined_file` check as `READ` and `RESOLVE`.
const SUMS: &str = page_script!(
    r#"resolve_dir "$1" || exit 1
root=$RD
shift
[ $# -gt 0 ] || exit 0
n=0
for rel in "$@"; do
  if confined_file "$root" "$rel"; then
    printf 'R\t%s\nP\t%s\n' "$rel" "$CONFINED_PATH"
    eval "p_$n=\$CONFINED_PATH"
    n=$((n + 1))
  fi
done
printf -- '--\n'
[ $n -eq 0 ] && exit 0
set --
i=0
while [ $i -lt $n ]; do
  eval "set -- \"\$@\" \"\$p_$i\""
  i=$((i + 1))
done
cksum -- "$@" 2>/dev/null
exit 0"#
);

/// Observed presence and content state of one requested path.
#[derive(Clone, Debug, PartialEq, Eq)]
enum FileState {
    Missing,
    Present(String),
    TooLarge,
}

type States = BTreeMap<String, FileState>;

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
    /// Incremented on each reload so late reads or in-flight checksums from an older load are ignored.
    load_gen: u64,
    /// Paths requested by the current load of the page (added once their read completes).
    given: BTreeSet<String>,
    /// Last seen state (missing, present with POSIX `cksum`, or oversized) per relative path.
    before: States,
    /// True once the page has finished loading (or failed its entry read) so watching may run.
    loaded: bool,
}

pub struct PageFiles {
    exec: Exec,
    work: Work,
    on: Option<String>,
    root: String,
    visible: bool,
    was_hidden: bool,
    queued: VecDeque<(u64, String)>,
    reading: Vec<Reading>,
    resolving: Vec<Job<Option<String>>>,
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

/// Whether the page may ask for `path`: no hidden component, no control separators, and nothing leaving its folder.
pub fn is_inside(path: &str) -> bool {
    !path.is_empty()
        && path
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.') && !part.contains(['\n', '\r', '\0']))
}

/// Computes the exact POSIX `cksum` (`"<crc> <len>"`) matching IEEE 802.3 CRC-32 so reads establish baselines directly.
fn posix_cksum(bytes: &[u8]) -> String {
    const TABLE: [u32; 256] = {
        let mut table = [0u32; 256];
        let mut i = 0;
        while i < 256 {
            let mut crc = (i as u32) << 24;
            let mut bit = 0;
            while bit < 8 {
                if crc & 0x8000_0000 != 0 {
                    crc = (crc << 1) ^ 0x04C1_1DB7;
                } else {
                    crc <<= 1;
                }
                bit += 1;
            }
            table[i] = crc;
            i += 1;
        }
        table
    };
    let mut crc = 0u32;
    for &byte in bytes {
        crc = (crc << 8) ^ TABLE[((crc >> 24) as u8 ^ byte) as usize];
    }
    let mut len = bytes.len();
    while len > 0 {
        let byte = (len & 0xFF) as u8;
        crc = (crc << 8) ^ TABLE[((crc >> 24) as u8 ^ byte) as usize];
        len >>= 8;
    }
    format!("{} {}", !crc, bytes.len())
}

impl PageFiles {
    pub fn new(store: &Store, file: &PanelFile) -> Self {
        let mut files = Self {
            exec: store.exec().clone(),
            work: store.work().clone(),
            on: file.on.clone(),
            root: folder_of(file).0.to_string(),
            visible: false,
            was_hidden: false,
            queued: VecDeque::new(),
            reading: vec![],
            resolving: vec![],
            state: Arc::new(Mutex::new(WatchState::default())),
            wake_watch: Arc::new(Notify::new()),
            changes: None,
        };
        files.set_visible(true);
        files
    }

    /// Starts or stops watching and queued reads so off-screen views run no shell or remote commands.
    pub fn set_visible(&mut self, visible: bool) {
        self.visible = visible;
        if !visible {
            self.was_hidden = true;
            self.changes = None;
            return;
        }
        self.pump();
        if self.changes.is_some() {
            return;
        }
        let check_now = std::mem::take(&mut self.was_hidden);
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
            let mut check_now = check_now;
            let mut last_took = Duration::from_millis(1);
            loop {
                if !std::mem::replace(&mut check_now, false) {
                    wait_ready(&state, &wake_watch).await;
                    wait_due(watch.as_ref(), is_remote, last_took).await;
                }
                let (run_gen, paths) = wait_ready(&state, &wake_watch).await;
                let start = Instant::now();
                if let Some(now) = sums(&exec, on.as_deref(), &root, &paths).await {
                    let changed = {
                        let mut guard = state.lock().unwrap_or_else(PoisonError::into_inner);
                        if guard.load_gen != run_gen {
                            false
                        } else {
                            let mut changed = false;
                            for path in &paths {
                                if !guard.given.contains(path) {
                                    continue;
                                }
                                let current = now.get(path).cloned().unwrap_or(FileState::Missing);
                                if guard.before.get(path).is_some_and(|prev| prev != &current) {
                                    changed = true;
                                }
                                guard.before.insert(path.clone(), current);
                            }
                            changed
                        }
                    };
                    if changed && !found.send(()) {
                        return;
                    }
                }
                last_took = start.elapsed().max(Duration::from_millis(1));
            }
        }));
    }

    /// Signals that the current page load has settled and its requested files may be watched.
    pub fn loaded(&self) {
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.loaded = true;
        drop(guard);
        self.wake_watch.notify_one();
    }

    /// Clears the previous load's file list before reloading so dropped assets stop being watched.
    pub fn reloading(&mut self) {
        self.queued.clear();
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.load_gen = guard.load_gen.wrapping_add(1);
        guard.given.clear();
        guard.before.clear();
        guard.loaded = false;
    }

    /// Queues a file read for the page (at most `MAX_CONCURRENT_READS` in flight). `take` returns finished outcomes.
    pub fn read(&mut self, id: u64, path: String) {
        self.queued.push_back((id, path));
        self.pump();
    }

    /// Starts queued reads up to `MAX_CONCURRENT_READS` while visible.
    fn pump(&mut self) {
        if !self.visible {
            return;
        }
        while self.reading.len() < MAX_CONCURRENT_READS {
            let Some((id, path)) = self.queued.pop_front() else {
                break;
            };
            let allowed = is_inside(&path);
            let load_gen = self.state.lock().unwrap_or_else(PoisonError::into_inner).load_gen;
            let command = allowed.then(|| {
                let argv = ["sh", "-c", READ, "page", self.root.as_str(), path.as_str()];
                self.exec.run(Command::new(self.on.as_deref(), None, &argv))
            });
            let (state, wake_watch, track_path) = (self.state.clone(), self.wake_watch.clone(), path.clone());
            let job = self.work.start(async move {
                let Some(command) = command else {
                    return ReadResult::Missing;
                };
                let result = match command.await {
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
                };
                let file_state = match &result {
                    ReadResult::Ready(bytes) => FileState::Present(posix_cksum(bytes)),
                    ReadResult::TooLarge => FileState::TooLarge,
                    ReadResult::Missing | ReadResult::Unread(_) => FileState::Missing,
                };
                let mut guard = state.lock().unwrap_or_else(PoisonError::into_inner);
                if guard.load_gen == load_gen {
                    guard.given.insert(track_path.clone());
                    guard.before.insert(track_path, file_state);
                }
                drop(guard);
                wake_watch.notify_one();
                result
            });
            self.reading.push(Reading { id, path, job });
        }
    }

    /// Checks a clicked link target against the same folder confinement as reading and watching.
    pub fn resolve_link(&mut self, path: String) {
        if !is_inside(&path) {
            return;
        }
        let root = self.root.clone();
        let argv = ["sh", "-c", RESOLVE, "page-resolve", root.as_str(), path.as_str()];
        let command = self.exec.run(Command::new(self.on.as_deref(), None, &argv));
        let job = self.work.start(async move {
            let output = command.await.ok()?;
            if !output.ok() {
                return None;
            }
            let text = output.text();
            let rel = text.trim_end_matches(['\r', '\n']);
            is_inside(rel).then(|| format!("{root}{rel}"))
        });
        self.resolving.push(job);
    }

    pub fn has_news(&self) -> bool {
        self.changes.as_ref().is_some_and(StreamJob::has_news)
            || self.reading.iter().any(|reading| reading.job.is_ready())
            || self.resolving.iter().any(Job::is_ready)
    }

    /// The files that finished reading since the last call.
    pub fn take(&mut self) -> Vec<(u64, String, ReadResult)> {
        let mut read = vec![];
        self.reading.retain_mut(|reading| {
            let Some(result) = reading.job.take() else { return true };
            read.push((reading.id, std::mem::take(&mut reading.path), result));
            false
        });
        self.pump();
        read
    }

    /// Resolved absolute paths for clicked links allowed inside this page's folder.
    pub fn take_links(&mut self) -> Vec<String> {
        let mut links = vec![];
        self.resolving.retain_mut(|job| {
            let Some(resolved) = job.take() else { return true };
            if let Some(path) = resolved {
                links.push(path);
            }
            false
        });
        links
    }

    /// Whether any file the page holds changed since the last check.
    pub fn have_changed(&mut self) -> bool {
        self.changes.as_mut().is_some_and(|changes| !changes.drain().is_empty())
    }
}

async fn wait_ready(state: &Arc<Mutex<WatchState>>, wake_watch: &Arc<Notify>) -> (u64, BTreeSet<String>) {
    loop {
        let ready = {
            let guard = state.lock().unwrap_or_else(PoisonError::into_inner);
            (guard.loaded && !guard.given.is_empty()).then(|| (guard.load_gen, guard.given.clone()))
        };
        if let Some(ready) = ready {
            return ready;
        }
        wake_watch.notified().await;
    }
}

fn rest_for(is_remote: bool, took: Duration) -> Duration {
    let base = if is_remote { REMOTE_EVERY } else { LOCAL_FALLBACK };
    (took * 5).clamp(base, MAX_REST)
}

async fn wait_due(watch: Option<&Watch>, is_remote: bool, took: Duration) {
    match watch {
        Some(watch) => {
            watch.changed().await;
            let settle = if took > SLOW {
                (took * 5).clamp(LOCAL_SETTLE, MAX_REST)
            } else {
                LOCAL_SETTLE
            };
            tokio::time::sleep(settle).await;
        }
        None => tokio::time::sleep(rest_for(is_remote, took)).await,
    }
}

/// Parses one POSIX `cksum` line (`"<crc> <octets> <path>"`) into `(path, FileState)`.
fn parse_cksum_line(line: &str) -> Option<(&str, FileState)> {
    let (at, _) = line.match_indices(' ').nth(1)?;
    let sum = &line[..at];
    let path = &line[at + 1..];
    let (_, len_str) = sum.split_once(' ')?;
    let len = len_str.parse::<usize>().ok()?;
    let state = if len >= MAX_PAGE_BYTES {
        FileState::TooLarge
    } else {
        FileState::Present(sum.to_owned())
    };
    Some((path, state))
}

/// Parses `SUMS` output (both confined `R`/`P`/`--` output and plain fixture `cksum` lines) for every requested path.
fn parse_sums(text: &str, requested: &BTreeSet<String>) -> States {
    let mut states = States::new();
    let mut lines = text.lines();
    if text.lines().any(|line| line == "--") {
        let mut allowed: HashMap<String, String> = HashMap::new();
        let mut pending_rel: Option<String> = None;
        for line in lines.by_ref() {
            if line == "--" {
                break;
            }
            if let Some(rel) = line.strip_prefix("R\t") {
                pending_rel = Some(rel.to_owned());
            } else if let Some(real) = line.strip_prefix("P\t")
                && let Some(rel) = pending_rel.take()
            {
                allowed.insert(rel, real.to_owned());
            }
        }
        let by_real: HashMap<&str, FileState> = lines.filter_map(parse_cksum_line).collect();
        for rel in requested {
            let state = allowed
                .get(rel)
                .and_then(|real| by_real.get(real.as_str()).cloned())
                .unwrap_or(FileState::Missing);
            states.insert(rel.clone(), state);
        }
    } else {
        let by_rel: HashMap<&str, FileState> = lines.filter_map(parse_cksum_line).collect();
        for rel in requested {
            let state = by_rel.get(rel.as_str()).cloned().unwrap_or(FileState::Missing);
            states.insert(rel.clone(), state);
        }
    }
    states
}

/// None when checksums could not be read (leaving the last known baseline intact).
async fn sums(exec: &Exec, on: Option<&str>, root: &str, paths: &BTreeSet<String>) -> Option<States> {
    let allowed: BTreeSet<String> = paths.iter().filter(|path| is_inside(path)).cloned().collect();
    if allowed.is_empty() {
        return Some(States::new());
    }
    let argv: Vec<&str> = ["sh", "-c", SUMS, "page-sums", root]
        .into_iter()
        .chain(allowed.iter().map(String::as_str))
        .collect();
    let output = exec.run(Command::new(on, None, &argv)).await.ok()?;
    if !output.ok() {
        return None;
    }
    Some(parse_sums(&output.text(), &allowed))
}

#[cfg(test)]
mod tests;
