//! Direct per-origin site favicon loader and disk cache. Asks the site itself (never a third party), once per origin,
//! only when a link becomes visible, and keeps successful icons under `$VIBEST_HOME/desktop/favicons/`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::Engine as _;
use vibest_kernel::Slot;
use vibest_state::github_links::{FaviconImage, FaviconKind};

use crate::exec::{Command, Exec};
use crate::work::{Job, Work};

const CAP: usize = 256;
const MAX_ICON_BYTES: usize = 262_144;
const FETCH_SITE: &str = r#"curl -fsSL --max-time 5 -A Vibest -- "$1" 2>/dev/null | head -c 65536"#;
const FETCH_ICON: &str = r#"curl -fsSL --max-time 5 --max-filesize 262144 -A Vibest -- "$1""#;
const DISK_EXTENSIONS: [FaviconKind; 6] = [
    FaviconKind::Svg,
    FaviconKind::Png,
    FaviconKind::Jpeg,
    FaviconKind::Webp,
    FaviconKind::Gif,
    FaviconKind::Ico,
];

/// Shared site favicon cache across all Markdown surfaces and link stills.
pub static FAVICONS: Slot<Favicons> = Slot::new();

enum Entry {
    Loading(Job<Option<FaviconImage>>),
    Ready(FaviconImage),
    Missing,
}

#[derive(Default)]
pub struct Favicons {
    cache_dir: Option<PathBuf>,
    entries: HashMap<String, Entry>,
    version: u64,
}

impl Favicons {
    /// Sets the on-disk favicon cache folder (enabled only in live mode; plays keep it `None`).
    pub fn set_cache_dir(&mut self, dir: PathBuf) {
        self.cache_dir = Some(dir);
    }

    pub fn version(&self) -> u64 {
        self.version
    }

    pub fn has_news(&self) -> bool {
        self.entries
            .values()
            .any(|entry| matches!(entry, Entry::Loading(job) if job.is_ready()))
    }

    pub fn ready(&self) -> bool {
        !self.entries.values().any(|entry| matches!(entry, Entry::Loading(_)))
    }

    pub fn poll(&mut self) -> bool {
        let mut changed = false;
        for entry in self.entries.values_mut() {
            if let Entry::Loading(job) = entry
                && let Some(found) = job.take()
            {
                *entry = match found {
                    Some(icon) => Entry::Ready(icon),
                    None => Entry::Missing,
                };
                changed = true;
            }
        }
        if changed {
            self.version += 1;
        }
        changed
    }

    /// Returns a loaded favicon for canonical `origin` (`https://host`), or `None` while loading or missing.
    pub fn lookup(&self, origin: &str) -> Option<FaviconImage> {
        match self.entries.get(origin) {
            Some(Entry::Ready(icon)) => Some(icon.clone()),
            _ => None,
        }
    }

    /// True once `origin` has already been requested (loading, ready, or confirmed missing).
    pub fn is_known(&self, origin: &str) -> bool {
        self.entries.contains_key(origin)
    }

    /// Starts one direct fetch for canonical `origin` if not yet cached or in flight. Returns true if a job started.
    pub fn request(&mut self, exec: &Exec, work: &Work, origin: &str) -> bool {
        if self.entries.contains_key(origin) {
            return false;
        }
        if self.entries.len() >= CAP {
            self.entries.retain(|_, entry| matches!(entry, Entry::Loading(_)));
        }
        let exec = exec.clone();
        let origin_owned = origin.to_owned();
        let cache_dir = self.cache_dir.clone();
        let job = work.start(async move { fetch_origin(exec, origin_owned, cache_dir).await });
        self.entries.insert(origin.to_owned(), Entry::Loading(job));
        true
    }
}

