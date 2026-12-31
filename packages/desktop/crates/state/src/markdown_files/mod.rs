//! What Markdown documents, notes and replies name on disk: pictures (including inside tables), file paths (in backticks
//! and plain text), and headings that `#anchor` links jump to.

mod html;
mod parse;
mod table;

use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use crate::attention_links::{same_site_url, web_origin};
use crate::file_links::{decoded, meanings};
use crate::identity::ProjectKey;
use crate::panel_tabs::FileProject;

pub use html::{HtmlEdit, format_destination, format_markdown_link};
pub use parse::{DocumentIndex, LinkRef, closed_fences, find_text_paths, index};

/// Confirmed state of a written local file link on disk.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum LinkFileState {
    #[default]
    Unknown,
    File,
    Folder,
    Missing,
}

/// Which machine a Markdown scope resolves files on.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum Machine {
    /// This computer.
    Local,
    /// A reachable remote hc machine by name.
    Remote(String),
    /// The target machine cannot be reached (or is unknown); refuse all file probes and reads.
    #[default]
    Unavailable,
}

impl Machine {
    /// Maps a reachable hc machine label (`None` for local, `Some(name)` for remote) to [`Machine`].
    pub fn from_hc(on: Option<String>) -> Self {
        match on {
            Some(name) => Self::Remote(name),
            None => Self::Local,
        }
    }

    /// Owned `Option<String>` for `PanelFile.on` or `Command.on`, or `None` when unavailable.
    pub fn panel_on(&self) -> Option<Option<String>> {
        match self {
            Self::Local => Some(None),
            Self::Remote(name) => Some(Some(name.clone())),
            Self::Unavailable => None,
        }
    }
}

/// Result of looking up a local picture named in Markdown.
#[derive(Clone, Debug)]
pub enum ImageFile {
    /// A file read or project-folder lookup is still in flight.
    Loading,
    /// Target points outside allowed roots (rendered as a link instead of a picture).
    Outside,
    /// Not found on disk, unreachable, or not an image.
    Missing,
    /// Image bytes and verified confined disk path, with a monotonic cache id for UI decode caching.
    Ready { id: u64, path: String, bytes: Arc<[u8]> },
}

/// Where a Markdown text's relative paths, pictures and links resolve.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct Scope {
    /// Target machine; defaults to [`Machine::Unavailable`] so unreachable remotes never fall back locally.
    pub machine: Machine,
    /// The folder relative paths start from (the open document's folder, or the session's / project's).
    pub base: Option<String>,
    /// Allowed root folders for pictures, path checks, and clicked links.
    pub roots: Vec<String>,
    /// Attached to opened files that lie inside this Vibest project folder.
    pub project: Option<FileProject>,
    /// The project to open before showing a file when no project is currently on screen.
    pub project_key: Option<ProjectKey>,
    /// The open document's own path, so `README.md#heading` jumps in place.
    pub open_file: Option<String>,
    /// `(environment_id, project_id, label)` so the Vibest project folder can be read when needed.
    pub vibest_project: Option<(String, String, String)>,
    /// Prefer the Vibest project folder as `base` ahead of workspace roots (for `notes.md`).
    pub prefer_project_base: bool,
    /// Prefer opening GitHub pull-request links in the panel before the browser.
    pub prefer_pull: bool,
}

impl Scope {
    /// Candidate roots as string slices.
    pub fn root_refs(&self) -> Vec<&str> {
        self.roots.iter().map(String::as_str).collect()
    }

    /// Whether `path` sits inside the attached Vibest project folder.
    pub fn file_project_for(&self, path: &str) -> Option<FileProject> {
        let project = self.project.as_ref()?;
        is_inside_root(Path::new(path), &project.directory).then(|| project.clone())
    }
}

/// An image written in Markdown outside code blocks and inline code spans.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageRef {
    /// Full UTF-8 byte range of `![alt](...)` or `![alt][ref]` in the source.
    pub range: Range<usize>,
    /// Raw UTF-8 byte range of the alt text inside `![...]` (empty when alt is empty).
    pub alt_range: Range<usize>,
    pub alt: String,
    pub src: String,
    /// Inside a GFM table row, where Rune keeps images inline instead of lifting them to blocks.
    pub in_table: bool,
    /// Inside a link `[...](...)`, where rewriting to `[alt](src)` would nest links.
    pub in_link: bool,
    /// In a plain paragraph (outside headings, tables, links, and inline styles), where Rune lifts images to blocks.
    pub is_block: bool,
}

