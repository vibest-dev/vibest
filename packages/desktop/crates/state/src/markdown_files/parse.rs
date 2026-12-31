//! Single-pass Markdown event collector backed by `rune-markdown`.

use std::collections::HashSet;
use std::ops::Range;

use rune_markdown::{CodeBlockKind, Event, LinkType, Options, Parser, Tag, TagEnd};

use super::html::{HtmlEdit, apply_html_edits, html_edits, map_point_end, map_point_start};
use super::{ImageRef, Slugger, has_url_scheme, reads_as_path};
use crate::attention_links::{AttentionLinkKind, attention_link};

/// Matches `vibest_ui::prose::markdown_dialect()` parser flags so ranges, headings, images, and links agree with
/// what draws.
pub(super) const OPTIONS: Options = Options::ENABLE_STRIKETHROUGH
    .union(Options::ENABLE_TABLES)
    .union(Options::ENABLE_TASKLISTS)
    .union(Options::ENABLE_ALERTS)
    .union(Options::ENABLE_FOOTNOTES)
    .union(Options::NO_TABLE_CELL_PADDING)
    .union(Options::TABLES_INTERRUPT_PARAGRAPH)
    .union(Options::STRIKETHROUGH_DOUBLE_TILDE);

const TOKEN_BREAKS: &str = "()[]{}<>'\",;`“”‘’（）【】「」『』《》，。、；：！？";

/// A non-email link parsed from Markdown (including `<a href>` after HTML normalization).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkRef {
    pub range: Range<usize>,
    /// Raw UTF-8 byte range of the visible label inside `[...]`, when directly editable in raw source.
    pub label_range: Range<usize>,
    pub label: String,
    pub url: String,
    /// True when the label has no inline formatting and matches raw source bytes at `label_range`.
    pub plain_label: bool,
    /// True when already inside or containing strikethrough (`~~...~~`).
    pub struck: bool,
}

/// Everything a settled Markdown document needs for pictures, headings, links, backtick paths, and plain-text paths.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DocumentIndex {
    pub html_edits: Vec<HtmlEdit>,
    pub images: Vec<ImageRef>,
    pub headings: Vec<(usize, String)>,
    pub code_paths: Vec<String>,
    pub text_paths: Vec<String>,
    pub links: Vec<LinkRef>,
}

