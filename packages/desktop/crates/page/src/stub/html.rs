//! Fixture HTML scanning for the non-macOS stand-in: titles, local assets, links, test meta hooks, and clickable
//! element rects/selectors/names/indices matching `page.js` and `crates/state/src/comments/page.rs`.

use std::collections::HashMap;

use crate::address;

#[derive(Clone, Debug)]
pub(super) struct FixtureElement {
    pub(super) path: String,
    pub(super) tag: String,
    pub(super) nth: usize,
    pub(super) count: usize,
    pub(super) text: String,
    pub(super) kind: String,
    pub(super) name: String,
    /// Page-space bounding rectangle `[x, y, width, height]`.
    pub(super) rect: [f32; 4],
}

pub(super) fn title_of(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    for tag in ["title", "h1"] {
        let open = format!("<{tag}");
        let close = format!("</{tag}>");
        if let Some(start) = lower.find(&open)
            && let Some(gt) = lower[start..].find('>')
            && let Some(end) = lower[start + gt + 1..].find(&close)
        {
            let text = html[start + gt + 1..start + gt + 1 + end].trim();
            if !text.is_empty() {
                return Some(text.to_owned());
            }
        }
    }
    None
}

/// Optional fixture marker `<meta name="vibest-test-fail" content="reason">` so play scripts can exercise `Event::Failed`.
pub(super) fn test_fail(html: &str) -> Option<String> {
    let tag = meta_tag(html, "vibest-test-fail")?;
    let reason = attr_value(tag, "content").unwrap_or("The page stopped working. Open it again.");
    Some(reason.to_owned())
}

pub(super) fn test_picture_delay_ms(html: &str) -> u64 {
    meta_tag(html, "vibest-test-picture-delay-ms")
        .and_then(|tag| attr_value(tag, "content"))
        .and_then(|ms| ms.trim().parse().ok())
        .unwrap_or(0)
}

pub(super) fn test_picture_fail(html: &str) -> bool {
    meta_tag(html, "vibest-test-picture-fail").is_some()
}

pub(super) fn test_picture_bytes(html: &str) -> Option<usize> {
    meta_tag(html, "vibest-test-picture-bytes")
        .and_then(|tag| attr_value(tag, "content"))
        .and_then(|len| len.trim().parse().ok())
}

fn meta_tag<'a>(html: &'a str, marker: &str) -> Option<&'a str> {
    let lower = html.to_ascii_lowercase();
    let at = lower.find(marker)?;
    let tag_start = html[..at].rfind('<')?;
    let tag_end = html[at..].find('>')? + at;
    Some(&html[tag_start..=tag_end])
}

struct ParsedElement {
    tag: String,
    id: Option<String>,
    nth: usize,
    text: String,
    aria_label: Option<String>,
    explicit_rect: Option<[f32; 4]>,
}

