//! Comments on passages of a Markdown document.

use std::ops::Range;

use serde::{Deserialize, Serialize};

/// How many characters next to a marked passage tell its place.
const AROUND_CHARS: usize = 32;

/// What stands for a passage of a document that is nowhere any more.
pub const CHANGED_PASSAGE: &str = "this passage has changed since";

/// Words of a Markdown document that a comment hangs on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Passage {
    /// The file name shown on cards and in the message.
    pub file: String,
    /// The selected words as read.
    pub quote: String,
    /// The exact slice of the Markdown source when the comment was written.
    pub marked: String,
    /// Characters before and after `marked`: as many as it takes to tell it from others with its text.
    pub before: String,
    pub after: String,
    /// How many of these stood next to another place with the same text then.
    pub others: usize,
    /// Byte offset in the document when the comment was written, for sorting.
    pub offset: usize,
}

fn take_tail_chars(text: &str, count: usize) -> &str {
    match text.char_indices().rev().nth(count.saturating_sub(1)) {
        Some((idx, _)) if count > 0 => &text[idx..],
        _ if count == 0 => "",
        _ => text,
    }
}

fn take_head_chars(text: &str, count: usize) -> &str {
    match text.char_indices().nth(count) {
        Some((idx, _)) => &text[..idx],
        None => text,
    }
}

impl Passage {
    pub fn on(file: String, quote: String, range: Range<usize>, document: &str) -> Option<Self> {
        let quote = clean_quote(&quote);
        if quote.is_empty()
            || range.start >= range.end
            || range.end > document.len()
            || !document.is_char_boundary(range.start)
            || !document.is_char_boundary(range.end)
        {
            return None;
        }
        let marked = document[range.clone()].to_string();
        if marked.is_empty() {
            return None;
        }
        let prefix = &document[..range.start];
        let suffix = &document[range.end..];
        let max_around = prefix.chars().count().max(suffix.chars().count());
        let mut passage = Self {
            file,
            quote,
            marked,
            before: String::new(),
            after: String::new(),
            others: 0,
            offset: range.start,
        };
        let mut around = AROUND_CHARS;
        loop {
            passage.before = take_tail_chars(prefix, around).to_string();
            passage.after = take_head_chars(suffix, around).to_string();
            let mut near: Vec<usize> = passage.found(document).into_iter().map(|(near, _)| near).collect();
            near.sort_unstable_by(|a, b| b.cmp(a));
            passage.others = near.get(1).copied().unwrap_or(0);
            if around >= max_around || near.get(1) < near.first() {
                return Some(passage);
            }
            around *= 2;
        }
    }

    fn found(&self, document: &str) -> Vec<(usize, Range<usize>)> {
        if self.marked.is_empty() {
            return vec![];
        }
        let same = |a: &mut dyn Iterator<Item = char>, b: &mut dyn Iterator<Item = char>| {
            a.zip(b).take_while(|(a, b)| a == b).count()
        };
        document
            .match_indices(&self.marked)
            .map(|(start, matched)| {
                let end = start + matched.len();
                let near = same(&mut document[..start].chars().rev(), &mut self.before.chars().rev())
                    + same(&mut document[end..].chars(), &mut self.after.chars());
                (near, start..end)
            })
            .collect()
    }

    /// Where its words are in the document now. None when they changed, or when context cannot tell duplicates apart.
    pub fn place(&self, document: &str) -> Option<Range<usize>> {
        let alone = self.before.is_empty() && self.after.is_empty();
        let mut found = self.found(document);
        found.retain(|(near, _)| *near > self.others || alone);
        let most = found.iter().map(|(near, _)| *near).max()?;
        found.retain(|(near, _)| *near == most);
        match found.as_slice() {
            [(_, range)] => Some(range.clone()),
            _ => None,
        }
    }
}

fn clean_quote(quote: &str) -> String {
    quote
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// A quote folded to one line, cut off when too long for a header.
pub fn short_quote(quote: &str) -> String {
    let flat = one_line(quote);
    if flat.chars().count() <= 42 {
        return flat;
    }
    let cut: String = flat.chars().take(40).collect();
    format!("{}…", cut.trim_end())
}

pub(super) fn one_line(quote: &str) -> String {
    quote.split_whitespace().collect::<Vec<_>>().join(" ")
}
