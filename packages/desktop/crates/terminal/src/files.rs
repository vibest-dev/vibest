//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: a file of its own, and an image on the clipboard is a PNG already.
//!
//! Files and images on their way into a terminal: what is dropped or pasted, copied to the terminal's machine first when
//! that is another one.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::drag_paths;
use crate::hc::{self, Core};

/// Whether the terminal at `address` runs on another machine.
pub(crate) fn remote(address: &str) -> bool {
    address.contains('/')
}

/// A live macOS screenshot thumbnail, dropped before it saved.
///
/// macOS writes such an image into a private `NSIRD_*` directory under
/// `TemporaryItems` and grants read access to it only to the app that received
/// the drop, and only until the thumbnail saves.
fn is_temporary_screenshot(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    path.ancestors().skip(1).any(|directory| {
        directory
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("NSIRD_"))
            && directory
                .parent()
                .and_then(Path::file_name)
                .is_some_and(|name| name == "TemporaryItems")
    })
}

/// Whether these bytes are an image the pane can open.
fn is_image_bytes(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(&[0xff, 0xd8, 0xff])
}

/// Copies a live screenshot thumbnail somewhere a pane can read, and pastes
/// that path instead.
///
/// macOS gives read access to the thumbnail's temporary file only to the app
/// that received the drop; a pane's processes are children of the Herdr
/// daemon, not of this app, so they cannot open it, and the file is gone
/// within seconds. This app can read it now, so it copies the bytes into the
/// temp directory and the pane gets a path that stays readable.
pub(crate) fn stage_temporary_screenshot(paths: &[PathBuf]) -> Option<Vec<PathBuf>> {
    let [path] = paths else {
        return None;
    };
    if !is_temporary_screenshot(path) {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    if !is_image_bytes(&bytes) {
        return None;
    }
    let directory = std::env::temp_dir().join("herdr-drops");
    std::fs::create_dir_all(&directory).ok()?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_millis();
    let name = path.file_name()?.to_str()?;
    let staged = directory.join(format!("{stamp}-{name}"));
    std::fs::write(&staged, &bytes).ok()?;
    Some(vec![staged])
}

/// Why the core refused a file, or what went wrong on the way.
fn put_refusal(error: &anyhow::Error) -> String {
    let refused = error
        .downcast_ref::<hc::RpcError>()
        .and_then(|e| e.0["message"].as_str());
    refused.map_or_else(|| format!("{error:#}"), str::to_owned)
}

pub(crate) fn refusal_notice(refused: &[(String, String)]) -> Option<(String, String)> {
    match refused {
        [] => None,
        [(name, why)] => Some((format!("Couldn't send {name}"), why.clone())),
        many => {
            let mut why: Vec<&str> = many.iter().map(|(_, w)| w.as_str()).collect();
            why.dedup();
            Some((format!("Couldn't send {} files", many.len()), why.join("; ")))
        }
    }
}

/// The pasted image as a file, to be copied to another machine.
pub(crate) fn image_file(png: &[u8]) -> Option<PathBuf> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_nanos();
    let path = std::env::temp_dir().join(format!("herdr-paste-{stamp}.png"));
    std::fs::write(&path, png).ok()?;
    Some(path)
}

/// What came of copying files to the terminal's machine.
pub(crate) struct Sent {
    /// Their paths there.
    pub there: Vec<String>,
    /// The name of each file that did not go, and why.
    pub refused: Vec<(String, String)>,
}

