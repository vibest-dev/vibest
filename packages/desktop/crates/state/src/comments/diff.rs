//! Comments on lines of a unified diff (Changes and pull requests).

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::changes::GroupKind;

use super::text_lines::{capture_context, unique_match};

/// What stands for the lines of a comment that are nowhere any more.
pub const CHANGED: &str = "these lines have changed since";

/// The file before the change or after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Old,
    New,
}

/// A line of a diff, by its number on one side.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Line {
    pub side: Side,
    pub number: usize,
}

/// The first and the last of some marked lines. With both on one side they are the lines of that side, else all lines
/// between them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Lines {
    pub start: Line,
    pub end: Line,
}

impl Lines {
    /// "line 7", "lines 7-9", "old line 5 to line 7".
    pub fn label(&self) -> String {
        let old = |line: Line| if line.side == Side::Old { "old " } else { "" };
        let (start, end) = (self.start, self.end);
        match start.side == end.side {
            true if start == end => format!("{}line {}", old(start), start.number),
            true => format!("{}lines {}-{}", old(start), start.number, end.number),
            false => format!("{}line {} to {}line {}", old(start), start.number, old(end), end.number),
        }
    }
}

/// A line of a patch, with its number on each side that has it.
struct Row<'a> {
    old: Option<usize>,
    new: Option<usize>,
    /// The line behind its sign.
    text: &'a str,
    line: &'a str,
}

impl Row<'_> {
    fn on(&self, side: Side) -> Option<Line> {
        let number = match side {
            Side::Old => self.old,
            Side::New => self.new,
        };
        number.map(|number| Line { side, number })
    }
}

/// The numbers a hunk starts with, from "@@ -1,2 +1,3 @@".
fn hunk(line: &str) -> Option<(usize, usize)> {
    let mut fields = line.strip_prefix("@@ ")?.split(' ');
    let mut first =
        |sign: char| -> Option<usize> { fields.next()?.strip_prefix(sign)?.split(',').next()?.parse().ok() };
    Some((first('-')?, first('+')?))
}

fn rows(patch: &str) -> Vec<Row<'_>> {
    let mut rows = vec![];
    let mut at = None;
    for line in patch.lines() {
        if let Some(start) = hunk(line) {
            at = Some(start);
            continue;
        }
        let Some((old, new)) = &mut at else { continue };
        let (on_old, on_new) = match line.as_bytes().first() {
            Some(b'-') => (true, false),
            Some(b'+') => (false, true),
            // "\ No newline at end of file"
            Some(b'\\') => continue,
            _ => (true, true),
        };
        let take = |next: &mut usize, on: bool| {
            let number = *next;
            *next += usize::from(on);
            on.then_some(number)
        };
        rows.push(Row {
            old: take(old, on_old),
            new: take(new, on_new),
            text: line.get(1..).unwrap_or_default(),
            line,
        });
    }
    rows
}

/// The rows a range like this one is made of: those of its side, or all.
fn rows_for<'a>(patch: &'a str, lines: &Lines) -> Vec<Row<'a>> {
    let mut rows = rows(patch);
    if lines.start.side == lines.end.side {
        rows.retain(|row| row.on(lines.start.side).is_some());
    }
    rows
}

/// The lines a patch shows.
pub fn shown_lines(patch: &str) -> HashSet<Line> {
    let rows = rows(patch).into_iter();
    rows.flat_map(|row| [row.on(Side::Old), row.on(Side::New)])
        .flatten()
        .collect()
}

/// Splits a multi-file git diff into each file's canonical path and patch text.
pub fn split_file_patches(patch: &str) -> Vec<(String, &str)> {
    let mut starts = vec![];
    let mut at = 0;
    for line in patch.split_inclusive('\n') {
        if line.starts_with("diff --git ") {
            starts.push(at);
        }
        at += line.len();
    }
    let mut out = Vec::with_capacity(starts.len());
    for (idx, &start) in starts.iter().enumerate() {
        let end = starts.get(idx + 1).copied().unwrap_or(patch.len());
        let section = &patch[start..end];
        if let Some(path) = patch_path(section) {
            out.push((path, section));
        }
    }
    out
}

