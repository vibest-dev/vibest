//! The files and pictures that the person adds to a message.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use vibest_state::composer::{Attached, FILES_LIMIT, attach};

use crate::work::{Job, Work, blocking};

/// What was added to a message and does not stand with its files yet, in the order it was added. Files take a while to be
/// read, and what was added after them waits for them.
#[derive(Default)]
pub struct Adding(VecDeque<Added>);

enum Added {
    /// Each file, or why it cannot go with a message.
    Files {
        paths: Vec<PathBuf>,
        job: Job<Vec<Result<Attached, String>>>,
    },
    Picture(Arc<[u8]>),
}

fn absolute(path: &Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

impl Adding {
    pub fn files(&mut self, paths: Vec<PathBuf>, work: &Work) {
        let paths: Vec<PathBuf> = paths.into_iter().map(|path| absolute(&path)).collect();
        let to_read = paths.clone();
        let read = move || to_read.iter().map(|path| one(path)).collect();
        self.0.push_back(Added::Files {
            paths,
            job: work.start(blocking(read)),
        });
    }

    /// Reads files that were attached before a restart, skipping any whose path no longer exists.
    pub fn restore(&mut self, paths: Vec<PathBuf>, work: &Work) {
        if paths.is_empty() {
            return;
        }
        let paths: Vec<PathBuf> = paths.into_iter().map(|path| absolute(&path)).collect();
        let to_read = paths.clone();
        let read = move || to_read.iter().filter_map(|path| one(path).ok().map(Ok)).collect();
        self.0.push_back(Added::Files {
            paths,
            job: work.start(blocking(read)),
        });
    }

    pub fn pending_paths(&self) -> impl Iterator<Item = &PathBuf> {
        self.0.iter().flat_map(|added| match added {
            Added::Files { paths, .. } => paths.as_slice(),
            Added::Picture(_) => &[],
        })
    }

    /// A picture without a name. It is named by its place, which it has once all before it is read.
    pub fn picture(&mut self, png: Arc<[u8]>) {
        self.0.push_back(Added::Picture(png));
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether `put` takes something. A slot is read for this and changed only then.
    pub fn is_ready(&self) -> bool {
        self.0.front().is_some_and(Added::is_read)
    }

    /// Puts what is read with the files of the message, and says what cannot go with them.
    pub fn put(&mut self, files: &mut Vec<Attached>) -> Vec<String> {
        let mut refusals = vec![];
        while let Some(added) = self.0.pop_front_if(|added| added.is_read()) {
            let read = match added {
                Added::Files { mut job, .. } => job.take().unwrap_or_default(),
                Added::Picture(bytes) => {
                    let name = format!("picture-{}.png", files.len() + 1);
                    vec![Ok(Attached {
                        name,
                        bytes,
                        path: None,
                    })]
                }
            };
            let put = read.into_iter().map(|file| attach(files, file?));
            refusals.extend(put.filter_map(Result::err));
        }
        refusals
    }
}

impl Added {
    fn is_read(&self) -> bool {
        match self {
            Self::Files { job, .. } => job.is_ready(),
            Self::Picture(_) => true,
        }
    }
}

fn one(path: &Path) -> Result<Attached, String> {
    let name = path.file_name().unwrap_or(path.as_os_str());
    let name = name.to_string_lossy().into_owned();
    let failed = |error: std::io::Error| format!("{name}: {error}");
    let about = path.metadata().map_err(failed)?;
    if about.is_dir() {
        return Err(format!("{name} is a folder"));
    }
    if about.len() > FILES_LIMIT as u64 {
        return Err(format!("{name} is larger than 25 MB"));
    }
    let bytes = std::fs::read(path).map_err(failed)?.into();
    let path = Some(absolute(path));
    Ok(Attached { name, bytes, path })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_added_while_files_are_read_comes_after_them_and_has_the_number_of_its_place() {
        let (done, job) = Job::answered();
        let mut adding = Adding(VecDeque::from([Added::Files { paths: vec![], job }]));
        let mut files = vec![];
        adding.picture(Arc::default());
        assert!(!adding.is_ready());
        assert!(adding.put(&mut files).is_empty());
        assert!(files.is_empty());

        let file = |name: &str| Attached {
            name: name.into(),
            bytes: Arc::default(),
            path: None,
        };
        let read = vec![Ok(file("a.md")), Err("src is a folder".into()), Ok(file("b.png"))];
        done.send(read).unwrap();
        assert!(adding.is_ready());
        assert_eq!(adding.put(&mut files), ["src is a folder"]);
        assert_eq!(files, [file("a.md"), file("b.png"), file("picture-3.png")]);
        assert!(adding.is_empty());
    }

    #[test]
    fn a_file_is_read_whole_and_a_folder_is_refused() {
        let here = Path::new(env!("CARGO_MANIFEST_DIR"));
        let cargo_toml = here.join("Cargo.toml");
        let file = one(&cargo_toml).unwrap();
        assert_eq!(file.name, "Cargo.toml");
        assert!(file.bytes.starts_with(b"[package]"));
        assert_eq!(file.path, Some(absolute(&cargo_toml)));
        assert_eq!(one(&here.join("src")).unwrap_err(), "src is a folder");
        assert!(one(&here.join("gone.png")).unwrap_err().starts_with("gone.png: "));
    }

    #[tokio::test]
    async fn restored_files_keep_existing_paths_and_silently_skip_missing_ones() {
        let here = Path::new(env!("CARGO_MANIFEST_DIR"));
        let existing = here.join("Cargo.toml");
        let missing = here.join("missing-draft-file.png");
        let work = Work::new(tokio::runtime::Handle::current(), Arc::new(|| {}));
        let mut adding = Adding::default();
        adding.restore(vec![existing.clone(), missing.clone()], &work);
        assert_eq!(
            adding.pending_paths().cloned().collect::<Vec<_>>(),
            vec![absolute(&existing), absolute(&missing)]
        );
        while !adding.is_ready() {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        let mut files = vec![];
        let refusals = adding.put(&mut files);
        assert!(refusals.is_empty());
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "Cargo.toml");
        assert_eq!(files[0].path, Some(absolute(&existing)));
        assert!(adding.is_empty());
    }
}