/// Extracts interactive fixture elements in document order, preserving exact tag indices for `line_of` calculation.
pub(super) fn elements_of(html: &str) -> Vec<FixtureElement> {
    let lower = html.to_ascii_lowercase();
    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut parsed: Vec<ParsedElement> = Vec::new();
    let mut in_body = !lower.contains("<body");
    let mut at = 0;

    while let Some(found) = lower[at..].find('<').map(|off| at + off) {
        let rest = &lower[found + 1..];
        if let Some(comment) = rest.strip_prefix("!--") {
            at = found + 4 + comment.find("-->").map_or(comment.len(), |end| end + 3);
            continue;
        }
        let Some(gt) = html[found..].find('>') else { break };
        let raw_tag = &html[found + 1..found + gt];
        let is_close = raw_tag.starts_with('/');
        let name_src = if is_close { &raw_tag[1..] } else { raw_tag };
        let name_len = name_src
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .unwrap_or(name_src.len());
        let name = name_src[..name_len].to_ascii_lowercase();
        let after_open = found + gt + 1;

        if is_close {
            if name == "body" {
                in_body = false;
            }
            at = after_open;
            continue;
        }
        if name.is_empty() {
            at = after_open;
            continue;
        }
        let nth = *counts.get(&name).unwrap_or(&0);
        *counts.entry(name.clone()).or_insert(0) += 1;

        if matches!(name.as_str(), "script" | "style" | "textarea" | "title") {
            let end_tag = format!("</{name}");
            at = after_open
                + lower[after_open..]
                    .find(&end_tag)
                    .map_or(lower.len() - after_open, |off| off + end_tag.len());
            continue;
        }
        if name == "body" {
            in_body = true;
            at = after_open;
            continue;
        }
        if in_body {
            let id = attr_value(raw_tag, "id")
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(String::from);
            let aria_label = attr_value(raw_tag, "aria-label")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from);
            let explicit_rect = attr_value(raw_tag, "data-rect").and_then(parse_rect_attr);
            let is_target = id.is_some()
                || explicit_rect.is_some()
                || matches!(
                    name.as_str(),
                    "h1" | "h2"
                        | "h3"
                        | "h4"
                        | "h5"
                        | "h6"
                        | "p"
                        | "article"
                        | "section"
                        | "button"
                        | "li"
                        | "a"
                        | "img"
                );
            if is_target {
                let text = if matches!(name.as_str(), "input" | "textarea" | "select")
                    || attr_value(raw_tag, "contenteditable").is_some_and(|v| v != "false")
                {
                    String::new()
                } else {
                    inner_text_of(html, &lower, after_open, &name)
                };
                parsed.push(ParsedElement {
                    tag: name,
                    id,
                    nth,
                    text,
                    aria_label,
                    explicit_rect,
                });
            }
        }
        at = after_open;
    }

    parsed
        .into_iter()
        .enumerate()
        .map(|(idx, elem)| {
            let ParsedElement {
                tag,
                id,
                nth,
                text,
                aria_label,
                explicit_rect,
            } = elem;
            let count = *counts.get(&tag).unwrap_or(&1);
            let path = match id {
                Some(id) => format!("#{id}"),
                None if count > 1 => format!("body > {tag}:nth-of-type({})", nth + 1),
                None => format!("body > {tag}"),
            };
            let rect = explicit_rect.unwrap_or([20.0, 20.0 + idx as f32 * 70.0, 280.0, 48.0]);
            let label_words = aria_label.as_deref().unwrap_or(&text);
            let kind = kind_for(&tag, !label_words.trim().is_empty()).to_owned();
            let name = short_label(&kind, label_words);
            FixtureElement {
                path,
                tag,
                nth,
                count,
                text,
                kind,
                name,
                rect,
            }
        })
        .collect()
}

fn kind_for(tag: &str, has_words: bool) -> &'static str {
    match tag {
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => "Heading",
        "p" => "Text",
        "a" => "Link",
        "button" => "Button",
        "img" | "picture" | "figure" => "Picture",
        "li" | "label" => "Row",
        "ul" | "ol" => "List",
        "pre" | "code" => "Code",
        "input" | "textarea" | "select" => "Field",
        "header" => "Header",
        "footer" => "Footer",
        "nav" => "Menu",
        "table" => "Table",
        "article" => "Card",
        "svg" => "Icon",
        _ if has_words => "Area",
        _ => "Picture",
    }
}

fn short_label(kind: &str, raw: &str) -> String {
    let words: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if words.is_empty() {
        return kind.to_owned();
    }
    let short = match words.char_indices().nth(30) {
        Some((end, _)) => {
            let head = &words[..end];
            let cut = match head.rfind(char::is_whitespace) {
                Some(space) => head[..space].trim_end(),
                None => head,
            };
            format!("{}…", if cut.is_empty() { head } else { cut })
        }
        None => words,
    };
    format!("{kind} “{short}”")
}

fn parse_rect_attr(raw: &str) -> Option<[f32; 4]> {
    let parts: Vec<f32> = raw
        .split(',')
        .map(|part| part.trim().parse::<f32>().ok())
        .collect::<Option<_>>()?;
    match parts.as_slice() {
        &[x, y, w, h] if x.is_finite() && y.is_finite() && w > 0.0 && h > 0.0 => Some([x, y, w, h]),
        _ => None,
    }
}

