//! From apps/vibest-desktop/crates/app/src/ui/panel/files/link.rs at 90756ef52; changed: a method of the store.
//!
//! A path in the text of a terminal leads to its file, on the machine of the terminal.

use vibest_state::file_links::meanings;
use vibest_state::panel_tabs::PanelFile;

use super::{Event, Store};
use crate::exec::{Command, Output};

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

fn is_image(path: &str) -> bool {
    let extension = path.rsplit_once('.').map(|(_, extension)| extension.to_lowercase());
    let images = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
    extension.is_some_and(|extension| images.contains(&extension.as_str()))
}

fn is_markdown(path: &str) -> bool {
    path.ends_with(".md") || path.ends_with(".markdown")
}

impl Store {
    /// Opens the file of a link in the Files page, at its lines. `folder` is the one the terminal is in, and `on` its
    /// machine. What the page cannot show opens in its own program.
    pub fn open_link(&self, on: Option<String>, folder: Option<String>, link: String) {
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
            // A document has no lines.
            let as_source = lines.is_some() && is_markdown(path);
            let file = PanelFile {
                path: path.into(),
                on,
                ..PanelFile::default()
            };
            store.open_file(file, lines);
            if let Some(project) = store.group().map(|group| group.key.clone()).filter(|_| as_source) {
                store.update_panel(&project, |panel| panel.focused_mut().md_source = true);
            }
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