/// Scales `intrinsic` down uniformly to fit within `max_w` and `max_h`, keeping proportions and never upscaling.
pub fn fit_image([iw, ih]: [f32; 2], max_w: f32, max_h: f32) -> [f32; 2] {
    if iw <= 0.0 || ih <= 0.0 || !iw.is_finite() || !ih.is_finite() {
        return [0.0, 0.0];
    }
    let mut scale = 1.0_f32;
    if max_w > 0.0 && max_w.is_finite() && iw * scale > max_w {
        scale = scale.min(max_w / iw);
    }
    if max_h > 0.0 && max_h.is_finite() && ih * scale > max_h {
        scale = scale.min(max_h / ih);
    }
    [iw * scale, ih * scale]
}

/// Whether `href` begins with a URL scheme (`https:`, `mailto:`, `javascript:`) rather than a file path with lines.
pub fn has_url_scheme(href: &str) -> bool {
    let Some((head, rest)) = href.split_once(':') else {
        return false;
    };
    let mut chars = head.chars();
    let named = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c));
    named && head.len() > 1 && !rest.starts_with(|c: char| c.is_ascii_digit())
}

/// Whether `href` is an external URL (`https://`, `mailto:`, `javascript:`, etc.) rather than a local file or anchor.
pub fn is_external_url(href: &str) -> bool {
    let href = href.trim();
    has_url_scheme(href) && !href.get(..5).is_some_and(|s| s.eq_ignore_ascii_case("file:"))
}

/// Shared confinement resolver for all Markdown paths (pictures, backtick/plain paths, and clicked links): resolves
/// `address` against `base` and `roots`, keeping only normalized paths strictly inside `roots`. Rejects external URLs,
/// home/env shortcuts (`~/`, `$HOME/`, `$PWD/`), and escaping paths.
pub fn resolve_in(base: Option<&str>, roots: &[&str], address: &str) -> Vec<String> {
    let address = address.trim();
    if address.is_empty() || is_external_url(address) || roots.is_empty() {
        return vec![];
    }
    let raw = strip_file_scheme(address);
    let path = decoded(raw);
    if path.is_empty()
        || path == "~"
        || path.starts_with("~/")
        || path.starts_with("$HOME/")
        || path.starts_with("$PWD/")
    {
        return vec![];
    }
    let mut out = Vec::new();
    if Path::new(&path).is_absolute() {
        let norm = normalize_path(Path::new(&path));
        if is_inside_any(&norm, roots) {
            push_unique(&mut out, norm.to_string_lossy().into_owned());
        }
        return out;
    }
    for dir in base.into_iter().chain(roots.iter().copied()) {
        if dir.is_empty() {
            continue;
        }
        let norm = normalize_path(&Path::new(dir).join(&path));
        if is_inside_any(&norm, roots) {
            push_unique(&mut out, norm.to_string_lossy().into_owned());
        }
    }
    out
}

/// Strips a non-line `#heading` fragment from a file link so existence checks and opens target the same file path
/// while leaving `#L5` / `#L5-L12` line anchors intact.
pub fn file_link_path(link: &str) -> &str {
    let trimmed = link.trim();
    match trimmed.split_once('#') {
        Some((path, frag)) if !is_line_anchor(frag) => path,
        _ => trimmed,
    }
}

/// Shared Markdown link and file-path resolver: strips optional heading fragments (`#setup`) and line marks
/// (`:12`, `:12:5`, `#L5-L12`), then confines every candidate through [`resolve_in`].
pub fn resolve_file_candidates(
    base: Option<&str>,
    roots: &[&str],
    link: &str,
) -> Vec<(String, Option<RangeInclusive<usize>>)> {
    let link = file_link_path(link);
    if link.is_empty() || is_external_url(link) || roots.is_empty() {
        return vec![];
    }
    let mut candidates = meanings(link);
    // Try line-stripped path first, then verbatim in case a filename literally ends with `:12`.
    candidates.reverse();
    let mut out: Vec<(String, Option<RangeInclusive<usize>>)> = Vec::new();
    for meaning in candidates {
        for resolved in resolve_in(base, roots, &meaning.path) {
            if !out.iter().any(|(existing, _)| existing == &resolved) {
                out.push((resolved, meaning.lines.clone()));
            }
        }
    }
    out
}

/// Confined candidate paths for a backtick or plain-text file path, delegating to [`resolve_file_candidates`].
pub fn resolve_code_path(base: Option<&str>, roots: &[&str], code: &str) -> Vec<String> {
    resolve_file_candidates(base, roots, code)
        .into_iter()
        .map(|(path, _)| path)
        .collect()
}

