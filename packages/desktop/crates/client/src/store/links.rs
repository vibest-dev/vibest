//! From apps/vibest-desktop/crates/app/src/ui/panel/files/link.rs at 90756ef52; changed: a method of the store, and the
//! files of a conversation.
//!
//! A path in the text of a terminal leads to its file, on the machine of the terminal. Markdown links resolve through
//! the shared confined resolver and check their real target against the allowed roots before probing or reading.

use std::ops::RangeInclusive;
use std::path::Path;

use vibest_api::Target;
use vibest_state::file_links::{Meaning, meanings};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::markdown_files::{Scope, resolve_file_candidates};
use vibest_state::panel_tabs::{FileMark, PanelFile};

use super::chat_live::files_of;
use super::{Event, Page, Store};
use crate::exec::{Command, Output};
use crate::preview::is_image;
use crate::prose_files::{FIND_CONFINED, FoundFile, apply_folder, confined_command, confined_file};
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
            Ok(path) => store.open_found(None, None, vec![path], None, true),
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

    /// Opens the HTML page a chat list of page comments names, at the part `selector` names (at `line` where pages are
    /// not live). The page is found as a link of the conversation is.
    pub fn open_page_part(&mut self, pane: &RowId, path: &str, selector: Option<String>, line: Option<usize>) {
        let scope = crate::prose_files::scope_page_part(self, pane, path);
        let project_key = scope.project_key.clone();
        let mark = match selector {
            Some(selector) => Some(FileMark::PagePart { selector, line }),
            None => line.map(|n| FileMark::Lines(n..=n)),
        };
        let find = confined_file(self.client.clone(), self.exec.clone(), scope, path.to_owned());
        self.after(find, move |store, found| match found {
            FoundFile::Ready(file, _) => {
                if let Some(project_key) = project_key
                    && store.group().is_none_or(|group| group.key != project_key)
                {
                    store.open(Page::Project(project_key));
                }
                store.open_file(file, mark);
                store.events.push(Event::LinkOpened);
            }
            FoundFile::Missing(why) | FoundFile::Folder { why, .. } | FoundFile::Unavailable(why) => {
                store.fail("Couldn't open the page", why)
            }
        })
        .detach();
    }

    /// Opens the file of a link in the Files page, at its lines. `folder` is the one the terminal is in, and `on` its
    /// machine. A relative path that is not there is looked for in the folder of `vibest_project`, the
    /// [`Scope::vibest_project`] of the terminal's session. What the page cannot show opens in its own program. Of
    /// several `links`, the ways one path may read, the first that is there opens; a message names the first.
    pub fn open_link(
        &self,
        on: Option<String>,
        folder: Option<String>,
        links: Vec<String>,
        vibest_project: Option<(String, String, String)>,
    ) {
        self.open_found(on, folder, links, vibest_project, false);
    }

    fn open_found(
        &self,
        on: Option<String>,
        folder: Option<String>,
        links: Vec<String>,
        vibest_project: Option<(String, String, String)>,
        is_attachment: bool,
    ) {
        let client = self.client.clone();
        let exec = self.exec.clone();
        let machine = on.clone();
        let found = async move {
            let mut scope = Scope {
                vibest_project,
                ..Scope::default()
            };
            if let Some((environment_id, project_id, label)) = &scope.vibest_project {
                let dir = client
                    .project_current(&Target::project(environment_id, project_id))
                    .await
                    .ok()
                    .map(|folder| folder.directory);
                scope = apply_folder(&scope, dir.as_deref(), label);
            }
            let mut candidates: Vec<Meaning> = links.iter().flat_map(|link| meanings(link)).collect();
            for link in &links {
                let there = resolve_file_candidates(scope.base.as_deref(), &scope.root_refs(), link);
                candidates.extend(there.into_iter().map(|(path, lines)| Meaning { path, lines }));
            }
            let command = {
                let paths = candidates.iter().map(|meaning| meaning.path.as_str());
                let argv: Vec<&str> = ["sh", "-c", FIND, "files"].into_iter().chain(paths).collect();
                Command::new(machine.as_deref(), folder.as_deref(), &argv)
            };
            (exec.run(command).await, candidates, scope, links)
        };
        type FoundPath = (Result<Output, String>, Vec<Meaning>, Scope, Vec<String>);
        let open = move |store: &mut Self, (found, candidates, scope, links): FoundPath| match found {
            Ok(output) => store.finish_open_link(
                output,
                on,
                links.first().map_or("", String::as_str),
                |idx| candidates.get(idx).and_then(|meaning| meaning.lines.clone()),
                |path| scope.file_project_for(path),
                None,
                is_attachment,
            ),
            Err(why) => store.fail(PROBLEM, why),
        };
        self.after(found, open).detach();
    }

    /// Opens a Markdown link or file path strictly confined to `scope`'s allowed roots on `scope.machine`.
    pub fn open_markdown_link(&mut self, scope: Scope, link: String) {
        let Some(on) = scope.machine.panel_on() else {
            self.fail(PROBLEM, "This machine cannot be reached".to_owned());
            return;
        };
        let client = self.client.clone();
        let exec = self.exec.clone();
        let link_for_find = link.clone();
        let found = async move {
            let effective = if let Some((environment_id, project_id, label)) = &scope.vibest_project {
                let dir = client
                    .project_current(&Target::project(environment_id, project_id))
                    .await
                    .ok()
                    .map(|folder| folder.directory);
                apply_folder(&scope, dir.as_deref(), label)
            } else {
                scope
            };
            let (candidates, command) = {
                let roots = effective.root_refs();
                let candidates = resolve_file_candidates(effective.base.as_deref(), &roots, &link_for_find);
                let command = (!roots.is_empty() && !candidates.is_empty()).then(|| {
                    confined_command(
                        on.as_deref(),
                        FIND_CONFINED,
                        "markdown-link",
                        &roots,
                        candidates.iter().map(|(path, _)| path.as_str()),
                    )
                });
                (candidates, command)
            };
            let output = match command {
                Some(command) => Some(exec.run(command).await),
                None => None,
            };
            (output, candidates, effective)
        };
        type FoundLink = (
            Option<Result<Output, String>>,
            Vec<(String, Option<RangeInclusive<usize>>)>,
            Scope,
        );
        let open = move |store: &mut Self, (found, candidates, effective): FoundLink| {
            let output = match found {
                Some(Ok(output)) => output,
                Some(Err(why)) => return store.fail(PROBLEM, why),
                None => return store.fail(PROBLEM, format!("Cannot open {link}")),
            };
            let on = effective.machine.panel_on().flatten();
            let project_key = effective.project_key.clone();
            store.finish_open_link(
                output,
                on,
                &link,
                |idx| candidates.get(idx).and_then(|(_, lines)| lines.clone()),
                |path| effective.file_project_for(path),
                project_key,
                false,
            );
        };
        self.after(found, open).detach();
    }

    #[allow(clippy::too_many_arguments)]
    fn finish_open_link(
        &mut self,
        output: Output,
        on: Option<String>,
        link: &str,
        lines_of: impl FnOnce(usize) -> Option<RangeInclusive<usize>>,
        project_of: impl FnOnce(&str) -> Option<vibest_state::panel_tabs::FileProject>,
        project_key: Option<ProjectKey>,
        is_attachment: bool,
    ) {
        let text = output.text();
        let mut fields = text.splitn(3, '\0');
        let number: Option<usize> = fields.next().and_then(|number| number.parse().ok());
        let (Some(number), Some(kind), Some(path)) = (number, fields.next(), fields.next()) else {
            return self.fail(PROBLEM, format!("There is no {link}"));
        };
        match (kind, &on) {
            ("folder", Some(machine)) => return self.fail(PROBLEM, format!("{path} is a folder on {machine}")),
            ("folder", None) => return self.open_outside(path),
            ("binary", None) if !is_image(path) => return self.open_outside(path),
            _ => {}
        }
        let lines = number.checked_sub(1).and_then(lines_of);
        let project = project_of(path);
        if let Some(project_key) = project_key
            && self.group().is_none_or(|group| group.key != project_key)
        {
            self.open(Page::Project(project_key));
        }
        let file = PanelFile {
            path: path.into(),
            on,
            project,
            is_attachment,
            ..PanelFile::default()
        };
        self.open_file(file, lines.map(FileMark::Lines));
        self.events.push(Event::LinkOpened);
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
