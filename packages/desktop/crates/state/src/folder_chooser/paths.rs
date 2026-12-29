//! Path, Git URL, and tree-key helpers for the "Add project" folder chooser.

use std::collections::HashSet;

use crate::panel_tabs::file_name;
use crate::start::short_path;
use crate::worktrees::trimmed;

pub fn normalize_path(path: &str) -> String {
    let clean = trimmed(path);
    if clean.is_empty() || clean.bytes().all(|b| b == b'/') {
        "/".into()
    } else {
        clean.into()
    }
}

pub fn base_name(path: &str) -> &str {
    let clean = trimmed(path);
    if clean.is_empty() || clean.bytes().all(|b| b == b'/') {
        "/"
    } else {
        file_name(clean)
    }
}

pub fn parent_dir(path: &str) -> String {
    let clean = trimmed(path);
    match clean.rfind('/') {
        Some(0) | None => "/".into(),
        Some(at) => clean[..at].into(),
    }
}

pub fn join_path(dir: &str, name: &str) -> String {
    let name = name.trim_start_matches('/');
    let clean = trimmed(dir);
    if clean.is_empty() || clean.bytes().all(|b| b == b'/') {
        format!("/{name}")
    } else {
        format!("{clean}/{name}")
    }
}

pub fn display_path(path: &str, home: Option<&str>) -> String {
    short_path(path, home.map_or("", trimmed))
}

pub fn field_prefix(dir: &str, home: Option<&str>) -> String {
    if dir == "/" {
        "/".into()
    } else {
        format!("{}/", display_path(dir, home))
    }
}

pub fn is_forbidden_root(path: &str, home: Option<&str>) -> bool {
    let p = normalize_path(path);
    p == "/" || home.is_some_and(|h| p == normalize_path(h))
}

pub fn is_git_url(text: &str) -> bool {
    let t = text.trim();
    for scheme in ["https://", "http://", "ssh://", "git://"] {
        if let Some(rest) = t.strip_prefix(scheme) {
            if let Some((host, path)) = rest.split_once('/') {
                return !host.is_empty()
                    && !host.chars().any(char::is_whitespace)
                    && !path.is_empty()
                    && !path.chars().any(char::is_whitespace);
            }
            return false;
        }
    }
    if let Some((user_host, path)) = t.split_once(':')
        && !path.is_empty()
        && !path.chars().any(char::is_whitespace)
        && let Some((user, host)) = user_host.split_once('@')
    {
        let valid = |s: &str| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        };
        return valid(user) && valid(host);
    }
    false
}

pub fn repo_name_from_url(text: &str) -> Option<String> {
    let t = text.trim();
    if !is_git_url(t) {
        return None;
    }
    let trimmed = t.trim_end_matches('/');
    let trimmed = trimmed.strip_suffix(".git").unwrap_or(trimmed);
    let name = trimmed.rsplit(['/', ':']).next()?;
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }
    Some(name.into())
}

/// Extracts the last meaningful line from a clone failure, stripping any redundant transport or `git clone <url>: ` prefix.
pub fn clone_error_line(raw: &str, url: &str) -> String {
    let trimmed = raw.trim();
    let trimmed = trimmed.strip_prefix("event stream failed: ").unwrap_or(trimmed);
    let prefix = format!("git clone {}: ", url.trim());
    let without = trimmed.strip_prefix(&prefix).unwrap_or(trimmed);
    without
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("Clone failed")
        .into()
}

pub fn root_prefix(path: &str, home: Option<&str>) -> &'static str {
    let Some(home) = home.filter(|h| !h.is_empty()) else {
        return "d:";
    };
    let home = home.trim_end_matches('/');
    if path == home || path.starts_with(&format!("{home}/")) {
        "h:"
    } else {
        "d:"
    }
}

pub fn tree_key(path: &str, home: Option<&str>) -> String {
    let norm = normalize_path(path);
    format!("{}{norm}", root_prefix(&norm, home))
}

pub fn row_path(key: &str) -> &str {
    key.get(2..).unwrap_or(key)
}

pub fn row_root(key: &str) -> &str {
    key.get(..2).unwrap_or("d:")
}

/// Ancestor directories from the root (`home` or `/`) down to `dir` inclusive.
pub fn ancestor_dirs(dir: &str, home: Option<&str>) -> Vec<String> {
    let norm = normalize_path(dir);
    let start = match root_prefix(&norm, home) {
        "h:" => home.map(normalize_path).unwrap_or_else(|| "/".into()),
        _ => "/".into(),
    };
    let mut out = vec![start.clone()];
    let rest = if start == "/" {
        norm.trim_start_matches('/')
    } else {
        norm.strip_prefix(&start).unwrap_or("").trim_start_matches('/')
    };
    let mut cur = start;
    for seg in rest.split('/').filter(|s| !s.is_empty()) {
        cur = join_path(&cur, seg);
        out.push(cur.clone());
    }
    out
}

/// Unique parent directories of existing projects on one computer, most recently used first.
pub fn project_parents(project_dirs: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for dir in project_dirs {
        let parent = parent_dir(dir);
        if seen.insert(parent.clone()) {
            out.push(parent);
        }
    }
    out
}
