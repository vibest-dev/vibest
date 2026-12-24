//! A path in the text of a terminal leads to its file, on the machine of the terminal: `src/a.rs`, `src/a.rs:12:5`,
//! `src/a.rs:5-12`, `src/a.rs#L5-L12` and `file:///work/src/a.rs`.

use std::num::NonZeroUsize;
use std::ops::RangeInclusive;
use std::path::Path;

use gpui_kit::component::WindowExt as _;
use gpui_kit::{App, Entity, Window};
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

/// What a link may mean.
#[derive(Debug, PartialEq, Eq)]
struct Meaning {
    path: String,
    lines: Option<RangeInclusive<usize>>,
}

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

/// The path as it is written comes first: a name may end like a line.
fn meanings(link: &str) -> Vec<Meaning> {
    let address = link.strip_prefix("file:").map(|rest| match rest.strip_prefix("//") {
        // The machine it names is the one the terminal is on.
        Some(rest) => &rest[rest.find('/').unwrap_or(rest.len())..],
        None => rest,
    });
    let read = |path: &str| match address {
        Some(_) => decoded(path),
        None => path.into(),
    };
    let written = address.unwrap_or(link);
    // The end of a sentence.
    let (path, lines) = split_lines(written.strip_suffix('.').unwrap_or(written));
    let mut meanings = vec![Meaning {
        path: read(written),
        lines: None,
    }];
    if path != written {
        meanings.push(Meaning {
            path: read(path),
            lines,
        });
    }
    meanings
}

/// The path, and the lines that are written after it.
fn split_lines(text: &str) -> (&str, Option<RangeInclusive<usize>>) {
    if let Some((path, anchor)) = text.rsplit_once("#L")
        && let Some(lines) = lines_of(anchor)
    {
        return (path, Some(lines));
    }
    let Some((path, last)) = text.rsplit_once(':') else {
        return (text, None);
    };
    let Some(lines) = lines_of(last) else {
        return (text, None);
    };
    // Of `12:5` the last one is the column.
    match path.rsplit_once(':').map(|(path, line)| (path, lines_of(line))) {
        Some((path, Some(lines))) => (path, Some(lines)),
        _ => (path, Some(lines)),
    }
}

/// `5`, `5-12` or `5-L12`.
fn lines_of(text: &str) -> Option<RangeInclusive<usize>> {
    let (first, last) = text.split_once('-').unwrap_or((text, text));
    let first = first.parse::<NonZeroUsize>().ok()?.get();
    let last: usize = last.strip_prefix('L').unwrap_or(last).parse().ok()?;
    Some(first..=last.max(first))
}

/// The path of a `file:` address: `%20` is a space.
fn decoded(path: &str) -> String {
    let mut bytes = Vec::with_capacity(path.len());
    let mut rest = path.as_bytes();
    while let Some((byte, after)) = rest.split_first() {
        let code = after
            .get(..2)
            .filter(|_| *byte == b'%')
            .and_then(|code| u8::from_str_radix(str::from_utf8(code).ok()?, 16).ok());
        bytes.push(code.unwrap_or(*byte));
        rest = if code.is_some() { &after[2..] } else { after };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_names_a_path_and_its_lines() {
        for (link, path, lines) in [
            ("src/a.rs:12", "src/a.rs", Some(12..=12)),
            ("src/a.rs:12:5", "src/a.rs", Some(12..=12)),
            ("src/a.rs:5-12", "src/a.rs", Some(5..=12)),
            ("src/a.rs#L5-L12", "src/a.rs", Some(5..=12)),
            ("src/a.rs#L5.", "src/a.rs", Some(5..=5)),
            ("src/a.rs.", "src/a.rs", None),
            ("file://mini/srv/a%20b.rs#L4", "/srv/a b.rs", Some(4..=4)),
        ] {
            let path = path.to_string();
            assert_eq!(meanings(link).pop(), Some(Meaning { path, lines }), "{link}");
        }
        let written = |link: &str| meanings(link).swap_remove(0).path;
        assert_eq!(written("src/a.rs:12"), "src/a.rs:12");
        assert_eq!(written("file:///srv/a%20b.rs"), "/srv/a b.rs");
        assert_eq!(meanings("src/a.rs").len(), 1);
    }
}