fn patch_path(section: &str) -> Option<String> {
    let mut old_path = None;
    let mut new_path = None;
    let mut header = None;
    for line in section.lines() {
        if line.starts_with("@@ ") {
            break;
        }
        if let Some(rest) = line.strip_prefix("diff --git ") {
            header = Some(rest);
        } else if let Some(rest) = line.strip_prefix("--- ") {
            old_path = header_path(rest, "a/");
        } else if let Some(rest) = line.strip_prefix("+++ ") {
            new_path = header_path(rest, "b/");
        }
    }
    if let Some(path) = new_path.or(old_path) {
        return Some(path);
    }
    let rest = header?;
    if let Some((_, right)) = rest.split_once(" b/") {
        return Some(unquote_git_path(right));
    }
    rest.split_whitespace()
        .last()
        .map(|part| unquote_git_path(part.strip_prefix("b/").unwrap_or(part)))
}

fn header_path(raw: &str, prefix: &str) -> Option<String> {
    let trimmed = raw.split('\t').next().unwrap_or(raw).trim();
    if trimmed == "/dev/null" {
        return None;
    }
    let unquoted = unquote_git_path(trimmed);
    Some(unquoted.strip_prefix(prefix).unwrap_or(&unquoted).to_string())
}

fn unquote_git_path(raw: &str) -> String {
    match raw.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        Some(inner) => inner.replace("\\\"", "\"").replace("\\\\", "\\"),
        None => raw.to_string(),
    }
}

/// Lines of a diff that a comment hangs on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LineAnchor {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<GroupKind>,
    pub path: String,
    /// Where the lines were when the comment was written.
    pub lines: Lines,
    /// The lines as they were then, each with its sign.
    pub marked: String,
    /// The lines above and below them then, without signs: as many as it takes to tell them from others with their text.
    pub above: Vec<String>,
    pub below: Vec<String>,
    /// How many of these stood next to another place with the same text then.
    pub others: usize,
}

impl LineAnchor {
    pub(super) fn on(group: Option<GroupKind>, path: String, lines: Lines, patch: &str) -> Option<Self> {
        let rows = rows_for(patch, &lines);
        // Where a line is among them, and where the next one is: the same for an opened line, which the patch does not have.
        let at = |line: Line| {
            let after = |row: &Row| row.on(line.side).is_some_and(|row| row.number > line.number);
            match rows.iter().position(|row| row.on(line.side) == Some(line)) {
                Some(at) => (at, at + 1),
                None => {
                    let at = rows.iter().position(after).unwrap_or(rows.len());
                    (at, at)
                }
            }
        };
        let (mut start, mut end) = ((at(lines.start), lines.start.side), (at(lines.end), lines.end.side));
        // Marked from below.
        if start.0 > end.0 {
            (start, end) = (end, start);
        }
        let (from, to) = (start.0.0, end.0.1);
        let (first, last) = (rows[from..to].first()?, rows[from..to].last()?);
        let texts: Vec<&str> = rows.iter().map(|row| row.text).collect();
        let marked: Vec<&str> = rows[from..to].iter().map(|row| row.line).collect();
        let len = to - from;
        let (start_side, end_side) = (start.1, end.1);
        let lines = Lines {
            start: first.on(start_side)?,
            end: last.on(end_side)?,
        };
        let (above, below, others) = capture_context(&texts, from, to, |at| {
            rows[at].on(start_side).is_some() && rows[at + len - 1].on(end_side).is_some()
        });
        Some(Self {
            group,
            path,
            lines,
            marked: marked.join("\n"),
            above,
            below,
            others,
        })
    }

    pub(super) fn unique_in(&self, patch: &str) -> Option<Lines> {
        let rows = rows_for(patch, &self.lines);
        let texts: Vec<&str> = rows.iter().map(|row| row.text).collect();
        let marked: Vec<&str> = self
            .marked
            .lines()
            .map(|line| line.get(1..).unwrap_or_default())
            .collect();
        let len = marked.len();
        let fallback = rows
            .iter()
            .position(|row| row.on(self.lines.start.side) == Some(self.lines.start));
        let at = unique_match(&texts, &marked, &self.above, &self.below, self.others, fallback, |at| {
            rows[at].on(self.lines.start.side).is_some() && rows[at + len - 1].on(self.lines.end.side).is_some()
        })?;
        Some(Lines {
            start: rows[at].on(self.lines.start.side)?,
            end: rows[at + len - 1].on(self.lines.end.side)?,
        })
    }

    pub(super) fn place(&self, mut diffs: Vec<(GroupKind, &str)>) -> Option<(GroupKind, Lines)> {
        diffs.sort_by_key(|(group, _)| (Some(*group) != self.group, *group));
        for (group, patch) in diffs {
            if let Some(lines) = self.unique_in(patch) {
                return Some((group, lines));
            }
        }
        None
    }
}
