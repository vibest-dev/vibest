//! The comments a person writes on changed lines, the message that takes them to an agent, and the files the person has
//! seen. The desktop client alone has them.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::changes::{GroupKind, Selection};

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

/// How many lines next to the marked ones tell their place.
const AROUND: usize = 2;

/// What stands for the lines of a comment that are nowhere any more.
pub const CHANGED: &str = "these lines have changed since";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Comment {
    /// 0 until a review has it.
    pub id: u64,
    #[serde(flatten)]
    pub file: Selection,
    /// Where the lines were when the comment was written.
    pub lines: Lines,
    /// The lines as they were then, each with its sign.
    pub marked: String,
    /// The lines above and below them then, without signs: as many as it takes to tell them from others with their text.
    pub above: Vec<String>,
    pub below: Vec<String>,
    /// How many of these stood next to another place with the same text then.
    pub others: usize,
    pub text: String,
    /// The text that went to an agent last.
    pub sent: Option<String>,
}

/// Where the lines of a comment are now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Place {
    pub group: GroupKind,
    pub lines: Lines,
}

impl Comment {
    /// A comment on these lines of a file's patch, which says nothing yet. None when the patch does not have them.
    pub fn on(file: Selection, lines: Lines, patch: &str) -> Option<Self> {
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
        let texts = |rows: &[Row]| rows.iter().map(|row| row.text.to_string()).collect();
        let marked: Vec<&str> = rows[from..to].iter().map(|row| row.line).collect();
        let mut comment = Self {
            id: 0,
            file,
            lines: Lines {
                start: first.on(start.1)?,
                end: last.on(end.1)?,
            },
            marked: marked.join("\n"),
            above: vec![],
            below: vec![],
            others: 0,
            text: String::new(),
            sent: None,
        };
        let mut around = AROUND;
        loop {
            comment.above = texts(&rows[from.saturating_sub(around)..from]);
            comment.below = texts(&rows[to..rows.len().min(to + around)]);
            let mut near: Vec<usize> = comment.found(patch).into_iter().map(|(near, _)| near).collect();
            near.sort_unstable_by(|a, b| b.cmp(a));
            comment.others = near.get(1).copied().unwrap_or(0);
            if around >= rows.len() || near.get(1) < near.first() {
                return Some(comment);
            }
            around *= 2;
        }
    }

    /// Whether the next message takes it along: it is new, or it was edited since the last one.
    pub fn is_unsent(&self) -> bool {
        self.sent.as_ref() != Some(&self.text)
    }

    /// Every place in a patch with its text, and how many of the lines above and below stand there too.
    fn found(&self, patch: &str) -> Vec<(usize, Lines)> {
        let rows = rows_for(patch, &self.lines);
        let texts: Vec<&str> = rows.iter().map(|row| row.text).collect();
        let marked = self.marked.lines().map(|line| line.get(1..).unwrap_or_default());
        let marked: Vec<&str> = marked.collect();
        let same = |now: &mut dyn Iterator<Item = &&str>, then: &mut dyn Iterator<Item = &String>| {
            now.zip(then).take_while(|(now, then)| *now == then).count()
        };
        let places = texts.windows(marked.len()).enumerate();
        places
            .filter(|(_, texts)| *texts == marked)
            .filter_map(|(at, _)| {
                let end = at + marked.len();
                let near = same(&mut texts[..at].iter().rev(), &mut self.above.iter().rev())
                    + same(&mut texts[end..].iter(), &mut self.below.iter());
                let lines = Lines {
                    start: rows[at].on(self.lines.start.side)?,
                    end: rows[end - 1].on(self.lines.end.side)?,
                };
                Some((near, lines))
            })
            .collect()
    }

    /// Where its lines are in the diffs of its file now: in the group it was written in, else in another one. None when
    /// they changed, or when the lines around do not tell which of several places it is.
    pub fn place(&self, mut diffs: Vec<(GroupKind, &str)>) -> Option<Place> {
        diffs.sort_by_key(|(group, _)| (*group != self.file.group, *group));
        let alone = self.above.is_empty() && self.below.is_empty();
        for (group, patch) in diffs {
            let mut found = self.found(patch);
            // Next to no more of its lines than the other places had, it may be one of those.
            found.retain(|(near, _)| *near > self.others || alone);
            let Some(most) = found.iter().map(|(near, _)| *near).max() else {
                continue;
            };
            found.retain(|(near, _)| *near == most);
            return match found[..] {
                [(_, lines)] => Some(Place { group, lines }),
                _ => None,
            };
        }
        None
    }
}

