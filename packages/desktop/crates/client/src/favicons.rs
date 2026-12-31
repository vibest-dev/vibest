//! Direct per-origin site favicon loader, off-thread RGBA decoder, and extensionless disk cache, plus the shared
//! lazy job/result cache used by site favicons and GitHub link metadata.

use std::borrow::Borrow;
use std::collections::HashMap;
use std::hash::Hash;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use base64::Engine as _;
use rune::{ImageLimits, SvgRasterOptions, raster_rgba_contain, svg_rgba_with_options};
use vibest_kernel::Slot;
use vibest_state::file_links::percent_decode_bytes;
use vibest_state::github_links::FaviconImage;
use vibest_state::markdown_files::html_icon_href;

use crate::exec::{Command, Exec};
use crate::work::{Job, Work};

const CAP: usize = 256;
const MAX_ICON_BYTES: usize = 262_144;
const ICON_PX: u32 = 64;
const FETCH_SITE: &str = r#"curl -fsSL --max-time 5 -A Vibest -- "$1" 2>/dev/null | head -c 65536"#;
const FETCH_ICON: &str = r#"curl -fsSL --max-time 5 --max-filesize 262144 -A Vibest -- "$1""#;

static NEXT_FAVICON_ID: AtomicU64 = AtomicU64::new(1);

/// Shared loading/finished/miss state for lazy visibility-gated link caches.
pub(crate) enum CacheEntry<V> {
    Loading(Job<Option<V>>),
    Ready(V),
    Missing,
}

/// Bounded in-memory cache of one-shot background lookups shared by favicons and GitHub link metadata.
pub(crate) struct LazyCache<K, V> {
    entries: HashMap<K, CacheEntry<V>>,
}

impl<K: Eq + Hash, V> Default for LazyCache<K, V> {
    fn default() -> Self {
        Self {
            entries: HashMap::new(),
        }
    }
}

impl<K: Eq + Hash, V> LazyCache<K, V> {
    pub(crate) fn has_news(&self) -> bool {
        self.entries
            .values()
            .any(|entry| matches!(entry, CacheEntry::Loading(job) if job.is_ready()))
    }

    pub(crate) fn ready(&self) -> bool {
        !self
            .entries
            .values()
            .any(|entry| matches!(entry, CacheEntry::Loading(_)))
    }

    pub(crate) fn poll(&mut self) -> bool {
        let mut changed = false;
        for entry in self.entries.values_mut() {
            if let CacheEntry::Loading(job) = entry
                && let Some(found) = job.take()
            {
                *entry = match found {
                    Some(value) => CacheEntry::Ready(value),
                    None => CacheEntry::Missing,
                };
                changed = true;
            }
        }
        changed
    }

    pub(crate) fn get<Q: ?Sized + Eq + Hash>(&self, key: &Q) -> Option<&V>
    where
        K: Borrow<Q>,
    {
        match self.entries.get(key) {
            Some(CacheEntry::Ready(value)) => Some(value),
            _ => None,
        }
    }

    pub(crate) fn state<Q: ?Sized + Eq + Hash>(&self, key: &Q) -> Option<&CacheEntry<V>>
    where
        K: Borrow<Q>,
    {
        self.entries.get(key)
    }

    pub(crate) fn is_known<Q: ?Sized + Eq + Hash>(&self, key: &Q) -> bool
    where
        K: Borrow<Q>,
    {
        self.entries.contains_key(key)
    }

    pub(crate) fn start(&mut self, key: K, job: impl FnOnce() -> Job<Option<V>>) -> bool {
        if self.entries.contains_key(&key) {
            return false;
        }
        if self.entries.len() >= CAP {
            self.entries.retain(|_, entry| matches!(entry, CacheEntry::Loading(_)));
        }
        self.entries.insert(key, CacheEntry::Loading(job()));
        true
    }
}

/// Shared site favicon cache across all Markdown surfaces and link stills.
pub static FAVICONS: Slot<Favicons> = Slot::new();

