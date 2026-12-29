//! Single-pass Markdown event collector backed by `rune-markdown`.

use std::collections::HashSet;
use std::ops::Range;

use rune_markdown::{Event, Options, Parser, Tag, TagEnd};

use super::{ImageRef, Slugger, has_url_scheme, reads_as_path};

/// Matches `rune-kit`'s default `Dialect` parser flags so ranges, headings, images, and links agree with what draws.
const OPTIONS: Options = Options::ENABLE_STRIKETHROUGH
    .union(Options::ENABLE_TABLES)
    .union(Options::ENABLE_TASKLISTS)
    .union(Options::ENABLE_ALERTS)
    .union(Options::ENABLE_AUTOLINKS)
    .union(Options::NO_TABLE_CELL_PADDING)
    .union(Options::TABLES_INTERRUPT_PARAGRAPH)
    .union(Options::STRIKETHROUGH_DOUBLE_TILDE);

/// Everything a settled Markdown document needs for pictures, headings, backtick paths, and plain-text paths.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DocumentIndex {
    pub images: Vec<ImageRef>,
    pub headings: Vec<(usize, String)>,
    pub code_paths: Vec<String>,
    pub text_paths: Vec<String>,
}

struct OpenImage {
    range: Range<usize>,
    max_child_end: usize,
    src: String,
    in_table: bool,
    in_link: bool,
    is_block: bool,
    alt: String,
}

/// Parses `words` once with `rune-markdown`, collecting images (including in tables), top-level heading anchors from
/// parsed heading text, inline-code file paths, and plain-text file paths.
pub fn index(words: &str) -> DocumentIndex {
    let mut out = DocumentIndex::default();
    let mut slugger = Slugger::default();
    let mut seen_code = HashSet::new();
    let mut seen_text = HashSet::new();
    let mut container_depth = 0usize;
    let mut table_depth = 0usize;
    let mut link_depth = 0usize;
    let mut inline_depth = 0usize;
    let mut in_code_block = false;
    let mut open_heading: Option<(usize, String)> = None;
    let mut images: Vec<OpenImage> = Vec::new();
    let mut plain_run = String::new();

    for (event, range) in Parser::new_ext(words, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(tag) => match tag {
                Tag::Emphasis | Tag::Strong | Tag::Strikethrough => {
                    inline_depth += 1;
                }
                Tag::BlockQuote(_) | Tag::List(_) | Tag::FootnoteDefinition(_) => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    container_depth += 1;
                }
                Tag::Table(_) => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    container_depth += 1;
                    table_depth += 1;
                }
                Tag::CodeBlock(_) => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    in_code_block = true;
                }
                Tag::Heading { .. } => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    if container_depth == 0 {
                        open_heading = Some((line_start(words, range.start), String::new()));
                    }
                }
                Tag::Link { .. } => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    link_depth += 1;
                }
                Tag::Image { dest_url, .. } => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    let is_block = open_heading.is_none()
                        && table_depth == 0
                        && link_depth == 0
                        && inline_depth == 0
                        && images.is_empty();
                    images.push(OpenImage {
                        max_child_end: (range.start + 2).min(range.end),
                        range,
                        src: dest_url.into_owned(),
                        in_table: table_depth > 0,
                        in_link: link_depth > 0,
                        is_block,
                        alt: String::new(),
                    });
                }
                _ => flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths),
            },
            Event::End(tag) => match tag {
                TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough => {
                    inline_depth = inline_depth.saturating_sub(1);
                    if let Some(image) = images.last_mut() {
                        image.max_child_end = image.max_child_end.max(range.end);
                    }
                }
                TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::FootnoteDefinition => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    container_depth = container_depth.saturating_sub(1);
                }
                TagEnd::Table => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    container_depth = container_depth.saturating_sub(1);
                    table_depth = table_depth.saturating_sub(1);
                }
                TagEnd::CodeBlock => {
                    in_code_block = false;
                }
                TagEnd::Heading(_) => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    if let Some((start, text)) = open_heading.take() {
                        let slug = slugger.next(&text);
                        if !slug.is_empty() {
                            out.headings.push((start, slug));
                        }
                    }
                }
                TagEnd::Link => {
                    link_depth = link_depth.saturating_sub(1);
                }
                TagEnd::Image => {
                    if let Some(open) = images.pop() {
                        if let Some(parent) = images.last_mut() {
                            parent.alt.push_str(&open.alt);
                            parent.max_child_end = parent.max_child_end.max(open.range.end);
                        }
                        if !open.src.is_empty() {
                            let alt_start = (open.range.start + 2).min(open.range.end);
                            let alt_end = if open.alt.is_empty() || words.get(open.range.start..alt_start) != Some("![")
                            {
                                alt_start
                            } else {
                                let from = open.max_child_end.clamp(alt_start, open.range.end);
                                words
                                    .get(from..open.range.end)
                                    .and_then(|rest| rest.find(']'))
                                    .map_or(from, |rel| from + rel)
                            };
                            out.images.push(ImageRef {
                                range: open.range,
                                alt_range: alt_start.min(alt_end)..alt_end,
                                alt: open.alt,
                                src: open.src,
                                in_table: open.in_table,
                                in_link: open.in_link,
                                is_block: open.is_block,
                            });
                        }
                    }
                }
                _ => flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths),
            },
            Event::Text(text) => {
                if let Some((_, heading)) = &mut open_heading {
                    heading.push_str(&text);
                }
                if let Some(image) = images.last_mut() {
                    image.alt.push_str(&text);
                    image.max_child_end = image.max_child_end.max(range.end);
                } else if !in_code_block && link_depth == 0 {
                    plain_run.push_str(&text);
                }
            }
            Event::Code(code) => {
                flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                if let Some((_, heading)) = &mut open_heading {
                    heading.push_str(&code);
                }
                if let Some(image) = images.last_mut() {
                    image.alt.push_str(&code);
                    image.max_child_end = image.max_child_end.max(range.end);
                } else if link_depth == 0 {
                    let trimmed = code.trim();
                    if reads_as_path(trimmed) && seen_code.insert(trimmed.to_owned()) {
                        out.code_paths.push(trimmed.to_owned());
                    }
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                if let Some((_, heading)) = &mut open_heading {
                    heading.push(' ');
                }
                if let Some(image) = images.last_mut() {
                    image.alt.push(' ');
                    image.max_child_end = image.max_child_end.max(range.end);
                }
            }
            _ => flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths),
        }
    }
    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
    out
}

