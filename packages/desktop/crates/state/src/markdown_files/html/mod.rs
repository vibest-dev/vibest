//! Event-driven HTML normalization for Markdown readers.
//!
//! Walks `rune_markdown` events so code blocks, inline code spans, and autolinks are never touched, while normalizing
//! common README/PR HTML into standard Markdown via raw-byte [`HtmlEdit`] ranges (keeping Rune's source-offset
//! remapping intact for Find, copying, and inline comments).

mod tag;

use std::ops::Range;

use rune_markdown::{Event, Parser, Tag, TagEnd};

use super::parse::OPTIONS;
use tag::{PairTag, TokenKind, format_destination, format_markdown_image, parse_html_at, parse_single_html};

pub use tag::format_markdown_link;

/// A replacement of a raw UTF-8 byte range in a Markdown source slice.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct HtmlEdit {
    pub range: Range<usize>,
    pub replacement: String,
}

impl HtmlEdit {
    pub fn new(range: Range<usize>, replacement: impl Into<String>) -> Self {
        Self {
            range,
            replacement: replacement.into(),
        }
    }

    pub fn delete(range: Range<usize>) -> Self {
        Self {
            range,
            replacement: String::new(),
        }
    }
}

/// Pair of `(raw_range, transformed_range)` produced by [`apply_html_edits`] for remapping offsets back to raw text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct AppliedEdit {
    pub raw: Range<usize>,
    pub out: Range<usize>,
}

#[derive(Clone, Debug)]
struct Token {
    range: Range<usize>,
    kind: TokenKind,
}

/// Computes raw-byte edits that hide HTML comments, turn `<img src alt>`, `<a href>`, `<kbd>`, `<code>`, `<b>`,
/// `<strong>`, `<i>`, and `<em>` into standard Markdown, normalize `<br>` attributes / standalone `<br>` blocks, and
/// unwrap transparent container tags (`div`, `p`, `span`, `center`, `picture`, `source`, `sub`, `sup`).
///
/// Unknown tags (e.g. `<column>`, `Vec<T>`), `<details>`/`<summary>`, code blocks, and inline code stay untouched.
pub fn html_edits(src: &str) -> Vec<HtmlEdit> {
    if !src.contains('<') {
        return Vec::new();
    }
    let mut edits = Vec::new();
    let mut inline_tokens: Vec<Token> = Vec::new();
    let mut html_chunks: Option<Vec<Range<usize>>> = None;

    for (event, range) in Parser::new_ext(src, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(Tag::HtmlBlock) => {
                flush_inline_tokens(src, &mut inline_tokens, &mut edits);
                html_chunks = Some(Vec::new());
            }
            Event::Html(_) => {
                if let Some(chunks) = &mut html_chunks {
                    chunks.push(range);
                }
            }
            Event::End(TagEnd::HtmlBlock) => {
                if let Some(chunks) = html_chunks.take() {
                    process_html_block(src, &chunks, &mut edits);
                }
            }
            Event::InlineHtml(_) => {
                if let Some(slice) = src.get(range.clone())
                    && let Some(kind) = parse_single_html(slice, false)
                {
                    inline_tokens.push(Token { range, kind });
                }
            }
            Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::TableCell
                | TagEnd::Item
                | TagEnd::BlockQuote(_)
                | TagEnd::FootnoteDefinition,
            ) => {
                flush_inline_tokens(src, &mut inline_tokens, &mut edits);
            }
            _ => {}
        }
    }
    flush_inline_tokens(src, &mut inline_tokens, &mut edits);
    if let Some(chunks) = html_chunks {
        process_html_block(src, &chunks, &mut edits);
    }
    edits
}

/// Applies `edits` (in ascending raw-offset order, dropping overlaps) and returns the normalized string plus applied
/// offset intervals for mapping parsed positions back to raw `src` bytes.
pub(super) fn apply_html_edits(raw: &str, edits: &[HtmlEdit]) -> (String, Vec<AppliedEdit>) {
    let mut sorted: Vec<&HtmlEdit> = edits
        .iter()
        .filter(|e| {
            e.range.start <= e.range.end
                && e.range.end <= raw.len()
                && raw.is_char_boundary(e.range.start)
                && raw.is_char_boundary(e.range.end)
                && !(e.range.is_empty() && e.replacement.is_empty())
                && raw.get(e.range.clone()) != Some(e.replacement.as_str())
        })
        .collect();
    sorted.sort_by_key(|e| e.range.start);

    let mut out = String::with_capacity(raw.len());
    let mut applied = Vec::with_capacity(sorted.len());
    let mut raw_pos = 0usize;
    for edit in sorted {
        if edit.range.start < raw_pos {
            continue;
        }
        out.push_str(&raw[raw_pos..edit.range.start]);
        let out_start = out.len();
        out.push_str(&edit.replacement);
        let out_end = out.len();
        raw_pos = edit.range.end;
        applied.push(AppliedEdit {
            raw: edit.range.clone(),
            out: out_start..out_end,
        });
    }
    out.push_str(&raw[raw_pos..]);
    (out, applied)
}

