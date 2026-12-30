//! Event-driven HTML normalization for settled Markdown documents.
//!
//! Walks `rune_markdown` events so code blocks and inline code stay untouched, hiding comments and normalizing common
//! lowercase README/PR HTML tags via raw-byte [`HtmlEdit`] ranges so Find, copying, and comments stay aligned.

use std::ops::Range;

use rune_markdown::{Event, Parser, Tag, TagEnd};

use super::parse::OPTIONS;

const MAX_PASSES: usize = 8;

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
        Self::new(range, String::new())
    }
}

/// Pair of `(raw_range, transformed_range)` produced by [`apply_html_edits`] for remapping offsets back to raw text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct AppliedEdit {
    pub raw: Range<usize>,
    pub out: Range<usize>,
}

enum Token<'a> {
    Comment,
    Br(bool),
    Img(Range<usize>),
    Source(bool),
    Table,
    Details(bool),
    Summary,
    Open(&'a str, Range<usize>),
    Close(&'a str),
}

struct OpenPair<'a> {
    name: &'a str,
    range: Range<usize>,
    attrs: Range<usize>,
}

fn is_block(name: &str) -> bool {
    matches!(name, "div" | "p" | "center" | "picture")
}

fn is_wrapper(name: &str) -> bool {
    is_block(name) || matches!(name, "span" | "sub" | "sup")
}

fn is_pair(name: &str) -> bool {
    is_wrapper(name) || matches!(name, "a" | "kbd" | "code" | "b" | "strong" | "i" | "em")
}

/// Formats a Markdown link `[label](dest)` with escaped brackets and safe destination syntax.
pub fn format_markdown_link(label: &str, dest: &str) -> String {
    format!("[{}]({})", escape_brackets(label), format_destination(dest))
}

/// Formats a Markdown link/image destination, wrapping in `<...>` when it contains spaces or parentheses.
pub fn format_destination(dest: &str) -> String {
    if !dest.bytes().any(|b| b.is_ascii_whitespace() || b == b'(' || b == b')') {
        return dest.to_owned();
    }
    let clean: String = dest.chars().filter(|c| !matches!(c, '<' | '>' | '\n' | '\r')).collect();
    format!("<{clean}>")
}

/// Computes raw-byte edits hiding HTML comments, rewriting `<img src alt>`, `<a href>`, `<kbd>`, `<code>`, `<b>`,
/// `<strong>`, `<i>`, `<em>`, normalizing `<br>`, converting simple `<table>` blocks to GFM tables, and unwrapping
/// matched lowercase pairs (`div`, `p`, `span`, `center`, `picture`, `source`, `sub`, `sup`).
pub(super) fn html_edits(src: &str) -> Vec<HtmlEdit> {
    if !src.contains('<') {
        return Vec::new();
    }
    let (mut combined, mut current, mut applied) = (Vec::<HtmlEdit>::new(), src.to_owned(), Vec::<AppliedEdit>::new());
    for _ in 0..MAX_PASSES {
        let (step, unwrapped_block) = collect_pass_edits(&current);
        let step = normalize_edits(&current, &step);
        if step.is_empty() {
            break;
        }
        combined = if combined.is_empty() {
            step
        } else {
            let mapped: Vec<HtmlEdit> = step
                .into_iter()
                .map(|e| {
                    let s = map_point_start(&applied, e.range.start, src.len());
                    let t = map_point_end(&applied, e.range.end, src.len());
                    HtmlEdit::new(s..t, e.replacement)
                })
                .collect();
            let mut merged: Vec<HtmlEdit> = combined
                .into_iter()
                .filter(|p| {
                    !mapped
                        .iter()
                        .any(|n| p.range.start < n.range.end && n.range.start < p.range.end)
                })
                .collect();
            merged.extend(mapped);
            normalize_edits(src, &merged)
        };
        if !unwrapped_block {
            break;
        }
        let (next, next_applied) = apply_html_edits(src, &combined);
        if next == current {
            break;
        }
        (current, applied) = (next, next_applied);
    }
    combined
}

