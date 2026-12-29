//! Thin adapter that splits a person's own chat message into verbatim text, closed fenced code blocks (via
//! `vibest_state::markdown_files::closed_fences`), and contiguous `> ` quotes so comments and pasted snippets render
//! cleanly while all other text stays verbatim.

use vibest_state::markdown_files::closed_fences;

/// One block inside a person's own message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Segment<'a> {
    Plain(&'a str),
    Fence(&'a str),
    Quote(String),
}

struct LineSpan {
    start: usize,
    content_end: usize,
}

fn line_spans(text: &str) -> Vec<LineSpan> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut start = 0;
    for (at, &byte) in bytes.iter().enumerate() {
        if byte == b'\n' {
            let content_end = if at > start && bytes[at - 1] == b'\r' {
                at - 1
            } else {
                at
            };
            out.push(LineSpan { start, content_end });
            start = at + 1;
        }
    }
    if start < bytes.len() {
        out.push(LineSpan {
            start,
            content_end: bytes.len(),
        });
    }
    out
}

fn has_following_quote_line(text: &str, rest: &[LineSpan]) -> bool {
    for span in rest {
        let line = &text[span.start..span.content_end];
        if line.starts_with("> ") {
            return true;
        }
        if line != ">" {
            return false;
        }
    }
    false
}

fn flush_plain<'a>(
    text: &'a str,
    lines: &[LineSpan],
    range: Option<(usize, usize)>,
    trim_before: bool,
    trim_after: bool,
) -> Option<Segment<'a>> {
    let (mut from, mut to) = range?;
    if trim_before {
        while from <= to && text[lines[from].start..lines[from].content_end].is_empty() {
            if from == to {
                return None;
            }
            from += 1;
        }
    }
    if trim_after {
        while to >= from && text[lines[to].start..lines[to].content_end].is_empty() {
            if to == from {
                return None;
            }
            to -= 1;
        }
    }
    Some(Segment::Plain(&text[lines[from].start..lines[to].content_end]))
}

fn push_gap<'a>(gap: &'a str, trim_start: bool, trim_end: bool, out: &mut Vec<Segment<'a>>) {
    let lines = line_spans(gap);
    let mut plain: Option<(usize, usize)> = None;
    let mut at = 0;
    while at < lines.len() {
        let line = &gap[lines[at].start..lines[at].content_end];
        if line.starts_with("> ") {
            if let Some(segment) = flush_plain(gap, &lines, plain.take(), trim_start || !out.is_empty(), true) {
                out.push(segment);
            }
            let mut quoted = Vec::new();
            let mut next = at;
            while next < lines.len() {
                let candidate = &gap[lines[next].start..lines[next].content_end];
                if let Some(rest) = candidate.strip_prefix("> ") {
                    quoted.push(rest);
                    next += 1;
                } else if candidate == ">" && has_following_quote_line(gap, &lines[next + 1..]) {
                    quoted.push("");
                    next += 1;
                } else {
                    break;
                }
            }
            out.push(Segment::Quote(quoted.join("\n")));
            at = next;
            continue;
        }
        plain = Some(match plain {
            Some((from, _)) => (from, at),
            None => (at, at),
        });
        at += 1;
    }
    if let Some(segment) = flush_plain(gap, &lines, plain, trim_start || !out.is_empty(), trim_end) {
        out.push(segment);
    }
}

/// Splits `text` into verbatim plain text, closed fenced code blocks, and contiguous `> ` quotes.
/// Returns `None` when `text` has neither a closed fence nor a `> ` quote, skipping parsing for ordinary messages.
pub(crate) fn parse(text: &str) -> Option<Vec<Segment<'_>>> {
    let has_fence_marker = text.contains("```") || text.contains("~~~");
    let has_quote_marker = text.starts_with("> ") || text.contains("\n> ");
    if !has_fence_marker && !has_quote_marker {
        return None;
    }
    let fences = if has_fence_marker {
        closed_fences(text)
    } else {
        Vec::new()
    };
    if fences.is_empty() && !has_quote_marker {
        return None;
    }
    let mut out = Vec::new();
    let mut pos = 0;
    for range in fences {
        if range.start > pos {
            push_gap(&text[pos..range.start], !out.is_empty(), true, &mut out);
        }
        out.push(Segment::Fence(text[range.clone()].trim_end_matches(['\r', '\n'])));
        pos = range.end;
    }
    if pos < text.len() {
        push_gap(&text[pos..], !out.is_empty(), false, &mut out);
    }
    out.iter()
        .any(|segment| matches!(segment, Segment::Fence(_) | Segment::Quote(_)))
        .then_some(out)
}

