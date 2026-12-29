//! From apps/vibest-desktop/crates/app/src/ui/panel/files/link.rs at 90756ef52; changed: a method of the store, and the
//! files of a conversation.
//!
//! A path in the text of a terminal leads to its file, on the machine of the terminal.

use std::ops::RangeInclusive;
use std::path::Path;

use vibest_api::Target;
use vibest_state::file_links::meanings;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::panel_tabs::{FileMark, FileProject, PanelFile};

use super::chat_live::files_of;
use super::{Event, Page, Store};
use crate::exec::{Command, Output};
use crate::preview::is_image;
use crate::work::blocking;

/// Where a Markdown link or backtick file path resolves when opened.
#[derive(Clone, Debug, Default)]
pub struct LinkPlace {
    pub on: Option<String>,
    pub base: Option<String>,
    pub extra_roots: Vec<String>,
    pub project: Option<FileProject>,
    pub project_key: Option<ProjectKey>,
    pub vibest_project: Option<(String, String, String)>,
    pub prefer_project_base: bool,
}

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
            Ok(path) => store.open_found_in(LinkPlace::default(), path, true),
            Err(why) => store.fail(problem, why),
        };
        self.after(path, open).detach();
    }

    /// Opens a file already resolved on its machine (such as a shown Markdown picture) in the Files panel.
    pub fn open_file_link(&mut self, file: PanelFile, project_key: Option<ProjectKey>) {
        if let Some(project_key) = project_key
            && self.group().is_none_or(|group| group.key != project_key)
        {
            self.open(Page::Project(project_key));
        }
        self.open_file(file, None);
        self.events.push(Event::LinkOpened);
    }

    /// Opens the file of a link in the Files page, at its lines. `folder` is the one the terminal is in, and `on` its
    /// machine. What the page cannot show opens in its own program.
    pub fn open_link(&self, on: Option<String>, folder: Option<String>, link: String) {
        self.open_found_in(
            LinkPlace {
                on,
                base: folder,
                ..LinkPlace::default()
            },
            link,
            false,
        );
    }

    /// Opens a Markdown link or backtick file path in the Files page, checking `place.base` first and then
    /// `place.extra_roots`.
    pub fn open_link_in(&self, place: LinkPlace, link: String) {
        self.open_found_in(place, link, false);
    }

    fn open_found_in(&self, place: LinkPlace, link: String, is_attachment: bool) {
        let LinkPlace {
            on,
            mut base,
            mut extra_roots,
            mut project,
            project_key,
            vibest_project,
            prefer_project_base,
        } = place;
        let client = self.client.clone();
        let exec = self.exec.clone();
        let link_for_find = link.clone();
        let found = async move {
            if let Some((environment_id, project_id, label)) = vibest_project
                && (prefer_project_base || base.is_none())
                && let Ok(folder) = client
                    .project_current(&Target::project(&environment_id, &project_id))
                    .await
                && !folder.directory.is_empty()
            {
                base = Some(folder.directory.clone());
                if !extra_roots.iter().any(|root| root == &folder.directory) {
                    extra_roots.push(folder.directory.clone());
                }
                if project.is_none() {
                    project = Some(FileProject {
                        directory: folder.directory,
                        label,
                    });
                }
            }
            let parsed = meanings(&link_for_find);
            let mut candidates: Vec<(String, Option<RangeInclusive<usize>>)> = parsed
                .iter()
                .map(|meaning| (meaning.path.clone(), meaning.lines.clone()))
                .collect();
            for root in &extra_roots {
                if root.is_empty() || Some(root.as_str()) == base.as_deref() {
                    continue;
                }
                let root = root.trim_end_matches('/');
                for meaning in &parsed {
                    let raw = meaning.path.as_str();
                    if raw.is_empty()
                        || Path::new(raw).is_absolute()
                        || raw.starts_with("~/")
                        || raw.starts_with("$HOME/")
                        || raw.starts_with("$PWD/")
                    {
                        continue;
                    }
                    let joined = format!("{root}/{raw}");
                    if !candidates.iter().any(|(existing, _)| existing == &joined) {
                        candidates.push((joined, meaning.lines.clone()));
                    }
                }
            }
            let command = {
                let paths = candidates.iter().map(|(path, _)| path.as_str());
                let argv: Vec<&str> = ["sh", "-c", FIND, "files"].into_iter().chain(paths).collect();
                Command::new(on.as_deref(), base.as_deref(), &argv)
            };
            let output = exec.run(command).await;
            (output, candidates, project)
        };
        let open = move |store: &mut Self,
                         (found, candidates, project): (
            Result<Output, String>,
            Vec<(String, Option<RangeInclusive<usize>>)>,
            Option<FileProject>,
        )| {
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
            let lines = number
                .checked_sub(1)
                .and_then(|idx| candidates.get(idx))
                .and_then(|(_, lines)| lines.clone());
            let file_project = project.filter(|project| {
                let target = Path::new(path);
                let root = Path::new(&project.directory);
                target.starts_with(root) && target != root
            });
            if let Some(project_key) = project_key
                && store.group().is_none_or(|group| group.key != project_key)
            {
                store.open(Page::Project(project_key));
            }
            let file = PanelFile {
                path: path.into(),
                on,
                project: file_project,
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
