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
    Files(Job<Vec<Result<Attached, String>>>),
    Picture(Arc<[u8]>),
}

impl Adding {
    pub fn files(&mut self, paths: Vec<PathBuf>, work: &Work) {
        let read = move || paths.iter().map(|path| one(path)).collect();
        self.0.push_back(Added::Files(work.start(blocking(read))));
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
                Added::Files(mut job) => job.take().unwrap_or_default(),
                Added::Picture(bytes) => {
                    let name = format!("picture-{}.png", files.len() + 1);
                    vec![Ok(Attached { name, bytes })]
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
            Self::Files(job) => job.is_ready(),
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
    Ok(Attached { name, bytes })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_added_while_files_are_read_comes_after_them_and_has_the_number_of_its_place() {
        let (done, job) = Job::answered();
        let mut adding = Adding(VecDeque::from([Added::Files(job)]));
        let mut files = vec![];
        adding.picture(Arc::default());
        assert!(!adding.is_ready());
        assert!(adding.put(&mut files).is_empty());
        assert!(files.is_empty());

        let file = |name: &str| Attached {
            name: name.into(),
            bytes: Arc::default(),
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
        let file = one(&here.join("Cargo.toml")).unwrap();
        assert_eq!(file.name, "Cargo.toml");
        assert!(file.bytes.starts_with(b"[package]"));
        assert_eq!(one(&here.join("src")).unwrap_err(), "src is a folder");
        assert!(one(&here.join("gone.png")).unwrap_err().starts_with("gone.png: "));
    }
}