/// Copies files beside the terminal, on its machine. `copies`: the local files were only for sending.
pub(crate) fn send(core: &Core, address: &str, paths: &[PathBuf], copies: bool) -> Sent {
    let (mut there, mut refused) = (Vec::new(), Vec::new());
    for path in paths {
        let name = || {
            if copies {
                "the pasted image".to_owned()
            } else {
                path.file_name()
                    .unwrap_or(path.as_os_str())
                    .to_string_lossy()
                    .into_owned()
            }
        };
        if let Some(why) = drag_paths::upload_refusal(path) {
            refused.push((name(), why.to_owned()));
            continue;
        }
        let put = core.put(address, path);
        if copies {
            std::fs::remove_file(path).ok();
        }
        match put {
            Ok(path) => there.push(path),
            Err(why) => refused.push((name(), put_refusal(&why))),
        }
    }
    Sent { there, refused }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_file_the_core_refuses_is_named_with_its_reason() {
        let big = json!({"hint": "see `hc schema`", "kind": "invalid_params", "message": "too big to send to studio (16 MB at most)"});
        let why = put_refusal(&anyhow::Error::new(hc::RpcError(big)).context("terminal.put"));
        assert_eq!(why, "too big to send to studio (16 MB at most)");
        assert_eq!(put_refusal(&anyhow::anyhow!("no such machine")), "no such machine");
        assert_eq!(refusal_notice(&[]), None);
        assert_eq!(
            refusal_notice(&[("clip.mp4".into(), why.clone())]),
            Some(("Couldn't send clip.mp4".into(), why.clone()))
        );
        let two = refusal_notice(&[("a.mp4".into(), why.clone()), ("b.mov".into(), why.clone())]).unwrap();
        assert_eq!(two.0, "Couldn't send 2 files");
        assert_eq!(two.1, why);
    }

    #[test]
    fn a_screenshot_thumbnail_is_staged_where_a_pane_can_read_it() {
        let root = std::env::temp_dir().join(format!("herdr-drop-test-{}", std::process::id()));
        let thumbnail =
            root.join("T/TemporaryItems/NSIRD_screencaptureui_vKTdfp/Screenshot 2026-10-16 at 2.09.54 PM.png");
        std::fs::create_dir_all(thumbnail.parent().unwrap()).unwrap();
        std::fs::write(&thumbnail, b"\x89PNG\r\n\x1a\nrest").unwrap();
        assert!(is_temporary_screenshot(&thumbnail));
        let staged = stage_temporary_screenshot(std::slice::from_ref(&thumbnail)).expect("staged");
        assert_eq!(staged.len(), 1);
        assert!(staged[0].starts_with(std::env::temp_dir().join("herdr-drops")));
        assert_ne!(staged[0], thumbnail);
        assert_eq!(std::fs::read(&staged[0]).unwrap(), b"\x89PNG\r\n\x1a\nrest");
        std::fs::remove_dir_all(&root).ok();
        std::fs::remove_file(&staged[0]).ok();
    }

    #[test]
    fn other_drops_are_left_alone() {
        // A saved screenshot is readable by the pane's processes.
        assert!(!is_temporary_screenshot(&PathBuf::from(
            "/Users/me/Desktop/Screenshot.png"
        )));
        // A look-alike directory, the wrong parent, and a relative path.
        assert!(!is_temporary_screenshot(&PathBuf::from(
            "/T/TemporaryItems/NSIRDx/a.png"
        )));
        assert!(!is_temporary_screenshot(&PathBuf::from(
            "/T/Items/NSIRD_screencaptureui_x/a.png"
        )));
        assert!(!is_temporary_screenshot(&PathBuf::from("TemporaryItems/NSIRD_x/a.png")));
        // One file at a time: a multi-file drop keeps its paths.
        let many = vec![PathBuf::from("/a.png"), PathBuf::from("/b.png")];
        assert!(stage_temporary_screenshot(&many).is_none());
        // A file that is not an image is not staged either.
        let root = std::env::temp_dir().join(format!("vibest-drop-test-{}", std::process::id()));
        let notes = root.join("T/TemporaryItems/NSIRD_x/notes.txt");
        std::fs::create_dir_all(notes.parent().unwrap()).unwrap();
        std::fs::write(&notes, b"hello").unwrap();
        assert!(stage_temporary_screenshot(std::slice::from_ref(&notes)).is_none());
        std::fs::remove_dir_all(&root).ok();
    }
}
