//! HTML comment, tag, attribute, and entity parsing for Markdown HTML normalization.

/// Paired HTML tags rewritten into Markdown inline formatting or links.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PairTag {
    A,
    Kbd,
    Code,
    B,
    Strong,
    I,
    Em,
}

/// Recognized HTML token within a `rune_markdown` `Html` or `InlineHtml` event.
#[derive(Clone, Debug)]
pub(super) enum TokenKind {
    Comment,
    Br { has_attrs: bool },
    Img { src: Option<String>, alt: String },
    Open { tag: PairTag, href: Option<String> },
    Close(PairTag),
    BlockStrip { closing: bool },
    Strip,
    SummaryBoundary { closing: bool },
    DetailsMarker,
}

/// Formats a Markdown link `[label](dest)` with proper escaping of brackets and destination characters.
pub fn format_markdown_link(label: &str, dest: &str) -> String {
    format!("[{}]({})", escape_bracket_label(label), format_destination(dest))
}

pub(super) fn format_markdown_image(alt: &str, src: &str) -> String {
    format!("![{}]({})", escape_bracket_label(alt), format_destination(src))
}

fn escape_bracket_label(label: &str) -> String {
    let mut out = String::with_capacity(label.len());
    for ch in label.chars() {
        match ch {
            '\\' | '[' | ']' => {
                out.push('\\');
                out.push(ch);
            }
            '\n' | '\r' => out.push(' '),
            _ => out.push(ch),
        }
    }
    out
}

pub(super) fn format_destination(dest: &str) -> String {
    let needs_angles = dest.bytes().any(|b| b.is_ascii_whitespace() || b == b'(' || b == b')');
    if !needs_angles {
        return dest.to_owned();
    }
    let mut out = String::with_capacity(dest.len() + 2);
    out.push('<');
    for ch in dest.chars() {
        if !matches!(ch, '<' | '>' | '\n' | '\r') {
            out.push(ch);
        }
    }
    out.push('>');
    out
}

pub(super) fn parse_single_html(slice: &str, in_html_block: bool) -> Option<TokenKind> {
    let (len, kind) = parse_html_at(slice, in_html_block)?;
    (len == slice.len()).then_some(kind)
}

pub(super) fn parse_html_at(slice: &str, in_html_block: bool) -> Option<(usize, TokenKind)> {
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
        } else if in_html_block {
            slice.len()
        } else {
            return None;
        };
        return Some((len, TokenKind::Comment));
    }

    let mut i = 1usize;
    let closing = bytes.get(i) == Some(&b'/');
    if closing {
        i += 1;
    }
    let name_start = i;
    if !bytes.get(i).is_some_and(u8::is_ascii_alphabetic) {
        return None;
    }
    i += 1;
    while bytes.get(i).is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'-') {
        i += 1;
    }
    let name = &slice[name_start..i];
    if !matches!(bytes.get(i), Some(b'>' | b'/') | Some(b' ' | b'\t' | b'\n' | b'\r')) {
        return None;
    }
    let end = find_tag_end(bytes, i)?;
    let trimmed_attrs = slice[i..end].trim();
    let self_closing = !closing && trimmed_attrs.ends_with('/');
    let attr_slice = if self_closing {
        trimmed_attrs.strip_suffix('/').unwrap_or(trimmed_attrs).trim()
    } else {
        trimmed_attrs
    };
    let kind = classify_tag(name, closing, self_closing, attr_slice)?;
    Some((end + 1, kind))
}

fn find_tag_end(bytes: &[u8], mut i: usize) -> Option<usize> {
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        match quote {
            Some(q) if b == q => quote = None,
            Some(_) => {}
            None if b == b'"' || b == b'\'' => quote = Some(b),
            None if b == b'>' => return Some(i),
            None => {}
        }
        i += 1;
    }
    None
}

fn classify_tag(name: &str, closing: bool, self_closing: bool, attrs: &str) -> Option<TokenKind> {
    let lower = name.to_ascii_lowercase();
    match lower.as_str() {
        "br" if !closing => Some(TokenKind::Br {
            has_attrs: !attrs.is_empty(),
        }),
        "br" => Some(TokenKind::Strip),
        "img" if !closing => {
            let src = find_attr(attrs, "src").map(|v| v.trim().to_owned());
            let alt = find_attr(attrs, "alt").unwrap_or_default();
            Some(TokenKind::Img { src, alt })
        }
        "img" => Some(TokenKind::Strip),
        "a" if self_closing => Some(TokenKind::Strip),
        "a" if closing => Some(TokenKind::Close(PairTag::A)),
        "a" => Some(TokenKind::Open {
            tag: PairTag::A,
            href: find_attr(attrs, "href").map(|v| v.trim().to_owned()),
        }),
        "kbd" => Some(pair_kind(PairTag::Kbd, closing, self_closing)),
        "code" => Some(pair_kind(PairTag::Code, closing, self_closing)),
        "b" => Some(pair_kind(PairTag::B, closing, self_closing)),
        "strong" => Some(pair_kind(PairTag::Strong, closing, self_closing)),
        "i" => Some(pair_kind(PairTag::I, closing, self_closing)),
        "em" => Some(pair_kind(PairTag::Em, closing, self_closing)),
        "div" | "p" | "center" => Some(TokenKind::BlockStrip { closing }),
        "span" | "picture" | "source" | "sub" | "sup" => Some(TokenKind::Strip),
        "summary" => Some(TokenKind::SummaryBoundary { closing }),
        "details" => Some(TokenKind::DetailsMarker),
        _ => None,
    }
}

fn pair_kind(tag: PairTag, closing: bool, self_closing: bool) -> TokenKind {
    if self_closing {
        TokenKind::Strip
    } else if closing {
        TokenKind::Close(tag)
    } else {
        TokenKind::Open { tag, href: None }
    }
}

/// Extracts an ASCII-case-insensitive HTML attribute value and decodes common HTML character references.
fn find_attr(attrs: &str, wanted: &str) -> Option<String> {
    let bytes = attrs.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        let name_start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' && bytes[i] != b'/' {
            i += 1;
        }
        if name_start == i {
            break;
        }
        let attr_name = &attrs[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let value = if bytes.get(i) == Some(&b'=') {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if matches!(bytes.get(i), Some(b'"' | b'\'')) {
                let q = bytes[i];
                i += 1;
                let val_start = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                let val = &attrs[val_start..i];
                if i < bytes.len() {
                    i += 1;
                }
                Some(val)
            } else {
                let val_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                Some(&attrs[val_start..i])
            }
        } else {
            None
        };
        if attr_name.eq_ignore_ascii_case(wanted) {
            return Some(decode_entities(value.unwrap_or_default()));
        }
    }
    None
}

fn decode_entities(raw: &str) -> String {
    if !raw.contains('&') {
        return raw.to_owned();
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        let Some(semi) = rest.find(';').filter(|&end| end <= 12) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..semi];
        if let Some(decoded) = decode_one_entity(entity) {
            out.push(decoded);
            rest = &rest[semi + 1..];
        } else {
            out.push('&');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}

fn decode_one_entity(entity: &str) -> Option<char> {
    match entity {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ if entity.starts_with("#x") || entity.starts_with("#X") => {
            u32::from_str_radix(&entity[2..], 16).ok().and_then(char::from_u32)
        }
        _ if entity.starts_with('#') => entity[1..].parse::<u32>().ok().and_then(char::from_u32),
        _ => None,
    }
}