fn collect_pass_edits(src: &str) -> (Vec<HtmlEdit>, bool) {
    let (mut edits, mut stack, mut open_blocks) = (Vec::new(), Vec::<OpenPair<'_>>::new(), Vec::new());
    let (mut html_chunks, mut unwrapped) = (None::<Vec<Range<usize>>>, false);
    for (event, range) in Parser::new_ext(src, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(Tag::HtmlBlock) => {
                stack.clear();
                html_chunks = Some(Vec::new());
            }
            Event::Html(_) => {
                if let Some(chunks) = &mut html_chunks {
                    chunks.push(range);
                }
            }
            Event::End(TagEnd::HtmlBlock) => {
                if let Some(chunks) = html_chunks.take() {
                    unwrapped |= process_html_block(src, &chunks, &mut open_blocks, &mut edits);
                }
            }
            Event::InlineHtml(_) => {
                let Some(slice) = src.get(range.clone()) else { continue };
                let Some((_, tok)) = parse_html_at(slice, false).filter(|&(l, _)| l == slice.len()) else {
                    continue;
                };
                match tok {
                    Token::Comment => edits.push(HtmlEdit::delete(range)),
                    Token::Br(true) => edits.push(HtmlEdit::new(range, "<br>")),
                    Token::Source(has_attrs) if has_attrs || stack.iter().any(|o| o.name == "picture") => {
                        edits.push(HtmlEdit::delete(range));
                    }
                    Token::Img(attrs) if !stack.iter().any(|o| matches!(o.name, "kbd" | "code")) => {
                        emit_img_edits(src, range.clone(), shift(attrs, range.start), &mut edits);
                    }
                    Token::Open(name, attrs) => stack.push(OpenPair {
                        name,
                        attrs: shift(attrs, range.start),
                        range,
                    }),
                    Token::Close(name) => {
                        if let Some(pos) = stack.iter().rposition(|o| o.name == name) {
                            let open = stack.remove(pos);
                            emit_paired_edits(src, &open, &range, &stack[..pos], &mut edits);
                        }
                    }
                    _ => {}
                }
            }
            Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::TableCell
                | TagEnd::Item
                | TagEnd::BlockQuote(_)
                | TagEnd::FootnoteDefinition,
            ) => stack.clear(),
            _ => {}
        }
    }
    (edits, unwrapped)
}

fn process_html_block<'a>(
    src: &'a str,
    chunks: &[Range<usize>],
    open_blocks: &mut Vec<(&'a str, Range<usize>)>,
    edits: &mut Vec<HtmlEdit>,
) -> bool {
    let Some((first, last)) = chunks.first().zip(chunks.last()) else {
        return false;
    };
    let mut local = Vec::new();
    if chunks.windows(2).all(|w| w[0].end == w[1].start) {
        let Some(block) = src.get(first.start..last.end) else {
            return false;
        };
        let changed = unwrap_html_block(block, first.start, true, open_blocks, edits, &mut local);
        edits.extend(
            local
                .into_iter()
                .map(|e| HtmlEdit::new(shift(e.range, first.start), e.replacement)),
        );
        return changed;
    }
    let (mut joined, mut segs) = (String::new(), Vec::with_capacity(chunks.len()));
    for c in chunks {
        if let Some(part) = src.get(c.clone()) {
            segs.push((joined.len()..joined.len() + part.len(), c.clone()));
            joined.push_str(part);
        }
    }
    let changed = unwrap_html_block(&joined, 0, false, &mut Vec::new(), &mut Vec::new(), &mut local);
    for edit in local {
        let mut rep = Some(edit.replacement);
        for (v, r) in &segs {
            let (s, e) = (edit.range.start.max(v.start), edit.range.end.min(v.end));
            if s < e {
                edits.push(HtmlEdit::new(
                    (r.start + s - v.start)..(r.start + e - v.start),
                    rep.take().unwrap_or_default(),
                ));
            }
        }
    }
    changed
}

