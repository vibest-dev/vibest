//! Comments on lines of any text file (plain text, logs, JSON, CSV, code, or Markdown source) and the line-context
//! matcher shared with unified-diff comments.

use std::ops::RangeInclusive;

use serde::{Deserialize, Serialize};

/// How many lines next to the marked ones tell their place.
const AROUND: usize = 2;

/// Lines of a text file that a comment hangs on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextLines {
    /// The file name shown on cards and in the message.
    pub file: String,
    /// 1-based inclusive line numbers when the comment was written (for sorting).
    pub start: usize,
    pub end: usize,
    /// The selected lines verbatim, joined by `\n`.
    pub marked: String,
    /// The lines above and below them then: as many as it takes to tell them from others with their text.
    pub above: Vec<String>,
    pub below: Vec<String>,
    /// How many of these stood next to another place with the same text then.
    pub others: usize,
}

impl TextLines {
    pub fn on(file: String, range: RangeInclusive<usize>, text: &str) -> Option<Self> {
        let lines: Vec<&str> = text.lines().collect();
        if lines.is_empty() {
            return None;
        }
        let (lo, hi) = (*range.start(), *range.end());
        let (start, end) = if lo <= hi { (lo, hi) } else { (hi, lo) };
        if start == 0 || start > lines.len() {
            return None;
        }
        let end = end.min(lines.len());
        let (from, to) = (start - 1, end);
        let marked = lines[from..to].join("\n");
        let (above, below, others) = capture_context(&lines, from, to, |_| true);
        Some(Self {
            file,
            start,
            end,
            marked,
            above,
            below,
            others,
        })
    }

    /// Where its lines are in `text` now (1-based inclusive). None when they changed, or when context cannot tell
    /// duplicates apart.
    pub fn place(&self, text: &str) -> Option<RangeInclusive<usize>> {
        let lines: Vec<&str> = text.lines().collect();
        let marked: Vec<&str> = self.marked.split('\n').collect();
        let at = unique_match(&lines, &marked, &self.above, &self.below, self.others, |_| true)?;
        Some((at + 1)..=(at + marked.len()))
    }
}

/// "line 5" or "lines 5-6".
pub fn format_line_range(range: &RangeInclusive<usize>) -> String {
    if range.start() == range.end() {
        format!("line {}", range.start())
    } else {
        format!("lines {}-{}", range.start(), range.end())
    }
}

/// Every index in `lines` matching `marked` where `valid` holds, paired with how many neighbor lines match `above` and
/// `below`.
pub(super) fn context_matches(
    lines: &[&str],
    marked: &[&str],
    above: &[String],
    below: &[String],
    valid: impl Fn(usize) -> bool,
) -> Vec<(usize, usize)> {
    if marked.is_empty() || marked.len() > lines.len() {
        return vec![];
    }
    let same = |now: &mut dyn Iterator<Item = &&str>, then: &mut dyn Iterator<Item = &String>| {
        now.zip(then).take_while(|(now, then)| *now == then).count()
    };
    lines
        .windows(marked.len())
        .enumerate()
        .filter(|(at, window)| *window == marked && valid(*at))
        .map(|(at, _)| {
            let end = at + marked.len();
            let near = same(&mut lines[..at].iter().rev(), &mut above.iter().rev())
                + same(&mut lines[end..].iter(), &mut below.iter());
            (near, at)
        })
        .collect()
}

/// Captures as many lines above and below `lines[from..to]` as it takes to distinguish this place from any duplicate.
pub(super) fn capture_context(
    lines: &[&str],
    from: usize,
    to: usize,
    valid: impl Fn(usize) -> bool,
) -> (Vec<String>, Vec<String>, usize) {
    let marked = &lines[from..to];
    let to_owned = |slice: &[&str]| slice.iter().map(|line| (*line).to_string()).collect();
    let mut around = AROUND;
    loop {
        let above: Vec<String> = to_owned(&lines[from.saturating_sub(around)..from]);
        let below: Vec<String> = to_owned(&lines[to..lines.len().min(to + around)]);
        let mut near: Vec<usize> = context_matches(lines, marked, &above, &below, &valid)
            .into_iter()
            .map(|(near, _)| near)
            .collect();
        near.sort_unstable_by(|a, b| b.cmp(a));
        let others = near.get(1).copied().unwrap_or(0);
        if around >= lines.len() || near.get(1) < near.first() {
            return (above, below, others);
        }
        around *= 2;
    }
}

/// Finds the unique index in `lines` where `marked` still stands using captured context.
pub(super) fn unique_match(
    lines: &[&str],
    marked: &[&str],
    above: &[String],
    below: &[String],
    others: usize,
    valid: impl Fn(usize) -> bool,
) -> Option<usize> {
    let alone = above.is_empty() && below.is_empty();
    let mut found = context_matches(lines, marked, above, below, valid);
    // Next to no more of its lines than the other places had, it may be one of those.
    found.retain(|(near, _)| *near > others || alone);
    let most = found.iter().map(|(near, _)| *near).max()?;
    found.retain(|(near, _)| *near == most);
    match found[..] {
        [(_, at)] => Some(at),
        _ => None,
    }
}
