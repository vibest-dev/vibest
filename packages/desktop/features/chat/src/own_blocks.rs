//! Splits a person's own chat message into verbatim text, fenced code blocks, and `> ` quotes so comments and pasted
//! snippets render cleanly while all other text stays exactly as typed.

/// About as many letters as a line of a message has, for estimating how many visual lines a message takes before layout.
const LETTERS: usize = 80;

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

fn strip_up_to_three_spaces(line: &str) -> &str {
    let spaces = line.bytes().take(3).take_while(|&byte| byte == b' ').count();
    &line[spaces..]
}

fn fence_open(line: &str) -> Option<(u8, usize)> {
    let rest = strip_up_to_three_spaces(line);
    let first = *rest.as_bytes().first()?;
    if first != b'`' && first != b'~' {
        return None;
    }
    let len = rest.bytes().take_while(|&byte| byte == first).count();
    if len < 3 {
        return None;
    }
    let info = &rest[len..];
    if first == b'`' && info.contains('`') {
        return None;
    }
    Some((first, len))
}

fn fence_close(line: &str, fence: u8, min_len: usize) -> bool {
    let rest = strip_up_to_three_spaces(line);
    let len = rest.bytes().take_while(|&byte| byte == fence).count();
    len >= min_len && rest[len..].bytes().all(|byte| byte == b' ' || byte == b'\t')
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

/// Splits `text` into verbatim plain text, closed fenced code blocks, and contiguous `> ` quotes. When neither fenced
/// blocks nor quotes appear, returns the original string untouched.
pub(crate) fn parse(text: &str) -> Vec<Segment<'_>> {
    let lines = line_spans(text);
    let mut out = Vec::new();
    let mut plain: Option<(usize, usize)> = None;
    let mut at = 0;
    while at < lines.len() {
        let line = &text[lines[at].start..lines[at].content_end];
        if let Some((fence, len)) = fence_open(line)
            && let Some(close) = (at + 1..lines.len())
                .find(|&next| fence_close(&text[lines[next].start..lines[next].content_end], fence, len))
        {
            if let Some(segment) = flush_plain(text, &lines, plain.take(), !out.is_empty(), true) {
                out.push(segment);
            }
            out.push(Segment::Fence(&text[lines[at].start..lines[close].content_end]));
            at = close + 1;
            continue;
        }
        if line.starts_with("> ") {
            if let Some(segment) = flush_plain(text, &lines, plain.take(), !out.is_empty(), true) {
                out.push(segment);
            }
            let mut quoted = Vec::new();
            let mut next = at;
            while next < lines.len() {
                let candidate = &text[lines[next].start..lines[next].content_end];
                if let Some(rest) = candidate.strip_prefix("> ") {
                    quoted.push(rest);
                    next += 1;
                } else if candidate == ">" && has_following_quote_line(text, &lines[next + 1..]) {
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
    if out.is_empty() {
        return vec![Segment::Plain(text)];
    }
    if let Some(segment) = flush_plain(text, &lines, plain, true, false) {
        out.push(segment);
    }
    out
}

/// Estimated visual line count for wrapping prose text.
pub(crate) fn visual_lines(text: &str) -> usize {
    text.lines()
        .map(|line| 1 + line.chars().count() / LETTERS)
        .sum::<usize>()
        .max(1)
}

/// Estimated visual line count for a fenced code block (body lines plus card vertical padding).
pub(crate) fn fence_visual_lines(raw: &str) -> usize {
    let lines = line_spans(raw);
    let body = lines.len().saturating_sub(2);
    body.max(1) + 1
}

/// Estimated visual line count across parsed segments.
pub(crate) fn visual_lines_of(segments: &[Segment<'_>]) -> usize {
    segments
        .iter()
        .map(|segment| match segment {
            Segment::Plain(text) => visual_lines(text),
            Segment::Quote(text) => visual_lines(text),
            Segment::Fence(raw) => fence_visual_lines(raw),
        })
        .sum()
}

/// Keeps the opening and closing fence of `raw` and at most `max_body_lines` lines between them so a folded message
/// still draws a valid code or diff block instead of raw backticks.
pub(crate) fn truncate_fence(raw: &str, max_body_lines: usize) -> String {
    let lines = line_spans(raw);
    if lines.len() <= 2 {
        return raw.to_owned();
    }
    let open = &raw[lines[0].start..lines[0].content_end];
    let close = &raw[lines[lines.len() - 1].start..lines[lines.len() - 1].content_end];
    let body = &lines[1..lines.len() - 1];
    let kept = body.len().min(max_body_lines);
    let mut out = String::with_capacity(raw.len());
    out.push_str(open);
    out.push('\n');
    for span in &body[..kept] {
        out.push_str(&raw[span.start..span.content_end]);
        out.push('\n');
    }
    out.push_str(close);
    out
}

#[cfg(test)]
mod tests {
    use vibest_state::comments::{Comment, Line, Lines, Place, Side, Subject, message};

    use super::*;

    #[test]
    fn ordinary_messages_stay_completely_verbatim() {
        let raw = "Check #1993: rename `foo_bar` to *baz* and _qux_.\n- keep <tag>\n>no-space\n>\n```inline```\n";
        assert_eq!(parse(raw), vec![Segment::Plain(raw)]);
    }

    #[test]
    fn unclosed_fences_stay_plain_text() {
        let raw = "Before\n```diff\n+not closed\nAfter";
        assert_eq!(parse(raw), vec![Segment::Plain(raw)]);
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
        let segments = parse(&formatted);
        assert_eq!(
            segments,
            vec![
                Segment::Plain(
                    "Please go through these comments on the changes of main in /work/shop.\n\nmenu.md, line 1:"
                ),
                Segment::Fence("```diff\n+Opening: 07:30\n```"),
                Segment::Plain("Check Sunday hours."),
            ]
        );
    }

    #[test]
    fn four_backtick_fences_keep_inner_triple_backticks_intact() {
        let raw = "docs.md, line 3:\n````diff\n+```rs\n+let x = 1;\n+```\n````\nFix indent.";
        assert_eq!(
            parse(raw),
            vec![
                Segment::Plain("docs.md, line 3:"),
                Segment::Fence("````diff\n+```rs\n+let x = 1;\n+```\n````"),
                Segment::Plain("Fix indent."),
            ]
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
            vec![
                Segment::Plain("Please go through these comments on docs/plan.md.\n\ndocs/plan.md:"),
                Segment::Quote("First paragraph.\nSecond paragraph.".into()),
                Segment::Plain("Shorten this."),
            ]
        );
        let with_blank = "docs/plan.md:\n> First paragraph.\n>\n> Second paragraph.\nShorten this.";
        assert_eq!(
            parse(with_blank),
            vec![
                Segment::Plain("docs/plan.md:"),
                Segment::Quote("First paragraph.\n\nSecond paragraph.".into()),
                Segment::Plain("Shorten this."),
            ]
        );
    }

    #[test]
    fn quotes_inside_fenced_blocks_stay_inside_the_fence() {
        let raw = "Look:\n\n~~~md\n> keep inside fence\n~~~\n\n> outside quote\nDone.";
        assert_eq!(
            parse(raw),
            vec![
                Segment::Plain("Look:"),
                Segment::Fence("~~~md\n> keep inside fence\n~~~"),
                Segment::Quote("outside quote".into()),
                Segment::Plain("Done."),
            ]
        );
    }

    #[test]
    fn truncate_fence_keeps_valid_opening_and_closing_markers() {
        let raw = "````diff\n-one\n+two\n+three\n````";
        assert_eq!(truncate_fence(raw, 2), "````diff\n-one\n+two\n````");
        assert_eq!(truncate_fence(raw, 1), "````diff\n-one\n````");
    }
}
