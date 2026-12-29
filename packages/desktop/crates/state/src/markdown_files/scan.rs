//! Code-aware scanning of Markdown lines for images, inline-code file paths, and headings.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use super::{ImageRef, reads_as_path};

#[derive(Clone, Copy)]
pub(super) struct LineInfo {
    pub(super) start: usize,
    pub(super) end: usize,
    pub(super) content_end: usize,
    pub(super) quote_depth: usize,
    pub(super) in_list: bool,
    pub(super) is_code: bool,
    pub(super) in_table: bool,
}

/// Scans `words` for Markdown images outside fenced code blocks, indented code blocks, and inline code spans.
pub fn scan_images(words: &str) -> Vec<ImageRef> {
    if !words.contains("![") {
        return vec![];
    }
    let lines = classify_lines(words);
    let ref_defs = collect_ref_defs(words, &lines);
    let mut out = Vec::new();
    for segment in non_code_segments(&lines) {
        scan_segment_images(words, &lines, segment, &ref_defs, &mut out);
    }
    out
}

/// Inline backtick code spans in `words` (outside code blocks and links) that read as file paths.
pub fn scan_code_paths(words: &str) -> Vec<String> {
    if !words.contains('`') {
        return vec![];
    }
    let lines = classify_lines(words);
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for segment in non_code_segments(&lines) {
        scan_segment_code_paths(words, segment, &mut seen, &mut out);
    }
    out
}

pub(super) fn classify_lines(words: &str) -> Vec<LineInfo> {
    let mut lines = Vec::new();
    let mut fence: Option<(u8, usize, usize)> = None;
    let mut prev_blank = true;
    let mut in_indented_code = false;
    let mut in_list = false;
    let mut at = 0usize;
    for raw in words.split_inclusive('\n') {
        let end = at + raw.len();
        let trimmed_eol = raw.trim_end_matches(['\n', '\r']);
        let content_end = at + trimmed_eol.len();
        let (quote_depth, rest) = strip_quotes(trimmed_eol);
        let is_blank = rest.trim().is_empty();
        let mut is_code = false;
        if let Some((ch, len, depth)) = fence {
            is_code = true;
            if quote_depth < depth || (quote_depth == depth && is_fence_close(rest, ch, len)) {
                fence = None;
                if quote_depth < depth {
                    is_code = false;
                }
            }
        }
        if !is_code && fence.is_none() {
            let indent = leading_columns(rest);
            if indent < 4
                && let Some((ch, len)) = fence_open(rest.trim_start())
            {
                fence = Some((ch, len, quote_depth));
                is_code = true;
                in_indented_code = false;
                in_list = false;
            } else if is_blank {
                in_indented_code = false;
            } else if quote_depth == 0 && !in_list && (prev_blank || in_indented_code) && indent >= 4 {
                is_code = true;
                in_indented_code = true;
            } else {
                in_indented_code = false;
                if quote_depth == 0 {
                    if starts_list_item(rest) {
                        in_list = true;
                    } else if indent == 0 {
                        in_list = false;
                    }
                }
            }
        }
        lines.push(LineInfo {
            start: at,
            end,
            content_end,
            quote_depth,
            in_list,
            is_code,
            in_table: false,
        });
        prev_blank = is_blank;
        at = end;
    }
    mark_tables(words, &mut lines);
    lines
}

fn mark_tables(words: &str, lines: &mut [LineInfo]) {
    let mut i = 0;
    while i + 1 < lines.len() {
        let (head, delim) = (lines[i], lines[i + 1]);
        if !head.is_code && !delim.is_code && head.quote_depth == delim.quote_depth {
            let (_, head_body) = strip_quotes(&words[head.start..head.content_end]);
            let (_, delim_body) = strip_quotes(&words[delim.start..delim.content_end]);
            if !head_body.trim().is_empty()
                && !is_block_interrupt(head_body)
                && head_body.contains('|')
                && is_table_delimiter(delim_body)
            {
                lines[i].in_table = true;
                lines[i + 1].in_table = true;
                let depth = head.quote_depth;
                let mut j = i + 2;
                while j < lines.len() {
                    let row = lines[j];
                    if row.is_code || row.quote_depth != depth {
                        break;
                    }
                    let (_, body) = strip_quotes(&words[row.start..row.content_end]);
                    if body.trim().is_empty() || is_block_interrupt(body) {
                        break;
                    }
                    lines[j].in_table = true;
                    j += 1;
                }
                i = j;
                continue;
            }
        }
        i += 1;
    }
}

