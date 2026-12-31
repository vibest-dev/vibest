//! Fixture HTML scanning for the non-macOS stand-in: titles, local assets, links, test meta hooks, and clickable
//! element rects/selectors/names/indices matching `page.js` and `crates/state/src/comments/page.rs`.

use std::collections::HashMap;

use rune::encode_png_rgba8;

use super::parse::json_escape;
use crate::address;

#[derive(Clone, Debug)]
pub(super) struct FixtureElement {
    pub(super) path: String,
    pub(super) tag: String,
    pub(super) nth: usize,
    pub(super) count: usize,
    pub(super) text: String,
    pub(super) attrs: String,
    /// Page-space bounding rectangle `[x, y, width, height]`.
    pub(super) rect: [f32; 4],
}

pub(super) fn title_of(html: &str) -> Option<String> {
    tag_text_of(html, "title").or_else(|| tag_text_of(html, "h1"))
}

pub(super) fn html_title_of(html: &str) -> Option<String> {
    tag_text_of(html, "title")
}

fn tag_text_of(html: &str, tag: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let start = lower.find(&open)?;
    let gt = lower[start..].find('>')?;
    let end = lower[start + gt + 1..].find(&close)?;
    let text = html[start + gt + 1..start + gt + 1 + end].trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Optional fixture marker `<meta name="vibest-test-fail" content="reason">` so play scripts can exercise `Event::Failed`.
pub(super) fn test_fail(html: &str) -> Option<String> {
    let tag = meta_tag(html, "vibest-test-fail")?;
    let reason = attr_value(tag, "content").unwrap_or("The page stopped working. Open it again.");
    Some(reason.to_owned())
}

fn meta_tag<'a>(html: &'a str, marker: &str) -> Option<&'a str> {
    let lower = html.to_ascii_lowercase();
    let at = lower.find(marker)?;
    let tag_start = html[..at].rfind('<')?;
    let tag_end = html[at..].find('>')? + at;
    Some(&html[tag_start..=tag_end])
}

/// Extracts fixture elements with explicit `id` and `data-rect` attributes in document order, preserving tag indices
/// for `line_of`. Human-readable labels come from `PageElement::display_name` in `vibest-state`.
pub(super) fn elements_of(html: &str) -> Vec<FixtureElement> {
    let lower = html.to_ascii_lowercase();
    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut out: Vec<FixtureElement> = Vec::new();
    let mut at = 0;

    while let Some(found) = lower[at..].find('<').map(|off| at + off) {
        let rest = &lower[found + 1..];
        if let Some(comment) = rest.strip_prefix("!--") {
            at = found + 4 + comment.find("-->").map_or(comment.len(), |end| end + 3);
            continue;
        }
        let Some(gt) = html[found..].find('>') else { break };
        let raw_tag = &html[found + 1..found + gt];
        let after_open = found + gt + 1;
        if raw_tag.starts_with('/') {
            at = after_open;
            continue;
        }
        let name_len = raw_tag
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .unwrap_or(raw_tag.len());
        let tag = raw_tag[..name_len].to_ascii_lowercase();
        if tag.is_empty() {
            at = after_open;
            continue;
        }
        let nth = *counts.get(&tag).unwrap_or(&0);
        *counts.entry(tag.clone()).or_insert(0) += 1;

        if matches!(tag.as_str(), "script" | "style" | "textarea" | "title") {
            let end_tag = format!("</{tag}");
            at = after_open
                + lower[after_open..]
                    .find(&end_tag)
                    .map_or(lower.len() - after_open, |off| off + end_tag.len());
            continue;
        }
        if let Some(id) = attr_value(raw_tag, "id").map(str::trim).filter(|id| !id.is_empty())
            && let Some(rect) = attr_value(raw_tag, "data-rect").and_then(parse_rect_attr)
        {
            out.push(FixtureElement {
                path: format!("#{id}"),
                text: inner_text_of(html, &lower, after_open, &tag),
                attrs: raw_tag[name_len..].trim().to_owned(),
                tag,
                nth,
                count: 0,
                rect,
            });
        }
        at = after_open;
    }

    for elem in &mut out {
        elem.count = *counts.get(&elem.tag).unwrap_or(&1);
    }
    out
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
    let mut rest = &html[start..end];
    let mut out = String::new();
    while let Some(lt) = rest.find('<') {
        out.push_str(&rest[..lt]);
        let Some(gt) = rest[lt + 1..].find('>') else { break };
        out.push(' ');
        rest = &rest[lt + 1 + gt + 1..];
    }
    out.push_str(rest);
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

/// Extracts `<a href="...">label</a>` links resolved against an `http://` or `https://` page URL,
/// recording whether the link requests a new window (`target="_blank"`, etc.).
pub(super) fn web_links_of(base_url: &str, html: &str) -> Vec<(String, String, bool)> {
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
        if raw.is_empty() {
            continue;
        }
        let Some(href) = resolve_web_href(base_url, raw) else {
            continue;
        };
        let new_window = attr_value(tag, "target").map(str::trim).is_some_and(|t| {
            !t.is_empty()
                && !t.eq_ignore_ascii_case("_self")
                && !t.eq_ignore_ascii_case("_top")
                && !t.eq_ignore_ascii_case("_parent")
        });
        let label = if label.is_empty() { raw } else { label };
        out.push((label.to_owned(), href, new_window));
    }
    out
}

