//! The files of a live HTML page: what it asks for is read as every file is, through the machine it is on, and it is told
//! when one that it has changes.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use vibest_state::panel_tabs::PanelFile;

use crate::exec::{Command, Exec};
use crate::store::Store;
use crate::watch_files::{Watch, due};
use crate::work::{Job, StreamJob, Work};

/// Reads the file `$2` of the folder `$1`, also when a link leads there, but none that a link leads out of the folder to.
const READ: &str = r#"root=$(cd "$1" && pwd -P) || exit 3
[ -f "$root/$2" ] && [ ! -L "$root/$2" ] || exit 3
folder=$(cd "$(dirname "$root/$2")" && pwd -P) || exit 3
case "$folder/" in "${root%/}/"*) cat "$root/$2" ;; *) exit 3 ;; esac"#;
/// Names each file of the folder `$1` with the sum of what is in it.
const SUMS: &str = r#"cd "$1" && shift && for file; do cksum "$file"; done 2>/dev/null; exit 0"#;

type Sums = BTreeMap<String, String>;

/// One file on its way to the page.
struct Reading {
    id: u64,
    path: String,
    job: Job<Option<Vec<u8>>>,
}

pub struct PageFiles {
    exec: Exec,
    work: Work,
    on: Option<String>,
    root: String,
    reading: Vec<Reading>,
    /// What the page has.
    given: Arc<Mutex<BTreeSet<String>>>,
    changes: StreamJob<()>,
}

/// The folder whose files a page may have, and the page's path in it: all artifacts of a project for one of them, else
/// the folder the page stands in.
pub fn folder_of(path: &str) -> (&str, &str) {
    const ARTIFACTS: &str = "/artifacts/";
    let inside = path.find(ARTIFACTS).map(|at| at + ARTIFACTS.len());
    let at = inside.or_else(|| path.rfind('/').map(|at| at + 1)).unwrap_or(0);
    (&path[..at], &path[at..])
}

/// Whether the page may ask for it: no hidden file and nothing outside its folder.
fn is_inside(path: &str) -> bool {
    !path.is_empty() && path.split('/').all(|part| !part.is_empty() && !part.starts_with('.'))
}

impl PageFiles {
    pub fn new(store: &Store, file: &PanelFile) -> Self {
        let (exec, work, on) = (store.exec().clone(), store.work().clone(), file.on.clone());
        let root = folder_of(&file.path).0.to_string();
        let given = Arc::new(Mutex::new(BTreeSet::new()));
        let changes = {
            let (exec, on, root, given) = (exec.clone(), on.clone(), root.clone(), given.clone());
            work.stream(move |found| async move {
                let watch = on.is_none().then(|| Watch::new(Path::new(&root))).flatten();
                let mut before = Sums::new();
                loop {
                    let start = Instant::now();
                    let paths = given.lock().unwrap_or_else(PoisonError::into_inner).clone();
                    if let Some(now) = sums(&exec, on.as_deref(), &root, &paths).await {
                        // A file that the page asked for since is no change.
                        let changed = before.iter().any(|(path, sum)| now.get(path) != Some(sum));
                        before = now;
                        if changed && !found.send(()) {
                            return;
                        }
                    }
                    due(watch.as_ref(), start.elapsed().max(Duration::from_millis(1))).await;
                }
            })
        };
        Self {
            exec,
            work,
            on,
            root,
            reading: vec![],
            given,
            changes,
        }
    }

    /// Reads a file for the page. `take` has it, or None when it may not have it.
    pub fn read(&mut self, id: u64, path: String) {
        let command = is_inside(&path).then(|| {
            let argv = ["sh", "-c", READ, "page", self.root.as_str(), path.as_str()];
            self.exec.run(Command::new(self.on.as_deref(), None, &argv))
        });
        self.given
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(path.clone());
        let job = self.work.start(async move {
            let output = command?.await.ok()?;
            (output.ok() && !output.truncated).then_some(output.stdout)
        });
        self.reading.push(Reading { id, path, job });
    }

    pub fn has_news(&self) -> bool {
        self.changes.has_news() || self.reading.iter().any(|reading| reading.job.is_ready())
    }

    /// The files that were read since: the number the page gave each, its path, and what is in it.
    pub fn take(&mut self) -> Vec<(u64, String, Option<Vec<u8>>)> {
        let mut read = vec![];
        self.reading.retain_mut(|reading| {
            let Some(bytes) = reading.job.take() else { return true };
            read.push((reading.id, std::mem::take(&mut reading.path), bytes));
            false
        });
        read
    }

    /// Whether a file that the page has changed since the last time.
    pub fn have_changed(&mut self) -> bool {
        !self.changes.drain().is_empty()
    }
}

/// None when they could not be read, which says nothing of the files.
async fn sums(exec: &Exec, on: Option<&str>, root: &str, paths: &BTreeSet<String>) -> Option<Sums> {
    let paths = paths.iter().filter(|path| is_inside(path)).map(String::as_str);
    let argv: Vec<&str> = ["sh", "-c", SUMS, "page", root].into_iter().chain(paths).collect();
    let output = exec.run(Command::new(on, None, &argv)).await.ok()?;
    let text = output.text();
    let line = |line: &str| {
        let (sum, path) = line.match_indices(' ').nth(1).map(|(at, _)| line.split_at(at))?;
        Some((path.trim_start().to_string(), sum.to_string()))
    };
    Some(text.lines().filter_map(line).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_artifact_has_all_artifacts_and_another_page_its_own_folder() {
        assert_eq!(
            folder_of("/p/artifacts/pricing/index.html"),
            ("/p/artifacts/", "pricing/index.html")
        );
        assert_eq!(folder_of("/work/site/index.html"), ("/work/site/", "index.html"));
        assert_eq!(folder_of("/index.html"), ("/", "index.html"));
    }

    #[test]
    fn a_page_asks_for_nothing_hidden_or_outside() {
        assert!(is_inside("css/a.css"));
        for path in ["", ".env", "a/.git/config", "../b.html", "a//b", "/etc/passwd", "a/"] {
            assert!(!is_inside(path), "{path}");
        }
    }
}