/// Whether a local file link targets the currently open document with a `#heading` anchor (not `#L5`).
pub fn same_document_heading(scope: &Scope, link: &str) -> Option<String> {
    let link = link.trim();
    if let Some(frag) = link.strip_prefix('#') {
        return (!frag.is_empty() && !is_line_anchor(frag)).then(|| decoded(frag));
    }
    let (path_part, frag) = link.split_once('#')?;
    if path_part.is_empty() || frag.is_empty() || is_line_anchor(frag) || is_external_url(link) {
        return None;
    }
    let open = scope.open_file.as_deref()?;
    let open_norm = normalize_path(Path::new(open));
    let raw = decoded(strip_file_scheme(path_part));
    if Path::new(&raw).is_absolute() {
        return (normalize_path(Path::new(&raw)) == open_norm).then(|| decoded(frag));
    }
    let base = scope.base.as_deref()?;
    let joined = normalize_path(&Path::new(base).join(&raw));
    (joined == open_norm).then(|| decoded(frag))
}

/// Whether `fragment` (after `#`) is a line reference (`L5`, `L5-L12`).
pub fn is_line_anchor(fragment: &str) -> bool {
    fragment
        .strip_prefix('L')
        .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
}

/// A GitHub-style heading anchor slug: lowercase, spaces to `-`, punctuation dropped, underscores kept.
pub fn heading_slug(text: &str) -> String {
    text.trim()
        .chars()
        .filter_map(|c| match c {
            ' ' => Some('-'),
            c if c.is_alphanumeric() || c == '-' || c == '_' => Some(c),
            _ => None,
        })
        .flat_map(char::to_lowercase)
        .collect()
}

/// From OpenCode, packages/desktop/features/files/src/code_paths/syntax.rs: whether a token reads as a file path.
pub fn reads_as_path(text: &str) -> bool {
    const NAMES: &[&str] = &[
        "CHANGELOG",
        "CODEOWNERS",
        "Containerfile",
        "Dockerfile",
        "Gemfile",
        "Justfile",
        "LICENSE",
        "Makefile",
        "Procfile",
        "README",
        "Rakefile",
        "Vagrantfile",
    ];
    if text.is_empty()
        || text.trim() != text
        || text.chars().any(|c| c.is_whitespace() && c != ' ')
        || has_url_scheme(text)
    {
        return false;
    }
    if text.contains(['{', '}', '<', '>', '"', '\'', '`', ';', '=', '|', '&', '*', ',']) || text.contains("::") {
        return false;
    }
    if text.starts_with("\\\\") || text.starts_with("//") {
        return false;
    }
    let has_space = text.contains(' ');
    if has_space
        && (text.starts_with("- ")
            || text.starts_with("$ ")
            || text.contains(['?', '$'])
            || [" /", "/ ", " \\", "\\ ", ": ", " -"].iter().any(|p| text.contains(p)))
    {
        return false;
    }
    let stripped = meanings(text).pop().map_or(text.to_owned(), |m| m.path);
    let path = stripped.as_str();
    if path.contains(['(', ')', '[', ']']) && !path.contains(['/', '\\']) {
        return false;
    }
    if has_space {
        return path.contains(['/', '\\']) && path.contains(|c: char| c.is_ascii_alphabetic());
    }
    NAMES.contains(&path)
        || (path.chars().any(|c| c.is_ascii_alphabetic()) && (path.contains(['/', '\\']) || bare_file_name(path)))
}

const COMMON_BARE_EXTENSIONS: &str = "\
7z adoc astro avif awk bash bat bmp bz2 c cc cer cfg cjs clj cljs cmake cmd conf cpp crt cs csproj css csv cts cxx \
d dart db diff dockerfile editorconfig eot erb erl eslintrc ex exs fish flac fs fsproj fsx gif gitignore glsl go gql \
gradle graphql gz h hcl hh hlsl hpp hs htm html ico ini java jpeg jpg js json jsonc jsonl jsx key kt kts less lock \
log lua m mak markdown md mdx mjs mk mm mov mp3 mp4 mts nim nix ogg otf patch pdf pem php pl png po pot prettierrc \
prisma properties proto ps1 py pyi r rb rkt rs rst sass scala scm scss sh sln sol sql sqlite svelte svg swift tar tex \
tf tfvars tif tiff toml ts tsv tsx ttf txt v vue wasm wav webm webp wgsl woff woff2 xml xz yaml yml zig zip zsh";

fn bare_file_name(path: &str) -> bool {
    if let Some(rest) = path.strip_prefix('.') {
        return !rest.is_empty()
            && !rest.starts_with('.')
            && rest
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    }
    let Some((stem, ext)) = path.rsplit_once('.') else {
        return false;
    };
    if stem.is_empty() || ext.is_empty() || ext.len() > 16 || !ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return false;
    }
    COMMON_BARE_EXTENSIONS
        .split(' ')
        .any(|known| known.eq_ignore_ascii_case(ext))
}

