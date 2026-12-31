//! Shared types and label helpers for GitHub issues, decoded site favicons, and long local file links.

use std::sync::Arc;

use crate::pulls::{GitHubPull, github_item};

/// Decoded RGBA pixels of a site's own favicon, ready for Rune's picture cache.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FaviconImage {
    pub id: u64,
    pub width: u32,
    pub height: u32,
    pub rgba: Arc<[u8]>,
    /// True when the square icon has no transparent pixels (draws edge-to-edge without white backing).
    pub opaque: bool,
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

/// Maximum character count before a file-name link label loses its middle.
pub const MAX_FILE_LABEL_CHARS: usize = 28;

/// Parses a GitHub issue URL (`https://github.com/owner/repo/issues/96`); returns `None` for other URLs.
pub fn github_issue(url: &str) -> Option<GitHubPull> {
    github_item(url, "issues")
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
            Some(GitHubPull {
                repository: "anomalyco/vibest".into(),
                number: 96,
            })
        );
        assert_eq!(
            github_issue("https://github.com/acme/shop/issues/88#issuecomment-5"),
            Some(GitHubPull {
                repository: "acme/shop".into(),
                number: 88,
            })
        );
        assert_eq!(github_issue("https://github.com/acme/shop/pull/7"), None);
        assert_eq!(github_issue("https://github.com/acme/shop/issues/0"), None);
        assert_eq!(github_issue("https://linear.app/acme/issues/96"), None);
    }

    #[test]
    fn middle_truncates_long_file_names_and_keeps_short_ones() {
        assert_eq!(middle_truncate_file("notes.md", 28), None);
        assert_eq!(middle_truncate_file("artifacts/checkout.svg", 28), None);
        let short = middle_truncate_file("2026-12-31-why-we-redesigned-everything-changed.md", 28).unwrap();
        assert_eq!(short.chars().count(), 28);
        assert!(short.starts_with("2026-12-31-why") && short.contains('…') && short.ends_with("changed.md"));
        let cjk = middle_truncate_file("2026-12-31-这是一个非常非常长的中文设计方案说明文档.md", 20).unwrap();
        assert_eq!(cjk.chars().count(), 20);
        assert!(cjk.ends_with(".md"));
    }
}
