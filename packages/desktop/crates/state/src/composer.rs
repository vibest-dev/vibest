//! What the person writes to an agent: the words, and the files and pictures that go with them.

use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::identity::Field;

/// So many bytes the files of one message have at most, as vibestd takes them (SEND_FILES_LIMIT).
pub const FILES_LIMIT: usize = 25 * 1024 * 1024;

/// A file or a picture as it was when it was added.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attached {
    pub name: String,
    pub bytes: Arc<[u8]>,
    pub path: Option<PathBuf>,
}

impl Attached {
    /// What kind of picture it is, by its name; None for other files.
    pub fn picture(&self) -> Option<&'static str> {
        let (_, extension) = self.name.rsplit_once('.')?;
        Some(match extension.to_lowercase().as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            _ => return None,
        })
    }
}

/// Puts a file with those of a message, or says why it cannot go with them.
pub fn attach(files: &mut Vec<Attached>, file: Attached) -> Result<(), String> {
    let there: usize = files.iter().map(|file| file.bytes.len()).sum();
    if there + file.bytes.len() > FILES_LIMIT {
        return Err(format!("With {} the files are larger than 25 MB together", file.name));
    }
    files.push(file);
    Ok(())
}

/// Words, files, or both.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Letter {
    pub text: String,
    pub files: Vec<Attached>,
}

/// What was written in a field and not sent yet, as kept in `state.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Unsent {
    pub field: Field,
    #[serde(default)]
    pub words: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<PathBuf>,
}

impl Unsent {
    pub fn is_empty(&self) -> bool {
        self.words.trim().is_empty() && self.files.is_empty()
    }
}

impl Letter {
    /// This one, which came back into the field, and after it what was written there since.
    #[must_use]
    pub fn before(mut self, since: Self) -> Self {
        let words = [self.text.trim(), since.text.trim()];
        let words: Vec<&str> = words.into_iter().filter(|words| !words.is_empty()).collect();
        self.text = words.join("\n\n");
        self.files.extend(since.files);
        self
    }
}

/// The place of the "@" of the name that is being written before the caret, and what of it is there.
pub fn mention(text: &str, caret: usize) -> Option<(usize, &str)> {
    let before = text.get(..caret)?;
    let at = before.trim_end_matches(|letter: char| !letter.is_whitespace()).len();
    Some((at, before[at..].strip_prefix('@')?))
}

/// A file as a message names it.
pub fn mentioned(path: &str) -> String {
    match path.contains(char::is_whitespace) {
        true => format!("@\"{path}\" "),
        false => format!("@{path} "),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_written_from_its_sign_to_the_caret() {
        assert_eq!(mention("See @", 5), Some((4, "")));
        assert_eq!(mention("看\n@src/ma and more", 11), Some((4, "src/ma")));
        assert_eq!(mention("See @src then", 13), None);
        assert_eq!(mention("me@home", 7), None);
        assert_eq!(mentioned("src/main.rs"), "@src/main.rs ");
        assert_eq!(mentioned("my notes.md"), "@\"my notes.md\" ");
    }

    fn letter(text: &str, files: &[&str]) -> Letter {
        let files = files.iter().map(|name| Attached {
            name: name.to_string(),
            bytes: Arc::default(),
            path: None,
        });
        Letter {
            text: text.into(),
            files: files.collect(),
        }
    }

    #[test]
    fn what_comes_back_stands_before_what_was_written_since() {
        let back = letter("Go on", &["a.png"]);
        assert_eq!(back.clone().before(Letter::default()), back);
        let both = back.before(letter(" And then stop. ", &["b.png"]));
        assert_eq!(both, letter("Go on\n\nAnd then stop.", &["a.png", "b.png"]));
        assert_eq!(
            letter("", &["a.png"]).before(letter("See", &[])),
            letter("See", &["a.png"])
        );
    }

    #[test]
    fn files_go_with_a_message_as_long_as_vibestd_takes_them_together() {
        let half = |name: &str| Attached {
            name: name.into(),
            bytes: vec![0; FILES_LIMIT / 2].into(),
            path: None,
        };
        let mut files = vec![];
        assert_eq!(
            [half("a.png"), half("b.PDF")].map(|file| attach(&mut files, file)),
            [Ok(()), Ok(())]
        );
        let more = Attached {
            bytes: [0].into(),
            ..half("c.txt")
        };
        assert_eq!(
            attach(&mut files, more),
            Err("With c.txt the files are larger than 25 MB together".into())
        );
        let kinds = files.iter().map(Attached::picture);
        assert_eq!(kinds.collect::<Vec<_>>(), [Some("image/png"), None]);
    }

    #[test]
    fn unsent_drafts_keep_files_and_stay_readable_by_older_clients() {
        use crate::identity::RowId;
        use serde_json::{from_value, json};

        #[derive(Debug, PartialEq, Eq, Deserialize)]
        struct OlderClientUnsent {
            field: Field,
            words: String,
        }

        let first = Field::Message {
            row: RowId::session("here", "one"),
        };
        let second = Field::Message {
            row: RowId::session("here", "two"),
        };
        let old = json!({ "field": first, "words": "Look at @src" });
        let loaded: Unsent = from_value(old.clone()).unwrap();
        assert_eq!(
            loaded,
            Unsent {
                field: first.clone(),
                words: "Look at @src".into(),
                files: vec![],
            }
        );
        assert_eq!(json!(loaded), old);

        let files_only = Unsent {
            field: second.clone(),
            words: String::new(),
            files: vec![PathBuf::from("/tmp/poster.png")],
        };
        assert!(!files_only.is_empty());
        assert_eq!(
            json!(files_only),
            json!({ "field": second, "words": "", "files": ["/tmp/poster.png"] })
        );
        assert_eq!(from_value::<Unsent>(json!(files_only)).unwrap(), files_only);

        let list = json!([loaded, files_only]);
        let older: Vec<OlderClientUnsent> = from_value(list).unwrap();
        assert_eq!(
            older,
            vec![
                OlderClientUnsent {
                    field: first.clone(),
                    words: "Look at @src".into(),
                },
                OlderClientUnsent {
                    field: second,
                    words: String::new(),
                },
            ]
        );

        let blank = Unsent {
            field: first,
            words: "  \n ".into(),
            files: vec![],
        };
        assert!(blank.is_empty());
    }
}
