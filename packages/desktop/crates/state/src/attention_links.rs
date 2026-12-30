//! attention-links.ts: turns a Markdown link address in Attention into what it opens.

use std::collections::HashSet;

use rune_markdown::{Event, LinkType, Options, Parser, Tag};
use serde::{Deserialize, Serialize};

use crate::file_links::decoded;
use crate::file_meta::{FileVisualKind, file_visual};
use crate::markdown_files::has_url_scheme;
use crate::panel_tabs::file_name;
use crate::pulls::github_pull;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttentionLinkKind {
    Page,
    Picture,
    Document,
    Pull,
    Issue,
    Web,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct AttentionLink {
    pub kind: AttentionLinkKind,
    pub target: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number: Option<u64>,
}

const OPTIONS: Options = Options::ENABLE_STRIKETHROUGH
    .union(Options::ENABLE_TABLES)
    .union(Options::ENABLE_TASKLISTS);

pub fn attention_link(href: &str) -> Option<AttentionLink> {
    let raw = href.trim();
    if raw.is_empty() || raw.starts_with('#') {
        return None;
    }

    if let Some(pull) = github_pull(raw) {
        return Some(AttentionLink {
            kind: AttentionLinkKind::Pull,
            target: raw.to_owned(),
            name: format!("#{}", pull.number),
            repository: Some(pull.repository),
            number: Some(pull.number),
        });
    }

    if let Some(after_scheme) = strip_http_scheme(raw) {
        let display = after_scheme
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim_end_matches('/');
        let host = display.split('/').next().unwrap_or("");
        if host.is_empty() || host.chars().any(char::is_whitespace) {
            return None;
        }
        return Some(AttentionLink {
            kind: AttentionLinkKind::Web,
            target: raw.to_owned(),
            name: display.to_owned(),
            repository: None,
            number: None,
        });
    }

    if let Some(rest) = strip_ascii_prefix(raw, "issue:") {
        return parse_issue_ref(rest, true);
    }
    if let Some(issue) = parse_issue_ref(raw, false) {
        return Some(issue);
    }

    let file_part = strip_file_prefix(raw)?;
    if file_part == raw && has_url_scheme(raw) {
        return None;
    }

    let (raw_path, fragment) = match file_part.split_once('#') {
        Some((before, frag)) => (before, Some(frag)),
        None => (file_part, None),
    };
    let path = strip_dot_slash(&decoded(raw_path));

    let (bare, target) = match fragment {
        Some(frag) if is_line_anchor(frag) => {
            let target = if path.is_empty() {
                String::new()
            } else {
                format!("{path}#{frag}")
            };
            (path, target)
        }
        Some(_) => (path.clone(), path),
        None => (strip_colon_lines(&path).to_owned(), path),
    };

    if bare.is_empty() || bare == "/" {
        return None;
    }

    let name = file_name(&bare).to_owned();
    let kind = if is_page_file(&name) {
        AttentionLinkKind::Page
    } else if file_visual(&bare).kind == FileVisualKind::Image {
        AttentionLinkKind::Picture
    } else {
        AttentionLinkKind::Document
    };

    Some(AttentionLink {
        kind,
        target,
        name,
        repository: None,
        number: None,
    })
}

pub fn attention_link_key(link: &AttentionLink) -> String {
    if link.kind == AttentionLinkKind::Pull
        && let (Some(repository), Some(number)) = (&link.repository, link.number)
    {
        return format!("pull:{repository}#{number}");
    }
    let kind = match link.kind {
        AttentionLinkKind::Page => "page",
        AttentionLinkKind::Picture => "picture",
        AttentionLinkKind::Document => "document",
        AttentionLinkKind::Pull => "pull",
        AttentionLinkKind::Issue => "issue",
        AttentionLinkKind::Web => "web",
    };
    format!("{kind}:{}", link.target)
}

pub fn same_attention_link(a: &AttentionLink, b: &AttentionLink) -> bool {
    attention_link_key(a) == attention_link_key(b)
}

pub fn attention_links<'a>(texts: impl IntoIterator<Item = &'a str>) -> Vec<AttentionLink> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for source in texts {
        for event in Parser::new_ext(source, OPTIONS) {
            let Event::Start(Tag::Link {
                link_type, dest_url, ..
            }) = event
            else {
                continue;
            };
            if link_type == LinkType::Email {
                continue;
            }
            if let Some(link) = attention_link(&dest_url)
                && seen.insert(attention_link_key(&link))
            {
                out.push(link);
            }
        }
    }
    out
}