async fn fetch_origin(exec: Exec, origin: String, cache_dir: Option<PathBuf>) -> Option<FaviconImage> {
    if let Some(dir) = cache_dir.clone() {
        let key = origin.clone();
        if let Ok(Some(cached)) = tokio::task::spawn_blocking(move || read_disk_cache(&dir, &key)).await {
            return Some(cached);
        }
    }
    let home_cmd = Command::new(None, None, &["sh", "-c", FETCH_SITE, "favicon", &origin]);
    let mut candidates = Vec::new();
    if let Ok(output) = exec.run(home_cmd).await
        && output.ok()
        && !output.stdout.is_empty()
    {
        if let Some(icon) = parse_favicon(&output.stdout) {
            save_async(cache_dir, origin, &icon).await;
            return Some(icon);
        }
        let html = String::from_utf8_lossy(&output.stdout);
        for href in extract_icon_hrefs(&html, &origin) {
            if href.starts_with("data:") {
                if let Some(bytes) = decode_data_uri(&href)
                    && let Some(icon) = parse_favicon(&bytes)
                {
                    save_async(cache_dir, origin, &icon).await;
                    return Some(icon);
                }
            } else if !candidates.contains(&href) {
                candidates.push(href);
            }
        }
    }
    let fallback = format!("{}/favicon.ico", origin.trim_end_matches('/'));
    if !candidates.contains(&fallback) {
        candidates.push(fallback);
    }
    for url in candidates.into_iter().take(2) {
        let cmd = Command::new(None, None, &["sh", "-c", FETCH_ICON, "favicon-icon", &url]);
        if let Ok(output) = exec.run(cmd).await
            && output.ok()
            && !output.truncated
            && let Some(icon) = parse_favicon(&output.stdout)
        {
            save_async(cache_dir, origin, &icon).await;
            return Some(icon);
        }
    }
    None
}

async fn save_async(cache_dir: Option<PathBuf>, origin: String, icon: &FaviconImage) {
    let Some(dir) = cache_dir else { return };
    let kind = icon.kind;
    let bytes = icon.bytes.clone();
    let _ = tokio::task::spawn_blocking(move || write_disk_cache(&dir, &origin, kind, &bytes)).await;
}

fn read_disk_cache(dir: &Path, origin: &str) -> Option<FaviconImage> {
    let stem = format!("{:016x}", fnv1a_64(origin.as_bytes()));
    for kind in DISK_EXTENSIONS {
        let path = dir.join(format!("{stem}.{}", kind.extension()));
        if let Ok(bytes) = std::fs::read(&path)
            && let Some(icon) = parse_favicon(&bytes)
        {
            return Some(icon);
        }
    }
    None
}