/// Unwraps one layer of recognized HTML at the top of `block`, stopping as soon as non-HTML Markdown (such as a fence
/// right after `</div>`) appears so `rune_markdown` parses what remains on the next pass.
fn unwrap_html_block<'a>(
    block: &'a str,
    base: usize,
    allow_table: bool,
    open_blocks: &mut Vec<(&'a str, Range<usize>)>,
    raw_edits: &mut Vec<HtmlEdit>,
    edits: &mut Vec<HtmlEdit>,
) -> bool {
    let (mut pos, mut changed) = (0usize, false);
    while pos < block.len() {
        pos = skip_ascii_ws(block, pos);
        let Some((len, tok)) = block.get(pos..).and_then(|s| parse_html_at(s, true)) else {
            break;
        };
        let range = pos..pos + len;
        match tok {
            Token::Comment | Token::Source(true) => edits.push(HtmlEdit::delete(range)),
            Token::Br(_) => {
                if block[..pos].trim().is_empty() && block[range.end..].trim().is_empty() {
                    edits.push(HtmlEdit::delete(range));
                    changed = true;
                }
                break;
            }
            Token::Img(attrs) => emit_img_edits(block, range, shift(attrs, pos), edits),
            Token::Table if allow_table => {
                let Some(end) = super::table::rewrite_table(block, range, edits) else {
                    break;
                };
                pos = end;
                changed = true;
                continue;
            }
            Token::Details(true) | Token::Summary if allow_table => {
                let Some(after) = details_header_end(block, matches!(tok, Token::Details(true)), range.end) else {
                    break;
                };
                let body = skip_ascii_ws(block, after);
                if body < block.len() && matches!(parse_html_at(&block[body..], true), Some((_, Token::Details(false))))
                {
                    pos = body;
                    continue;
                }
                let end = find_details_close(block, after).map_or(block.len(), |close| close.start);
                changed |= separate_details_body(block, after, Some(end), edits);
                break;
            }
            Token::Details(false) if allow_table => {
                changed |= separate_details_body(block, range.end, None, edits);
                break;
            }
            Token::Open(name, attrs) => {
                let Some(close) = find_matching_close(block, range.end, name) else {
                    if is_block(name) && block[range.end..].trim().is_empty() {
                        open_blocks.push((name, shift(range, base)));
                    }
                    break;
                };
                strip_inner_indent(block, range.end..close.start, edits);
                if is_block(name) {
                    edits.push(HtmlEdit::delete(range));
                    edits.push(HtmlEdit::new(close.clone(), block_sep(&block[close.end..])));
                } else {
                    let open = OpenPair {
                        name,
                        range,
                        attrs: shift(attrs, pos),
                    };
                    emit_paired_edits(block, &open, &close, &[], edits);
                }
                pos = close.end;
                changed = true;
                continue;
            }
            Token::Close(name) if is_block(name) => {
                let Some(idx) = open_blocks.iter().rposition(|(n, _)| *n == name) else {
                    break;
                };
                raw_edits.push(HtmlEdit::delete(open_blocks.remove(idx).1));
                edits.push(HtmlEdit::new(range.clone(), block_sep(&block[range.end..])));
            }
            _ => break,
        }
        changed = true;
        pos += len;
    }
    changed
}

fn skip_ascii_ws(slice: &str, pos: usize) -> usize {
    pos + (slice[pos..].len() - slice[pos..].trim_start_matches(|c: char| c.is_ascii_whitespace()).len())
}

fn details_header_end(block: &str, open_details: bool, after_open: usize) -> Option<usize> {
    if !open_details {
        return find_summary_close(block, after_open).map(|close| close.end);
    }
    let next = skip_ascii_ws(block, after_open);
    if let Some((sum_len, Token::Summary)) = block.get(next..).and_then(|s| parse_html_at(s, true)) {
        return find_summary_close(block, next + sum_len).map(|close| close.end);
    }
    Some(after_open)
}

fn find_summary_close(block: &str, mut i: usize) -> Option<Range<usize>> {
    let bytes = block.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'<'
            && let Some(tag) = scan_raw_tag(&block[i..], false)
        {
            match tag {
                RawTag::Comment(len) => i += len,
                RawTag::Element { len, name, closing, .. } => {
                    if closing && name == "summary" {
                        return Some(i..i + len);
                    }
                    i += len;
                }
            }
        } else {
            i += 1;
        }
    }
    None
}

fn find_details_close(block: &str, mut i: usize) -> Option<Range<usize>> {
    let (bytes, mut depth) = (block.as_bytes(), 1usize);
    while i < bytes.len() {
        if bytes[i] == b'<'
            && let Some((len, Token::Details(open))) = parse_html_at(&block[i..], true)
        {
            if open {
                depth += 1;
            } else {
                depth -= 1;
                if depth == 0 {
                    return Some(i..i + len);
                }
            }
            i += len;
        } else {
            i += 1;
        }
    }
    None
}

fn separate_details_body(block: &str, after: usize, inner_end: Option<usize>, edits: &mut Vec<HtmlEdit>) -> bool {
    let sep = block_sep(&block[after..]);
    if sep.is_empty() {
        return false;
    }
    edits.push(HtmlEdit::new(after..after, sep));
    if let Some(end) = inner_end {
        strip_inner_indent(block, after..end, edits);
    }
    true
}

