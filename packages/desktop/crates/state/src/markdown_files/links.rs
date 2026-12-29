//! Plain-text file-path scanning (for `Markdown::text_links`) and HTTP(S) favicon host extraction.

use std::collections::HashSet;
use std::ops::Range;

use super::scan::{
    classify_lines, count_run, find_closing_backticks, non_code_segments, parse_brackets, parse_paren_dest,
};
use super::{has_url_scheme, reads_as_path};

/// Finds file-path candidates inside a single plain-text run (as passed to `Markdown::text_links`).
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

/// Plain-text file-path candidates in `words` outside code blocks, inline code, links, images, and reference defs.
pub fn scan_text_paths(words: &str) -> Vec<String> {
    let lines = classify_lines(words);
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for segment in non_code_segments(&lines) {
        scan_segment_text_paths(&words[segment], &mut seen, &mut out);
    }
    out
}

/// Lowercase ASCII host for fetching a favicon for an `http://` or `https://` link, skipping hosts Rune renders itself
/// (`github.com`) and local/IP hosts that should never trigger remote requests.
pub fn favicon_host(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let rest = if trimmed
        .get(..8)
        .is_some_and(|head| head.eq_ignore_ascii_case("https://"))
    {
        &trimmed[8..]
    } else if trimmed
        .get(..7)
        .is_some_and(|head| head.eq_ignore_ascii_case("http://"))
    {
        &trimmed[7..]
    } else {
        return None;
    };
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit_once('@').map_or(authority, |(_, host)| host);
    if host_port.starts_with('[') {
        return None;
    }
    let host = host_port
        .split(':')
        .next()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.is_empty()
        || !host.contains('.')
        || host == "github.com"
        || host == "www.github.com"
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.bytes().all(|b| b.is_ascii_digit() || b == b'.')
        || !host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
    {
        return None;
    }
    Some(host)
}

/// Unique favicon hosts referenced by `http://` or `https://` links in `words` outside code blocks and inline code.
pub fn scan_favicon_hosts(words: &str) -> Vec<String> {
    if !words.contains("://") {
        return vec![];
    }
    let lines = classify_lines(words);
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for segment in non_code_segments(&lines) {
        scan_segment_hosts(&words[segment], &mut seen, &mut out);
    }
    out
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

fn scan_segment_text_paths(slice: &str, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    let bytes = slice.as_bytes();
    let mut i = 0usize;
    let mut plain_start = 0usize;
    let mut line_start = true;
    while i < bytes.len() {
        if line_start && is_ref_def_line(&slice[i..]) {
            collect_plain(&slice[plain_start..i], seen, out);
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            if i < bytes.len() {
                i += 1;
            }
            plain_start = i;
            line_start = true;
            continue;
        }
        let b = bytes[i];
        if b == b'\n' {
            line_start = true;
            i += 1;
            continue;
        }
        line_start = false;
        match b {
            b'\\' if i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() => i += 2,
            b'`' => {
                collect_plain(&slice[plain_start..i], seen, out);
                let n = count_run(bytes, i, b'`');
                i = find_closing_backticks(bytes, i + n, n, true).map_or(i + n, |close| close + n);
                plain_start = i;
            }
            b'!' if bytes.get(i + 1) == Some(&b'[') => {
                if let Some(end) = skip_bracket_construct(slice, i + 1) {
                    collect_plain(&slice[plain_start..i], seen, out);
                    i = end;
                    plain_start = i;
                } else {
                    i += 1;
                }
            }
            b'[' => {
                if let Some(end) = skip_bracket_construct(slice, i) {
                    collect_plain(&slice[plain_start..i], seen, out);
                    i = end;
                    plain_start = i;
                } else {
                    i += 1;
                }
            }
            b'<' => {
                if let Some(end) = skip_autolink(slice, i) {
                    collect_plain(&slice[plain_start..i], seen, out);
                    i = end;
                    plain_start = i;
                } else {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    collect_plain(&slice[plain_start..], seen, out);
}

fn collect_plain(text: &str, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    for (_, path) in find_text_paths(text) {
        if seen.insert(path.clone()) {
            out.push(path);
        }
    }
}

fn is_ref_def_line(rest: &str) -> bool {
    let trimmed = rest.trim_start_matches(' ');
    let indent = rest.len() - trimmed.len();
    if indent >= 4 || !trimmed.starts_with('[') {
        return false;
    }
    let line = trimmed.split('\n').next().unwrap_or(trimmed);
    parse_brackets(line, 0).is_some_and(|(_, close)| line.as_bytes().get(close + 1) == Some(&b':'))
}

fn skip_bracket_construct(slice: &str, open: usize) -> Option<usize> {
    let (_, close) = parse_brackets(slice, open)?;
    let bytes = slice.as_bytes();
    if bytes.get(close + 1) == Some(&b'(') {
        let (_, end) = parse_paren_dest(slice, close + 1)?;
        return Some(end);
    }
    if bytes.get(close + 1) == Some(&b'[')
        && let Some((_, end_ref)) = parse_brackets(slice, close + 1)
    {
        return Some(end_ref + 1);
    }
    None
}

fn skip_autolink(slice: &str, open: usize) -> Option<usize> {
    let rest = &slice[open + 1..];
    let close = rest.find(['>', '\n', '\r', ' ', '\t'])?;
    if rest.as_bytes()[close] != b'>' {
        return None;
    }
    let inner = &rest[..close];
    has_url_scheme(inner).then_some(open + 1 + close + 1)
}

fn scan_segment_hosts(slice: &str, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    let bytes = slice.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'`' {
            let n = count_run(bytes, i, b'`');
            i = find_closing_backticks(bytes, i + n, n, true).map_or(i + n, |close| close + n);
            continue;
        }
        if bytes[i].eq_ignore_ascii_case(&b'h')
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
            && (slice[i..].get(..7).is_some_and(|s| s.eq_ignore_ascii_case("http://"))
                || slice[i..].get(..8).is_some_and(|s| s.eq_ignore_ascii_case("https://")))
        {
            let rest = &slice[i..];
            let end = rest
                .find(|ch: char| ch.is_whitespace() || matches!(ch, ')' | ']' | '>' | '"' | '\'' | '`'))
                .unwrap_or(rest.len());
            if let Some(host) = favicon_host(&rest[..end])
                && seen.insert(host.clone())
            {
                out.push(host);
            }
            i += end;
            continue;
        }
        i += 1;
    }
}