pub(super) fn non_code_segments(lines: &[LineInfo]) -> Vec<Range<usize>> {
    let mut segments = Vec::new();
    let mut start: Option<usize> = None;
    let mut end = 0usize;
    for line in lines {
        if line.is_code {
            if let Some(s) = start.take() {
                segments.push(s..end);
            }
        } else {
            if start.is_none() {
                start = Some(line.start);
            }
            end = line.end;
        }
    }
    if let Some(s) = start {
        segments.push(s..end);
    }
    segments
}

fn line_in_table(lines: &[LineInfo], offset: usize) -> bool {
    let idx = lines.partition_point(|l| l.end <= offset);
    lines.get(idx).is_some_and(|l| l.in_table)
}

fn strip_quotes(mut line: &str) -> (usize, &str) {
    let mut depth = 0;
    loop {
        if leading_columns(line) >= 4 {
            break;
        }
        let trimmed = line.trim_start_matches(' ');
        let Some(rest) = trimmed.strip_prefix('>') else {
            break;
        };
        depth += 1;
        line = rest.strip_prefix(' ').unwrap_or(rest);
    }
    (depth, line)
}

fn leading_columns(line: &str) -> usize {
    let mut cols = 0;
    for b in line.bytes() {
        match b {
            b' ' => cols += 1,
            b'\t' => cols += 4 - (cols % 4),
            _ => break,
        }
    }
    cols
}

fn fence_open(trimmed: &str) -> Option<(u8, usize)> {
    let first = *trimmed.as_bytes().first()?;
    if first != b'`' && first != b'~' {
        return None;
    }
    let count = trimmed.bytes().take_while(|&b| b == first).count();
    if count < 3 {
        return None;
    }
    if first == b'`' && trimmed[count..].contains('`') {
        return None;
    }
    Some((first, count))
}

fn is_fence_close(line: &str, ch: u8, min_len: usize) -> bool {
    if leading_columns(line) >= 4 {
        return false;
    }
    let trimmed = line.trim_start();
    let count = trimmed.bytes().take_while(|&b| b == ch).count();
    count >= min_len && trimmed[count..].trim().is_empty()
}

fn starts_list_item(line: &str) -> bool {
    if leading_columns(line) >= 4 {
        return false;
    }
    let bytes = line.trim_start().as_bytes();
    if let Some(&first) = bytes.first() {
        if matches!(first, b'-' | b'+' | b'*') {
            return bytes.get(1).is_none_or(|b| matches!(b, b' ' | b'\t'));
        }
        let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
        if (1..=9).contains(&digits) && matches!(bytes.get(digits), Some(b'.' | b')')) {
            return bytes.get(digits + 1).is_none_or(|b| matches!(b, b' ' | b'\t'));
        }
    }
    false
}

pub(super) fn is_block_interrupt(line: &str) -> bool {
    parse_atx_heading(line).is_some()
        || (leading_columns(line) < 4 && fence_open(line.trim_start()).is_some())
        || is_thematic_break(line)
        || starts_list_item(line)
}

fn is_thematic_break(line: &str) -> bool {
    if leading_columns(line) >= 4 {
        return false;
    }
    let mut ch = None;
    let mut count = 0usize;
    for b in line.trim().bytes() {
        if matches!(b, b' ' | b'\t') {
            continue;
        }
        if !matches!(b, b'-' | b'*' | b'_') {
            return false;
        }
        if let Some(prev) = ch {
            if prev != b {
                return false;
            }
        } else {
            ch = Some(b);
        }
        count += 1;
    }
    count >= 3
}