impl DocumentIndex {
    /// Whether this document contains any link that Attention draws (an in-place link or a known agent link).
    pub fn has_drawn_link(&self, is_known_session: impl Fn(&str) -> bool) -> bool {
        self.links.iter().any(|link| {
            attention_link(&link.url)
                .is_some_and(|parsed| parsed.kind != AttentionLinkKind::Agent || is_known_session(&parsed.target))
        })
    }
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

struct OpenLink {
    range: Range<usize>,
    url: String,
    is_email: bool,
    bracketed: bool,
    label: String,
    plain_label: bool,
    label_start: Option<usize>,
    label_end: usize,
    struck: bool,
}

/// Parses `words` once with `rune-markdown` (after applying the shared HTML normalization edits), collecting images
/// (including `<img src alt>` and table images), top-level heading anchors, links, inline-code file paths, and
/// plain-text file paths with byte ranges mapped back to raw `words`.
pub fn index(words: &str) -> DocumentIndex {
    let edits = html_edits(words);
    if edits.is_empty() {
        return index_slice(words);
    }
    let (normalized, applied) = apply_html_edits(words, &edits);
    let mut out = index_slice(&normalized);
    let raw_len = words.len();
    for (start, _) in &mut out.headings {
        let mapped = map_point_start(&applied, *start, raw_len);
        *start = line_start(words, mapped);
    }
    for img in &mut out.images {
        let had_alt = !img.alt.is_empty() && !img.alt_range.is_empty();
        img.range =
            map_point_start(&applied, img.range.start, raw_len)..map_point_end(&applied, img.range.end, raw_len);
        let a = map_point_start(&applied, img.alt_range.start, raw_len);
        let b = map_point_end(&applied, img.alt_range.end, raw_len);
        img.alt_range = if had_alt && a > img.range.start && b < img.range.end && a < b {
            a..b
        } else {
            img.range.start..img.range.start
        };
    }
    for link in &mut out.links {
        let had_label = !link.label_range.is_empty();
        let norm_range = link.range.clone();
        link.range =
            map_point_start(&applied, norm_range.start, raw_len)..map_point_end(&applied, norm_range.end, raw_len);
        if had_label {
            let a = map_point_start(&applied, link.label_range.start, raw_len);
            let b = map_point_end(&applied, link.label_range.end, raw_len);
            let overlaps_html = edits.iter().any(|e| e.range.start < b && a < e.range.end);
            let exact = !overlaps_html
                && a > link.range.start
                && b < link.range.end
                && a < b
                && words.as_bytes().get(link.range.start) == Some(&b'[')
                && (!link.plain_label || words.get(a..b) == Some(link.label.as_str()));
            if exact {
                link.label_range = a..b;
            } else {
                link.label_range = link.range.start..link.range.start;
                link.plain_label = false;
            }
        } else {
            link.label_range = link.range.start..link.range.start;
        }
    }
    out.html_edits = edits;
    out
}

fn index_slice(words: &str) -> DocumentIndex {
    let mut out = DocumentIndex::default();
    let mut slugger = Slugger::default();
    let mut seen_code = HashSet::new();
    let mut seen_text = HashSet::new();
    let mut container_depth = 0usize;
    let mut table_depth = 0usize;
    let mut inline_depth = 0usize;
    let mut strike_depth = 0usize;
    let mut in_code_block = false;
    let mut open_heading: Option<(usize, String)> = None;
    let mut images: Vec<OpenImage> = Vec::new();
    let mut links: Vec<OpenLink> = Vec::new();
    let mut plain_run = String::new();

    for (event, range) in Parser::new_ext(words, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(tag) => match tag {
                Tag::Emphasis | Tag::Strong => {
                    inline_depth += 1;
                    if let Some(link) = links.last_mut() {
                        link.plain_label = false;
                        link.label_end = link.label_end.max(range.end);
                    }
                }
                Tag::Strikethrough => {
                    inline_depth += 1;
                    strike_depth += 1;
                    if let Some(link) = links.last_mut() {
                        link.plain_label = false;
                        link.struck = true;
                        link.label_end = link.label_end.max(range.end);
                    }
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
                Tag::Link {
                    link_type, dest_url, ..
                } => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    let bracketed = matches!(
                        link_type,
                        LinkType::Inline | LinkType::Reference | LinkType::Collapsed | LinkType::Shortcut
                    ) && words.as_bytes().get(range.start) == Some(&b'[');
                    links.push(OpenLink {
                        label_end: (range.start + 1).min(range.end),
                        range,
                        url: dest_url.into_owned(),
                        is_email: link_type == LinkType::Email,
                        bracketed,
                        label: String::new(),
                        plain_label: bracketed,
                        label_start: None,
                        struck: strike_depth > 0,
                    });
                }
                Tag::Image { dest_url, .. } => {
                    flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                    if let Some(link) = links.last_mut() {
                        link.plain_label = false;
                        link.label_end = link.label_end.max(range.end);
                    }
                    let is_block = open_heading.is_none()
                        && table_depth == 0
                        && links.is_empty()
                        && inline_depth == 0
                        && images.is_empty();
                    images.push(OpenImage {
                        max_child_end: (range.start + 2).min(range.end),
                        range,
                        src: dest_url.into_owned(),
                        in_table: table_depth > 0,
                        in_link: !links.is_empty(),
                        is_block,
                        alt: String::new(),
                    });
                }
                _ => flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths),
            },
            Event::End(tag) => match tag {
                TagEnd::Emphasis | TagEnd::Strong => {
                    inline_depth = inline_depth.saturating_sub(1);
                    if let Some(image) = images.last_mut() {
                        image.max_child_end = image.max_child_end.max(range.end);
                    }
                    if let Some(link) = links.last_mut() {
                        link.label_end = link.label_end.max(range.end);
                    }
                }
                TagEnd::Strikethrough => {
                    inline_depth = inline_depth.saturating_sub(1);
                    strike_depth = strike_depth.saturating_sub(1);
                    if let Some(image) = images.last_mut() {
                        image.max_child_end = image.max_child_end.max(range.end);
                    }
                    if let Some(link) = links.last_mut() {
                        link.label_end = link.label_end.max(range.end);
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
                    if let Some(open) = links.pop()
                        && !open.is_email
                    {
                        let (label_range, plain_label) = resolve_link_label_range(words, &open);
                        out.links.push(LinkRef {
                            range: open.range,
                            label_range,
                            label: open.label,
                            url: open.url,
                            plain_label,
                            struck: open.struck,
                        });
                    }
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
                if let Some(link) = links.last_mut()
                    && images.is_empty()
                {
                    link.label.push_str(&text);
                    if link.label_start.is_none() {
                        link.label_start = Some(range.start);
                    }
                    link.label_end = link.label_end.max(range.end);
                }
                if let Some(image) = images.last_mut() {
                    image.alt.push_str(&text);
                    image.max_child_end = image.max_child_end.max(range.end);
                } else if !in_code_block && links.is_empty() {
                    plain_run.push_str(&text);
                }
            }
            Event::Code(code) => {
                flush_plain(&mut plain_run, &mut seen_text, &mut out.text_paths);
                if let Some((_, heading)) = &mut open_heading {
                    heading.push_str(&code);
                }
                if let Some(link) = links.last_mut()
                    && images.is_empty()
                {
                    link.label.push_str(&code);
                    link.plain_label = false;
                    if link.label_start.is_none() {
                        link.label_start = Some(range.start);
                    }
                    link.label_end = link.label_end.max(range.end);
                }
                if let Some(image) = images.last_mut() {
                    image.alt.push_str(&code);
                    image.max_child_end = image.max_child_end.max(range.end);
                } else if links.is_empty() {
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
                if let Some(link) = links.last_mut()
                    && images.is_empty()
                {
                    link.plain_label = false;
                    link.label.push(' ');
                    link.label_end = link.label_end.max(range.end);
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

fn resolve_link_label_range(words: &str, open: &OpenLink) -> (Range<usize>, bool) {
    if !open.bracketed || open.label.is_empty() {
        return (open.range.start..open.range.start, false);
    }
    let start = (open.range.start + 1).min(open.range.end);
    if open.plain_label
        && let Some(ls) = open.label_start
        && ls == start
        && open.label_end <= open.range.end
        && words.get(ls..open.label_end) == Some(open.label.as_str())
    {
        return (ls..open.label_end, true);
    }
    let from = open.label_end.clamp(start, open.range.end);
    let end = words
        .get(from..open.range.end)
        .and_then(|rest| rest.find(']'))
        .map_or(start, |rel| from + rel);
    if start < end {
        (start..end, false)
    } else {
        (start..start, false)
    }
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