fn resolve_web_href(base_url: &str, raw: &str) -> Option<String> {
    if raw.starts_with('#') {
        let base = base_url.split('#').next().unwrap_or(base_url);
        return Some(format!("{base}{raw}"));
    }
    if let Some((head, _)) = raw.split_once(':')
        && !head.is_empty()
        && head.as_bytes()[0].is_ascii_alphabetic()
        && head
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    {
        return Some(raw.to_owned());
    }
    let (scheme, after) = base_url.split_once("://")?;
    let path_at = after.find(['/', '?', '#']).unwrap_or(after.len());
    let (authority, rest) = after.split_at(path_at);
    if raw.starts_with("//") {
        return Some(format!("{scheme}:{raw}"));
    }
    let origin = format!("{scheme}://{authority}");
    if raw.starts_with('/') {
        return Some(format!("{origin}{raw}"));
    }
    let (raw_path, suffix) = match raw.find(['?', '#']) {
        Some(idx) => (&raw[..idx], &raw[idx..]),
        None => (raw, ""),
    };
    let base_path = rest.split(['?', '#']).next().unwrap_or("/");
    let dir = match base_path.rsplit_once('/') {
        Some((d, _)) => d,
        None => "",
    };
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for part in raw_path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            part => parts.push(part),
        }
    }
    let joined = parts.join("/");
    Some(format!("{origin}/{joined}{suffix}"))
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

/// What `page.js` says of a marked part's look, which the stand-in takes from its source.
pub(super) fn snap_json(elem: &FixtureElement, viewport_width: f32) -> String {
    let markup = json_escape(&format!("{}|{}|{}", elem.tag, elem.attrs, elem.text));
    let style = json_escape(&elem.attrs);
    let w = elem.rect[2].round() as i32;
    let h = elem.rect[3].round() as i32;
    let vw = viewport_width.round() as i32;
    format!(r#"{{"markup":"{markup}","style":"{style}","size":[{w},{h}],"vw":{vw}}}"#)
}

pub(super) fn stand_in_png(viewport: [f32; 2]) -> Option<Vec<u8>> {
    let w = (viewport[0].round() as u32).clamp(16, 1600);
    let h = (viewport[1].round() as u32).clamp(16, 1600);
    let pixels = vec![248u8; (w as usize) * (h as usize) * 4];
    encode_png_rgba8(w, h, &pixels).ok()
}

pub(super) fn encloses_rect(outer: [f32; 4], inner: [f32; 4]) -> bool {
    outer[0] <= inner[0] + 0.5
        && outer[1] <= inner[1] + 0.5
        && outer[0] + outer[2] >= inner[0] + inner[2] - 0.5
        && outer[1] + outer[3] >= inner[1] + inner[3] - 0.5
}