fn write_disk_cache(dir: &Path, origin: &str, kind: FaviconKind, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let stem = format!("{:016x}", fnv1a_64(origin.as_bytes()));
    let path = dir.join(format!("{stem}.{}", kind.extension()));
    let tmp = dir.join(format!("{stem}.{}.new", kind.extension()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(tmp, path)
}

/// Validates raw bytes as a supported image format, unwraps PNG-in-ICO when present, and detects edge-to-edge opacity.
pub(crate) fn parse_favicon(raw: &[u8]) -> Option<FaviconImage> {
    if raw.is_empty() || raw.len() > MAX_ICON_BYTES {
        return None;
    }
    if let Some((kind, bytes, opaque)) = sniff_image(raw) {
        let hash = fnv1a_64(&bytes);
        return Some(FaviconImage {
            kind,
            bytes: Arc::from(bytes),
            opaque,
            hash,
        });
    }
    None
}

fn sniff_image(raw: &[u8]) -> Option<(FaviconKind, Vec<u8>, bool)> {
    if is_png(raw) {
        return Some((FaviconKind::Png, raw.to_vec(), is_png_opaque(raw)));
    }
    if raw.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some((FaviconKind::Jpeg, raw.to_vec(), true));
    }
    if raw.len() >= 12 && &raw[..4] == b"RIFF" && &raw[8..12] == b"WEBP" {
        return Some((FaviconKind::Webp, raw.to_vec(), is_webp_opaque(raw)));
    }
    if raw.starts_with(b"GIF87a") || raw.starts_with(b"GIF89a") {
        return Some((FaviconKind::Gif, raw.to_vec(), false));
    }
    if raw.len() >= 6 && raw.starts_with(&[0, 0, 1, 0]) {
        if let Some(png) = extract_png_from_ico(raw) {
            return Some((FaviconKind::Png, png.to_vec(), is_png_opaque(png)));
        }
        let count = u16::from_le_bytes([raw[4], raw[5]]) as usize;
        if count > 0 && raw.len() >= 6 + count * 16 {
            return Some((FaviconKind::Ico, raw.to_vec(), false));
        }
    }
    if is_svg(raw) {
        let text = std::str::from_utf8(raw).ok()?;
        return Some((FaviconKind::Svg, raw.to_vec(), is_svg_opaque_tile(text)));
    }
    None
}

fn is_png(bytes: &[u8]) -> bool {
    bytes.len() >= 33 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") && &bytes[12..16] == b"IHDR"
}

fn is_png_opaque(bytes: &[u8]) -> bool {
    if !is_png(bytes) {
        return false;
    }
    let color_type = bytes[25];
    if color_type != 0 && color_type != 2 {
        return false;
    }
    let mut pos = 8usize;
    while pos + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as usize;
        let kind = &bytes[pos + 4..pos + 8];
        if kind == b"tRNS" {
            return false;
        }
        if kind == b"IEND" {
            break;
        }
        let Some(next) = pos.checked_add(12).and_then(|p| p.checked_add(len)) else {
            break;
        };
        pos = next;
    }
    true
}

fn is_webp_opaque(bytes: &[u8]) -> bool {
    if bytes.len() < 21 {
        return false;
    }
    match &bytes[12..16] {
        b"VP8 " => true,
        b"VP8X" => (bytes[20] & 0x10) == 0,
        _ => false,
    }
}

fn extract_png_from_ico(bytes: &[u8]) -> Option<&[u8]> {
    let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
    if count == 0 || bytes.len() < 6 + count * 16 {
        return None;
    }
    let mut best: Option<(u32, &[u8])> = None;
    for idx in 0..count {
        let base = 6 + idx * 16;
        let w = if bytes[base] == 0 { 256 } else { u32::from(bytes[base]) };
        let h = if bytes[base + 1] == 0 {
            256
        } else {
            u32::from(bytes[base + 1])
        };
        let size = u32::from_le_bytes([bytes[base + 8], bytes[base + 9], bytes[base + 10], bytes[base + 11]]) as usize;
        let offset =
            u32::from_le_bytes([bytes[base + 12], bytes[base + 13], bytes[base + 14], bytes[base + 15]]) as usize;
        let Some(slice) = offset.checked_add(size).and_then(|end| bytes.get(offset..end)) else {
            continue;
        };
        if is_png(slice) {
            let area = w * h;
            if best.is_none_or(|(best_area, _)| area > best_area) {
                best = Some((area, slice));
            }
        }
    }
    best.map(|(_, slice)| slice)
}

fn is_svg(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    let head = trimmed
        .get(..trimmed.len().min(512))
        .unwrap_or(trimmed)
        .to_ascii_lowercase();
    if head.contains("<!doctype html") || head.contains("<html") {
        return false;
    }
    head.starts_with("<svg") || (head.starts_with("<?xml") && head.contains("<svg"))
}

