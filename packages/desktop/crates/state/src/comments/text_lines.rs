//! Comments on lines of any text file (plain text, logs, JSON, CSV, code, or Markdown source) and the line-context
//! matcher shared with unified-diff comments.

use std::ops::RangeInclusive;

use serde::{Deserialize, Serialize};

/// How many lines next to the marked ones tell their place initially, and the cap on context growth so repeated log
/// lines never scan or store the whole file.
const AROUND: usize = 2;
pub(super) const MAX_AROUND: usize = 32;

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
    /// The lines above and below them then: as many as it takes (up to `MAX_AROUND`) to tell them from duplicates.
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
        let fallback = self.start.checked_sub(1);
        let at = unique_match(&lines, &marked, &self.above, &self.below, self.others, fallback, |_| {
            true
        })?;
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
pub(super) fn context_matches<S: AsRef<str>>(
    lines: &[&str],
    marked: &[&str],
    above: &[S],
    below: &[S],
    valid: impl Fn(usize) -> bool,
) -> Vec<(usize, usize)> {
    if marked.is_empty() || marked.len() > lines.len() {
        return vec![];
    }
    let same = |now: &mut dyn Iterator<Item = &&str>, then: &mut dyn Iterator<Item = &S>| {
        now.zip(then).take_while(|(now, then)| **now == then.as_ref()).count()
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

/// Captures as many lines above and below `lines[from..to]` as it takes to distinguish this place from any duplicate,
/// bounded by `MAX_AROUND` lines on each side.
pub(super) fn capture_context(
    lines: &[&str],
    from: usize,
    to: usize,
    valid: impl Fn(usize) -> bool,
) -> (Vec<String>, Vec<String>, usize) {
    let marked = &lines[from..to];
    let limit = lines.len().min(MAX_AROUND);
    let mut around = AROUND.min(limit);
    loop {
        let above = &lines[from.saturating_sub(around)..from];
        let below = &lines[to..lines.len().min(to + around)];
        let mut near: Vec<usize> = context_matches(lines, marked, above, below, &valid)
            .into_iter()
            .map(|(near, _)| near)
            .collect();
        near.sort_unstable_by(|a, b| b.cmp(a));
        let others = near.get(1).copied().unwrap_or(0);
        if around >= limit || near.get(1) < near.first() {
            let to_owned = |slice: &[&str]| slice.iter().map(|line| (*line).to_string()).collect();
            return (to_owned(above), to_owned(below), others);
        }
        around = (around * 2).min(limit);
    }
}

/// Finds the unique index in `lines` where `marked` still stands using captured context. When capture hit `MAX_AROUND`
/// inside a long run of identical lines, `fallback` keeps the original line anchored until that line itself changes.
pub(super) fn unique_match(
    lines: &[&str],
    marked: &[&str],
    above: &[String],
    below: &[String],
    others: usize,
    fallback: Option<usize>,
    valid: impl Fn(usize) -> bool,
) -> Option<usize> {
    let alone = above.is_empty() && below.is_empty();
    let max_context = above.len() + below.len();
    let saturated = !alone && others == max_context && (above.len() >= MAX_AROUND || below.len() >= MAX_AROUND);
    let mut found = context_matches(lines, marked, above, below, valid);
    if saturated {
        found.retain(|(near, _)| *near == max_context);
        return match found[..] {
            [(_, at)] => Some(at),
            _ => fallback.filter(|want| found.iter().any(|(_, at)| at == want)),
        };
    }
    // Next to no more of its lines than the other places had, it may be one of those.
    found.retain(|(near, _)| *near > others || alone);
    let most = found.iter().map(|(near, _)| *near).max()?;
    found.retain(|(near, _)| *near == most);
    match found[..] {
        [(_, at)] => Some(at),
        _ => None,
    }
}