/// Maps an inclusive start offset `t` in the transformed text back to the raw source.
pub(super) fn map_point_start(edits: &[AppliedEdit], t: usize, raw_len: usize) -> usize {
    let i = edits.partition_point(|e| e.out.end <= t);
    if i < edits.len() && edits[i].out.start <= t {
        edits[i].raw.start.min(raw_len)
    } else {
        gap_raw(edits, i, t).min(raw_len)
    }
}

/// Maps an exclusive end offset `t` in the transformed text back to the raw source.
pub(super) fn map_point_end(edits: &[AppliedEdit], t: usize, raw_len: usize) -> usize {
    let i = edits.partition_point(|e| e.out.end < t);
    if i < edits.len() && edits[i].out.start < t {
        edits[i].raw.end.min(raw_len)
    } else {
        gap_raw(edits, i, t).min(raw_len)
    }
}

fn gap_raw(edits: &[AppliedEdit], i: usize, t: usize) -> usize {
    if i > 0 {
        edits[i - 1].raw.end + (t - edits[i - 1].out.end)
    } else {
        t
    }
}

/// Processes a single `Tag::HtmlBlock` represented by its `Event::Html` raw-byte line chunks.
fn process_html_block(src: &str, chunks: &[Range<usize>], edits: &mut Vec<HtmlEdit>) {
    let Some((first, last)) = chunks.first().zip(chunks.last()) else {
        return;
    };
    let contiguous = chunks.windows(2).all(|w| w[0].end == w[1].start);
    if contiguous {
        let base = first.start;
        let Some(block) = src.get(base..last.end) else {
            return;
        };
        let mut local_edits = Vec::new();
        scan_html_block_text(block, &mut local_edits);
        for edit in local_edits {
            edits.push(HtmlEdit::new(
                (base + edit.range.start)..(base + edit.range.end),
                edit.replacement,
            ));
        }
        return;
    }

    // Non-contiguous chunks (e.g. HTML block inside a `> ` blockquote or indented list item): concatenate chunk
    // bytes so multi-line comments and paired tags match across lines, then project edits back to each chunk's raw
    // byte range without touching blockquote/list prefixes.
    let mut joined = String::new();
    let mut segs: Vec<(Range<usize>, Range<usize>)> = Vec::with_capacity(chunks.len());
    for chunk in chunks {
        let Some(part) = src.get(chunk.clone()) else { continue };
        let vstart = joined.len();
        joined.push_str(part);
        segs.push((vstart..joined.len(), chunk.clone()));
    }
    let mut local_edits = Vec::new();
    scan_html_block_text(&joined, &mut local_edits);
    for edit in local_edits {
        project_edit_to_chunks(&segs, edit, edits);
    }
}

fn project_edit_to_chunks(segs: &[(Range<usize>, Range<usize>)], edit: HtmlEdit, out: &mut Vec<HtmlEdit>) {
    let mut replacement = Some(edit.replacement);
    for (vrange, rrange) in segs {
        let overlap_start = edit.range.start.max(vrange.start);
        let overlap_end = edit.range.end.min(vrange.end);
        if overlap_start > overlap_end || (overlap_start == overlap_end && !edit.range.is_empty()) {
            continue;
        }
        if edit.range.is_empty() && !(vrange.start <= edit.range.start && edit.range.start <= vrange.end) {
            continue;
        }
        let raw_start = rrange.start + (overlap_start - vrange.start);
        let raw_end = rrange.start + (overlap_end - vrange.start);
        let rep = replacement.take().unwrap_or_default();
        out.push(HtmlEdit::new(raw_start..raw_end, rep));
    }
}