fn inner_text_of(html: &str, lower: &str, start: usize, tag: &str) -> String {
    let close = format!("</{tag}>");
    let end = lower[start..].find(&close).map_or(html.len(), |off| start + off);
    let inner = &html[start..end];
    let mut out = String::new();
    let mut skip_until: Option<String> = None;
    let mut i = 0;
    while i < inner.len() {
        let rest = &inner[i..];
        if let Some(end_tag) = &skip_until {
            let lower_rest = rest.to_ascii_lowercase();
            if let Some(found) = lower_rest.find(end_tag.as_str()) {
                i += found + end_tag.len();
                skip_until = None;
                continue;
            }
            break;
        }
        if let Some(lt) = rest.find('<') {
            out.push_str(&rest[..lt]);
            let after_lt = &rest[lt + 1..];
            let Some(gt) = after_lt.find('>') else { break };
            let raw = &after_lt[..gt];
            let name = raw
                .trim_start_matches('/')
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
                .next()
                .unwrap_or_default()
                .to_ascii_lowercase();
            if !raw.starts_with('/') && matches!(name.as_str(), "script" | "style" | "textarea" | "select") {
                skip_until = Some(format!("</{name}>"));
            } else {
                out.push(' ');
            }
            i += lt + 1 + gt + 1;
        } else {
            out.push_str(rest);
            break;
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Extracts `<a href="...">label</a>` links resolved against `vibest-page://page/<entry>`.
pub(super) fn links_of(entry: &str, html: &str) -> Vec<(String, String)> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut offset = 0;
    while let Some(found) = lower[offset..].find("<a") {
        let start = offset + found;
        let next = html.as_bytes().get(start + 2).copied().unwrap_or(b' ');
        if !next.is_ascii_whitespace() {
            offset = start + 2;
            continue;
        }
        let Some(gt) = html[start..].find('>') else { break };
        let tag = &html[start + 1..start + gt];
        let body_start = start + gt + 1;
        let Some(close) = lower[body_start..].find("</a>") else {
            break;
        };
        let label = html[body_start..body_start + close].trim();
        offset = body_start + close + 4;
        let Some(raw) = attr_value(tag, "href") else { continue };
        let raw = raw.trim();
        if raw.is_empty() || raw.starts_with('#') {
            continue;
        }
        let href = if raw.starts_with("http://") || raw.starts_with("https://") || raw.starts_with("mailto:") {
            raw.to_owned()
        } else if let Some(rel) = resolve_relative(entry, raw) {
            address(&rel)
        } else {
            continue;
        };
        let label = if label.is_empty() { raw } else { label };
        out.push((label.to_owned(), href));
    }
    out
}

/// Finds local subresource paths referenced by `<link href>`, `<script src>`, and `<img src>`.
pub(super) fn local_assets(entry: &str, html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(lt) = rest.find('<') {
        rest = &rest[lt + 1..];
        let Some(gt) = rest.find('>') else { break };
        let tag = &rest[..gt];
        rest = &rest[gt + 1..];
        let name = tag
            .split(|c: char| c.is_ascii_whitespace() || c == '/')
            .next()
            .unwrap_or_default();
        let attr = if name.eq_ignore_ascii_case("link") {
            Some("href")
        } else if name.eq_ignore_ascii_case("script") || name.eq_ignore_ascii_case("img") {
            Some("src")
        } else {
            None
        };
        let Some(raw) = attr.and_then(|attr| attr_value(tag, attr)) else {
            continue;
        };
        if let Some(resolved) = resolve_relative(entry, raw)
            && !out.contains(&resolved)
        {
            out.push(resolved);
        }
    }
    out
}

fn attr_value<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{attr}=");
    let mut offset = 0;
    while let Some(found) = lower[offset..].find(&needle) {
        let start = offset + found;
        let boundary = start == 0 || tag.as_bytes()[start - 1].is_ascii_whitespace();
        let after = &tag[start + needle.len()..];
        if boundary {
            let mut chars = after.chars();
            let quote = chars.next()?;
            if quote == '"' || quote == '\'' {
                let rest = &after[1..];
                let end = rest.find(quote)?;
                return Some(&rest[..end]);
            }
        }
        offset = start + needle.len();
    }
    None
}

fn resolve_relative(entry: &str, raw: &str) -> Option<String> {
    let raw = raw.trim().split(['#', '?']).next()?.trim();
    if raw.is_empty() || raw.starts_with("//") {
        return None;
    }
    if let Some((head, _)) = raw.split_once(':')
        && !head.is_empty()
        && head
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    {
        return None;
    }
    let mut parts: Vec<&str> = if raw.starts_with('/') {
        vec![]
    } else {
        match entry.rsplit_once('/') {
            Some((dir, _)) if !dir.is_empty() => dir.split('/').collect(),
            _ => vec![],
        }
    };
    for part in raw.trim_start_matches('/').split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}