pub(super) fn is_setext_underline(line: &str) -> bool {
    if leading_columns(line) >= 4 {
        return false;
    }
    let trimmed = line.trim();
    let Some(&first) = trimmed.as_bytes().first() else {
        return false;
    };
    matches!(first, b'=' | b'-') && trimmed.bytes().all(|b| b == first)
}

fn is_table_delimiter(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty()
        || !trimmed.contains('-')
        || !trimmed.bytes().all(|b| matches!(b, b'|' | b'-' | b':' | b' ' | b'\t'))
    {
        return false;
    }
    let inner = trimmed.strip_prefix('|').unwrap_or(trimmed);
    let inner = inner.strip_suffix('|').unwrap_or(inner);
    let mut count = 0usize;
    for cell in inner.split('|') {
        let cell = cell.trim();
        let dashes = cell.strip_prefix(':').unwrap_or(cell);
        let dashes = dashes.strip_suffix(':').unwrap_or(dashes);
        if dashes.is_empty() || !dashes.bytes().all(|b| b == b'-') {
            return false;
        }
        count += 1;
    }
    count > 0 && (trimmed.contains('|') || count > 1)
}

pub(super) fn parse_atx_heading(line: &str) -> Option<&str> {
    if leading_columns(line) >= 4 {
        return None;
    }
    let trimmed = line.trim_start();
    let level = trimmed.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let rest = &trimmed[level..];
    if !rest.is_empty() && !rest.starts_with([' ', '\t']) {
        return None;
    }
    let rest = rest.trim();
    let without_closing = rest.trim_end_matches('#');
    if without_closing.is_empty() {
        return Some("");
    }
    if without_closing.len() < rest.len() && without_closing.ends_with([' ', '\t']) {
        Some(without_closing.trim_end())
    } else {
        Some(rest)
    }
}

pub(super) fn strip_inline_marks(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' if i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() => {
                out.push(bytes[i + 1] as char);
                i += 2;
            }
            b'`' => {
                let n = count_run(bytes, i, b'`');
                if let Some(close) = find_closing_backticks(bytes, i + n, n, false) {
                    out.push_str(raw[i + n..close].trim());
                    i = close + n;
                } else {
                    out.push_str(&raw[i..i + n]);
                    i += n;
                }
            }
            b'!' if bytes.get(i + 1) == Some(&b'[') => {
                if let Some((alt, end)) = parse_bracket_dest(raw, i + 1) {
                    out.push_str(&strip_inline_marks(alt));
                    i = end;
                } else {
                    out.push('!');
                    i += 1;
                }
            }
            b'[' => {
                if let Some((label, end)) = parse_bracket_dest(raw, i) {
                    out.push_str(&strip_inline_marks(label));
                    i = end;
                } else {
                    out.push('[');
                    i += 1;
                }
            }
            b'*' | b'_' | b'~' => i += 1,
            _ => {
                let Some(ch) = raw[i..].chars().next() else {
                    break;
                };
                out.push(ch);
                i += ch.len_utf8();
            }
        }
    }
    out
}

fn parse_bracket_dest(raw: &str, open_bracket: usize) -> Option<(&str, usize)> {
    let (label, close_bracket) = parse_brackets(raw, open_bracket)?;
    let bytes = raw.as_bytes();
    if bytes.get(close_bracket + 1) == Some(&b'(') {
        let (_, end) = parse_paren_dest(raw, close_bracket + 1)?;
        return Some((label, end));
    }
    if bytes.get(close_bracket + 1) == Some(&b'[') {
        let (_, end_ref) = parse_brackets(raw, close_bracket + 1)?;
        return Some((label, end_ref + 1));
    }
    None
}