fn scan_html_block_text(block: &str, edits: &mut Vec<HtmlEdit>) {
    let mut tokens = Vec::new();
    let bytes = block.as_bytes();
    let mut i = 0usize;
    let mut has_details = false;
    let mut stripped_block_container = false;

    while i < bytes.len() {
        // Skip inline backtick code spans inside HTML blocks so `` <div>`<b>`</div> `` never alters code text.
        if bytes[i] == b'`' {
            let ticks = bytes[i..].iter().take_while(|&&b| b == b'`').count();
            if let Some(close_at) = find_closing_backticks(bytes, i + ticks, ticks) {
                i = close_at + ticks;
                continue;
            }
            i += ticks;
            continue;
        }
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        if let Some((len, kind)) = parse_html_at(&block[i..], true) {
            match kind {
                TokenKind::DetailsMarker | TokenKind::SummaryBoundary { .. } => has_details = true,
                TokenKind::BlockStrip { .. } => stripped_block_container = true,
                _ => {}
            }
            tokens.push(Token {
                range: i..i + len,
                kind,
            });
            i += len;
        } else {
            i += 1;
        }
    }

    // A standalone Type 7 `<br>` HTML block (`foo\n\n<br>\n\nbar`) would otherwise render literal `"<br>"` because
    // Rune's `html_breaks` only runs on `Event::InlineHtml`; remove it cleanly.
    if tokens.len() == 1
        && matches!(tokens[0].kind, TokenKind::Br { .. })
        && block[..tokens[0].range.start].trim().is_empty()
        && block[tokens[0].range.end..].trim().is_empty()
    {
        edits.push(HtmlEdit::delete(tokens[0].range.clone()));
        return;
    }

    // If a block container (`div`, `p`, `center`) was stripped from a non-details HTML block, trim 4+ leading spaces
    // on inner lines so unwrapped lines are not re-parsed as indented code blocks.
    if stripped_block_container && !has_details {
        let mut line_start = 0usize;
        for line in block.split_inclusive('\n') {
            let inside_token = tokens
                .iter()
                .any(|t| t.range.start < line_start && line_start < t.range.end);
            let indent = line.bytes().take_while(|&b| b == b' ' || b == b'\t').count();
            let space_cols: usize = line[..indent].bytes().map(|b| if b == b'\t' { 4 } else { 1 }).sum();
            if !inside_token && space_cols >= 4 && !line[indent..].trim().is_empty() {
                edits.push(HtmlEdit::delete(line_start..line_start + indent));
            }
            line_start += line.len();
        }
    }

    resolve_tokens(block, &tokens, true, edits);
}

fn flush_inline_tokens(src: &str, tokens: &mut Vec<Token>, edits: &mut Vec<HtmlEdit>) {
    if tokens.is_empty() {
        return;
    }
    resolve_tokens(src, tokens, false, edits);
    tokens.clear();
}

#[derive(Clone, Debug)]
struct OpenPair {
    tag: PairTag,
    range: Range<usize>,
    href: Option<String>,
    in_summary: bool,
}

fn resolve_tokens(text: &str, tokens: &[Token], in_html_block: bool, edits: &mut Vec<HtmlEdit>) {
    let mut stack: Vec<OpenPair> = Vec::new();
    let mut in_summary = false;

    for (idx, token) in tokens.iter().enumerate() {
        match &token.kind {
            TokenKind::Comment | TokenKind::Strip => {
                edits.push(HtmlEdit::delete(token.range.clone()));
            }
            TokenKind::Br { has_attrs } => {
                if *has_attrs {
                    edits.push(HtmlEdit::new(token.range.clone(), "<br>"));
                }
            }
            TokenKind::BlockStrip { closing } => {
                let rep = if *closing && in_html_block {
                    block_close_separator(text, tokens, idx)
                } else {
                    ""
                };
                edits.push(HtmlEdit::new(token.range.clone(), rep));
            }
            TokenKind::Img { src, alt } => {
                if stack.iter().any(|o| matches!(o.tag, PairTag::Kbd | PairTag::Code)) {
                    continue;
                }
                let rep = match src {
                    Some(url) if !url.is_empty() => format_markdown_image(alt, url),
                    _ => alt.clone(),
                };
                edits.push(HtmlEdit::new(token.range.clone(), rep));
            }
            TokenKind::SummaryBoundary { closing } => {
                in_summary = !closing;
            }
            TokenKind::DetailsMarker => {}
            TokenKind::Open { tag, href } => {
                stack.push(OpenPair {
                    tag: *tag,
                    range: token.range.clone(),
                    href: href.clone(),
                    in_summary,
                });
            }
            TokenKind::Close(tag) => {
                let Some(pos) = stack.iter().rposition(|open| open.tag == *tag) else {
                    continue;
                };
                let open = stack.remove(pos);
                emit_paired_edits(text, &open, &token.range, &stack[..pos], edits);
            }
        }
    }
}