#[derive(Default)]
pub struct Favicons {
    cache_dir: Option<PathBuf>,
    cache: LazyCache<String, FaviconImage>,
}

impl Favicons {
    /// Sets the on-disk favicon cache folder (enabled only in live mode; plays keep it `None`).
    pub fn set_cache_dir(&mut self, dir: PathBuf) {
        self.cache_dir = Some(dir);
    }

    pub fn has_news(&self) -> bool {
        self.cache.has_news()
    }

    pub fn ready(&self) -> bool {
        self.cache.ready()
    }

    pub fn poll(&mut self) -> bool {
        self.cache.poll()
    }

    /// Returns a loaded favicon for canonical `origin` (`https://host`), or `None` while loading or missing.
    pub fn lookup(&self, origin: &str) -> Option<FaviconImage> {
        self.cache.get(origin).cloned()
    }

    /// True once `origin` has already been requested (loading, ready, or confirmed missing).
    pub fn is_known(&self, origin: &str) -> bool {
        self.cache.is_known(origin)
    }

    /// Starts one direct fetch for canonical `origin` if not yet cached or in flight. Returns true if a job started.
    pub fn request(&mut self, exec: &Exec, work: &Work, origin: &str) -> bool {
        let exec = exec.clone();
        let origin_owned = origin.to_owned();
        let cache_dir = self.cache_dir.clone();
        self.cache.start(origin_owned.clone(), move || {
            work.start(fetch_origin(exec, origin_owned, cache_dir))
        })
    }
}

async fn fetch_origin(exec: Exec, origin: String, cache_dir: Option<PathBuf>) -> Option<FaviconImage> {
    if let Some(dir) = cache_dir.clone() {
        let key = origin.clone();
        if let Ok(Some(cached)) = tokio::task::spawn_blocking(move || read_disk_cache(&dir, &key)).await {
            return Some(cached);
        }
    }
    let home = Command::new(None, None, &["sh", "-c", FETCH_SITE, "favicon", &origin]);
    let mut declared = None;
    if let Ok(output) = exec.run(home).await
        && output.ok()
        && !output.stdout.is_empty()
    {
        if let Some(icon) = decode_and_save(output.stdout.clone(), cache_dir.clone(), origin.clone()).await {
            return Some(icon);
        }
        let html = String::from_utf8_lossy(&output.stdout);
        if let Some(href) = html_icon_href(&html, &origin) {
            if href.starts_with("data:") {
                if let Some(bytes) = decode_data_uri(&href)
                    && let Some(icon) = decode_and_save(bytes, cache_dir.clone(), origin.clone()).await
                {
                    return Some(icon);
                }
            } else {
                declared = Some(href);
            }
        }
    }
    let fallback = format!("{}/favicon.ico", origin.trim_end_matches('/'));
    let urls = [
        declared.as_deref(),
        (declared.as_deref() != Some(fallback.as_str())).then_some(fallback.as_str()),
    ];
    for url in urls.into_iter().flatten() {
        let cmd = Command::new(None, None, &["sh", "-c", FETCH_ICON, "favicon-icon", url]);
        if let Ok(output) = exec.run(cmd).await
            && output.ok()
            && !output.truncated
            && let Some(icon) = decode_and_save(output.stdout, cache_dir.clone(), origin.clone()).await
        {
            return Some(icon);
        }
    }
    None
}

async fn decode_and_save(raw: Vec<u8>, cache_dir: Option<PathBuf>, origin: String) -> Option<FaviconImage> {
    tokio::task::spawn_blocking(move || {
        let icon = decode_favicon(&raw)?;
        if let Some(dir) = cache_dir {
            write_disk_cache(&dir, &origin, &raw).ok();
        }
        Some(icon)
    })
    .await
    .ok()
    .flatten()
}

fn read_disk_cache(dir: &Path, origin: &str) -> Option<FaviconImage> {
    let bytes = std::fs::read(cache_path(dir, origin)).ok()?;
    decode_favicon(&bytes)
}

fn write_disk_cache(dir: &Path, origin: &str, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let path = cache_path(dir, origin);
    let tmp = path.with_extension("new");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(tmp, path)
}

