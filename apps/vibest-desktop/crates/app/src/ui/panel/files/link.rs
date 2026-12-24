//! A path in the text of a terminal leads to its file, on the machine of the terminal.

use std::path::Path;

use gpui_kit::component::WindowExt as _;
use gpui_kit::{App, Entity, Window};
use vibest_state::file_links::meanings;
use vibest_state::panel_tabs::PanelFile;

use super::super::library::is_markdown;
use super::change_panel;
use super::preview::image_format;
use crate::exec::Command;
use crate::store::Store;
use crate::ui::overlay::toast;

const PROBLEM: &str = "Cannot open this link";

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

/// Opens the file of a link in the Files page, at its lines. `folder` is the one the terminal is in. What the page
/// cannot show opens in its own program.
pub fn open(
    store: &Entity<Store>,
    on: Option<String>,
    folder: Option<&str>,
    link: &str,
    window: &mut Window,
    cx: &mut App,
) {
    let mut meanings = meanings(link);
    let paths = meanings.iter().map(|meaning| meaning.path.as_str());
    let argv: Vec<&str> = ["sh", "-c", FIND, "files"].into_iter().chain(paths).collect();
    let found = store.read(cx).exec().run(Command::new(on.as_deref(), folder, &argv));
    let (store, link) = (store.clone(), link.to_string());
    let opened = window.spawn(cx, async move |cx| {
        let found = found.await.map(|output| output.text());
        let _ = cx.update(|window, cx| {
            let text = match found {
                Ok(text) => text,
                Err(why) => return toast::failed(PROBLEM, why, window, cx),
            };
            let mut fields = text.splitn(3, '\0');
            let number: Option<usize> = fields.next().and_then(|number| number.parse().ok());
            let (Some(number), Some(kind), Some(path)) = (number, fields.next(), fields.next()) else {
                return toast::failed(PROBLEM, format!("There is no {link}"), window, cx);
            };
            match (kind, &on) {
                ("folder", Some(machine)) => {
                    return toast::failed(PROBLEM, format!("{path} is a folder on {machine}"), window, cx);
                }
                ("folder", None) => return cx.open_with_system(Path::new(path)),
                ("binary", None) if image_format(path).is_none() => return cx.open_with_system(Path::new(path)),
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
            store.update(cx, |store, cx| store.open_file(file, lines, cx));
            if as_source {
                change_panel(&store, |panel| panel.md_source = true, cx);
            }
            // The look into a terminal would cover the page.
            if window.has_active_dialog(cx) {
                window.close_dialog(cx);
            }
        });
    });
    opened.detach();
}