fn find_matching_close(block: &str, mut i: usize, wanted: &str) -> Option<Range<usize>> {
    let (bytes, mut depth) = (block.as_bytes(), 1usize);
    while i < bytes.len() {
        if bytes[i] == b'<'
            && let Some((len, tok)) = parse_html_at(&block[i..], true)
        {
            match tok {
                Token::Open(name, _) if name == wanted => depth += 1,
                Token::Close(name) if name == wanted => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(i..i + len);
                    }
                }
                _ => {}
            }
            i += len;
        } else {
            i += 1;
        }
    }
    None
}

/// Strips 4+ leading spaces on lines strictly inside a matched wrapper pair that begin with a recognised HTML tag,
/// so nested wrapper markup does not become an indented code block while fenced code keeps its indentation.
fn strip_inner_indent(block: &str, inner: Range<usize>, edits: &mut Vec<HtmlEdit>) {
    let end = inner.end;
    let mut offset = inner.start;
    for line in block[inner].split_inclusive('\n') {
        let indent = line.len() - line.trim_start_matches([' ', '\t']).len();
        let cols: usize = line[..indent].bytes().map(|b| if b == b'\t' { 4 } else { 1 }).sum();
        if cols >= 4
            && let Some(rest) = block.get(offset + indent..end)
            && parse_html_at(rest, true).is_some()
        {
            edits.push(HtmlEdit::delete(offset..offset + indent));
        }
        offset += line.len();
    }
}

pub(super) fn block_sep(after: &str) -> &'static str {
    let rest = after.trim_start_matches([' ', '\t', '\r']);
    if rest.trim().is_empty() || rest.starts_with("\n\n") || rest.starts_with("\n\r\n") {
        ""
    } else if rest.starts_with('\n') {
        "\n"
    } else {
        "\n\n"
    }
}

fn emit_img_edits(src: &str, tag: Range<usize>, attrs: Range<usize>, edits: &mut Vec<HtmlEdit>) {
    let url = attr_span(src, attrs.clone(), "src")
        .map(|(_, v)| v.trim().to_owned())
        .filter(|u| !u.is_empty());
    let alt = attr_span(src, attrs, "alt");
    let keep_raw = alt.as_ref().and_then(|(r, _)| {
        let raw = src.get(r.clone())?;
        (!raw.is_empty() && !raw.contains(['\\', '[', ']', '\n', '\r'])).then_some(r)
    });
    match (url.as_deref(), keep_raw) {
        (Some(u), Some(a)) => {
            edits.push(HtmlEdit::new(tag.start..a.start, "!["));
            edits.push(HtmlEdit::new(a.end..tag.end, format!("]({})", format_destination(u))));
        }
        (Some(u), None) => {
            let a = alt.as_ref().map_or("", |(_, d)| d.as_str());
            edits.push(HtmlEdit::new(
                tag,
                format!("![{}]({})", escape_brackets(a), format_destination(u)),
            ));
        }
        (None, Some(a)) => {
            edits.push(HtmlEdit::delete(tag.start..a.start));
            edits.push(HtmlEdit::delete(a.end..tag.end));
        }
        (None, None) => {
            if let Some((_, d)) = alt {
                edits.push(HtmlEdit::new(tag, d));
            }
        }
    }
}