/// Returns the first raw Markdown link URL in `texts` that resolves to `target`, preserving the exact key used by
/// Rune's rendered Markdown link element.
pub fn raw_link_href<'a>(texts: impl IntoIterator<Item = &'a str>, target: &AttentionLink) -> Option<String> {
    for source in texts {
        for event in Parser::new_ext(source, OPTIONS) {
            let Event::Start(Tag::Link {
                link_type, dest_url, ..
            }) = event
            else {
                continue;
            };
            if link_type == LinkType::Email {
                continue;
            }
            if attention_link(&dest_url).is_some_and(|link| same_attention_link(&link, target)) {
                return Some(dest_url.into_owned());
            }
        }
    }
    None
}

/// First plain words of a Markdown text, stripped of formatting and link addresses, normalized onto one line.
pub fn plain_preview(markdown: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0usize;
    let mut need_space = false;
    let push_words = |out: &mut String, count: &mut usize, need_space: &mut bool, chunk: &str| {
        for word in chunk.split_whitespace() {
            if *count >= max_chars {
                return;
            }
            if !out.is_empty() && *need_space {
                out.push(' ');
                *count += 1;
            }
            for ch in word.chars() {
                if *count >= max_chars {
                    return;
                }
                out.push(ch);
                *count += 1;
            }
            *need_space = true;
        }
    };
    for event in Parser::new_ext(markdown, OPTIONS) {
        if count >= max_chars {
            break;
        }
        match event {
            Event::Text(text) | Event::Code(text) => push_words(&mut out, &mut count, &mut need_space, &text),
            Event::SoftBreak | Event::HardBreak | Event::End(_) => {
                need_space = true;
            }
            _ => {}
        }
    }
    out
}

fn strip_ascii_prefix<'a>(value: &'a str, prefix: &str) -> Option<&'a str> {
    value
        .get(..prefix.len())
        .filter(|head| head.eq_ignore_ascii_case(prefix))
        .map(|_| &value[prefix.len()..])
}

fn strip_http_scheme(value: &str) -> Option<&str> {
    strip_ascii_prefix(value, "https://").or_else(|| strip_ascii_prefix(value, "http://"))
}

fn strip_file_prefix(value: &str) -> Option<&str> {
    if let Some(rest) = strip_ascii_prefix(value, "file:") {
        if let Some(after_host) = rest.strip_prefix("//") {
            return after_host.find('/').map(|slash| &after_host[slash..]);
        }
        return Some(rest);
    }
    if let Some(rest) = strip_ascii_prefix(value, "doc:") {
        return Some(rest);
    }
    Some(value)
}

fn strip_dot_slash(mut path: &str) -> String {
    while let Some(rest) = path.strip_prefix("./") {
        path = rest;
    }
    path.to_owned()
}

fn parse_positive(text: &str) -> Option<u64> {
    if text.is_empty() || text.starts_with('0') || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn parse_issue_ref(value: &str, allow_bare_number: bool) -> Option<AttentionLink> {
    let digits = strip_ascii_prefix(value, "i-").or(allow_bare_number.then_some(value));
    if let Some(number) = digits.and_then(parse_positive) {
        let name = format!("I-{number}");
        return Some(AttentionLink {
            kind: AttentionLinkKind::Issue,
            target: name.clone(),
            name,
            repository: None,
            number: Some(number),
        });
    }
    if let Some(rest) = value.strip_prefix("iss_")
        && !rest.is_empty()
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Some(AttentionLink {
            kind: AttentionLinkKind::Issue,
            target: value.to_owned(),
            name: value.to_owned(),
            repository: None,
            number: None,
        });
    }
    None
}

fn is_line_anchor(fragment: &str) -> bool {
    let Some(rest) = fragment.strip_prefix('L') else {
        return false;
    };
    let (first, second) = match rest.split_once('-') {
        Some((first, second)) => (first, Some(second.strip_prefix('L').unwrap_or(second))),
        None => (rest, None),
    };
    parse_positive(first).is_some() && second.is_none_or(|n| parse_positive(n).is_some())
}

fn is_positive_range(text: &str) -> bool {
    let (first, second) = match text.split_once('-') {
        Some((first, second)) => (first, Some(second)),
        None => (text, None),
    };
    parse_positive(first).is_some() && second.is_none_or(|n| parse_positive(n).is_some())
}

fn strip_colon_lines(path: &str) -> &str {
    let Some((before, last)) = path.rsplit_once(':') else {
        return path;
    };
    if !is_positive_range(last) {
        return path;
    }
    if !last.contains('-')
        && let Some((head, line)) = before.rsplit_once(':')
        && is_positive_range(line)
    {
        return head;
    }
    before
}

fn is_page_file(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    !stem.is_empty() && (ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"))
}
