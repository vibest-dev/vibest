//! What Markdown documents, notes and replies name on disk: pictures (including inside tables), inline-code file paths,
//! and headings that `#anchor` links jump to.

mod links;
mod scan;

use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::path::{Component, Path, PathBuf};

use crate::file_links::{decoded, meanings};
use crate::identity::ProjectKey;
use crate::panel_tabs::FileProject;

pub use links::{favicon_host, find_text_paths, scan_favicon_hosts, scan_text_paths};
use scan::{LineInfo, classify_lines, is_block_interrupt, is_setext_underline, parse_atx_heading, strip_inline_marks};
pub use scan::{scan_code_paths, scan_images};

/// Where a Markdown text's relative paths, pictures and links resolve.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Scope {
    /// The hc machine; None for this computer.
    pub on: Option<String>,
    /// The folder relative paths start from (the open document's folder, or the session's / project's).
    pub base: Option<String>,
    /// Allowed root folders for pictures and fallback roots for relative links.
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

impl Hash for Scope {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.on.hash(state);
        self.base.hash(state);
        self.roots.hash(state);
        self.project.as_ref().map(|p| (&p.directory, &p.label)).hash(state);
        self.project_key.hash(state);
        self.open_file.hash(state);
        self.vibest_project.hash(state);
        self.prefer_project_base.hash(state);
        self.prefer_pull.hash(state);
    }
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
    pub alt: String,
    pub src: String,
    /// Inside a GFM table row, where Rune keeps images inline instead of lifting them to blocks.
    pub in_table: bool,
    /// Inside a link `[...](...)`, where rewriting to `[alt](src)` would nest links.
    pub in_link: bool,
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

