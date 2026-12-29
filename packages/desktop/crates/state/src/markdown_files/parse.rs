//! Single-pass Markdown event collector backed by `rune-markdown`.

use std::collections::HashSet;
use std::ops::Range;

use rune_markdown::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};

use super::{ImageRef, Slugger, has_url_scheme, reads_as_path};

/// Matches `vibest_ui::prose::markdown_dialect()` parser flags so ranges, headings, images, and links agree with
/// what draws.
const OPTIONS: Options = Options::ENABLE_STRIKETHROUGH
    .union(Options::ENABLE_TABLES)
    .union(Options::ENABLE_TASKLISTS)
    .union(Options::ENABLE_ALERTS)
    .union(Options::ENABLE_FOOTNOTES)
    .union(Options::NO_TABLE_CELL_PADDING)
    .union(Options::TABLES_INTERRUPT_PARAGRAPH)
    .union(Options::STRIKETHROUGH_DOUBLE_TILDE);

const TOKEN_BREAKS: &str = "()[]{}<>'\",;`“”‘’（）【】「」『』《》，。、；：！？";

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

/// Finds file-path candidates inside a plain-text run (shared by [`index`] and `Markdown::text_links`).
pub fn find_text_paths(run: &str) -> Vec<(Range<usize>, String)> {
    let mut out = Vec::new();
    let base = run.as_ptr() as usize;
    for raw in run.split(|ch: char| ch.is_whitespace() || TOKEN_BREAKS.contains(ch)) {
        let token = raw
            .trim_start_matches([':', '!', '?'])
            .trim_end_matches(['.', ':', '!', '?']);
        if token.is_empty()
            || token.get(..4).is_some_and(|head| head.eq_ignore_ascii_case("www."))
            || has_url_scheme(token)
            || !reads_as_path(token)
        {
            continue;
        }
        let start = token.as_ptr() as usize - base;
        out.push((start..start + token.len(), token.to_owned()));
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
    prefix.rfind(['\n', '\r']).map_or(0, |nl| nl + 1)
}

/// Byte ranges of top-level closed fenced code blocks in `words`, parsed with `rune-markdown`.
pub fn closed_fences(words: &str) -> Vec<Range<usize>> {
    let mut out = Vec::new();
    let mut container_depth = 0usize;
    for (event, range) in Parser::new_ext(words, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(Tag::BlockQuote(_) | Tag::List(_) | Tag::FootnoteDefinition(_) | Tag::Table(_)) => {
                container_depth += 1;
            }
            Event::End(TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::FootnoteDefinition | TagEnd::Table) => {
                container_depth = container_depth.saturating_sub(1);
            }
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(_))) if container_depth == 0 => {
                let full = line_start(words, range.start)..range.end;
                out.extend(is_closed_fence(&words[full.clone()]).then_some(full));
            }
            _ => {}
        }
    }
    out
}

fn strip_up_to_three_spaces(line: &str) -> &str {
    let spaces = line.bytes().take(3).take_while(|&b| b == b' ').count();
    &line[spaces..]
}

fn is_closed_fence(block: &str) -> bool {
    let trimmed = block.trim_end_matches(['\r', '\n']);
    let Some((open, rest)) = trimmed.split_once('\n') else {
        return false;
    };
    let open = strip_up_to_three_spaces(open.trim_end_matches('\r'));
    let Some(&ch) = open.as_bytes().first().filter(|&&b| b == b'`' || b == b'~') else {
        return false;
    };
    let n = open.bytes().take_while(|&b| b == ch).count();
    let close = strip_up_to_three_spaces(rest.rsplit('\n').next().unwrap_or("").trim_end_matches('\r'));
    let m = close.bytes().take_while(|&b| b == ch).count();
    n >= 3 && m >= n && close[m..].bytes().all(|b| b == b' ' || b == b'\t')
}