fn normalize_ref_label(label: &str) -> String {
    label.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn collect_ref_defs(words: &str, lines: &[LineInfo]) -> HashMap<String, String> {
    let mut defs = HashMap::new();
    for line in lines {
        if line.is_code || line.in_table {
            continue;
        }
        let (_, body) = strip_quotes(&words[line.start..line.content_end]);
        if leading_columns(body) >= 4 {
            continue;
        }
        let trimmed = body.trim_start();
        if !trimmed.starts_with('[') {
            continue;
        }
        let Some((label, close)) = parse_brackets(trimmed, 0) else {
            continue;
        };
        let Some(rest) = trimmed[close + 1..].strip_prefix(':') else {
            continue;
        };
        let rest = rest.trim_start();
        let dest = if let Some(rest) = rest.strip_prefix('<') {
            rest.split_once('>').map(|(dest, _)| dest.to_owned())
        } else {
            rest.split_whitespace().next().map(str::to_owned)
        };
        if let Some(dest) = dest.filter(|d| !d.is_empty()) {
            let key = normalize_ref_label(label);
            if !key.is_empty() {
                defs.entry(key).or_insert(dest);
            }
        }
    }
    defs
}

fn scan_segment_images(
    words: &str,
    lines: &[LineInfo],
    segment: Range<usize>,
    ref_defs: &HashMap<String, String>,
    out: &mut Vec<ImageRef>,
) {
    let slice = &words[segment.clone()];
    let bytes = slice.as_bytes();
    let mut i = 0;
    let mut link_end: Option<usize> = None;
    while i < bytes.len() {
        if link_end.is_some_and(|end| i >= end) {
            link_end = None;
        }
        match bytes[i] {
            b'\\' if i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() => i += 2,
            b'`' => {
                let n = count_run(bytes, i, b'`');
                match find_closing_backticks(bytes, i + n, n, true) {
                    Some(close) => i = close + n,
                    None => i += n,
                }
            }
            b'[' if link_end.is_none() => {
                if let Some((_, close_bracket)) = parse_brackets(slice, i)
                    && bytes.get(close_bracket + 1) == Some(&b'(')
                    && parse_paren_dest(slice, close_bracket + 1).is_some()
                {
                    link_end = Some(close_bracket);
                }
                i += 1;
            }
            b'!' if bytes.get(i + 1) == Some(&b'[') => {
                if let Some((alt, src, rel_end)) = parse_image_at(slice, i, ref_defs) {
                    let start = segment.start + i;
                    let end = segment.start + rel_end;
                    out.push(ImageRef {
                        range: start..end,
                        alt: unescape_alt(alt),
                        src,
                        in_table: line_in_table(lines, start),
                        in_link: link_end.is_some(),
                    });
                    i = rel_end;
                } else {
                    i += 2;
                }
            }
            _ => i += 1,
        }
    }
}

fn scan_segment_code_paths(words: &str, segment: Range<usize>, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    let slice = &words[segment];
    let bytes = slice.as_bytes();
    let mut i = 0;
    let mut link_end: Option<usize> = None;
    while i < bytes.len() {
        if link_end.is_some_and(|end| i >= end) {
            link_end = None;
        }
        match bytes[i] {
            b'\\' if i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() => i += 2,
            b'[' if link_end.is_none() && (i == 0 || bytes[i - 1] != b'!') => {
                if let Some((_, close_bracket)) = parse_brackets(slice, i)
                    && matches!(bytes.get(close_bracket + 1), Some(b'(' | b'['))
                {
                    link_end = Some(close_bracket);
                }
                i += 1;
            }
            b'`' => {
                let n = count_run(bytes, i, b'`');
                if let Some(close) = find_closing_backticks(bytes, i + n, n, true) {
                    if link_end.is_none() {
                        let candidate = slice[i + n..close].trim();
                        if reads_as_path(candidate) && seen.insert(candidate.to_owned()) {
                            out.push(candidate.to_owned());
                        }
                    }
                    i = close + n;
                } else {
                    i += n;
                }
            }
            _ => i += 1,
        }
    }
}

fn parse_image_at<'a>(
    slice: &'a str,
    bang: usize,
    ref_defs: &HashMap<String, String>,
) -> Option<(&'a str, String, usize)> {
    let (alt, close_bracket) = parse_brackets(slice, bang + 1)?;
    let bytes = slice.as_bytes();
    if bytes.get(close_bracket + 1) == Some(&b'(') {
        let (dest, end) = parse_paren_dest(slice, close_bracket + 1)?;
        return (!dest.is_empty()).then_some((alt, dest, end));
    }
    if bytes.get(close_bracket + 1) == Some(&b'[')
        && let Some((ref_label, end_ref)) = parse_brackets(slice, close_bracket + 1)
    {
        let key = normalize_ref_label(if ref_label.is_empty() { alt } else { ref_label });
        if let Some(dest) = ref_defs.get(&key) {
            return Some((alt, dest.clone(), end_ref + 1));
        }
    }
    let key = normalize_ref_label(alt);
    if !key.is_empty()
        && let Some(dest) = ref_defs.get(&key)
    {
        return Some((alt, dest.clone(), close_bracket + 1));
    }
    None
}

