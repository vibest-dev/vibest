//! What a path in the text of a terminal means: `src/a.rs`, `src/a.rs:12:5`, `src/a.rs:5-12`, `src/a.rs#L5-L12` and
//! `file:///work/src/a.rs`.

use std::num::NonZeroUsize;
use std::ops::RangeInclusive;
use std::path::{Component, Path, PathBuf};

/// What a link may mean.
#[derive(Debug, PartialEq, Eq)]
pub struct Meaning {
    pub path: String,
    pub lines: Option<RangeInclusive<usize>>,
}

/// The path as it is written comes first: a name may end like a line.
pub fn meanings(link: &str) -> Vec<Meaning> {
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

/// The file in this folder that an address in Markdown leads to; None for one elsewhere, and for a page on the web.
pub fn path_in(folder: &str, address: &str) -> Option<String> {
    let path = address.strip_prefix("file://").unwrap_or(address);
    if path.contains("://") {
        return None;
    }
    let mut file = PathBuf::new();
    for part in Path::new(folder).join(decoded(path)).components() {
        match part {
            Component::ParentDir => {
                file.pop();
            }
            part => file.push(part),
        }
    }
    let is_inside = file.starts_with(folder) && file != Path::new(folder);
    is_inside.then(|| file.to_string_lossy().into_owned())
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

/// The path of an address: `%20` is a space.
pub fn decoded(path: &str) -> String {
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