/// Images in `words` (including inside tables) via `rune-markdown`, for `InputTransform` slices.
pub fn scan_images(words: &str) -> Vec<ImageRef> {
    if !words.contains("![") {
        return vec![];
    }
    index(words).images
}

/// Top-level heading anchors `(line_start_byte_offset, slug)` derived from parsed heading text.
pub fn heading_anchors(words: &str) -> Vec<(usize, String)> {
    index(words).headings
}

/// Finds file-path candidates inside a plain-text run (shared by [`index`] and `Markdown::text_links`).
pub fn find_text_paths(run: &str) -> Vec<(Range<usize>, String)> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    for (idx, ch) in run.char_indices() {
        if is_token_break(ch) {
            if let Some(s) = start.take() {
                push_text_path(run, s, idx, &mut out);
            }
        } else if start.is_none() {
            start = Some(idx);
        }
    }
    if let Some(s) = start {
        push_text_path(run, s, run.len(), &mut out);
    }
    out
}

fn flush_plain(run: &mut String, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    if run.is_empty() {
        return;
    }
    for (_, path) in find_text_paths(run) {
        if seen.insert(path.clone()) {
            out.push(path);
        }
    }
    run.clear();
}

fn line_start(words: &str, offset: usize) -> usize {
    let prefix = &words[..offset.min(words.len())];
    prefix.rfind('\n').map_or(0, |nl| nl + 1)
}

fn is_token_break(ch: char) -> bool {
    ch.is_whitespace()
        || matches!(
            ch,
            '(' | ')'
                | '['
                | ']'
                | '{'
                | '}'
                | '<'
                | '>'
                | '\''
                | '"'
                | ','
                | ';'
                | '`'
                | '“'
                | '”'
                | '‘'
                | '’'
                | '（'
                | '）'
                | '【'
                | '】'
                | '「'
                | '」'
                | '『'
                | '』'
                | '《'
                | '》'
                | '，'
                | '。'
                | '、'
                | '；'
                | '：'
                | '！'
                | '？'
        )
}

fn push_text_path(run: &str, mut start: usize, mut end: usize, out: &mut Vec<(Range<usize>, String)>) {
    while start < end {
        let Some(ch) = run[start..end].chars().next() else {
            break;
        };
        if matches!(ch, ':' | '!' | '?') {
            start += ch.len_utf8();
        } else {
            break;
        }
    }
    while start < end {
        let Some(ch) = run[start..end].chars().next_back() else {
            break;
        };
        if matches!(ch, '.' | ':' | '!' | '?') {
            end -= ch.len_utf8();
        } else {
            break;
        }
    }
    if start >= end {
        return;
    }
    let token = &run[start..end];
    if token.get(..4).is_some_and(|head| head.eq_ignore_ascii_case("www.")) || has_url_scheme(token) {
        return;
    }
    if reads_as_path(token) {
        out.push((start..end, token.to_owned()));
    }
}