fn emit_paired_edits(
    text: &str,
    open: &OpenPair<'_>,
    close: &Range<usize>,
    outer: &[OpenPair<'_>],
    edits: &mut Vec<HtmlEdit>,
) {
    let has_outer = |names: &[&str]| outer.iter().any(|o| names.contains(&o.name));
    if has_outer(&["kbd", "code"]) {
        return;
    }
    let inner = text.get(open.range.end..close.start).unwrap_or_default();
    let strip = |edits: &mut Vec<HtmlEdit>| {
        edits.push(HtmlEdit::delete(open.range.clone()));
        edits.push(HtmlEdit::delete(close.clone()));
    };
    if is_wrapper(open.name) || inner.contains("\n\n") || inner.trim().is_empty() {
        return strip(edits);
    }
    match open.name {
        "kbd" | "code" => {
            let ticks = "`".repeat(inner.split(|c| c != '`').map(str::len).max().unwrap_or(0) + 1);
            let pad =
                inner.starts_with('`') || inner.ends_with('`') || (inner.starts_with(' ') && inner.ends_with(' '));
            let (l, r) = if pad {
                (format!("{ticks} "), format!(" {ticks}"))
            } else {
                (ticks.clone(), ticks)
            };
            edits.push(HtmlEdit::new(open.range.clone(), l));
            edits.push(HtmlEdit::new(close.clone(), r));
        }
        "b" | "strong" | "i" | "em" => {
            let (m, group): (&str, &[&str]) = if matches!(open.name, "b" | "strong") {
                ("**", &["b", "strong"])
            } else {
                ("*", &["i", "em"])
            };
            if has_outer(group) {
                return strip(edits);
            }
            let lead = inner.len() - inner.trim_start_matches([' ', '\t']).len();
            let trail = inner[lead..].len() - inner[lead..].trim_end_matches([' ', '\t']).len();
            edits.push(HtmlEdit::new(
                open.range.start..open.range.end + lead,
                format!("{}{m}", &inner[..lead]),
            ));
            edits.push(HtmlEdit::new(
                close.start - trail..close.end,
                format!("{m}{}", &inner[inner.len() - trail..]),
            ));
        }
        "a" => match attr_span(text, open.attrs.clone(), "href")
            .map(|(_, v)| v.trim().to_owned())
            .filter(|u| !u.is_empty() && !has_outer(&["a"]))
        {
            Some(href) => {
                edits.push(HtmlEdit::new(open.range.clone(), "["));
                edits.push(HtmlEdit::new(
                    close.clone(),
                    format!("]({})", format_destination(&href)),
                ));
            }
            None => strip(edits),
        },
        _ => strip(edits),
    }
}

fn normalize_edits(text: &str, edits: &[HtmlEdit]) -> Vec<HtmlEdit> {
    let mut sorted: Vec<&HtmlEdit> = edits
        .iter()
        .filter(|e| {
            e.range.start <= e.range.end
                && e.range.end <= text.len()
                && text.get(e.range.clone()) != Some(e.replacement.as_str())
        })
        .collect();
    sorted.sort_by_key(|e| e.range.start);
    let (mut out, mut pos) = (Vec::with_capacity(sorted.len()), 0usize);
    for edit in sorted {
        if edit.range.start >= pos {
            pos = edit.range.end;
            out.push(edit.clone());
        }
    }
    out
}

/// Applies already-normalized (sorted, non-overlapping, in-bounds) [`HtmlEdit`]s to `raw`.
pub(super) fn apply_html_edits(raw: &str, edits: &[HtmlEdit]) -> (String, Vec<AppliedEdit>) {
    let (mut out, mut applied, mut pos) = (
        String::with_capacity(raw.len()),
        Vec::with_capacity(edits.len()),
        0usize,
    );
    for edit in edits {
        out.push_str(&raw[pos..edit.range.start]);
        let start = out.len();
        out.push_str(&edit.replacement);
        pos = edit.range.end;
        applied.push(AppliedEdit {
            raw: edit.range.clone(),
            out: start..out.len(),
        });
    }
    out.push_str(&raw[pos..]);
    (out, applied)
}

pub(super) fn map_point_start(edits: &[AppliedEdit], t: usize, raw_len: usize) -> usize {
    let i = edits.partition_point(|e| e.out.end <= t);
    let raw = if i < edits.len() && edits[i].out.start <= t {
        edits[i].raw.start
    } else if i > 0 {
        edits[i - 1].raw.end + (t - edits[i - 1].out.end)
    } else {
        t
    };
    raw.min(raw_len)
}

pub(super) fn map_point_end(edits: &[AppliedEdit], t: usize, raw_len: usize) -> usize {
    let i = edits.partition_point(|e| e.out.end < t);
    let raw = if i < edits.len() && edits[i].out.start < t {
        edits[i].raw.end
    } else if i > 0 {
        edits[i - 1].raw.end + (t - edits[i - 1].out.end)
    } else {
        t
    };
    raw.min(raw_len)
}

fn shift(range: Range<usize>, base: usize) -> Range<usize> {
    (base + range.start)..(base + range.end)
}

pub(super) enum RawTag<'a> {
    Comment(usize),
    Element {
        len: usize,
        name: &'a str,
        closing: bool,
        self_closing: bool,
        attrs: Range<usize>,
    },
}