/// A file the person has seen, in the group they saw it in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    #[serde(flatten)]
    pub file: Selection,
    /// The version of its diff.
    pub version: String,
}

/// What tells one version of a file's diff from another: what git writes above the lines, with the hashes of both sides.
pub fn version(patch: &str) -> String {
    let above: Vec<&str> = patch.lines().take_while(|line| !line.starts_with("@@")).collect();
    above.join("\n")
}

/// What a person said about the changes of one branch, and what they have seen of it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Review {
    pub comments: Vec<Comment>,
    /// The comment in the editor, with its text so far.
    pub writing: Option<Comment>,
    pub seen: Vec<Seen>,
    /// The session the person chose to get the comments, by its key.
    #[serde(rename = "recipient")]
    pub agent: Option<crate::identity::RowId>,
}

impl Review {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    pub fn get(&self, id: u64) -> Option<&Comment> {
        self.comments.iter().find(|comment| comment.id == id)
    }

    /// The comments and the one in the editor.
    pub fn all(&self) -> impl Iterator<Item = &Comment> {
        self.comments.iter().chain(&self.writing)
    }

    /// Takes the comment out of the editor into the list: its new text, or the comment itself, after those above it in
    /// its file. One that says nothing is dropped. Returns the number of a new one.
    pub fn keep_writing(&mut self) -> Option<u64> {
        let mut comment = self.writing.take()?;
        comment.text = comment.text.trim().into();
        if comment.text.is_empty() {
            return None;
        }
        if let Some(before) = self.comments.iter_mut().find(|each| each.id == comment.id) {
            before.text = comment.text;
            return None;
        }
        let id = self.comments.iter().map(|each| each.id).max().unwrap_or(0) + 1;
        comment.id = id;
        self.comments.push(comment);
        self.comments
            .sort_by(|a, b| (&a.file.path, a.lines.start.number).cmp(&(&b.file.path, b.lines.start.number)));
        Some(id)
    }

