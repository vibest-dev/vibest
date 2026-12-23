//! library.ts: the files and folders of a project on the Library page.

use std::collections::{HashMap, HashSet};

use jiff::{Timestamp, tz::TimeZone};
use serde::{Deserialize, Serialize};

use crate::model::locale_compare;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryEntry {
    /// From the folder of the project.
    pub path: String,
    pub dir: bool,
    pub size: u64,
    /// In milliseconds.
    pub modified: i64,
}

/// The entries as the shell lists them: `f <size> <seconds> <path>`, or `d` for a folder.
pub fn library_entries(output: &str) -> Vec<LibraryEntry> {
    let entry = |line: &str| {
        let mut fields = line.splitn(4, ' ');
        let dir = match fields.next()? {
            "d" => true,
            "f" => false,
            _ => return None,
        };
        let size = fields.next()?.parse().ok()?;
        let seconds: i64 = fields.next()?.parse().ok()?;
        Some(LibraryEntry {
            path: fields.next()?.into(),
            dir,
            size,
            modified: seconds * 1000,
        })
    };
    output.lines().filter_map(entry).collect()
}

pub fn recent_files(entries: &[LibraryEntry]) -> Vec<&LibraryEntry> {
    let mut files: Vec<&LibraryEntry> = entries.iter().filter(|entry| !entry.dir).collect();
    files.sort_by_key(|entry| std::cmp::Reverse(entry.modified));
    files.truncate(5);
    files
}

/// The key of an open folder among the panel's flipped groups.
pub fn folder_key(path: &str) -> String {
    format!("library:{path}")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LibraryColumn {
    Name,
    Size,
    Modified,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibrarySort {
    pub column: LibraryColumn,
    pub descending: bool,
}

impl LibrarySort {
    /// The order after a click on the head of a column: a second click turns it around.
    pub fn clicked(self, column: LibraryColumn) -> LibrarySort {
        LibrarySort {
            column,
            descending: if self.column == column {
                !self.descending
            } else {
                column != LibraryColumn::Name
            },
        }
    }

    fn compare(self, a: &LibraryEntry, b: &LibraryEntry) -> std::cmp::Ordering {
        let order = match self.column {
            LibraryColumn::Size if !a.dir => a.size.cmp(&b.size),
            LibraryColumn::Modified => a.modified.cmp(&b.modified),
            LibraryColumn::Name | LibraryColumn::Size => std::cmp::Ordering::Equal,
        }
        .then_with(|| locale_compare(&a.path, &b.path));
        let order = if self.descending { order.reverse() } else { order };
        // Folders stay on top.
        b.dir.cmp(&a.dir).then(order)
    }
}

/// The rows of the list: what is in a folder comes under it while its key is in `expanded`.
pub fn library_rows<'a>(
    entries: &'a [LibraryEntry],
    expanded: &HashSet<String>,
    sort: LibrarySort,
) -> Vec<&'a LibraryEntry> {
    let mut children: HashMap<&str, Vec<&LibraryEntry>> = HashMap::new();
    for entry in entries {
        let folder = entry.path.rsplit_once('/').map_or("", |(folder, _)| folder);
        children.entry(folder).or_default().push(entry);
    }
    for list in children.values_mut() {
        list.sort_by(|a, b| sort.compare(b, a));
    }
    // The rows that are still to come, the next one last.
    let mut waiting = children.remove("").unwrap_or_default();
    let mut rows = vec![];
    while let Some(entry) = waiting.pop() {
        rows.push(entry);
        if entry.dir && expanded.contains(&folder_key(&entry.path)) {
            waiting.extend(children.remove(entry.path.as_str()).unwrap_or_default());
        }
    }
    rows
}

/// `Feb 3`, in the time zone of this computer.
pub fn modified_date(millis: i64) -> String {
    Timestamp::from_millisecond(millis)
        .map(|at| at.to_zoned_datetime(TimeZone::system()).strftime("%b %-d").to_string())
        .unwrap_or_default()
}

pub fn file_size(bytes: u64) -> String {
    const UNIT: f64 = 1024.;
    let kilobytes = bytes as f64 / UNIT;
    let (size, unit) = match kilobytes {
        ..1. => return format!("{bytes} B"),
        ..UNIT => (kilobytes, "KB"),
        ..1_048_576. => (kilobytes / UNIT, "MB"),
        _ => (kilobytes / UNIT / UNIT, "GB"),
    };
    let size = format!("{size:.1}");
    format!("{} {unit}", size.trim_end_matches(".0"))
}