pub(super) fn scan_raw_tag(slice: &str, unclosed_comment_to_end: bool) -> Option<RawTag<'_>> {
    let bytes = slice.as_bytes();
    if bytes.first() != Some(&b'<') {
        return None;
    }
    if bytes.starts_with(b"<!--") {
        let len = if bytes.starts_with(b"<!-->") {
            5
        } else if bytes.starts_with(b"<!--->") {
            6
        } else if let Some(rel) = slice[4..].find("-->") {
            4 + rel + 3
        } else if unclosed_comment_to_end {
            slice.len()
        } else {
            return None;
        };
        return Some(RawTag::Comment(len));
    }
    let closing = bytes.get(1) == Some(&b'/');
    let start = if closing { 2 } else { 1 };
    if !bytes.get(start).is_some_and(u8::is_ascii_alphabetic) {
        return None;
    }
    let mut i = start + 1;
    while bytes.get(i).is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'-') {
        i += 1;
    }
    let name = &slice[start..i];
    if !matches!(bytes.get(i), Some(b'>' | b'/' | b' ' | b'\t' | b'\n' | b'\r')) {
        return None;
    }
    let (mut quote, mut end) = (None::<u8>, i);
    while end < bytes.len() {
        match (quote, bytes[end]) {
            (Some(q), b) if b == q => quote = None,
            (None, b @ (b'"' | b'\'')) => quote = Some(b),
            (None, b'>') => break,
            _ => {}
        }
        end += 1;
    }
    if end == bytes.len() {
        return None;
    }
    let trimmed_end = slice[i..end].trim_end().len() + i;
    let self_closing = !closing && trimmed_end > i && bytes[trimmed_end - 1] == b'/';
    let attrs = i..if self_closing { trimmed_end - 1 } else { trimmed_end };
    Some(RawTag::Element {
        len: end + 1,
        name,
        closing,
        self_closing,
        attrs,
    })
}

fn parse_html_at(slice: &str, in_block: bool) -> Option<(usize, Token<'_>)> {
    match scan_raw_tag(slice, in_block)? {
        RawTag::Comment(len) => Some((len, Token::Comment)),
        RawTag::Element {
            len,
            name,
            closing,
            self_closing,
            attrs,
        } => {
            // Lowercase tag names only so type syntax such as `Option<Span>` or `Vec<P>` stays verbatim.
            let tok = match name {
                "br" if !closing => {
                    let rest = slice.as_bytes()[3..len - 1].trim_ascii_start();
                    Token::Br(!(rest.is_empty() || rest == b"/"))
                }
                "img"
                    if !closing
                        && (attr_span(slice, attrs.clone(), "src").is_some()
                            || attr_span(slice, attrs.clone(), "alt").is_some()) =>
                {
                    Token::Img(attrs)
                }
                "source" if !closing => Token::Source(self_closing || !slice[attrs].trim().is_empty()),
                "table" if in_block && !closing && !self_closing => Token::Table,
                "details" if in_block && !self_closing => Token::Details(!closing),
                "summary" if in_block && !closing && !self_closing => Token::Summary,
                _ if is_pair(name) && !self_closing => {
                    if closing {
                        Token::Close(name)
                    } else {
                        Token::Open(name, attrs)
                    }
                }
                _ => return None,
            };
            Some((len, tok))
        }
    }
}

pub(super) fn attr_span(slice: &str, range: Range<usize>, wanted: &str) -> Option<(Range<usize>, String)> {
    let (mut rest, base) = (&slice[range], slice.as_ptr() as usize);
    while !rest.is_empty() {
        rest = rest.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '/');
        let name_end = rest
            .find(|c: char| c.is_ascii_whitespace() || matches!(c, '=' | '/'))
            .unwrap_or(rest.len());
        if name_end == 0 {
            break;
        }
        let (attr, after) = rest.split_at(name_end);
        let after = after.trim_start_matches(|c: char| c.is_ascii_whitespace());
        let (val, next) = if let Some(after_eq) = after.strip_prefix('=') {
            let after_eq = after_eq.trim_start_matches(|c: char| c.is_ascii_whitespace());
            if let Some(q) = after_eq.bytes().next().filter(|&b| b == b'"' || b == b'\'') {
                let body = &after_eq[1..];
                let end = body.find(q as char).unwrap_or(body.len());
                (&body[..end], &body[(end + 1).min(body.len())..])
            } else {
                let end = after_eq
                    .find(|c: char| c.is_ascii_whitespace())
                    .unwrap_or(after_eq.len());
                (&after_eq[..end], &after_eq[end..])
            }
        } else {
            (&after[..0], after)
        };
        if attr.eq_ignore_ascii_case(wanted) {
            let start = val.as_ptr() as usize - base;
            return Some((start..start + val.len(), decode_entities(val)));
        }
        rest = next;
    }
    None
}