    /// Takes a comment away, also out of the editor.
    pub fn remove(&mut self, id: u64) {
        self.comments.retain(|comment| comment.id != id);
        self.writing.take_if(|comment| comment.id == id);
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

/// The message an agent gets: where the changes are, and for each comment its file, where its lines are now, and their
/// text.
pub fn message(branch: &str, folder: &str, comments: &[(&Comment, Option<Place>)]) -> String {
    let mut text = format!("Please go through these comments on the changes of {branch} in {folder}.\n");
    for (comment, place) in comments {
        let Comment {
            file,
            marked,
            text: said,
            ..
        } = comment;
        // Longer than any fence in the lines themselves.
        let mut fence = "```".to_string();
        while marked.contains(&fence) {
            fence.push('`');
        }
        let lines = place.as_ref().map_or(CHANGED.into(), |place| place.lines.label());
        text += &format!("\n{}, {lines}:\n{fence}diff\n{marked}\n{fence}\n{said}\n", file.path);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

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

    fn comment_on(lines: Lines, patch: &str) -> Comment {
        let file = Selection {
            group: GroupKind::Unstaged,
            path: "a.rs".into(),
        };
        Comment::on(file, lines, patch).unwrap()
    }

    fn commented(lines: Lines, text: &str) -> Review {
        let mut review = Review {
            writing: Some(comment_on(lines, PATCH)),
            ..Review::default()
        };
        review.writing.as_mut().unwrap().text = text.into();
        review.keep_writing();
        review
    }

    /// Where its lines are in this patch of its own group.
    fn now(comment: &Comment, patch: &str) -> Option<Lines> {
        comment
            .place(vec![(GroupKind::Unstaged, patch)])
            .map(|place| place.lines)
    }

    #[test]
    fn the_message_names_the_file_the_lines_as_they_are_now_and_their_text() {
        let review = commented(lines((Side::Old, 2), (Side::New, 2)), "Keep the old name.");
        let comment = &review.comments[0];
        let place = |start, end| {
            Some(Place {
                group: GroupKind::Unstaged,
                lines: lines(start, end),
            })
        };
        assert_eq!(
            message(
                "feature",
                "/srv/web",
                &[(comment, place((Side::Old, 2), (Side::New, 4)))]
            ),
            "Please go through these comments on the changes of feature in /srv/web.

a.rs, old line 2 to line 4:
```diff
-    old();
+    new();
```
Keep the old name.
"
        );
        assert!(
            message("feature", "/srv/web", &[(comment, None)])
                .contains("\na.rs, these lines have changed since:\n```diff\n-    old();\n")
        );
        let two = lines((Side::New, 2), (Side::New, 3));
        assert_eq!(
            (two.label(), comment_on(two, PATCH).marked),
            ("lines 2-3".into(), "+    new();\n     last();".into())
        );
        let one = lines((Side::Old, 2), (Side::Old, 2));
        assert_eq!(
            (one.label(), comment_on(one, PATCH).marked),
            ("old line 2".into(), "-    old();".into())
        );
        // Marked from below.
        let up = comment_on(lines((Side::New, 2), (Side::Old, 2)), PATCH);
        assert_eq!(up.lines, lines((Side::Old, 2), (Side::New, 2)));
        // Into the unchanged lines that were opened, down and up.
        for (start, end) in [(3, 30), (30, 3)] {
            let over = comment_on(lines((Side::New, start), (Side::New, end)), PATCH);
            assert_eq!(over.lines, lines((Side::New, 3), (Side::New, 4)));
        }
    }

    #[test]
    fn a_comment_goes_out_again_only_when_it_was_edited() {
        let mut review = commented(lines((Side::New, 2), (Side::New, 2)), "Why?");
        let went = review.unsent();
        review.sent(&went);
        assert!(review.unsent().is_empty());
        review.writing = Some(Comment {
            text: "Why this name?".into(),
            ..went[0].clone()
        });
        review.keep_writing();
        assert_eq!(review.unsent().len(), 1);
        // The message that was on its way had the text before the edit.
        review.sent(&went);
        assert_eq!(review.unsent().len(), 1);
    }

    #[test]
    fn a_comment_follows_its_lines_until_they_change() {
        let comment = comment_on(lines((Side::New, 2), (Side::New, 3)), PATCH);
        assert_eq!(now(&comment, PATCH), Some(comment.lines));
        let lower = "@@ -1,4 +1,5 @@\n+// new\n fn main() {\n-    old();\n+    new();\n     last();\n }\n";
        assert_eq!(now(&comment, lower), Some(lines((Side::New, 3), (Side::New, 4))));
        assert_eq!(now(&comment, &PATCH.replace("new()", "newer()")), None);
        // The agent stages the file and goes on in it.
        let place = comment.place(vec![
            (GroupKind::Unstaged, "@@ -9 +9 @@\n+more\n"),
            (GroupKind::Staged, lower),
        ]);
        assert_eq!(place.map(|place| place.group), Some(GroupKind::Staged));
    }

    #[test]
    fn the_lines_around_tell_one_place_from_another() {
        let file = |blocks: &[&str]| {
            let text = blocks.concat();
            let count = text.lines().count();
            let added: Vec<String> = text.lines().map(|line| format!("+{line}\n")).collect();
            format!("@@ -0,0 +1,{count} @@\n{}", added.concat())
        };
        let (one, two) = ("fn one() {\n    go();\n}\n\n", "fn two() {\n    go();\n}\n\n");
        let line = |number| lines((Side::New, number), (Side::New, number));
        // go() of the second function: a new line above moves it, and nearer to where it was is the other one.
        let comment = comment_on(line(6), &file(&[one, two]));
        assert_eq!(now(&comment, &file(&["// new\n", one, two])), Some(line(7)));
        assert_eq!(now(&comment, &file(&[two, one, one])), Some(line(2)));
        // The function is gone. The other one is not it, although the lines below are the same.
        assert_eq!(now(&comment, &file(&[one])), None);

        // The same function twice. As long as the file is the same, it is the one that was marked.
        let twice = file(&[one, one, one]);
        let comment = comment_on(line(6), &twice);
        assert_eq!(now(&comment, &twice), Some(line(6)));
        assert_eq!(
            now(
                &comment,
                &file(&["// new\n", one, "// new\n", one, "// new\n", one, "// new\n"])
            ),
            None
        );
    }

    #[test]
    fn a_review_is_kept_as_it_is_with_what_is_being_written() {
        let mut review = commented(lines((Side::New, 2), (Side::New, 2)), "Why?");
        review.writing = Some(comment_on(lines((Side::New, 3), (Side::New, 3)), PATCH));
        review.seen = vec![Seen {
            file: review.comments[0].file.clone(),
            version: version(PATCH),
        }];
        let kept = serde_json::to_string(&review).unwrap();
        assert_eq!(serde_json::from_str::<Review>(&kept).unwrap(), review);
        assert_eq!(version(PATCH), "diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs");
    }
}