/// Inserts a paragraph break after `</p>`, `</div>`, or `</center>` when another visible piece follows inside the
/// same HTML block (e.g. `<p>First</p>\n<p>Second</p>` -> `First\n\nSecond`), while leaving the final closing tag
/// empty.
fn block_close_separator(text: &str, tokens: &[Token], idx: usize) -> &'static str {
    let after = &text[tokens[idx].range.end..];
    let mut pos = tokens[idx].range.end;
    let mut saw_newline = false;
    let mut next_tok = idx + 1;
    let mut has_more_content = false;
    while pos < text.len() {
        if let Some(tok) = tokens.get(next_tok)
            && tok.range.start == pos
        {
            match tok.kind {
                TokenKind::Comment
                | TokenKind::Strip
                | TokenKind::BlockStrip { .. }
                | TokenKind::DetailsMarker
                | TokenKind::SummaryBoundary { .. } => {
                    pos = tok.range.end;
                    next_tok += 1;
                    continue;
                }
                _ => {
                    has_more_content = true;
                    break;
                }
            }
        }
        let ch = text[pos..].chars().next().unwrap_or(' ');
        if ch == '\n' {
            saw_newline = true;
            pos += 1;
        } else if ch.is_ascii_whitespace() {
            pos += ch.len_utf8();
        } else {
            has_more_content = true;
            break;
        }
    }
    if !has_more_content {
        return "";
    }
    let after_spaces = after.trim_start_matches([' ', '\t', '\r']);
    if after_spaces.starts_with("\n\n") || after_spaces.starts_with("\n\r\n") {
        ""
    } else if saw_newline || after_spaces.starts_with('\n') {
        "\n"
    } else {
        "\n\n"
    }
}

fn emit_paired_edits(text: &str, open: &OpenPair, close: &Range<usize>, outer: &[OpenPair], edits: &mut Vec<HtmlEdit>) {
    let inner = text.get(open.range.end..close.start).unwrap_or_default();
    let in_code = outer.iter().any(|o| matches!(o.tag, PairTag::Kbd | PairTag::Code));

    // `<summary>` text is drawn literally by Rune's details parser, so strip HTML formatting tags cleanly instead of
    // injecting raw `**` or backticks into the summary title.
    if open.in_summary || in_code {
        if open.in_summary {
            edits.push(HtmlEdit::delete(open.range.clone()));
            edits.push(HtmlEdit::delete(close.clone()));
        }
        return;
    }

    match open.tag {
        PairTag::Kbd | PairTag::Code => {
            if inner.is_empty() || inner.contains("\n\n") {
                edits.push(HtmlEdit::delete(open.range.clone()));
                edits.push(HtmlEdit::delete(close.clone()));
                return;
            }
            let max_ticks = max_backtick_run(inner);
            let ticks = "`".repeat(max_ticks + 1);
            let pad = inner.starts_with('`')
                || inner.ends_with('`')
                || (inner.starts_with(' ') && inner.ends_with(' ') && !inner.trim().is_empty());
            let (open_rep, close_rep) = if pad {
                (format!("{ticks} "), format!(" {ticks}"))
            } else {
                (ticks.clone(), ticks)
            };
            edits.push(HtmlEdit::new(open.range.clone(), open_rep));
            edits.push(HtmlEdit::new(close.clone(), close_rep));
        }
        PairTag::B | PairTag::Strong | PairTag::I | PairTag::Em => {
            let is_bold = matches!(open.tag, PairTag::B | PairTag::Strong);
            let redundant = outer.iter().any(|o| match is_bold {
                true => matches!(o.tag, PairTag::B | PairTag::Strong),
                false => matches!(o.tag, PairTag::I | PairTag::Em),
            });
            if redundant || inner.trim().is_empty() || inner.contains("\n\n") {
                edits.push(HtmlEdit::delete(open.range.clone()));
                edits.push(HtmlEdit::delete(close.clone()));
                return;
            }
            let marker = if is_bold { "**" } else { "*" };
            let lead = inner.bytes().take_while(|&b| b == b' ' || b == b'\t').count();
            let trail = inner[lead..]
                .bytes()
                .rev()
                .take_while(|&b| b == b' ' || b == b'\t')
                .count();
            let open_rep = format!("{}{marker}", &inner[..lead]);
            let close_rep = format!("{marker}{}", &inner[inner.len() - trail..]);
            edits.push(HtmlEdit::new(open.range.start..open.range.end + lead, open_rep));
            edits.push(HtmlEdit::new(close.start - trail..close.end, close_rep));
        }
        PairTag::A => {
            let nested_link = outer.iter().any(|o| o.tag == PairTag::A);
            let Some(href) = open.href.as_deref().filter(|url| !url.is_empty()) else {
                edits.push(HtmlEdit::delete(open.range.clone()));
                edits.push(HtmlEdit::delete(close.clone()));
                return;
            };
            if nested_link || inner.trim().is_empty() || inner.contains("\n\n") {
                edits.push(HtmlEdit::delete(open.range.clone()));
                edits.push(HtmlEdit::delete(close.clone()));
                return;
            }
            edits.push(HtmlEdit::new(open.range.clone(), "["));
            edits.push(HtmlEdit::new(close.clone(), format!("]({})", format_destination(href))));
        }
    }
}

