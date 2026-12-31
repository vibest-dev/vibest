//! Pure link parsing, favicon metadata, and label helpers for GitHub issues, site favicons, and local file links.

use std::sync::Arc;

/// Encoded image format of a cached site favicon.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FaviconKind {
    Svg,
    Png,
    Jpeg,
    Webp,
    Gif,
    Ico,
}

impl FaviconKind {
    pub fn mime(self) -> &'static str {
        match self {
            Self::Svg => "image/svg+xml",
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Gif => "image/gif",
            Self::Ico => "image/x-icon",
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Svg => "svg",
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
            Self::Ico => "ico",
        }
    }
}

/// Verified raw bytes of a site's own favicon, ready to rasterize into an inline tile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FaviconImage {
    pub kind: FaviconKind,
    pub bytes: Arc<[u8]>,
    /// True when the favicon fills its square edge-to-edge without transparency (no white backdrop needed).
    pub opaque: bool,
    /// Deterministic content hash for tile rasterization cache keys.
    pub hash: u64,
}

/// A GitHub issue referenced by URL (`https://github.com/owner/repo/issues/123`).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct GitHubIssue {
    /// `owner/name`, in lowercase.
    pub repository: String,
    pub number: u64,
}

/// Whether a GitHub issue is open or closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GitHubIssueState {
    Open,
    Closed,
}

impl GitHubIssueState {
    pub fn label(self) -> &'static str {
        match self {
            Self::Open => "Open",
            Self::Closed => "Closed",
        }
    }
}

const GITHUB: &str = "github.com/";

/// Maximum character count before a file-name link label loses its middle.
pub const MAX_FILE_LABEL_CHARS: usize = 28;

/// Parses a GitHub issue URL (`https://github.com/owner/repo/issues/96`); returns `None` for other URLs.
pub fn github_issue(url: &str) -> Option<GitHubIssue> {
    let lower = url.trim().to_ascii_lowercase();
    let page = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))?
        .strip_prefix(GITHUB)?;
    let mut parts = page.split(['/', '?', '#']);
    let owner = parts.next().filter(|s| !s.is_empty())?;
    let name = parts.next().filter(|s| !s.is_empty())?;
    if parts.next()? != "issues" {
        return None;
    }
    let number: u64 = parts.next()?.parse().ok()?;
    (number > 0).then(|| GitHubIssue {
        repository: format!("{owner}/{name}"),
        number,
    })
}

/// Middle-truncates a long file name or path to `max_chars` characters (preserving start and end around `…`),
/// returning `None` if `label` already fits.
pub fn middle_truncate_file(label: &str, max_chars: usize) -> Option<String> {
    if max_chars < 5 {
        return None;
    }
    let total = label.chars().count();
    if total <= max_chars {
        return None;
    }
    let budget = max_chars - 1;
    let head = budget.div_ceil(2);
    let tail = budget - head;
    let prefix: String = label.chars().take(head).collect();
    let suffix: String = label.chars().skip(total - tail).collect();
    Some(format!("{prefix}…{suffix}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_issue_urls_only() {
        assert_eq!(
            github_issue("https://github.com/AnomalyCo/Vibest/issues/96"),
            Some(GitHubIssue {
                repository: "anomalyco/vibest".into(),
                number: 96,
            })
        );
        assert_eq!(
            github_issue("https://github.com/acme/shop/issues/88#issuecomment-5"),
            Some(GitHubIssue {
                repository: "acme/shop".into(),
                number: 88,
            })
        );
        assert_eq!(github_issue("https://github.com/acme/shop/pull/7"), None);
        assert_eq!(github_issue("https://github.com/acme/shop/issues"), None);
        assert_eq!(github_issue("https://github.com/acme/shop/issues/0"), None);
        assert_eq!(github_issue("https://linear.app/acme/issues/96"), None);
    }

    #[test]
    fn middle_truncates_long_file_names_and_keeps_short_ones() {
        assert_eq!(middle_truncate_file("notes.md", 28), None);
        assert_eq!(middle_truncate_file("artifacts/checkout.svg", 28), None);
        let long = "2026-12-31-why-we-redesigned-everything-changed.md";
        let short = middle_truncate_file(long, 28).unwrap();
        assert_eq!(short.chars().count(), 28);
        assert!(short.starts_with("2026-12-31-why"));
        assert!(short.contains('…'));
        assert!(short.ends_with("changed.md"));
        let cjk = "2026-12-31-这是一个非常非常长的中文设计方案说明文档.md";
        let cjk_short = middle_truncate_file(cjk, 20).unwrap();
        assert_eq!(cjk_short.chars().count(), 20);
        assert!(cjk_short.ends_with(".md"));
    }
}