fn cache_path(dir: &Path, origin: &str) -> PathBuf {
    dir.join(format!("{:016x}", fnv1a_64(origin.as_bytes())))
}

/// Decodes a bounded raster (including ICO) or SVG favicon into RGBA pixels and inspects actual pixel alpha.
fn decode_favicon(raw: &[u8]) -> Option<FaviconImage> {
    if raw.is_empty() || raw.len() > MAX_ICON_BYTES {
        return None;
    }
    let limits = ImageLimits::new()
        .with_max_side(2048)
        .with_max_pixels(2048 * 2048)
        .with_max_alloc(16 * 1024 * 1024)
        .with_max_encoded_bytes(MAX_ICON_BYTES as u64);
    let (width, height, rgba) = raster_rgba_contain(raw, ICON_PX, ICON_PX, limits)
        .or_else(|_| svg_rgba_with_options(raw, &SvgRasterOptions::new(ICON_PX).limits(limits)))
        .ok()?;
    if width == 0 || height == 0 || !rgba.as_chunks::<4>().0.iter().any(|px| px[3] > 0) {
        return None;
    }
    let opaque = width == height && rgba.as_chunks::<4>().0.iter().all(|px| px[3] >= 250);
    Some(FaviconImage {
        id: NEXT_FAVICON_ID.fetch_add(1, Ordering::Relaxed),
        width,
        height,
        rgba: Arc::from(rgba),
        opaque,
    })
}

fn decode_data_uri(uri: &str) -> Option<Vec<u8>> {
    let (meta, payload) = uri.strip_prefix("data:")?.split_once(',')?;
    if meta.to_ascii_lowercase().ends_with(";base64") {
        let cleaned: String = payload.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        base64::engine::general_purpose::STANDARD.decode(cleaned).ok()
    } else {
        Some(percent_decode_bytes(payload))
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
    fn picks_declared_icon_from_head_and_ignores_mask_and_body() {
        let html = r##"
            <html><head>
              <link rel="mask-icon" href="/mask.svg" color="#000">
              <link rel="apple-touch-icon" href="/apple.png">
              <link rel="icon" type="image/svg+xml" href="/mark.svg?v=1&amp;a=2">
            </head><body><link rel="icon" href="/ignored.svg"></body></html>
        "##;
        assert_eq!(
            html_icon_href(html, "https://linear.app").as_deref(),
            Some("https://linear.app/mark.svg?v=1&a=2")
        );
        let touch_only = r#"<head><link rel="apple-touch-icon" href="//cdn.example/touch.png"></head>"#;
        assert_eq!(
            html_icon_href(touch_only, "https://example.com").as_deref(),
            Some("https://cdn.example/touch.png")
        );
    }

    #[test]
    fn decodes_svg_and_data_uri_and_inspects_actual_alpha() {
        let linear = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#000"/><path d="M2 2h12v12H2z" fill="#fff"/></svg>"##;
        let github = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#24292e"/></svg>"##;
        assert!(decode_favicon(linear).expect("linear svg").opaque);
        assert!(!decode_favicon(github).expect("github svg").opaque);
        assert!(decode_favicon(b"<!doctype html><html><body>404</body></html>").is_none());

        let data_uri = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2016%2016%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%226%22/%3E%3C/svg%3E";
        let decoded = decode_data_uri(data_uri).expect("decode data uri");
        assert!(decode_favicon(&decoded).is_some());
    }

    #[test]
    fn reads_and_writes_extensionless_disk_cache() {
        let dir = std::env::temp_dir().join(format!("vibest-favicons-test-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#000"/></svg>"##;
        write_disk_cache(&dir, "https://example.com", svg).expect("write cache");
        let cached = read_disk_cache(&dir, "https://example.com").expect("read cache");
        assert_eq!((cached.width, cached.height), (ICON_PX, ICON_PX));
        assert!(!cached.opaque);
        std::fs::remove_dir_all(&dir).ok();
    }
}
