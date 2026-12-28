//! From apps/vibest-desktop/crates/app/src/ui/panel/files/link.rs at 90756ef52; changed: a method of the store, and the
//! files of a conversation.
//!
//! A path in the text of a terminal leads to its file, on the machine of the terminal.

use std::path::Path;
use std::sync::Arc;
use vibest_state::identity::RowId;

use vibest_state::file_links::meanings;
use vibest_state::panel_tabs::{FileMark, PanelFile};

use super::chat_live::files_of;
use super::{Event, Store};
use crate::exec::{Command, Output};
use crate::preview::{Content, is_image, read_file};
use crate::work::blocking;

const PROBLEM: &str = "Cannot open this link";
/// Opens a file or a folder of this computer in its own program.
const OPEN: &str = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };

/// Looks for each path of its arguments, and tells of the first that is there: which one it is, what it is, and where.
const FIND: &str = r#"export LC_ALL=C; n=0
for path do
  n=$((n+1))
  case $path in
    "~/"*) path=$HOME/${path#"~/"} ;;
    '$HOME/'*) path=$HOME/${path#'$HOME/'} ;;
    '$PWD/'*) path=${path#'$PWD/'} ;;
  esac
  if [ -d "$path" ]; then
    kind=folder; path=$(cd "$path" && pwd)
  elif [ -e "$path" ]; then
    kind=text
    [ "$(head -c 8000 "$path" | wc -c)" = "$(head -c 8000 "$path" | tr -d '\000' | wc -c)" ] || kind=binary
    folder=$(cd "$(dirname "$path")" && pwd)
    path=${folder%/}/$(basename "$path")
  else
    continue
  fi
  printf '%s\0%s\0%s' "$n" "$kind" "$path"
  exit
done
exit 3"#;

/// Writes a file of a conversation where the programs of this computer find it, and tells where that is.
fn put(folder: &str, name: &str, bytes: &[u8]) -> std::io::Result<String> {
    let folder = std::env::temp_dir().join("vibest-files").join(folder);
    let path = folder.join(Path::new(name).file_name().unwrap_or("File".as_ref()));
    std::fs::create_dir_all(folder)?;
    std::fs::write(&path, bytes)?;
    Ok(path.to_string_lossy().into_owned())
}

impl Store {
    /// Opens a file that stands in the conversation of a pane, as a link to it would.
    pub fn open_chat_file(&self, pane: &RowId, part: &str, name: &str) {
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        // One that was just sent is still here.
        let sent = self.chat_file(pane, part).cloned();
        let message = self.chat(pane).and_then(|chat| chat.message_with_file(part));
        let message = message.unwrap_or_default().to_owned();
        let part = part.to_owned();
        let folder = format!("{session_id}-{part}").replace([':', '/'], "-");
        let (name, problem) = (name.to_owned(), format!("Couldn't open {name}"));
        let path = async move {
            let bytes = match sent {
                Some(bytes) => bytes,
                None => {
                    let message = client.session_message_get(&target, &session_id, &message, &part).await;
                    let files = files_of(&message.map_err(|error| error.message())?);
                    let bytes = files
                        .into_iter()
                        .find_map(|(each, bytes)| (each == part).then_some(bytes));
                    bytes.ok_or("Vibest has no file there")?
                }
            };
            let put = blocking(move || put(&folder, &name, &bytes)).await;
            put.map_err(|error| error.to_string())
        };
        let open = move |store: &mut Self, path: Result<String, String>| match path {
            Ok(path) => store.open_found(None, None, path, true),
            Err(why) => store.fail(problem, why),
        };
        self.after(path, open).detach();
    }

    /// Reads a picture on the machine of a pane that the words of its conversation name, for `chat_file` by this `name`.
    pub fn read_named_picture(&self, pane: &RowId, name: &str, path: &str) {
        let Some((_, on)) = self.folder_of(pane) else {
            return;
        };
        let file = PanelFile {
            path: path.into(),
            on,
            ..PanelFile::default()
        };
        let (pane, name) = (pane.to_owned(), name.to_owned());
        let take = move |store: &mut Self, content: Content| {
            // One that cannot be read is a picture without content, so that its place says so.
            let bytes = match content {
                Content::Image(bytes) => bytes,
                _ => Arc::default(),
            };
            if let Some(reading) = store.reading_mut(&pane) {
                reading.files.insert(name, bytes);
            }
        };
        self.after(read_file(&self.exec, &file), take).detach();
    }

    /// Opens the file of a link in the Files page, at its lines. `folder` is the one the terminal is in, and `on` its
    /// machine. What the page cannot show opens in its own program.
    pub fn open_link(&self, on: Option<String>, folder: Option<String>, link: String) {
        self.open_found(on, folder, link, false);
    }

    fn open_found(&self, on: Option<String>, folder: Option<String>, link: String, is_attachment: bool) {
        let mut meanings = meanings(&link);
        let paths = meanings.iter().map(|meaning| meaning.path.as_str());
        let argv: Vec<&str> = ["sh", "-c", FIND, "files"].into_iter().chain(paths).collect();
        let found = self.exec.run(Command::new(on.as_deref(), folder.as_deref(), &argv));
        let open = move |store: &mut Self, found: Result<Output, String>| {
            let text = match found {
                Ok(output) => output.text(),
                Err(why) => return store.fail(PROBLEM, why),
            };
            let mut fields = text.splitn(3, '\0');
            let number: Option<usize> = fields.next().and_then(|number| number.parse().ok());
            let (Some(number), Some(kind), Some(path)) = (number, fields.next(), fields.next()) else {
                return store.fail(PROBLEM, format!("There is no {link}"));
            };
            match (kind, &on) {
                ("folder", Some(machine)) => {
                    return store.fail(PROBLEM, format!("{path} is a folder on {machine}"));
                }
                ("folder", None) => return store.open_outside(path),
                ("binary", None) if !is_image(path) => return store.open_outside(path),
                _ => {}
            }
            let lines = meanings.swap_remove(number - 1).lines;
            let file = PanelFile {
                path: path.into(),
                on,
                is_attachment,
                ..PanelFile::default()
            };
            store.open_file(file, lines.map(FileMark::Lines));
            store.events.push(Event::LinkOpened);
        };
        self.after(found, open).detach();
    }

    fn open_outside(&self, path: &str) {
        let opened = self.exec.run(Command::new(None, None, &[OPEN, path]));
        let tell = |store: &mut Self, opened: Result<Output, String>| match opened {
            Ok(output) if output.ok() => {}
            Ok(output) => store.fail(PROBLEM, output.stderr),
            Err(why) => store.fail(PROBLEM, why),
        };
        self.after(opened, tell).detach();
    }
}