fn max_backtick_run(s: &str) -> usize {
    let mut best = 0usize;
    let mut run = 0usize;
    for b in s.bytes() {
        if b == b'`' {
            run += 1;
            best = best.max(run);
        } else {
            run = 0;
        }
    }
    best
}

fn find_closing_backticks(bytes: &[u8], mut i: usize, count: usize) -> Option<usize> {
    while i < bytes.len() {
        if bytes[i] == b'`' {
            let run = bytes[i..].iter().take_while(|&&b| b == b'`').count();
            if run == count {
                return Some(i);
            }
            i += run;
        } else {
            i += 1;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn normalized(src: &str) -> String {
        let edits = html_edits(src);
        apply_html_edits(src, &edits).0
    }

    #[test]
    fn normalizes_readme_html_while_preserving_unknown_tags_details_and_code() {
        let src = concat!(
            "<!-- single line comment -->\n\n",
            "<!--\nmulti-line\ncomment\n-->\n\n",
            "<div align=\"center\">\n",
            "  <p>Press <kbd>Shift</kbd> + <code>Cmd</code> for <b>bold</b>, <strong>strong</strong>, <i>italic</i>, <em>em</em>.</p>\n",
            "  <p>Visit <a href=\"https://vibest.sh/docs?a=1&amp;b=2\">Vibest Docs</a> with H<sub>2</sub>O and x<sup>2</sup>.</p>\n",
            "  <picture>\n",
            "    <source media=\"(prefers-color-scheme: dark)\" srcset=\"dark.png\">\n",
            "    <img src=\"light.png\" alt=\"App shot\" width=\"480\" />\n",
            "  </picture>\n",
            "</div>\n\n",
            "<center><span>Centered span</span><br clear=\"all\">Next line</center>\n\n",
            "Keep <column> and Vec<T> and inline `<kbd>Shift</kbd> <!-- kept --> <div>`.\n\n",
            "```html\n<!-- kept in fence -->\n<div><kbd>Shift</kbd></div>\n```\n\n",
            "<details>\n<summary>Open me</summary>\n\nInside details.\n</details>\n",
        );
        let out = normalized(src);
        let (prose_part, _) = out.split_once("Keep <column>").expect("prose split");

        for forbidden in [
            "<!--",
            "single line comment",
            "multi-line",
            "<div",
            "</div>",
            "<p>",
            "<kbd>",
            "<code>",
            "<picture>",
            "<source",
            "<center>",
            "<span>",
            "<sub>",
            "<sup>",
        ] {
            assert!(
                !prose_part.contains(forbidden),
                "unexpected {forbidden} in:\n{prose_part}"
            );
        }
        assert!(
            out.contains("Press `Shift` + `Cmd` for **bold**, **strong**, *italic*, *em*."),
            "{out}"
        );
        assert!(
            out.contains("Visit [Vibest Docs](https://vibest.sh/docs?a=1&b=2) with H2O and x2."),
            "{out}"
        );
        assert!(out.contains("![App shot](light.png)"), "{out}");
        assert!(out.contains("Centered span<br>Next line"), "{out}");
        assert!(
            out.contains("Keep <column> and Vec<T> and inline `<kbd>Shift</kbd> <!-- kept --> <div>`."),
            "{out}"
        );
        assert!(
            out.contains("```html\n<!-- kept in fence -->\n<div><kbd>Shift</kbd></div>\n```"),
            "{out}"
        );
        assert!(out.contains("<details>\n<summary>Open me</summary>"), "{out}");
    }

    #[test]
    fn handles_multiline_comments_in_quotes_and_inline_and_backticks_in_code_tags() {
        let quoted = "> <!--\n> hidden\n> -->\n> Shown line.\n";
        let out = normalized(quoted);
        assert!(!out.contains("hidden"), "{out}");
        assert!(out.contains("> Shown line."), "{out}");

        let inline = "Before <!-- line 1\nline 2 --> after and <code>a `b` c</code> and <b> padded </b>.";
        let out = normalized(inline);
        assert!(!out.contains("line 1"), "{out}");
        assert!(out.contains("Before  after"), "{out}");
        assert!(out.contains("``a `b` c``"), "{out}");
        assert!(out.contains(" **padded** ."), "{out}");
    }
}