#[cfg(test)]
mod tests {
    use vibest_state::comments::{Comment, Line, Lines, Place, Side, Subject, message};

    use super::*;

    #[test]
    fn ordinary_messages_skip_block_parsing() {
        let raw = "Check #1993: rename `foo_bar` to *baz* and _qux_.\n- keep <tag>\n>no-space\n>\n```inline```\n";
        assert_eq!(parse(raw), None);
    }

    #[test]
    fn unclosed_fences_stay_plain_text() {
        let raw = "Before\n```diff\n+not closed\nAfter";
        assert_eq!(parse(raw), None);
    }

    #[test]
    fn parses_diff_comments_from_comments_message() {
        let patch = "diff --git a/menu.md b/menu.md\n--- a/menu.md\n+++ a/menu.md\n@@ -1,1 +1,1 @@\n-Opening: 08:00\n+Opening: 07:30\n";
        let lines = Lines {
            start: Line {
                side: Side::New,
                number: 1,
            },
            end: Line {
                side: Side::New,
                number: 1,
            },
        };
        let Some(mut first) = Comment::on_diff("menu.md".into(), lines, patch) else {
            panic!("comment anchor");
        };
        first.text = "Check Sunday hours.".into();
        let place = Place::Lines { group: None, lines };
        let formatted = message(
            Subject::Branch {
                branch: "main",
                folder: "/work/shop",
            },
            &[(&first, Some(&place))],
        );
        assert_eq!(
            parse(&formatted),
            Some(vec![
                Segment::Plain(
                    "Please go through these comments on the changes of main in /work/shop.\n\nmenu.md, line 1:"
                ),
                Segment::Fence("```diff\n+Opening: 07:30\n```"),
                Segment::Plain("Check Sunday hours."),
            ])
        );
    }

    #[test]
    fn four_backtick_fences_keep_inner_triple_backticks_intact() {
        let raw = "docs.md, line 3:\n````diff\n+```rs\n+let x = 1;\n+```\n````\nFix indent.";
        assert_eq!(
            parse(raw),
            Some(vec![
                Segment::Plain("docs.md, line 3:"),
                Segment::Fence("````diff\n+```rs\n+let x = 1;\n+```\n````"),
                Segment::Plain("Fix indent."),
            ])
        );
    }

    #[test]
    fn parses_passage_quotes_including_blank_quote_lines() {
        let doc = "First paragraph.\nSecond paragraph.";
        let Some(mut comment) = Comment::on_passage("docs/plan.md".into(), doc.into(), 0..doc.len(), doc) else {
            panic!("passage anchor");
        };
        comment.text = "Shorten this.".into();
        let place = Place::Passage(0..doc.len());
        let formatted = message(Subject::Document { path: "docs/plan.md" }, &[(&comment, Some(&place))]);
        assert_eq!(
            parse(&formatted),
            Some(vec![
                Segment::Plain("Please go through these comments on docs/plan.md.\n\ndocs/plan.md:"),
                Segment::Quote("First paragraph.\nSecond paragraph.".into()),
                Segment::Plain("Shorten this."),
            ])
        );
        let with_blank = "docs/plan.md:\n> First paragraph.\n>\n> Second paragraph.\nShorten this.";
        assert_eq!(
            parse(with_blank),
            Some(vec![
                Segment::Plain("docs/plan.md:"),
                Segment::Quote("First paragraph.\n\nSecond paragraph.".into()),
                Segment::Plain("Shorten this."),
            ])
        );
    }

    #[test]
    fn quotes_inside_fenced_blocks_stay_inside_the_fence() {
        let raw = "Look:\n\n~~~md\n> keep inside fence\n~~~\n\n> outside quote\nDone.";
        assert_eq!(
            parse(raw),
            Some(vec![
                Segment::Plain("Look:"),
                Segment::Fence("~~~md\n> keep inside fence\n~~~"),
                Segment::Quote("outside quote".into()),
                Segment::Plain("Done."),
            ])
        );
    }

    #[test]
    fn indented_fence_starts_at_its_line_so_markdown_strips_the_indent() {
        let raw = "Try this:\n  ```rs\n  let x = 1;\n  ```";
        let fence = "  ```rs\n  let x = 1;\n  ```";
        assert_eq!(
            parse(raw),
            Some(vec![Segment::Plain("Try this:"), Segment::Fence(fence)])
        );
        assert_eq!(
            rune_kit::markdown::parse(fence),
            vec![rune_kit::markdown::Block::Code("let x = 1;".into())]
        );
    }
}