fn decode_entities(raw: &str) -> String {
    if !raw.contains('&') {
        return raw.to_owned();
    }
    raw.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

fn escape_brackets(label: &str) -> String {
    label
        .replace('\\', "\\\\")
        .replace('[', "\\[")
        .replace(']', "\\]")
        .replace(['\n', '\r'], " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_quoted_comments_inline_code_in_div_and_nested_backticks() {
        let quoted = "> <!--\n> hidden\n> -->\n> Quoted\n";
        let out = apply_html_edits(quoted, &html_edits(quoted)).0;
        assert!(!out.contains("hidden") && out.contains("> Quoted"), "{out}");

        let div_code = "<div>\n  Use `<kbd>Shift</kbd>` and <kbd>Tab</kbd>.\n</div>\n";
        let out = apply_html_edits(div_code, &html_edits(div_code)).0;
        assert!(out.contains("Use `<kbd>Shift</kbd>` and `Tab`."), "{out}");

        let inline = "A <!-- x\ny --> B <code>a `b` c</code> <b> pad </b>";
        let out = apply_html_edits(inline, &html_edits(inline)).0;
        assert_eq!(out, "A  B ``a `b` c``  **pad** ");

        let fenced = "<div>\n```python\ndef greet():\n    return \"hi\"\n```\n    <p>Nested</p>\n</div>\n";
        let out = apply_html_edits(fenced, &html_edits(fenced)).0;
        assert!(out.contains("    return \"hi\""), "{out}");
        assert!(out.contains("\nNested\n"), "{out}");
    }

    #[test]
    fn normalizes_details_bodies_with_or_without_a_blank_line_after_summary() {
        let tight_html = concat!(
            "<details>\n",
            "<summary>January tea and print budget</summary>\n",
            "<p><strong>Total budget:</strong> £48 across four evenings.<br/>Includes 40 printed flyers.</p>\n",
            "</details>\n",
        );
        let out = apply_html_edits(tight_html, &html_edits(tight_html)).0;
        assert_eq!(
            out,
            concat!(
                "<details>\n",
                "<summary>January tea and print budget</summary>\n\n",
                "**Total budget:** £48 across four evenings.<br/>Includes 40 printed flyers.\n\n",
                "</details>\n",
            )
        );

        let spaced_html = concat!(
            "<details>\n",
            "<summary>January tea and print budget</summary>\n\n",
            "<p><strong>Total budget:</strong> £48.<br/>Tea.</p>\n",
            "</details>\n",
        );
        let out = apply_html_edits(spaced_html, &html_edits(spaced_html)).0;
        assert_eq!(
            out,
            concat!(
                "<details>\n",
                "<summary>January tea and print budget</summary>\n\n",
                "**Total budget:** £48.<br/>Tea.\n\n",
                "</details>\n",
            )
        );

        let tight_markdown = "<details>\n<summary>Notes</summary>\n**Bold** item\n</details>\n";
        let out = apply_html_edits(tight_markdown, &html_edits(tight_markdown)).0;
        assert_eq!(
            out,
            "<details>\n<summary>Notes</summary>\n\n**Bold** item\n</details>\n"
        );

        let tight_table = concat!(
            "<details open>\n",
            "<summary>Stock</summary>\n",
            "<table><tr><th>Title</th><th>Stock</th></tr><tr><td>Salt</td><td><b>3</b></td></tr></table>\n",
            "</details>\n",
        );
        let out = apply_html_edits(tight_table, &html_edits(tight_table)).0;
        assert!(
            out.contains("| Title | Stock |\n| --- | --- |\n| Salt | **3** |"),
            "{out}"
        );

        let no_summary = "<details>\n<p><em>Only body</em></p>\n</details>\n";
        let out = apply_html_edits(no_summary, &html_edits(no_summary)).0;
        assert_eq!(out, "<details>\n\n*Only body*\n\n</details>\n");

        assert!(html_edits("<details>\n<summary>Empty</summary>\n</details>\n").is_empty());
    }
}
