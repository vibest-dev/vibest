//! Reads the files that the person adds to a message.

use std::path::{Path, PathBuf};

use vibest_state::composer::{Attached, FILES_LIMIT};

use crate::store::Store;
use crate::work::{Job, blocking};

/// Each file, or why it cannot go with a message.
pub type Read = Vec<Result<Attached, String>>;

pub fn read(store: &Store, paths: Vec<PathBuf>) -> Job<Read> {
    let read = move || paths.iter().map(|path| one(path)).collect();
    store.work().start(blocking(read))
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
    fn a_file_is_read_whole_and_a_folder_is_refused() {
        let here = Path::new(env!("CARGO_MANIFEST_DIR"));
        let file = one(&here.join("Cargo.toml")).unwrap();
        assert_eq!(file.name, "Cargo.toml");
        assert!(file.bytes.starts_with(b"[package]"));
        assert_eq!(one(&here.join("src")).unwrap_err(), "src is a folder");
        assert!(one(&here.join("gone.png")).unwrap_err().starts_with("gone.png: "));
    }
}