/// Resolves a local picture `address` against `base` and `roots`, returning candidate paths inside `roots` in order.
/// Web addresses and paths escaping all `roots` yield an empty list.
pub fn resolve_in(base: Option<&str>, roots: &[&str], address: &str) -> Vec<String> {
    let address = address.trim();
    if address.is_empty() || is_external_url(address) || roots.is_empty() {
        return vec![];
    }
    let raw = strip_file_scheme(address);
    let path = decoded(raw);
    if path.is_empty() {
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

/// Resolves a backtick file-path candidate against `base` and `roots`, stripping line suffixes (`:12`, `#L5-L12`).
pub fn resolve_code_path(base: Option<&str>, roots: &[&str], code: &str) -> Vec<String> {
    let code = code.trim();
    if code.is_empty() || is_external_url(code) {
        return vec![];
    }
    let mut out = Vec::new();
    // Try the path without line numbers first, then verbatim in case a filename ends in `:12`.
    let mut candidates = meanings(code);
    candidates.reverse();
    for meaning in candidates {
        let raw = meaning.path;
        if raw.is_empty() {
            continue;
        }
        if raw.starts_with("~/") || raw == "~" {
            push_unique(&mut out, raw);
            continue;
        }
        if Path::new(&raw).is_absolute() {
            let norm = normalize_path(Path::new(&raw));
            push_unique(&mut out, norm.to_string_lossy().into_owned());
            continue;
        }
        for dir in base.into_iter().chain(roots.iter().copied()) {
            if dir.is_empty() {
                continue;
            }
            let norm = normalize_path(&Path::new(dir).join(&raw));
            push_unique(&mut out, norm.to_string_lossy().into_owned());
        }
    }
    out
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

/// A GitHub-style heading anchor slug: lowercase, spaces to `-`, punctuation dropped.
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

/// Top-level headings as `(line_start_byte_offset, disambiguated_slug)` pairs for `Markdown::block_keys`.
pub fn heading_anchors(words: &str) -> Vec<(usize, String)> {
    let lines = classify_lines(words);
    let mut slugger = Slugger::default();
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = &lines[i];
        if line.is_code || line.in_table || line.quote_depth > 0 || line.in_list {
            i += 1;
            continue;
        }
        let body = &words[line.start..line.content_end];
        if let Some(raw) = parse_atx_heading(body) {
            let slug = slugger.next(&strip_inline_marks(raw));
            if !slug.is_empty() {
                out.push((line.start, slug));
            }
            i += 1;
            continue;
        }
        if let Some((next_i, text)) = setext_heading(words, &lines, i) {
            let slug = slugger.next(&strip_inline_marks(&text));
            if !slug.is_empty() {
                out.push((line.start, slug));
            }
            i = next_i;
            continue;
        }
        i += 1;
    }
    out
}

fn setext_heading(words: &str, lines: &[LineInfo], start: usize) -> Option<(usize, String)> {
    let body = &words[lines[start].start..lines[start].content_end];
    if body.trim().is_empty() || is_block_interrupt(body) {
        return None;
    }
    for (j, next) in lines.iter().enumerate().skip(start + 1) {
        if next.is_code || next.in_table || next.quote_depth > 0 || next.in_list {
            return None;
        }
        let next_body = &words[next.start..next.content_end];
        if is_setext_underline(next_body) {
            let mut text = String::new();
            for para in &lines[start..j] {
                if !text.is_empty() {
                    text.push(' ');
                }
                text.push_str(words[para.start..para.content_end].trim());
            }
            return Some((j + 1, text));
        }
        if next_body.trim().is_empty() || is_block_interrupt(next_body) {
            return None;
        }
    }
    None
}

/// From OpenCode, packages/desktop/features/files/src/code_paths/syntax.rs: whether inline code reads as a file path.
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

const COMMON_BARE_EXTENSIONS: &[&str] = &[
    "7z",
    "adoc",
    "astro",
    "avif",
    "awk",
    "bash",
    "bat",
    "bmp",
    "bz2",
    "c",
    "cc",
    "cer",
    "cfg",
    "cjs",
    "clj",
    "cljs",
    "cmake",
    "cmd",
    "conf",
    "cpp",
    "crt",
    "cs",
    "csproj",
    "css",
    "csv",
    "cts",
    "cxx",
    "d",
    "dart",
    "db",
    "diff",
    "dockerfile",
    "editorconfig",
    "eot",
    "erb",
    "erl",
    "eslintrc",
    "ex",
    "exs",
    "fish",
    "flac",
    "fs",
    "fsproj",
    "fsx",
    "gif",
    "gitignore",
    "glsl",
    "go",
    "gql",
    "gradle",
    "graphql",
    "gz",
    "h",
    "hcl",
    "hh",
    "hlsl",
    "hpp",
    "hs",
    "htm",
    "html",
    "ico",
    "ini",
    "java",
    "jpeg",
    "jpg",
    "js",
    "json",
    "json5",
    "jsonc",
    "jsonl",
    "jsx",
    "kt",
    "kts",
    "less",
    "lock",
    "lockb",
    "lua",
    "m4a",
    "markdown",
    "md",
    "mdx",
    "metal",
    "mjs",
    "mk",
    "mkv",
    "ml",
    "mli",
    "mod",
    "mov",
    "mp3",
    "mp4",
    "mts",
    "ndjson",
    "nim",
    "nix",
    "npmrc",
    "nvmrc",
    "ogg",
    "otf",
    "p12",
    "patch",
    "pdf",
    "pem",
    "pfx",
    "php",
    "pl",
    "plist",
    "pm",
    "png",
    "prettierrc",
    "prisma",
    "proto",
    "ps1",
    "psm1",
    "pub",
    "py",
    "pyi",
    "r",
    "rb",
    "rs",
    "rst",
    "sass",
    "scala",
    "scss",
    "sed",
    "sh",
    "sln",
    "sol",
    "sql",
    "sqlite",
    "sqlite3",
    "sum",
    "svelte",
    "svg",
    "swift",
    "tar",
    "tex",
    "tf",
    "tfvars",
    "tgz",
    "tiff",
    "toml",
    "ts",
    "tsv",
    "tsx",
    "ttf",
    "txt",
    "v",
    "vbproj",
    "vue",
    "wasm",
    "wat",
    "wav",
    "webm",
    "webp",
    "wgsl",
    "woff",
    "woff2",
    "xml",
    "xz",
    "yaml",
    "yml",
    "zig",
    "zip",
    "zsh",
    "zst",
];

fn bare_file_name(path: &str) -> bool {
    if path.contains("..") {
        return false;
    }
    if let Some(rest) = path.strip_prefix('.') {
        return rest.chars().any(|c| c.is_ascii_alphabetic());
    }
    let Some((stem, ext)) = path.rsplit_once('.') else {
        return false;
    };
    !stem.is_empty() && is_common_extension(ext)
}

fn is_common_extension(ext: &str) -> bool {
    let mut lower = [0u8; 16];
    if ext.is_empty() || ext.len() > lower.len() {
        return false;
    }
    for (dst, src) in lower.iter_mut().zip(ext.bytes()) {
        *dst = src.to_ascii_lowercase();
    }
    COMMON_BARE_EXTENSIONS
        .binary_search_by(|candidate| candidate.as_bytes().cmp(&lower[..ext.len()]))
        .is_ok()
}

fn strip_file_scheme(address: &str) -> &str {
    let Some(rest) = address
        .get(..5)
        .filter(|s| s.eq_ignore_ascii_case("file:"))
        .map(|_| &address[5..])
    else {
        return address;
    };
    match rest.strip_prefix("//") {
        Some(rest) => rest.strip_prefix("localhost").unwrap_or(rest),
        None => rest,
    }
}

fn normalize_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            part => out.push(part),
        }
    }
    out
}

fn is_inside_root(file: &Path, root: &str) -> bool {
    if root.is_empty() {
        return false;
    }
    let root = normalize_path(Path::new(root));
    file.starts_with(&root) && file != root
}

fn is_inside_any(file: &Path, roots: &[&str]) -> bool {
    roots.iter().any(|root| is_inside_root(file, root))
}

fn push_unique(out: &mut Vec<String>, item: String) {
    if !out.contains(&item) {
        out.push(item);
    }
}

#[derive(Default)]
struct Slugger {
    used: HashSet<String>,
    counts: HashMap<String, usize>,
}

impl Slugger {
    fn next(&mut self, raw: &str) -> String {
        let base = heading_slug(raw);
        if base.is_empty() {
            return base;
        }
        let count = self.counts.entry(base.clone()).or_insert(0);
        let mut candidate = if *count == 0 {
            base.clone()
        } else {
            format!("{base}-{count}")
        };
        *count += 1;
        while !self.used.insert(candidate.clone()) {
            candidate = format!("{base}-{}", *count);
            *count += 1;
        }
        candidate
    }
}