/// Heuristic: an SVG favicon whose opening child is a full-canvas filled `<rect>` (such as Linear's black square)
/// fills the rounded tile edge-to-edge without needing a white backdrop.
fn is_svg_opaque_tile(svg: &str) -> bool {
    let lower = svg.to_ascii_lowercase();
    let Some(svg_start) = lower.find("<svg") else {
        return false;
    };
    let Some(svg_gt) = lower[svg_start..].find('>') else {
        return false;
    };
    let root_tag = &lower[svg_start..svg_start + svg_gt];
    let after = lower[svg_start + svg_gt + 1..].trim_start();
    let Some(rect_end) = after.strip_prefix("<rect").and_then(|rest| rest.find('>')) else {
        return false;
    };
    let rect_tag = &after[..rect_end];
    if rect_tag.contains("fill=\"none\"") || rect_tag.contains("fill='none'") || rect_tag.contains("fill-opacity") {
        return false;
    }
    if rect_tag.contains("width=\"100%\"") && rect_tag.contains("height=\"100%\"") {
        return true;
    }
    let Some((vw, vh)) = parse_svg_viewbox_size(root_tag) else {
        return false;
    };
    let rw = attr_value(rect_tag, "width").and_then(|v| v.trim_end_matches("px").parse::<f32>().ok());
    let rh = attr_value(rect_tag, "height").and_then(|v| v.trim_end_matches("px").parse::<f32>().ok());
    matches!((rw, rh), (Some(w), Some(h)) if (w - vw).abs() < 0.5 && (h - vh).abs() < 0.5)
}

fn parse_svg_viewbox_size(tag: &str) -> Option<(f32, f32)> {
    let vb = attr_value(tag, "viewbox")?;
    let nums: Vec<f32> = vb
        .split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f32>().ok())
        .collect();
    (nums.len() == 4 && nums[2] > 0.0 && nums[3] > 0.0).then_some((nums[2], nums[3]))
}

pub(crate) fn extract_icon_hrefs(html: &str, origin: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let limit = lower.find("</head>").unwrap_or(html.len());
    let slice = &html[..limit];
    let slice_lower = &lower[..limit];
    let mut ranked: Vec<(i32, usize, String)> = Vec::new();
    let mut pos = 0usize;
    let mut order = 0usize;
    while let Some(rel_at) = slice_lower[pos..].find("<link") {
        let start = pos + rel_at;
        let after_name = start + 5;
        let Some(end_rel) = slice[after_name..].find('>') else {
            break;
        };
        pos = after_name + end_rel + 1;
        if !slice_lower
            .as_bytes()
            .get(after_name)
            .is_some_and(|b| b.is_ascii_whitespace())
        {
            continue;
        }
        let attrs = &slice[after_name..after_name + end_rel];
        let Some(rel) = attr_value(attrs, "rel") else {
            continue;
        };
        let rel_lower = rel.to_ascii_lowercase();
        let tokens: Vec<&str> = rel_lower.split_ascii_whitespace().collect();
        let is_icon = tokens.contains(&"icon");
        let is_touch = tokens.contains(&"apple-touch-icon");
        if (!is_icon && !is_touch) || tokens.contains(&"mask-icon") {
            continue;
        }
        let Some(raw_href) = attr_value(attrs, "href") else {
            continue;
        };
        let href = raw_href.trim().replace("&amp;", "&");
        if href.is_empty() {
            continue;
        }
        let Some(resolved) = resolve_href(&href, origin) else {
            continue;
        };
        let kind = attr_value(attrs, "type").unwrap_or_default().to_ascii_lowercase();
        let is_svg_hint = kind.contains("svg")
            || resolved
                .split(['?', '#'])
                .next()
                .is_some_and(|p| p.to_ascii_lowercase().ends_with(".svg"));
        let mut score = if is_svg_hint {
            30
        } else if is_icon {
            20
        } else {
            10
        };
        if let Some(sizes) = attr_value(attrs, "sizes")
            && (sizes.contains("32x32") || sizes.contains("48x48") || sizes.contains("64x64") || sizes.contains("any"))
        {
            score += 2;
        }
        ranked.push((score, order, resolved));
        order += 1;
    }
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let mut out = Vec::new();
    for (_, _, href) in ranked {
        if !out.contains(&href) {
            out.push(href);
        }
    }
    out
}