pub(super) fn parse_brackets(slice: &str, open: usize) -> Option<(&str, usize)> {
    let bytes = slice.as_bytes();
    if bytes.get(open) != Some(&b'[') {
        return None;
    }
    let mut i = open + 1;
    let mut depth = 1usize;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' if i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() => i += 2,
            b'`' => {
                let n = count_run(bytes, i, b'`');
                match find_closing_backticks(bytes, i + n, n, true) {
                    Some(close) => i = close + n,
                    None => i += n,
                }
            }
            b'[' => {
                depth += 1;
                i += 1;
            }
            b']' => {
                depth -= 1;
                if depth == 0 {
                    return Some((&slice[open + 1..i], i));
                }
                i += 1;
            }
            b'\n' if bytes.get(i + 1) == Some(&b'\n') => return None,
            _ => i += 1,
        }
    }
    None
}

pub(super) fn parse_paren_dest(slice: &str, open: usize) -> Option<(String, usize)> {
    let bytes = slice.as_bytes();
    if bytes.get(open) != Some(&b'(') {
        return None;
    }
    let mut i = open + 1;
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    let dest = if bytes.get(i) == Some(&b'<') {
        i += 1;
        let start = i;
        while i < bytes.len() && bytes[i] != b'>' && bytes[i] != b'\n' && bytes[i] != b'\r' {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
            } else {
                i += 1;
            }
        }
        if bytes.get(i) != Some(&b'>') {
            return None;
        }
        let raw = &slice[start..i];
        i += 1;
        unescape_alt(raw)
    } else {
        let start = i;
        let mut parens = 0usize;
        while i < bytes.len() {
            match bytes[i] {
                b'\\' if i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() => i += 2,
                b'(' => {
                    parens += 1;
                    i += 1;
                }
                b')' => {
                    if parens == 0 {
                        break;
                    }
                    parens -= 1;
                    i += 1;
                }
                b if b.is_ascii_whitespace() => break,
                _ => i += 1,
            }
        }
        unescape_alt(&slice[start..i])
    };
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if let Some(&quote) = bytes.get(i)
        && matches!(quote, b'"' | b'\'' | b'(')
    {
        let close = if quote == b'(' { b')' } else { quote };
        i += 1;
        while i < bytes.len() && bytes[i] != close {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
            } else {
                i += 1;
            }
        }
        if bytes.get(i) != Some(&close) {
            return None;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
    }
    (bytes.get(i) == Some(&b')')).then_some((dest, i + 1))
}

fn unescape_alt(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_punctuation() {
            out.push(bytes[i + 1] as char);
            i += 2;
        } else if let Some(ch) = raw[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

pub(super) fn count_run(bytes: &[u8], start: usize, ch: u8) -> usize {
    bytes[start..].iter().take_while(|&&b| b == ch).count()
}

pub(super) fn find_closing_backticks(bytes: &[u8], mut i: usize, len: usize, stop_at_blank: bool) -> Option<usize> {
    while i < bytes.len() {
        if stop_at_blank && bytes[i] == b'\n' && bytes.get(i + 1) == Some(&b'\n') {
            return None;
        }
        if bytes[i] == b'`' {
            let run = count_run(bytes, i, b'`');
            if run == len {
                return Some(i);
            }
            i += run;
        } else {
            i += 1;
        }
    }
    None
}
