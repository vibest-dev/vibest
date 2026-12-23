//! The comments a person writes on changed lines, the message that takes them to an agent, and the files the person has
//! seen. The desktop client alone has them.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::changes::Selection;

/// The file before the change or after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Old,
    New,
}

/// A line of a diff, by its number on one side.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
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

/// The marked lines as the patch has them, each with its sign.
fn marked(patch: &str, lines: &Lines) -> String {
    let rows = rows_for(patch, lines);
    let at = |line: Line| rows.iter().position(|row| row.on(line.side) == Some(line));
    let Some((start, end)) = at(lines.start).zip(at(lines.end)) else {
        return String::new();
    };
    let marked: Vec<&str> = rows[start.min(end)..=start.max(end)]
        .iter()
        .map(|row| row.line)
        .collect();
    marked.join("\n")
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Comment {
    /// 0 until a review has it.
    pub id: u64,
    #[serde(flatten)]
    pub file: Selection,
    pub lines: Lines,
    /// The lines as they were when the comment was written, each with its sign.
    pub marked: String,
    pub text: String,
    /// The text that went to an agent last.
    pub sent: Option<String>,
}

impl Comment {
    /// A comment on these lines of a file's patch, which says nothing yet.
    pub fn on(file: Selection, lines: Lines, patch: &str) -> Self {
        Self {
            id: 0,
            file,
            lines,
            marked: marked(patch, &lines),
            text: String::new(),
            sent: None,
        }
    }

    /// Whether the next message takes it along: it is new, or it was edited since the last one.
    pub fn is_unsent(&self) -> bool {
        self.sent.as_ref() != Some(&self.text)
    }

    /// Where its lines are in the diff now, which may be further up or down. None when they changed.
    pub fn place(&self, patch: &str) -> Option<Lines> {
        let Lines { start, end } = self.lines;
        let rows = rows_for(patch, &self.lines);
        let marked: Vec<&str> = self
            .marked
            .lines()
            .map(|line| line.get(1..).unwrap_or_default())
            .collect();
        rows.windows(marked.len().max(1))
            .filter(|rows| rows.iter().map(|row| row.text).eq(marked.iter().copied()))
            .filter_map(|rows| {
                Some(Lines {
                    start: rows.first()?.on(start.side)?,
                    end: rows.last()?.on(end.side)?,
                })
            })
            .min_by_key(|lines| lines.start.number.abs_diff(start.number))
    }
}

/// What a person said about the changes of one worktree or branch, and what they have seen of it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Review {
    pub comments: Vec<Comment>,
    /// The seen files, each with the version the person saw.
    pub seen: BTreeMap<String, String>,
}

impl Review {
    pub fn is_empty(&self) -> bool {
        self.comments.is_empty() && self.seen.is_empty()
    }

    pub fn get(&self, id: u64) -> Option<&Comment> {
        self.comments.iter().find(|comment| comment.id == id)
    }

    /// Takes the new text of a comment, or adds the comment, after those above it in its file.
    pub fn put(&mut self, mut comment: Comment) {
        if let Some(before) = self.comments.iter_mut().find(|each| each.id == comment.id) {
            before.text = comment.text;
            return;
        }
        comment.id = self.comments.iter().map(|each| each.id).max().unwrap_or(0) + 1;
        self.comments.push(comment);
        self.comments
            .sort_by(|a, b| (&a.file.path, a.lines.start.number).cmp(&(&b.file.path, b.lines.start.number)));
    }

    /// What the next message takes along.
    pub fn unsent(&self) -> Vec<Comment> {
        self.comments
            .iter()
            .filter(|comment| comment.is_unsent())
            .cloned()
            .collect()
    }

    /// Notes what went to an agent. A comment that was edited in the meantime stays unsent.
    pub fn sent(&mut self, went: &[Comment]) {
        for comment in &mut self.comments {
            if let Some(went) = went.iter().find(|went| went.id == comment.id) {
                comment.sent = Some(went.text.clone());
            }
        }
    }
}

/// The message an agent gets: where the changes are, and for each comment its file, its lines and their text.
pub fn message(branch: &str, folder: &str, comments: &[Comment]) -> String {
    let mut text = format!("Please go through these comments on the changes of {branch} in {folder}.\n");
    for Comment {
        file,
        lines,
        marked,
        text: said,
        ..
    } in comments
    {
        // Longer than any fence in the lines themselves.
        let mut fence = "```".to_string();
        while marked.contains(&fence) {
            fence.push('`');
        }
        let label = lines.label();
        text += &format!("\n{}, {label}:\n{fence}diff\n{marked}\n{fence}\n{said}\n", file.path);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::changes::GroupKind;

    const PATCH: &str = "diff --git a/a.rs b/a.rs
--- a/a.rs
+++ b/a.rs
@@ -1,4 +1,4 @@
 fn main() {
-    old();
+    new();
     last();
 }
";

    fn lines(start: (Side, usize), end: (Side, usize)) -> Lines {
        let line = |(side, number)| Line { side, number };
        Lines {
            start: line(start),
            end: line(end),
        }
    }

    fn commented(lines: Lines, text: &str) -> Review {
        let file = Selection {
            group: GroupKind::Unstaged,
            path: "a.rs".into(),
        };
        let mut review = Review::default();
        review.put(Comment {
            text: text.into(),
            ..Comment::on(file, lines, PATCH)
        });
        review
    }

    #[test]
    fn the_message_names_the_file_the_lines_and_their_text() {
        let review = commented(lines((Side::Old, 2), (Side::New, 2)), "Keep the old name.");
        assert_eq!(
            message("feature", "/srv/web", &review.unsent()),
            "Please go through these comments on the changes of feature in /srv/web.

a.rs, old line 2 to line 2:
```diff
-    old();
+    new();
```
Keep the old name.
"
        );
        let two = lines((Side::New, 2), (Side::New, 3));
        assert_eq!(
            (two.label(), marked(PATCH, &two)),
            ("lines 2-3".into(), "+    new();\n     last();".into())
        );
        let one = lines((Side::Old, 2), (Side::Old, 2));
        assert_eq!(
            (one.label(), marked(PATCH, &one)),
            ("old line 2".into(), "-    old();".into())
        );
    }

    #[test]
    fn a_comment_goes_out_again_only_when_it_was_edited() {
        let mut review = commented(lines((Side::New, 2), (Side::New, 2)), "Why?");
        let went = review.unsent();
        review.sent(&went);
        assert!(review.unsent().is_empty());
        let edited = "Why this name?".into();
        review.put(Comment {
            text: edited,
            ..went[0].clone()
        });
        assert_eq!(review.unsent().len(), 1);
        // The message that was on its way had the text before the edit.
        review.sent(&went);
        assert_eq!(review.unsent().len(), 1);
    }

    #[test]
    fn a_comment_follows_its_lines_until_they_change() {
        let review = commented(lines((Side::New, 2), (Side::New, 3)), "Why?");
        let comment = &review.comments[0];
        assert_eq!(comment.place(PATCH), Some(comment.lines));
        let lower = "@@ -1,4 +1,5 @@\n+// new\n fn main() {\n-    old();\n+    new();\n     last();\n }\n";
        assert_eq!(comment.place(lower), Some(lines((Side::New, 3), (Side::New, 4))));
        assert_eq!(comment.place(&PATCH.replace("new()", "newer()")), None);
    }
}