fn resolve_href(href: &str, origin: &str) -> Option<String> {
    if href.starts_with("data:") || href.starts_with("https://") || href.starts_with("http://") {
        return Some(href.to_owned());
    }
    if href.starts_with("//") {
        let scheme = origin.split_once("://")?.0;
        return Some(format!("{scheme}:{href}"));
    }
    let base = origin.trim_end_matches('/');
    if href.starts_with('/') {
        Some(format!("{base}{href}"))
    } else if !href.contains(':') {
        Some(format!("{base}/{href}"))
    } else {
        None
    }
}

fn attr_value<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let bytes = attrs.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    while i < len {
        while i < len && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        let key_start = i;
        while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' && bytes[i] != b'>' {
            i += 1;
        }
        let key = &attrs[key_start..i];
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= len || bytes[i] != b'=' {
            continue;
        }
        i += 1;
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= len {
            break;
        }
        let value = if bytes[i] == b'"' || bytes[i] == b'\'' {
            let quote = bytes[i];
            i += 1;
            let val_start = i;
            while i < len && bytes[i] != quote {
                i += 1;
            }
            let val = &attrs[val_start..i];
            if i < len {
                i += 1;
            }
            val
        } else {
            let val_start = i;
            while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                i += 1;
            }
            &attrs[val_start..i]
        };
        if key.eq_ignore_ascii_case(name) {
            return Some(value);
        }
    }
    None
}

fn decode_data_uri(uri: &str) -> Option<Vec<u8>> {
    let rest = uri.strip_prefix("data:")?;
    let (meta, payload) = rest.split_once(',')?;
    if meta.to_ascii_lowercase().ends_with(";base64") {
        let cleaned: String = payload.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        base64::engine::general_purpose::STANDARD.decode(cleaned).ok()
    } else {
        Some(percent_decode(payload))
    }
}

fn percent_decode(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_and_ranks_html_icon_links() {
        let html = r##"
            <html><head>
              <link rel="apple-touch-icon" href="/apple.png">
              <link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">
              <link rel="icon" type="image/svg+xml" href="/mark.svg">
              <link rel="mask-icon" href="/mask.svg" color="#000">
            </head><body><link rel="icon" href="/ignored.svg"></body></html>
        "##;
        let hrefs = extract_icon_hrefs(html, "https://linear.app");
        assert_eq!(
            hrefs,
            vec![
                "https://linear.app/mark.svg",
                "https://linear.app/icon-32.png",
                "https://linear.app/apple.png",
            ]
        );
    }

    #[test]
    fn decodes_data_uri_and_detects_opaque_svg_tile() {
        let linear = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#000"/><path d="M2 2h12v12H2z" fill="#fff"/></svg>"##;
        let github = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 0a16 16 0 1 0 0 32z" fill="#24292e"/></svg>"##;
        let icon_linear = parse_favicon(linear).expect("linear svg");
        assert_eq!(icon_linear.kind, FaviconKind::Svg);
        assert!(icon_linear.opaque);
        let icon_github = parse_favicon(github).expect("github svg");
        assert_eq!(icon_github.kind, FaviconKind::Svg);
        assert!(!icon_github.opaque);
        assert!(parse_favicon(b"<!doctype html><html><body>404</body></html>").is_none());

        let data_uri = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2016%2016%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%226%22/%3E%3C/svg%3E";
        let decoded = decode_data_uri(data_uri).expect("decode data uri");
        assert!(parse_favicon(&decoded).is_some());
    }

    #[test]
    fn reads_and_writes_disk_cache() {
        let dir = std::env::temp_dir().join(format!("vibest-favicons-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#000"/></svg>"##;
        write_disk_cache(&dir, "https://example.com", FaviconKind::Svg, svg).expect("write cache");
        let cached = read_disk_cache(&dir, "https://example.com").expect("read cache");
        assert_eq!(cached.kind, FaviconKind::Svg);
        assert_eq!(cached.bytes.as_ref(), svg);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
