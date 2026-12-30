//! library.ts: the files and folders of a project on the Library page.

use std::collections::{HashMap, HashSet};

use jiff::{Timestamp, tz::TimeZone};
use serde::{Deserialize, Serialize};
use vibest_api::types::{FileEntry, FileEntryType};

use crate::model::{locale_compare, millis};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryEntry {
    /// From the folder of the project.
    pub path: String,
    pub dir: bool,
    pub size: u64,
    /// In milliseconds.
    pub modified: i64,
}

/// The file or folder `name` of the project's folder and what is in it, of what `fs.find` finds for that name.
pub fn library_entries(name: &str, found: Vec<FileEntry>) -> Vec<LibraryEntry> {
    let inside = |entry: &FileEntry| entry.path.split('/').next() == Some(name);
    let entry = |entry: FileEntry| LibraryEntry {
        dir: entry.type_ == FileEntryType::Directory,
        size: millis(&entry.size) as u64,
        modified: millis(&entry.modified_at) as i64,
        path: entry.path,
    };
    found.into_iter().filter(inside).map(entry).collect()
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
    local_date(millis, "%b %-d")
}

/// `3 February 2027`, in the time zone of this computer.
pub fn full_date(millis: i64) -> String {
    local_date(millis, "%-d %B %Y")
}

fn local_date(millis: i64, form: &str) -> String {
    Timestamp::from_millisecond(millis)
        .map(|at| at.to_zoned_datetime(TimeZone::system()).strftime(form).to_string())
        .unwrap_or_default()
}

/// Whole local calendar days from `at_ms` to `now_ms`, and the next local midnight in Unix milliseconds.
pub fn local_days_since_with_next(at_ms: i64, now_ms: i64) -> Option<(i32, Option<i64>)> {
    days_since_in(at_ms, now_ms, &TimeZone::system())
}

/// Whole local calendar days from `at_ms` to `now_ms`.
pub fn local_days_since(at_ms: i64, now_ms: i64) -> Option<i32> {
    local_days_since_with_next(at_ms, now_ms).map(|(days, _)| days)
}

fn days_since_in(at_ms: i64, now_ms: i64, zone: &TimeZone) -> Option<(i32, Option<i64>)> {
    let at = Timestamp::from_millisecond(at_ms)
        .ok()?
        .to_zoned_datetime(zone.clone())
        .date();
    let now = Timestamp::from_millisecond(now_ms)
        .ok()?
        .to_zoned_datetime(zone.clone());
    let next = now
        .tomorrow()
        .and_then(|next| next.start_of_day())
        .ok()
        .map(|start| start.timestamp().as_millisecond());
    Some(((now.date() - at).get_days(), next))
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

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_library_holds_what_a_person_reads() {
        let entry = |path: &str, kind: &str| json!({ "path": path, "type": kind, "size": 7, "modifiedAt": 12_000 });
        let found = json!([
            entry("artifacts", "directory"),
            entry("artifacts/plan.md", "file"),
            entry("memory/artifacts.md", "file"),
        ]);
        let entries = library_entries("artifacts", serde_json::from_value(found).unwrap());
        let read: Vec<_> = entries.iter().map(|entry| (entry.path.as_str(), entry.dir)).collect();
        assert_eq!(read, [("artifacts", true), ("artifacts/plan.md", false)]);
        assert_eq!((entries[1].size, entries[1].modified), (7, 12_000));
    }

    #[test]
    fn counts_calendar_days_in_a_timezone() {
        let utc = TimeZone::UTC;
        let noon = "2026-12-30T12:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        let next_day = "2026-12-31T00:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        let morning = "2026-12-30T01:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        let late_yesterday = "2026-12-29T23:59:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        let four_days = "2026-12-26T18:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        assert_eq!(days_since_in(morning, noon, &utc), Some((0, Some(next_day))));
        assert_eq!(days_since_in(late_yesterday, noon, &utc), Some((1, Some(next_day))));
        assert_eq!(days_since_in(four_days, noon, &utc), Some((4, Some(next_day))));
        assert_eq!(days_since_in(morning, next_day - 1, &utc).map(|(d, _)| d), Some(0));
        assert_eq!(days_since_in(morning, next_day, &utc).map(|(d, _)| d), Some(1));
    }
}