fn strip_file_scheme(address: &str) -> &str {
    if address.get(..5).is_some_and(|head| head.eq_ignore_ascii_case("file:")) {
        let rest = &address[5..];
        if let Some(after) = rest.strip_prefix("//") {
            return &after[after.find('/').unwrap_or(after.len())..];
        }
        return rest;
    }
    address
}

fn normalize_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(out.components().next_back(), Some(Component::RootDir) | None) {
                    out.pop();
                }
            }
            part => out.push(part),
        }
    }
    out
}

fn is_inside_root(candidate: &Path, root: &str) -> bool {
    let root = normalize_path(Path::new(root));
    !root.as_os_str().is_empty() && candidate.starts_with(&root) && candidate != root
}

fn is_inside_any(candidate: &Path, roots: &[&str]) -> bool {
    roots.iter().any(|root| is_inside_root(candidate, root))
}

fn push_unique(out: &mut Vec<String>, value: String) {
    if !out.contains(&value) {
        out.push(value);
    }
}

/// Picks a declared `<link rel="icon">` (falling back to `apple-touch-icon`, never `mask-icon`) inside `<head>`,
/// resolved against `page_url` and restricted to `site_origin` (or `data:` URIs, which make no network request).
pub fn html_icon_href(html: &str, site_origin: &str, page_url: &str) -> Option<String> {
    let (mut fallback, mut pos) = (None, 0usize);
    while let Some(rel) = html[pos..].find('<') {
        pos += rel;
        let slice = &html[pos..];
        match html::scan_raw_tag(slice, false) {
            None => pos += 1,
            Some(html::RawTag::Comment(len)) => pos += len,
            Some(html::RawTag::Element {
                len,
                name,
                closing,
                attrs,
                ..
            }) => {
                pos += len;
                if closing && name.eq_ignore_ascii_case("head") {
                    break;
                }
                if closing || !name.eq_ignore_ascii_case("link") {
                    continue;
                }
                let Some((_, rel_attr)) = html::attr_span(slice, attrs.clone(), "rel") else {
                    continue;
                };
                let has = |want: &str| rel_attr.split_ascii_whitespace().any(|t| t.eq_ignore_ascii_case(want));
                if has("mask-icon") || (!has("icon") && !has("apple-touch-icon")) {
                    continue;
                }
                let Some(resolved) = html::attr_span(slice, attrs, "href").and_then(|(_, href)| {
                    let trimmed = href.trim();
                    if trimmed.get(..5).is_some_and(|s| s.eq_ignore_ascii_case("data:")) {
                        Some(trimmed.to_owned())
                    } else {
                        resolve_same_site_url(site_origin, page_url, trimmed)
                    }
                }) else {
                    continue;
                };
                if has("icon") {
                    return Some(resolved);
                }
                fallback.get_or_insert(resolved);
            }
        }
    }
    fallback
}

/// Resolves `href` (from an HTML `<link>` or HTTP `Location` header) against `base_url` and accepts it only when it
/// stays on `site_origin` (same host or subdomain in either direction).
pub fn resolve_same_site_url(site_origin: &str, base_url: &str, href: &str) -> Option<String> {
    let href = href.trim();
    if href.is_empty() || href.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let resolved = if href.get(..8).is_some_and(|s| s.eq_ignore_ascii_case("https://"))
        || href.get(..7).is_some_and(|s| s.eq_ignore_ascii_case("http://"))
    {
        href.to_owned()
    } else if href.starts_with("//") {
        let scheme = base_url.split_once("://")?.0;
        format!("{scheme}:{href}")
    } else if href.starts_with('/') {
        let base_origin = web_origin(base_url)?;
        format!("{base_origin}{href}")
    } else if href.starts_with('?') {
        let without_qf = base_url.split(['?', '#']).next()?;
        format!("{without_qf}{href}")
    } else if !href.starts_with('#') && !has_url_scheme(href) {
        let base_origin = web_origin(base_url)?;
        let without_qf = base_url.split(['?', '#']).next()?;
        let path = without_qf
            .split_once("://")
            .and_then(|(_, rest)| rest.find('/').map(|idx| &rest[idx..]))
            .unwrap_or("/");
        let dir = match path.rfind('/') {
            Some(slash) => &path[..=slash],
            None => "/",
        };
        format!("{base_origin}{dir}{href}")
    } else {
        return None;
    };
    same_site_url(site_origin, &resolved).then_some(resolved)
}

#[derive(Default)]
pub(super) struct Slugger {
    seen: HashMap<String, usize>,
}

impl Slugger {
    pub(super) fn next(&mut self, text: &str) -> String {
        let base = heading_slug(text);
        if base.is_empty() {
            return base;
        }
        let count = self.seen.entry(base.clone()).or_insert(0);
        let slug = if *count == 0 {
            base
        } else {
            format!("{base}-{}", *count)
        };
        *count += 1;
        slug
    }
}
